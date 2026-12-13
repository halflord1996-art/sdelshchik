"""Dependencies for crew scenarios are reported separately from assertion failures."""
from contextlib import ExitStack
from os import environ
from playwright.sync_api import expect
from urllib.parse import urlsplit
import re

CASES = [
 ("10","Вход руководителя"),("11","Вход первого мастера"),("12","Вход второго мастера"),
 ("13","Вступление по коду и проверка его повторного использования"),
 ("14","Руководитель создаёт объект и задаёт необязательный план"),
 ("15","Совместная запись двух мастеров"),("16","Совместная запись четырёх мастеров"),
 ("17","Физический объём учтён один раз"),
 ("18","Уведомление напарника в другом сеансе"),
 ("19","Подтверждение совместной записи"),
 ("20","Исправление после подтверждения"),("21","Принятие с пересчётом и историей"),
 ("22","Отклонение сохраняет прежний объём"),
 ("23","Чужая запись защищена от исправления мастером и руководителем"),
 ("24","Мастер не может выдавать приглашения"),
 ("25","Чужие расценки и заработок недоступны"),
 ("C1","Прямая ссылка на объект не даёт прав постороннему"),
 ("C2","Повторная отправка общей записи не создаёт дубликат"),
 ("C3","Конфликтующие предложения и индивидуальные подтверждения"),
 ("C4","Восстановление соединения после отправки записи"),
 ("C5","Архив не удаляет историю"),
]

def run_crew(browser, url, scope, execute, context, run_label):
    if scope == "personal" or environ.get("SDEL_ENABLE_CREW") != "1":
        for ident, title in CASES:
            execute(ident, title, reason="нет разрешённого изолированного окружения бригады")
        return
    email = environ.get("SDEL_QA_LEADER_EMAIL")
    password = environ.get("SDEL_QA_LEADER_PASSWORD")
    if not email or not password:
        for ident, title in CASES:
            execute(ident, title, reason="не настроен отдельный аккаунт руководителя QA")
        return
    expect.set_options(timeout=18000)
    with ExitStack() as stack:
        pages = [stack.enter_context(context(browser)) for _ in range(6)]
        for page in pages:
            page.set_default_timeout(16000)
        if environ.get("SDEL_QA_NET_DIAG") == "1":
            for page in pages:
                def trace(res):
                    path = urlsplit(res.url).path
                    if re.fullmatch(r"/(?:rest|auth)/v1/[a-z_/-]+", path):
                        print(f"QA network: {path} → {res.status}", flush=True)
                def failed(req):
                    path = urlsplit(req.url).path
                    if re.fullmatch(r"/(?:rest|auth)/v1/[a-z_/-]+", path):
                        print(f"QA network: {path} → {req.failure}", flush=True)
                page.on("response", trace)
                page.on("requestfailed", failed)
        runner = Crew(url, run_label, pages, email, password)
        outcomes = {}
        prerequisites = {
            "11": ["10"], "12": ["11"], "13": ["12"], "14": ["10"], "15": ["11", "12", "14"],
            "16": ["15"], "17": ["15", "16"], "18": ["15"], "19": ["18"], "20": ["19"],
            "21": ["20"], "22": ["11", "12", "14"], "23": ["15"], "24": ["11"], "25": ["15"],
            "C1": ["13", "14"], "C2": ["14", "11"], "C3": ["16"], "C4": ["14", "11"], "C5": ["15"],
        }
        for ident, title in CASES:
            failed = [n for n in prerequisites.get(ident, ()) if outcomes.get(n) != "ПРОЙДЕН"]
            action = runner.actions.get(ident) if not failed else None
            reason = "предыдущий сценарий не пройден: " + ", ".join(failed) if failed else (
                "браузерный сценарий ещё не автоматизирован; см. ACCEPTANCE.md")
            outcomes[ident] = execute(ident, title, action, reason=reason)

