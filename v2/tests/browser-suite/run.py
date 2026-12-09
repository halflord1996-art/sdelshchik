"""Chromium acceptance tests for an explicitly selected Sdelshchik test build."""
import contextlib
import json
import os
import re
import sys
import time
import traceback
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

URL = os.environ.get("SDEL_TEST_URL", "http://127.0.0.1:4173/test-v2/")
RUN = os.environ.get("SDEL_TEST_SCOPE", "personal")
HOST = urlsplit(URL)
if HOST.netloc not in ("127.0.0.1:4173", "localhost:4173", "127.0.0.1:4179", "localhost:4179") and (
    os.environ.get("SDEL_ALLOW_TEST_HOST") != HOST.hostname
    or HOST.scheme != "https"
    or not (HOST.path.startswith("/test-v2/") or
            (HOST.netloc == "sdelshchik-v2-test.lushnook64.chatgpt.site" and HOST.path == "/"))
):
    sys.exit("Use localhost or explicitly authorize an HTTPS host under /test-v2/.")
if HOST.username or HOST.password or HOST.query or HOST.fragment:
    sys.exit("The test base URL must not contain credentials, query, or fragment.")
if RUN not in {"personal", "crew", "all"}:
    sys.exit("SDEL_TEST_SCOPE must be personal, crew, or all.")
expect.set_options(timeout=3500)
results = []
personal_cases = []
run_label = "QA-" + str(time.time_ns())

def case(number, title):
    def register(f):
        personal_cases.append((number, title, f))
        return f
    return register

def execute(number, title, action=None, reason="нет тестового окружения"):
    verdict, details = "НЕ ЗАПУЩЕН", reason
    if action is not None:
        try:
            action()
            verdict, details = "ПРОЙДЕН", ""
        except Exception as error:
            verdict, details = "ОШИБКА", type(error).__name__
            for frame in reversed(traceback.extract_tb(error.__traceback__)):
                if Path(frame.filename).name in {"crew.py", "run.py"}:
                    details += f" ({Path(frame.filename).name}:{frame.lineno}, {frame.name})"
                    break
            # Credential-bearing DOM/logs and browser state are never persisted.
            if os.environ.get("SDEL_QA_DEBUG_LOCAL") == "1" and (number.startswith("P") or number in [f"{i:02}" for i in range(1, 10)]) and HOST.hostname in {"localhost", "127.0.0.1"}:
                details += ": " + str(error)
    results.append(dict(id=number, title=title, verdict=verdict, details=details))
    print(f"{number}: {verdict} · {title}" + (f" ({details})" if details else ""), flush=True)
    return verdict

def button(page, name, scope=None):
    return (scope or page).get_by_role("button", name=name, exact=True)

def nav(page, name):
    button(page, name, page.locator("nav")).click()

def start(page):
    page.goto(URL)
    page.locator("#firstName").fill("Влад QA")
    button(page, "Монтаж дверей", page.locator("#welcomeJobs")).click()
    expect(page.locator("#todayTotal")).to_be_visible()

def open_work(page):
    button(page, "Добавить работы", page.locator("#home")).click()

def item(page, name, count, rate=None):
    button(page, "Увеличить: " + name, page.locator("#quickRates")).click()
    row = page.locator("#rows .entry").filter(has=page.locator(f'input[aria-label="Название"][value="{name}"]'))
    row.locator("input[type=number]").nth(0).fill(str(count))
    if rate is not None:
        row.locator("input[type=number]").nth(1).fill(str(rate))
    return row

def save(page):
    page.locator("#saveWorks").click()
    expect(page.locator("#rows .entry")).to_have_count(0)

def money(target, expected):
    value = target.inner_text().replace("\u00a0", "").replace("\u202f", "").replace(" ", "")
    assert re.search(fr"(?<!\d){expected}₽", value), value

def history(page):
    nav(page, "История")
    return page.locator("#records .entry")

def doors(page, qty=4, workers=1, save_it=True):
    open_work(page)
    page.locator("#site").fill("Клевер QA")
    page.locator("#crewCount").select_option(str(workers))
    item(page, "Обычная дверь", qty, 800)
    if save_it:
        save(page)

