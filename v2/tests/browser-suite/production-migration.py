"""Release gate: actual legacy, candidate and rollback on one synthetic browser origin."""
import json
import os
import sys
import threading
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[3]
OLD, NEW = ROOT / "legacy", ROOT / "v2/web"
STORAGE = "sdelshchik-preview-v2"
DRAFT = STORAGE + "-draft-"
DOORS, JOB = "Монтаж дверей", "Реставрация QA"
HISTORY, COMMENT, DRAFT_COMMENT = "Объект QA", "Комментарий старой записи QA", "Неоконченный комментарий QA"
WORK = "Дверь по личной цене"
today = datetime.now().date().isoformat()
expect.set_options(timeout=2500)


class FixtureServer(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        path = urlsplit(self.path).path
        if path not in {"/preview/", "/preview/index.html", "/preview/personal.css"}:
            self.send_error(404)
            return
        file = self.server.source / ("personal.css" if path.endswith(".css") else "index.html")
        if not file.is_file():
            self.send_error(404)
            return
        content = file.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", "text/css" if file.suffix == ".css" else "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(content)


def fixture(limited=False):
    # Legacy accepted imports without record/payment IDs or modern row/rate metadata.
    r = dict(date=today, job=DOORS, site=HISTORY, partner="Столяр QA", speech=COMMENT,
             rows=[dict(n=WORK, q=4, c=2, p=875, u="шт.")])
    p = dict(date=today, amount=450)
    if not limited:
        r.update(id=1001)
        p.update(id=1002)
    else:
        r["rows"][0].pop("u")
    rates = [[WORK, 875, "двер"]]
    return dict(rates=rates, records=[r], payments=[p], catalogVersion=4,
                jobs={DOORS: rates, JOB: [["Полировка QA", 625, "полиров", "м²", True]]})


def nav(p, name):
    p.locator("nav").get_by_role("button", name=name, exact=True).click()


def load_legacy_fixture(p, limited):
    p.locator("#welcomeJobs").get_by_role("button", name=DOORS, exact=True).click()
    nav(p, "История")
    d = p.locator("#history input[type=file]")
    d.set_input_files(dict(name="legacy-fixture.json", mimeType="application/json",
                           buffer=json.dumps(fixture(limited), ensure_ascii=False).encode()))
    expect(p.locator("#records")).to_contain_text(HISTORY)
    nav(p, "Работа")
    p.get_by_role("button", name="+ Добавить", exact=True).click()
    p.locator("#rows .entry input[type=number]").first.fill("3")
    p.locator("#site").fill("Черновой объект QA")
    p.locator("#partner").fill("Напарник черновика QA")
    p.locator("#speech").fill(DRAFT_COMMENT)
    # The legacy form persists drafts through calculation callbacks rather than field listeners.
    p.locator("#rows .entry input[type=number]").first.fill("5")
    return stored(p, STORAGE)


def stored(p, key):
    return p.evaluate("(key) => JSON.parse(localStorage.getItem(key))", key)


def all_drafts(p):
    return p.evaluate("(prefix) => Object.keys(localStorage).filter(k=>k.startsWith(prefix)).map(k=>JSON.parse(localStorage.getItem(k)))", DRAFT)


def check_draft(p, field):
    expect(p.locator("#day")).to_be_visible()
    # Candidate tucks the free text into a detail panel. Values can be checked even while collapsed.
    expect(p.locator("#" + field)).to_have_value(DRAFT_COMMENT)
    expect(p.locator("#site")).to_have_value("Черновой объект QA")
    expect(p.locator("#partner")).to_have_value("Напарник черновика QA")
    expect(p.locator("#rows .entry input[type=number]").first).to_have_value("5")


def migrated_values(d, count=1):
    assert len(d["records"]) == count, "History record count"
    assert d["payments"][0]["amount"] == 450, "Payment"
    assert d["rates"][0][1] == 875, "Custom rate"
    assert d["jobs"][JOB][0][1] == 625 and d["jobs"][JOB][0][3] == "м²", "Custom job/unit"
    report = next(r for r in d["records"] if r["site"] == HISTORY)
    assert report["rows"][0]["q"] == 4 and report["rows"][0]["p"] == 875
    assert report.get("speech") == COMMENT, "Legacy-visible saved comment"
    return report


def history_screen(p, total):
    nav(p, "История")
    expect(p.locator("#records")).to_contain_text(HISTORY)
    stats = p.locator("#stats").inner_text().replace("\xa0", "").replace("\u202f", "").replace(" ", "")
    rubles = lambda amount: f"{amount:g}".replace(".", ",") + "₽"
    assert f"Всего:{rubles(total)}" in stats, "Total changed: " + stats
    assert "Выплачено:450₽" in stats and f"Остаток:{rubles(total-450)}" in stats, "Payment or balance changed"


def export(p):
    with p.expect_download() as downloaded:
        p.get_by_role("button", name="Экспорт данных JSON", exact=True).click()
    return json.loads(downloaded.value.path().read_text())


def run_case(browser, server, url, limited):
    server.source = OLD
    with browser.new_context(viewport={"width":390, "height":844}, is_mobile=True, has_touch=True) as ctx:
        page = ctx.new_page()
        page.set_default_timeout(3000)
        errors = []
        dialogs = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        def dialog(d):
            dialogs.append((d.type, d.message))
            d.accept()
        page.on("dialog", dialog)
        page.goto(url)
        original = load_legacy_fixture(page, limited)
        migrated_values(original)
        before_drafts = all_drafts(page)
        raw_before = page.evaluate("(key) => localStorage.getItem(key)", STORAGE)
        raw_drafts = page.evaluate("(prefix) => Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith(prefix)).map(k=>[k, localStorage.getItem(k)]))", DRAFT)
        assert any(d["speech"] == DRAFT_COMMENT for d in before_drafts)

        server.source = NEW
        page.reload()
        check_draft(page, "comment")
        history_screen(page, 1750)
        archive = export(page)
        report = migrated_values(archive)
        assert isinstance(report.get("id"), int), "Legacy import not assigned an editable ID"
        assert isinstance(archive["payments"][0].get("id"), int), "Legacy payment not assigned a stable ID"
        if not limited:
            assert report["id"] == 1001 and archive["payments"][0]["id"] == 1002
        backup = stored(page, STORAGE + "-release-v2-backup-v1")
        assert backup["journal"] == raw_before and backup["drafts"] == raw_drafts
        assert page.evaluate("(key) => localStorage.getItem(key)", STORAGE) == raw_before
        assert any(d.get("speech") == DRAFT_COMMENT for d in all_drafts(page)), "Rollback lost legacy draft comment"

        # First rollback: test the exact legacy HTML before any edit/save in the candidate.
        server.source = OLD
        page.reload()
        check_draft(page, "speech")
        history_screen(page, 1750)
        migrated_values(export(page))
        nav(page, "Прайс")
        rate = page.locator("#rateRows .entry").filter(has_text=WORK)
        expect(rate.locator("input[type=number]")).to_have_value("875")

        # Restore candidate, save the original unfinished draft, then roll back again.
        server.source = NEW
        page.reload()
        check_draft(page, "comment")
        page.locator("#saveWorks").click()
        d = stored(page, STORAGE)
        migrated_values(d, count=2)
        saved = next(r for r in d["records"] if r["site"] == "Черновой объект QA")
        assert saved["rows"][0]["q"] == 5 and saved.get("speech") == DRAFT_COMMENT
        server.source = OLD
        page.reload()
        history_screen(page, 3937.5)
        archive = export(page)
        migrated_values(archive, count=2)
        card = page.locator("#records .entry").filter(has_text="Черновой объект QA")
        card.get_by_role("button", name="Изменить", exact=True).click()
        expect(page.locator("#speech")).to_have_value(DRAFT_COMMENT)
        assert not errors, errors
        assert not [entry for entry in dialogs if entry[0] == "alert"], dialogs


def main():
    chromium = os.environ.get("SDEL_CHROMIUM", str(ROOT.parent / ".sdel-qa-tools/chromium"))
    results = []
    with ThreadingHTTPServer(("127.0.0.1", 0), FixtureServer) as server, sync_playwright() as pw:
        server.source = OLD
        url = f"http://127.0.0.1:{server.server_port}/preview/"
        threading.Thread(target=server.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(executable_path=chromium, args=["--no-sandbox", "--disable-dev-shm-usage"])
        try:
            for limited in (False, True):
                name = "limited legacy import" if limited else "full legacy journal"
                try:
                    run_case(browser, server, url, limited)
                    print(f"PASS: {name}")
                    results.append(True)
                except Exception:
                    import traceback
                    print(f"FAIL: {name}", flush=True)
                    traceback.print_exc()
                    results.append(False)
        finally:
            browser.close()
            server.shutdown()
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