class Crew:
    def __init__(self, base, run_label, pages, email, password):
        self.base = base.rstrip("/") + "/team.html?open="
        self.crew_name = run_label
        self.leader, self.vlad, self.denis, self.timur, self.fourth, self.outsider = pages
        self.email, self.password = email, password
        self.actions = {
            "10": self.login, "11": lambda: self.join(self.vlad, "Влад QA"),
            "12": lambda: self.join(self.denis, "Денис QA"), "13": self.invite_reuse,
            "14": self.create_object, "15": self.two, "16": self.four, "17": self.no_double,
            "18": self.notify, "19": self.confirm, "20": lambda: self.propose(5),
            "21": self.accept, "22": self.reject, "23": self.owner_guard,
            "24": self.invite_guard, "25": self.privacy, "C1": self.outsider_link,
            "C2": self.repeat, "C3": self.conflict, "C4": self.offline, "C5": self.archive
        }
        self.object_name = "Клевер " + run_label
        self.states = {}
        for page in pages:
            page.on("response", lambda r, p=page: self.capture_state(p, r))
        self.kind = "Монтаж дверей"
        self.group_kind = "Запенивание"
        self.used_code = None
        self.crew_created = False

    def capture_state(self, p, response):
        if urlsplit(response.url).path.endswith("/rpc/crew_app_state") and response.status == 200:
            try:
                self.states[p] = (response.request.post_data_json["p_crew"], response.json())
            except Exception:
                pass

    def assert_denied(self, p, fn, args):
        # Only synthetic credentials on the explicitly isolated loopback test relay.
        # The access token stays inside its own context and is never returned or written.
        assert urlsplit(p.url).netloc == "127.0.0.1:4179"
        result = p.evaluate("""
            async ([fn, args, key]) => {
                const sessionKey = Object.keys(localStorage).find(
                  k => /^sb-.*-auth-token$/.test(k) && !k.includes("code-verifier")
                );
                const token = JSON.parse(localStorage.getItem(sessionKey) ?? "{}").access_token;
                if (!token || !key) return {status: 0, denied: false};
                const res = await fetch("http://127.0.0.1:4180/rest/v1/rpc/" + fn, {
                    method: "POST",
                    headers: {"apikey": key, "Authorization": "Bearer " + token,
                              "Content-Type": "application/json"},
                    body: JSON.stringify(args)
                });
                const message = await res.json();
                return {status: res.status, denied: message.code === "42501"};
            }""", [fn, args, environ.get("SDEL_QA_SUPABASE_KEY")])
        assert result["status"] == 403 and result["denied"], "Ожидался отказ права доступа из БД"

    def door_report(self, p):
        return next(r for r in self.states[p][1]["reports"]
                    if any(i["kind"] == self.kind for i in r["items"]))

    def owner_guard(self):
        for p in (self.leader, self.denis):
            self.open_door_report(p)
            expect(self.get_button(p, "Редактировать свою запись")).to_have_count(0)
            report = self.door_report(p)
            self.assert_denied(p, "crew_update_report", {
                "p_report": report["id"], "p_version": report["version"],
                "p_items": [{"kind": self.kind, "unit": "шт.", "quantity": 1}],
                "p_note": "Тест запрета", "p_day": report["work_date"],
            })

    def invite_guard(self):
        p = self.vlad
        self.goto_dashboard(p)
        crew_id = self.states[p][0]
        self.dashboard(p).locator("nav").get_by_role("button", name="Бригада", exact=True).click()
        self.get_button(p, "Настройки бригады").click()
        expect(p.locator("#invite-form")).to_be_hidden()
        self.assert_denied(p, "rotate_crew_device_code", {"p_crew": crew_id, "p_role": "master"})

    def outsider_link(self):
        p = self.leader
        self.goto_dashboard(p)
        self.open_object(p)
        p.context.grant_permissions(["clipboard-read", "clipboard-write"])
        self.get_button(p, "Ссылка на объект").click()
        expect(p.locator(".crew-notice")).to_contain_text("Скопировано.")
        link = p.evaluate("navigator.clipboard.readText()")
        assert urlsplit(link).netloc == urlsplit(self.base).netloc
        self.outsider.goto(link)
        expect(self.dashboard(self.outsider)).to_be_hidden()
        expect(self.outsider.get_by_text(self.object_name, exact=True)).to_have_count(0)
        crew_id = self.states[p][0]
        self.assert_denied(self.outsider, "crew_app_state", {"p_crew": crew_id})

    def login(self):
        p = self.leader
        p.goto(self.base + "lead")
        p.locator("#email").fill(self.email)
        p.locator("#password").fill(self.password)
        p.locator('#auth-form button[value="signin"]').click()
        try:
            expect(p.locator("#workspace")).to_be_visible(timeout=16000)
        except AssertionError:
            status = p.locator("#status").inner_text()
            if status in {"Не удалось выполнить действие. Проверь данные и подключение.",
                          "Не удалось загрузить профиль или бригады.",
                          "Тестовое подключение не настроено. Нужны URL Supabase и публичный ключ."}:
                raise RuntimeError(status) from None
            raise RuntimeError("Руководитель не вошёл; проверка API и соединения.") from None

    def invite(self):
        p = self.leader
        if p.url != self.base + "lead" or not p.locator("#crew-form").is_visible():
            p.goto(self.base + "lead")
        expect(p.locator("#crew-form")).to_be_visible(timeout=25000)
        if not self.crew_created:
            p.locator("#crew-name").fill(self.crew_name)
            p.locator("#crew-form button").first.click()
        p.locator("#lead-crews").select_option(label=self.crew_name,timeout=25000)
        self.crew_created = True
        p.locator("#invite-form button[type=submit]").click()
        expect(p.locator("#created-code")).to_be_visible(timeout=25000)
        return p.locator("#created-code").input_value()

    def join(self, p, name):
        code = self.invite()
        assert code
        p.goto(self.base + "join")
        p.locator("#join-name").fill(name)
        p.locator("#invite-code").fill(code)
        p.locator("#join-form").get_by_role("button", name="Вступить", exact=True).click()
        expect(self.dashboard(p)).to_contain_text(self.crew_name, timeout=25000)
        self.used_code = code

    def invite_reuse(self):
        assert self.used_code
        p = self.outsider
        p.goto(self.base + "join")
        p.locator("#join-name").fill("Посторонний QA")
        p.locator("#invite-code").fill(self.used_code)
        p.locator("#join-form").get_by_role("button", name="Вступить", exact=True).click()
        expect(p.locator("#status")).to_contain_text("Код неверный, просрочен или уже использован.", timeout=15000)
        expect(p.locator("#join-form")).to_be_visible()
        expect(p.locator("#crew-membership")).to_be_hidden()

    @staticmethod
    def dashboard(p):
        return p.locator("#dashboard-panel")

    def get_button(self, p, title, *, scope=None):
        return (scope or self.dashboard(p)).get_by_role("button", name=title, exact=True)

    def goto_dashboard(self, p):
        if not self.dashboard(p).is_visible():
            if not p.locator("#open-dashboard").is_visible():
                p.goto(self.base + "join")
            p.locator("#my-crews").select_option(label=self.crew_name,timeout=25000)
            p.locator("#open-dashboard").click()
        self.dashboard(p).locator("nav").get_by_role("button", name="Главная", exact=True).click()
        # Avoid nesting Playwright response waiters with capture_state's response body read.
        self.states.pop(p, None)
        p.evaluate("window.dispatchEvent(new Event('focus'))")
        for _ in range(250):
            if p in self.states:
                break
            p.wait_for_timeout(100)
        assert p in self.states, "Браузер не получил состояние тестовой бригады"
        expect(self.dashboard(p).get_by_text("Мой заработок", exact=True)).to_be_visible(timeout=25000)

    def open_objects(self, p):
        self.dashboard(p).locator("nav").get_by_role("button", name="Объекты", exact=True).click()

    def open_object(self, p):
        self.open_objects(p)
        self.get_button(p, self.object_name).click()

    def create_object(self):
        p = self.leader
        self.goto_dashboard(p)
        self.open_objects(p)
        self.dashboard(p).get_by_text("Новый объект", exact=True).click()
        self.dashboard(p).get_by_label("Название объекта").fill(self.object_name)
        self.get_button(p, "Создать объект").click()
        self.get_button(p, self.object_name).click()
        expect(self.dashboard(p).get_by_text("Осталось", exact=False)).to_have_count(0)
        self.dashboard(p).get_by_text("Задать или изменить план", exact=True).click()
        self.dashboard(p).get_by_label("Вид работы (как в записи)").fill(self.kind)
        self.dashboard(p).get_by_label("Плановое количество").fill("70")
        self.get_button(p, "Сохранить план").click()
        expect(self.dashboard(p).get_by_text("План 70 шт. · Осталось 70 шт.", exact=True)).to_be_visible()

    def start_report(self, p, kind, qty, *, rate="800", people=()):
        self.goto_dashboard(p)
        self.open_object(p)
        self.get_button(p, "Добавить работы").click()
        form = p.get_by_test_id("crew-report-form")
        form.get_by_label("Вид работы").fill(kind)
        form.get_by_role("spinbutton", name="Количество, работа 1", exact=True).fill(str(qty))
        form.get_by_label("Цена за единицу, ₽").fill(rate)
        for name in people:
            form.get_by_role("checkbox", name=name, exact=True).check()

    def submit_report(self, p):
        p.get_by_test_id("crew-save-report").click()
        expect(p.locator(".crew-notice")).to_have_text("Работы сохранены.")

    def two(self):
        p = self.vlad
        self.start_report(p, self.kind, 6, people=["Денис QA"])
        self.submit_report(p)
        expect(self.dashboard(p)).to_contain_text(re.compile(r"2\s400"))
        expect(self.dashboard(p)).to_contain_text("Денис QA")

    def four(self):
        self.join(self.timur, "Тимур QA")
        self.join(self.fourth, "Мастер 4 QA")
        p = self.vlad
        self.start_report(p, self.group_kind, 12, rate="100",
                          people=["Денис QA", "Тимур QA", "Мастер 4 QA"])
        self.submit_report(p)
        for name in ("Денис QA", "Тимур QA", "Мастер 4 QA"):
            expect(self.dashboard(p)).to_contain_text(name)
        expect(self.dashboard(p)).to_contain_text("Моя доля: 300")
        for member in (self.denis, self.timur, self.fourth):
            self.goto_dashboard(member)
            expect(self.dashboard(member)).to_contain_text("Моя доля: 300")

    def no_double(self):
        p = self.leader
        self.goto_dashboard(p)
        self.open_object(p)
        expect(self.dashboard(p).get_by_text("Сегодня 6 шт. · Всего 6 шт.", exact=True)).to_be_visible()
        expect(self.dashboard(p).get_by_text("Сегодня 12 шт. · Всего 12 шт.", exact=True)).to_be_visible()
        expect(self.dashboard(p).get_by_text("План 70 шт. · Осталось 64 шт.", exact=True)).to_be_visible()

    def open_notice(self, p):
        self.dashboard(p).get_by_role("button", name="Уведомления", exact=False).click()

    def open_door_report(self, p):
        self.open_report(p, self.kind)

    def open_report(self, p, kind):
        self.goto_dashboard(p)
        self.open_object(p)
        card = self.dashboard(p).locator(".crew-card").filter(has_text=kind)
        expect(card).to_have_count(1)
        card.get_by_role("button").click()

    def notify(self):
        p = self.denis
        self.goto_dashboard(p)
        self.open_notice(p)
        card = self.dashboard(p).locator(".crew-new").filter(has_text=self.kind)
        expect(card).to_contain_text(self.object_name)
        expect(card).to_contain_text("Влад QA")
        expect(card).to_contain_text("6")

    def confirm(self):
        p = self.denis
        self.open_door_report(p)
        self.get_button(p, "Подтвердить").click()
        expect(p.locator(".crew-notice")).to_have_text("Работа подтверждена.")
        expect(self.dashboard(p)).to_contain_text("Денис QA · Подтверждено")

    def propose(self, qty, *, kind=None):
        p = self.denis
        kind = kind or self.kind
        self.open_report(p, kind)
        self.get_button(p, "Предложить исправление").click()
        p.get_by_role("spinbutton", name="Количество, работа 1", exact=True).fill(str(qty))
        p.get_by_test_id("crew-save-report").click()
        expect(p.locator(".crew-notice")).to_have_text("Предложение отправлено.")
        expect(self.dashboard(p)).to_contain_text(f"Предлагается: {kind} — {qty}")

    def accept(self):
        p = self.vlad
        self.open_door_report(p)
        expect(self.dashboard(p)).to_contain_text(f"Было: {self.kind} — 6")
        self.get_button(p, "Принять").click()
        expect(p.locator(".crew-notice")).to_have_text("Исправление принято.")
        expect(self.dashboard(p)).to_contain_text("Версия 2")
        expect(self.dashboard(p)).to_contain_text(re.compile(r"Моя доля: 2\s000"))
        self.dashboard(p).get_by_text("История изменений", exact=True).click()
        time_history = self.dashboard(p).locator("details[open] .crew-card")
        for version, count in ((1, 6), (2, 5)):
            entry = time_history.filter(has_text=f"Версия {version}")
            expect(entry).to_contain_text(f"{self.kind} — {count}")
        self.open_resolution_notice("принял(а) исправление", self.kind, 5)
        expect(self.dashboard(self.denis)).to_contain_text(re.compile(r"Моя доля: 2\s000"))
        # Submitting a correction is the proposer's consent to that exact version.
        expect(self.get_button(self.denis, "Подтвердить")).to_have_count(0)
        expect(self.dashboard(self.denis)).to_contain_text("Денис QA · Подтверждено")
        self.goto_dashboard(self.leader)
        self.open_object(self.leader)
        expect(self.dashboard(self.leader)).to_contain_text("Осталось 65 шт.")

    def open_resolution_notice(self, action, kind, current_qty):
        p = self.denis
        self.goto_dashboard(p)
        expect(self.dashboard(p).get_by_role("button", name=re.compile(r"^Уведомления: [1-9]"))).to_be_visible()
        self.open_notice(p)
        card = self.dashboard(p).locator(".crew-new").filter(has_text=action).filter(has_text=kind)
        expect(card).to_have_count(1)
        expect(card).to_contain_text(self.object_name)
        expect(card).to_contain_text(f"{kind} — {current_qty} шт.")
        card.get_by_role("button", name="Открыть запись", exact=True).click()

    def reject(self):
        p = self.vlad
        kind = "Обмер для проверки отклонения QA"
        self.start_report(p, kind, 7, people=["Денис QA"])
        self.submit_report(p)
        self.propose(4, kind=kind)
        self.open_report(p, kind)
        proposal = self.dashboard(p).locator(".crew-card").filter(has_text=f"Предлагается: {kind} — 4")
        expect(proposal).to_contain_text(f"Было: {kind} — 7")
        self.get_button(p, "Отклонить", scope=proposal).click()
        expect(p.locator(".crew-notice")).to_have_text("Исправление отклонено.")
        p.reload()
        self.open_report(p, kind)
        expect(self.dashboard(p).get_by_text(re.compile(r" · Версия 1$"))).to_be_visible()
        expect(self.dashboard(p).locator(".crew-list")).to_contain_text(f"{kind} — 7 шт.")
        expect(self.dashboard(p)).to_contain_text(re.compile(r"Моя доля: 2\s800"))
        expect(proposal).to_contain_text("Денис QA · Отклонено")
        expect(self.get_button(p, "Отклонить", scope=proposal)).to_have_count(0)
        self.open_resolution_notice("отклонил(а) исправление", kind, 7)
        recipient = self.dashboard(self.denis)
        expect(recipient.locator(".crew-list")).to_contain_text(f"{kind} — 7 шт.")
        expect(recipient.locator(".crew-card").filter(has_text=f"Предлагается: {kind} — 4")).to_contain_text("Отклонено")

    def privacy(self):
        p = self.leader
        self.open_door_report(p)
        expect(self.dashboard(p)).not_to_contain_text("₽")
        expect(self.get_button(p, "Редактировать свою запись")).to_have_count(0)
        report = self.door_report(p)
        assert report["my_amount_kopecks"] is None and report["history"] is None
        assert all("rate_kopecks" not in item for item in report["items"])
        p = self.denis
        self.open_door_report(p)
        expect(self.dashboard(p)).not_to_contain_text("800")
        expect(self.dashboard(p)).to_contain_text("Моя доля:")
        expect(self.get_button(p, "Редактировать свою запись")).to_have_count(0)
        report = self.door_report(p)
        assert report["my_amount_kopecks"] is not None and report["history"] is None
        assert all("rate_kopecks" not in item for item in report["items"])
        assert all(set(person) == {"user_id", "name", "status"} for person in report["participants"])

    def repeat(self):
        p = self.vlad
        kind = "Повтор QA"
        self.start_report(p, kind, 2)
        p.get_by_test_id("crew-save-report").dblclick()
        expect(p.locator(".crew-notice")).to_have_text("Работы сохранены.")
        self.goto_dashboard(p)
        self.open_object(p)
        expect(self.dashboard(p).locator(".crew-card").filter(has_text=kind)).to_have_count(1)

    def conflict(self):
        for p, person in ((self.denis, "Денис QA"), (self.timur, "Тимур QA"), (self.fourth, "Мастер 4 QA")):
            self.open_report(p, self.group_kind)
            self.get_button(p, "Подтвердить").click()
            # Verify persisted setup, not the transient status banner (covered in #19).
            # The next refresh may race the write; repeat the read once, not the action.
            for attempt in range(2):
                self.open_report(p, self.group_kind)
                try:
                    expect(self.dashboard(p).get_by_text(f"{person} · Подтверждено", exact=True)).to_be_visible(timeout=5000)
                    break
                except AssertionError:
                    if attempt:
                        raise
        for p, qty in ((self.denis, 11), (self.timur, 10)):
            self.open_report(p, self.group_kind)
            self.get_button(p, "Предложить исправление").click()
            p.get_by_role("spinbutton", name="Количество, работа 1", exact=True).fill(str(qty))
        # Two independently entered proposals share the same report version.
        for p in (self.denis, self.timur):
            p.get_by_test_id("crew-save-report").click()
        for p in (self.denis, self.timur):
            expect(p.locator(".crew-notice")).to_have_text("Предложение отправлено.")
        p = self.vlad
        self.open_report(p, self.group_kind)
        denis_proposal = self.dashboard(p).locator(".crew-card").filter(has_text="Предлагается: " + self.group_kind + " — 11")
        self.get_button(p, "Принять", scope=denis_proposal).click()
        expect(p.locator(".crew-notice")).to_have_text("Исправление принято.")
        timur_proposal = self.dashboard(p).locator(".crew-card").filter(has_text="Предлагается: " + self.group_kind + " — 10")
        expect(timur_proposal).to_contain_text("Устарело")
        expect(self.get_button(p, "Принять", scope=timur_proposal)).to_have_count(0)
        expect(self.dashboard(p)).to_contain_text("Версия 2")
        expect(self.dashboard(p).locator(".crew-list")).to_contain_text(self.group_kind + " — 11 шт.")
        self.open_report(self.denis, self.group_kind)
        expect(self.get_button(self.denis, "Подтвердить")).to_have_count(0)
        for member in (self.timur, self.fourth):
            self.open_report(member, self.group_kind)
            expect(self.get_button(member, "Подтвердить")).to_be_visible()

    def offline(self):
        p = self.vlad
        kind = "Связь QA"
        self.start_report(p, kind, 3)
        committed = []
        def lose_after_commit(route):
            response = route.fetch(timeout=20000)
            committed.append(response.ok)
            route.abort("internetdisconnected")
        p.route(lambda u: urlsplit(u).path.endswith("/rpc/crew_save_report"),
                lose_after_commit, times=1)
        p.get_by_test_id("crew-save-report").click()
        expect(p.locator(".crew-notice")).to_contain_text("Нет связи")
        assert committed == [True]
        expect(p.get_by_role("spinbutton", name="Количество, работа 1", exact=True)).to_have_value("3")
        self.submit_report(p)
        self.goto_dashboard(p)
        self.open_object(p)
        expect(self.dashboard(p).locator(".crew-card").filter(has_text=kind)).to_have_count(1)

    def archive(self):
        p = self.leader
        self.goto_dashboard(p)
        self.open_object(p)
        self.get_button(p, "Архивировать").click()
        expect(p.locator(".crew-notice")).to_contain_text("Работы сохранены")
        expect(self.dashboard(p)).to_contain_text("В архиве")
        expect(self.dashboard(p).locator(".crew-card").filter(has_text=self.kind)).to_have_count(1)
