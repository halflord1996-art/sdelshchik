"""Isolated browser coverage for backdating; crew RPC is stubbed, no remote access."""
import os
from pathlib import Path
from urllib.parse import urlsplit
from datetime import date, timedelta
from playwright.sync_api import sync_playwright, expect

BASE = "http://127.0.0.1:4173"
WEB = Path(__file__).resolve().parents[2] / "web"

def serve_static(route, root):
    url = urlsplit(route.request.url)
    if f"{url.scheme}://{url.netloc}" != BASE:
        route.abort()
        return
    path = (root / (url.path.lstrip("/") or "index.html")).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        route.fulfill(status=404, body="Not found")
        return
    mime = {".html": "text/html", ".js": "application/javascript", ".css": "text/css"}
    route.fulfill(path=path, content_type=mime.get(path.suffix, "application/octet-stream"))

TODAY = date.today().isoformat()
DAY = (date.today() - timedelta(days=1)).isoformat()
OTHER = (date.today() - timedelta(days=2)).isoformat()
TITLE = "Добавить работы за этот день"

def button(page, title):
    return page.get_by_role("button", name=title, exact=True)

def personal(browser):
    context = browser.new_context(viewport={"width": 390, "height": 844})
    context.route("**/*", lambda route: serve_static(route, WEB / "dist"))
    p = context.new_page()
    p.goto(BASE + "/")
    p.locator("#firstName").fill("Влад QA")
    button(p, "Монтаж дверей").click()
    button(p, "История").click()
    p.locator("#historyDate").fill(DAY)
    expect(p.locator("#records")).to_contain_text("Записей пока нет")
    button(p, TITLE).click()
    expect(p.locator("#date")).to_be_visible()
    expect(p.locator("#date")).to_have_value(DAY)
    p.locator("#site").fill("Клевер QA")
    button(p, "Увеличить: Обычная дверь").click()
    row = p.locator("#rows .entry")
    row.locator("input[type=number]").nth(0).fill("4")
    row.locator("input[type=number]").nth(1).fill("800")
    p.locator("#saveWorks").click()
    expect(p.locator("#historyDate")).to_have_value(DAY)
    expect(p.locator("#records .entry")).to_have_count(1)
    assert "3200" in "".join(p.locator("#records .entry b").inner_text().split())
    p.reload()
    button(p, "История").click()
    p.locator("#historyDate").fill(OTHER)
    expect(p.locator("#records .entry")).to_have_count(0)
    button(p, "Все даты").click()
    expect(p.locator("#records .entry")).to_have_count(1)
    button(p, "Главная").click()
    expect(p.locator("#todayTotal")).to_have_text("0 ₽")
    button(p, "Работа").click()
    button(p, "Увеличить: Обычная дверь").click()
    button(p, "История").click()
    p.locator("#historyDate").fill(OTHER)
    button(p, TITLE).click()
    expect(p.locator("#historyNotice")).to_contain_text("черновик")
    button(p, "Работа").click()
    expect(p.locator("#date")).to_have_value(TODAY)
    expect(p.locator("#rows .entry")).to_have_count(1)
    context.close()

FIXTURE = """<!doctype html><meta charset=utf-8><main id=root></main>
<script type="module">
import {setupCrewDashboard} from '/crew-dashboard.js';
const reports=[]; const day=new Date();
const state={my_user_id:'vlad',my_role:'master',objects:[{id:'clover',name:'Клевер QA'}],
 members:[{id:'vlad',name:'Влад'},{id:'denis',name:'Денис'}],reports,notifications:[]};
window.saved=[];
const d=setupCrewDashboard({mount:document.querySelector('#root'),namespace:'qa',back(){},manage(){},rpc:async (name,args)=>{
 if(name==='crew_app_state')return state;
 if(name!=='crew_save_report')throw Error('Unexpected RPC '+name);
 window.saved.push(args);
 if(window.rejectNetwork){window.rejectNetwork=false;throw Error('Failed to fetch');}
 reports.push({id:'job',owner_id:'vlad',object_id:'clover',work_date:args.p_day,items:args.p_items,participants:[],my_amount_kopecks:320000});
 return 'job';
}});
d.enter({user:'vlad',id:'crew',name:'QA',role:'master'});
</script>"""

def crew(browser):
    context = browser.new_context(viewport={"width": 390, "height": 844})
    def route(r):
        if r.request.url == BASE + "/qa-history":
            r.fulfill(status=200, content_type="text/html; charset=utf-8", body=FIXTURE)
        else:
            serve_static(r, WEB)
    context.route("**/*", route)
    p = context.new_page()
    p.goto(BASE + "/qa-history")
    button(p, "История").click()
    p.get_by_label("Дата работ", exact=True).fill(DAY)
    expect(p.get_by_text("Записей пока нет.")).to_be_visible()
    button(p, TITLE).click()
    expect(p.get_by_label("Дата работ", exact=True)).to_have_value(DAY)
    p.get_by_label("Вид работы").fill("Обычная дверь")
    p.get_by_role("spinbutton", name="Количество, работа 1").fill("4")
    p.get_by_label("Цена за единицу, ₽").fill("800")
    p.evaluate("window.rejectNetwork=true")
    button(p, "Сохранить работы").click()
    expect(button(p, "Повторить отправку")).to_be_visible()
    button(p, "Назад, сохранить черновик").click()
    p.get_by_label("Дата работ", exact=True).fill(OTHER)
    button(p, TITLE).click()
    expect(p.get_by_role("status")).to_contain_text("Сначала заверши черновик")
    p.get_by_label("Дата работ", exact=True).fill(DAY)
    button(p, TITLE).click()
    button(p, "Повторить отправку").click()
    expect(p.get_by_text("Работы сохранены.")).to_be_visible()
    expect(p.get_by_label("Дата работ", exact=True)).to_have_value(DAY)
    expect(p.get_by_text("Клевер QA", exact=True)).to_be_visible()
    requests = p.evaluate("window.saved")
    assert len(requests) == 2 and requests[0] == requests[1] and requests[1]["p_day"] == DAY
    p.get_by_label("Дата работ", exact=True).fill(OTHER)
    expect(p.get_by_text("Записей пока нет.")).to_be_visible()
    button(p, "Все даты").click()
    expect(p.get_by_text("Клевер QA", exact=True)).to_be_visible()
    context.close()

with sync_playwright() as pw:
    with pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN"), args=["--no-sandbox"]) as browser:
        personal(browser)
        print("PASS personal: empty day, save/reload, sum, filtering, protects draft")
        crew(browser)
        print("PASS crew: date in RPC, retry unchanged, filtering, protects draft")
