"""Local Chromium layout matrix + quick repeats (fixture Auth and real PGlite).
No hosted or production changes. Build fixture as described in theme-browser.py."""
from pathlib import Path
import importlib.util
import os, sys
from playwright.sync_api import expect
s=importlib.util.spec_from_file_location('themes',Path(__file__).with_name('theme-browser.py'))
themes=importlib.util.module_from_spec(s);s.loader.exec_module(themes)
qa=themes.qa
SIZES=[(360,800),(390,844),(430,932),(1366,900)]
def width(p):
    actual=p.evaluate('''()=>({w:document.documentElement.scrollWidth,v:innerWidth,e:[...document.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>innerWidth+1).slice(0,6).map(e=>[e.tagName,e.id,e.className])})''')
    assert actual['w']<=actual['v'],actual
def layouts(browser):
    c=browser.new_context(viewport={'width':360,'height':800});c.route('**/*',themes.static_route);p=c.new_page()
    p.goto(themes.BASE+'/test-v3/')
    assert p.locator('#welcome .crew-links').bounding_box()['y']<p.locator('#welcomeJobs').bounding_box()['y']
    p.locator('#firstName').fill('QA');p.locator('#welcomeJobs').get_by_role('button',name='Монтаж дверей',exact=True).click()
    for w,h in SIZES:
        p.set_viewport_size({'width':w,'height':h})
        for t in themes.THEMES:
            themes.choose(p,t)
            for v in ('Главная','Работа','История','Объекты','Прайс'):
                p.locator('nav').get_by_role('button',name=v,exact=True).click();width(p)
            print('PASS personal pages',w,h,t,flush=True)
    for route,selector in [('team.html?open=lead','#auth-form'),('team.html?open=join','#join-form')]:
        p.goto(themes.BASE+'/test-v3/'+route)
        expect(p.locator(selector)).to_be_visible()
        for w,h in SIZES:
            p.set_viewport_size({'width':w,'height':h})
            for t in themes.THEMES:
                themes.choose(p,t);width(p)
                print('PASS auth form',route,w,h,t,flush=True)
    c.close()
def team(browser,db):
    flow=qa.BrowserScenario(db,qa.Suite(),browser);flow.open_lead()
    flow.master=flow.use_invite(flow.m,flow.issue_invite('Влад Browser QA'))
    p=flow.m;l=flow.l
    kinds=['Установка дверей','Запенивание','Установка ручек','Планки '+'Д'*60]
    for k,r in zip(kinds,[80000,10000,15000,20000]):
        db.rpc(flow.lead,'v3_catalog_upsert',p_crew=flow.crew,p_kind=k,p_unit='шт',p_rate_kopecks=r,p_active=True)
    name='ЖК Море '+'Д'*110
    obj=db.rpc(flow.lead,'v3_create_object',p_crew=flow.crew,p_name=name)
    # Seed one truthful previous report, then select previous work types and quantity as a new action.
    db.rpc(flow.master,'v3_save_report',p_crew=flow.crew,p_object=obj,p_day=qa.DAY,p_items=[{'kind':k,'unit':'шт','quantity':1,'expected_rate_kopecks':r} for k,r in zip(kinds,[80000,10000,15000,20000])],p_participants=[],p_note='',p_key=qa.uid())
    p.reload();flow.open_dashboard(p);box=flow.dashboard(p)
    box.get_by_role('button',name='Добавить работы',exact=True).click()
    form=p.locator('[data-testid=crew-report-form]')
    # Count UI operations, not human latency: choose object, repeat list, open batch quantity, fill, apply, save.
    form.get_by_label('Объект',exact=True).select_option(obj)
    form.get_by_role('button',name='Повторить виды работ из последней записи').click()
    expect(form.locator('fieldset.crew-item')).to_have_count(4)
    form.get_by_text('Одинаковое количество работ?',exact=True).click()
    form.get_by_label('Одинаковое количество для выбранных работ').fill('6')
    form.get_by_role('button',name='Применить ко всем').click()
    assert [row.input_value() for row in form.locator('fieldset.crew-item input[type=number]').all()]==['6']*4
    assert '7500' in ''.join(form.locator('.crew-tally').inner_text().split())
    form.locator('[data-testid=crew-save-report]').click()
    expect(form).to_be_hidden()
    reports=db.rpc(flow.lead,'crew_app_state',p_crew=flow.crew)['reports']
    r=next(x for x in reports if x['work_date']==qa.TODAY)
    assert len(r['items'])==4 and all(float(i['quantity'])==6 for i in r['items'])
    balance=db.rpc(flow.master,'v3_finance_state',p_crew=flow.crew)
    assert sum(int(x['amount_kopecks']) for x in balance['accruals'] if x['report_id']==r['id'] and x['user_id']==flow.master)==750000
    print('PASS 4 works via repeat and batch quantity, 7500 ₽; 6 UI operations in editor including object and save, excluding navigation; not human timing',flush=True)
    l.reload();flow.open_dashboard(l)
    for w,h in SIZES:
        for page,sections in [(p,('Главная','История','Прайс','Финансы','Объекты')),(l,('Главная','Мастера','Прайс','Финансы','Объекты'))]:
            page.set_viewport_size({'width':w,'height':h})
            for t in themes.THEMES:
                themes.choose(page,t)
                for v in sections:
                    qa.nav(page,v);width(page)
                print('PASS corporate', 'master' if page==p else 'lead',w,h,t,flush=True)
    for c in (flow.c,flow.mctx,flow.pctx,flow.outctx):c.close()
if __name__=='__main__':
    with themes.sync_playwright() as pw:
        with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as browser:
            if '--team-only' not in sys.argv:layouts(browser)
            if '--layouts-only' not in sys.argv:
                db=qa.DB()
                try:team(browser,db)
                finally:db.close()