@case("01", "Одна работа, заработок за день и за месяц")
def single(page):
    doors(page)
    nav(page, "Главная")
    money(page.locator("#todayTotal"), 3200)
    money(page.locator("#monthTotal"), 3200)

@case("02", "Несколько работ на объекте одним сохранением")
def batch(page):
    doors(page, qty=6, save_it=False)
    item(page, "Запенивание", 6, 100)
    save(page)
    rows = history(page)
    expect(rows).to_have_count(1)
    expect(rows.first).to_contain_text("Обычная дверь × 6")
    expect(rows.first).to_contain_text("Запенивание × 6")
    money(rows.first, 5400)

def multi(workers):
    def run(page):
        doors(page, qty=12, workers=workers)
        money(history(page).first, 9600 // workers)
    return run

for i in range(2, 5):
    personal_cases.append((str(i + 1).zfill(2), f"Личный учёт: {i} участников, равные доли", multi(i)))

def custom_unknown(page):
    open_work(page)
    page.locator("#site").fill("Объект QA")
    replies = iter(["Проверка зазора", "шт."])
    page.on("dialog", lambda dialog: dialog.accept(next(replies, "")))
    button(page, "+ Другая работа", page.locator("#day")).click()
    row = page.locator("#rows .entry").filter(has=page.locator('input[aria-label="Название"][value="Проверка зазора"]'))
    row.locator("input[type=number]").nth(0).fill("3")
    save(page)
    return history(page)

@case("06", "Нестандартная работа без цены: объём есть, заработка нет")
def unknown(page):
    rows = custom_unknown(page)
    expect(rows.first).to_contain_text("Проверка зазора × 3")
    money(rows.first, 0)
    nav(page, "Объекты")
    button(page, "Объект QA", page.locator("#objectList")).click()
    expect(page.locator("#objectDetail")).to_contain_text("Проверка зазора — 3")

@case("07", "Добавление цены задним числом")
def price_later(page):
    rows = custom_unknown(page)
    button(page, "Указать цену / изменить", rows.first).click()
    page.locator("#rows .entry input[type=number]").nth(1).fill("275")
    save(page)
    rows = history(page)
    expect(rows).to_have_count(1)
    money(rows.first, 825)

@case("08", "Редактирование записи и даты без дубликата")
def edit_own(page):
    doors(page)
    button(page, "Изменить", history(page).first).click()
    page.locator("#rows .entry input[type=number]").nth(0).fill("5")
    page.locator("#day details").first.locator("summary").click()
    page.locator("#date").fill("2026-01-19")
    save(page)
    rows = history(page)
    expect(rows).to_have_count(1)
    expect(rows.first).to_contain_text("2026-01-19")
    money(rows.first, 4000)

@case("09", "Данные сохраняются после перезагрузки")
def reload(page):
    doors(page)
    page.reload()
    expect(page.locator("#todayTotal")).to_be_visible()
    money(page.locator("#todayTotal"), 3200)
    expect(history(page)).to_have_count(1)

@case("P1", "Мобильный экран помещается в ширину, кнопка сохранения доступна")
def mobile(page):
    doors(page, save_it=False)
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    expect(page.locator("#saveWorks")).to_be_enabled()

@case("P2", "Двойное нажатие не создаёт дубликат")
def personal_repeat(page):
    doors(page, save_it=False)
    page.locator("#saveWorks").dblclick()
    expect(history(page)).to_have_count(1)

@case("P3", "Черновик переживает переподключение")
def draft(page):
    doors(page, save_it=False)
    page.context.set_offline(True)
    page.locator("#rows .entry input[type=number]").first.fill("5")
    page.context.set_offline(False)
    page.reload()
    expect(page.locator("#rows .entry input[type=number]").first).to_have_value("5")
    save(page)
    money(history(page).first, 4000)

@case("P4", "Экспорт JSON включает сохранённую работу и её объект")
def export(page):
    doors(page)
    history(page)
    with page.expect_download() as downloaded:
        button(page, "Экспорт данных JSON").click()
    p = downloaded.value.path()
    docs = json.loads(p.read_text())
    assert len(docs["records"]) == 1
    assert docs["records"][0]["site"] == "Клевер QA"
    assert docs["records"][0]["rows"][0]["q"] == 4

@case("P5", "Последний объект подставляется при следующей записи")
def recent_site(page):
    doors(page)
    nav(page, "Главная")
    open_work(page)
    expect(page.locator("#site")).to_have_value("Клевер QA")

@case("P6", "На /test-v2/ личное хранилище не использует ключ рабочей версии")
def site_storage_isolation(page):
    assert "/test-v2/" in urlsplit(page.url).path
    doors(page)
    result = page.evaluate("""() => ({
      old: localStorage.getItem('sdelshchik-preview-v2'),
      staging: JSON.parse(localStorage.getItem('sdelshchik-test-v2-personal'))
    })""")
    assert result["old"] == "QA legacy sentinel"
    assert result["staging"]["records"][0]["rows"][0]["q"] == 4

@case("P7", "Импорт резервной копии не заменяет историю и не дублирует запись")
def import_merge(page):
    doors(page)
    history(page)
    with page.expect_download() as downloaded:
        button(page, "Экспорт данных JSON").click()
    archive = json.loads(downloaded.value.path().read_text())
    archive["records"][0]["site"] = "Импортированный объект QA"
    archive["records"][0]["rows"][0]["q"] = 2
    page.on("dialog", lambda dialog: dialog.accept())
    for count in (2, 2):
        page.locator('#history input[type="file"]').set_input_files({
            "name": "sdelshchik-qa.json", "mimeType": "application/json",
            "buffer": json.dumps(archive, ensure_ascii=False).encode(),
        })
        expect(page.locator('#history input[type="file"]')).to_have_value("")
        expect(page.locator("#records .entry")).to_have_count(count)
    entries = page.locator("#records .entry")
    money(entries.filter(has_text="Клевер QA"), 3200)
    money(entries.filter(has_text="Импортированный объект QA"), 1600)

@contextlib.contextmanager
def separate_context(browser):
    context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True,
                                  has_touch=True, device_scale_factor=2, accept_downloads=True)
    try:
        page = context.new_page()
        page.set_default_timeout(5000)
        yield page
    finally:
        context.close()

def personal(browser):
    for number, name, testcase in sorted(personal_cases):
        def run():
            with separate_context(browser) as page:
                page.set_default_timeout(4000)
                if number == "P6":
                    page.add_init_script("""localStorage.setItem('sdelshchik-preview-v2', 'QA legacy sentinel')""")
                start(page)
                testcase(page)
        enabled = RUN in {"all", "personal"}
        reason = "объём запуска: crew"
        if number == "P6" and not HOST.path.startswith("/test-v2/"):
            enabled = False
            reason = "проверка сценария с общим доменом требует пути /test-v2/"
        execute(number, name, run if enabled else None, reason)

if __name__ == "__main__":
    with sync_playwright() as pw:
        proxy = {"server": os.environ["SDEL_CHROMIUM_PROXY"], "bypass": "127.0.0.1,localhost"} if os.environ.get("SDEL_CHROMIUM_PROXY") else None
        browser = pw.chromium.launch(executable_path=os.environ.get("SDEL_CHROMIUM"),
                                     proxy=proxy, args=["--no-sandbox", "--disable-dev-shm-usage"])
        personal(browser)
        from crew import run_crew
        run_crew(browser, URL, RUN, execute, separate_context, run_label)
        browser.close()
    if report := os.environ.get("SDEL_TEST_REPORT"):
        Path(report).write_text(json.dumps(results, ensure_ascii=False, indent=2) + "\n")
    print({v: sum(row["verdict"] == v for row in results) for v in ("ПРОЙДЕН", "ОШИБКА", "НЕ ЗАПУЩЕН")})
    sys.exit(any(row["verdict"] == "ОШИБКА" for row in results))
