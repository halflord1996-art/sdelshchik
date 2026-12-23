"""Browser + real local PostgreSQL (PGlite): no external users, data or requests.
Simulate server commits before HTTP response, a closed page, and stale session."""
import importlib.util,json,os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('acceptance',Path(__file__).with_name('v3-acceptance.py'))
qa=importlib.util.module_from_spec(spec);spec.loader.exec_module(qa)
expect.set_options(timeout=60000)
def run():
    print('Starting PGlite',flush=True);db=qa.DB();print('PGlite ready',flush=True)
    try:
        with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as browser:
            print("Browser ready",flush=True)
            f=qa.BrowserScenario(db,qa.Suite(),browser)
            f.open_lead()
            print("Leader ready",flush=True)
            m=f.m
            f.master=f.use_invite(m,f.issue_invite('Влад Browser QA'))
            print("Master ready",flush=True)
            obj=db.rpc(f.lead,'v3_create_object',p_crew=f.crew,p_name='Объект устойчивость QA')
            db.rpc(f.lead,'v3_catalog_upsert',p_crew=f.crew,p_kind='Монтаж дверей',p_unit='шт.',p_rate_kopecks=80000)
            m.reload();f.open_dashboard(m)
            qa.btn(m,'Добавить работы',f.dashboard(m)).click()
            form=m.get_by_test_id('crew-report-form');form.get_by_label('Объект',exact=True).select_option(obj)
            form.get_by_role('combobox',name='Выбрать работу из прайса, работа 1').select_option('0')
            form.get_by_role('spinbutton',name='Количество, работа 1').fill('6')
            lost=[]
            def drop(route):
                if route.request.method!='POST' or lost:return route.fallback()
                body=route.request.post_data_json
                assert body['p_items'][0]['quantity']==6
                report_id=db.rpc(f.master,'v3_save_report',**body)
                lost.append((report_id,body['p_key']))
                route.abort('failed')
            f.mctx.route('**/rest/v1/rpc/v3_save_report',drop)
            form.get_by_test_id('crew-save-report').click()
            expect(form.get_by_test_id('crew-save-report')).to_have_text('Повторить отправку')
            expect(form.get_by_role('spinbutton',name='Количество, работа 1')).to_be_disabled()
            assert len(lost)==1
            print('PASS R01 server committed then response lost; exact draft locked and retry offered',flush=True)
            saved=m.url;m.close();m=f.mctx.new_page();m.goto(saved);f.open_dashboard(m)
            qa.btn(m,'Продолжить черновик',f.dashboard(m)).click()
            form=m.get_by_test_id('crew-report-form')
            expect(form.get_by_role('spinbutton',name='Количество, работа 1')).to_have_value('6')
            expect(form.get_by_role('spinbutton',name='Количество, работа 1')).to_be_disabled()
            form.get_by_test_id('crew-save-report').click()
            expect(form).to_be_hidden()
            reports=db.rpc(f.master,'crew_app_state',p_crew=f.crew)['reports']
            assert len(reports)==1 and reports[0]['id']==lost[0][0] and reports[0]['items'][0]['quantity']==6
            print('PASS R02 closed page/reopen and retry: one 6-unit report only',flush=True)
            qa.nav(m,'Главная');qa.btn(m,'Добавить работы',f.dashboard(m)).click()
            form=m.get_by_test_id('crew-report-form')
            form.get_by_role('combobox',name='Выбрать работу из прайса, работа 1').select_option('0')
            form.get_by_role('spinbutton',name='Количество, работа 1').fill('4')
            errors=[]
            def expire(route):
                if route.request.method!='POST' or errors:return route.fallback()
                errors.append(1)
                route.fulfill(status=401,headers={'access-control-allow-origin':qa.BASE,'access-control-allow-headers':'*','content-type':'application/json'},body=json.dumps({'code':'PGRST301','message':'JWT expired'}))
            f.mctx.route('**/rest/v1/rpc/v3_save_report',expire)
            form.get_by_test_id('crew-save-report').click()
            expect(form).to_be_hidden()
            reports=db.rpc(f.master,'crew_app_state',p_crew=f.crew)['reports']
            assert len(errors)==1 and len(reports)==2 and sum(x['items'][0]['quantity'] for x in reports)==10
            print('PASS R03 rejected expired JWT refreshed once; 4-unit report saved once',flush=True)
            for c in [f.c,f.mctx,f.pctx,f.outctx]:c.close()
    finally:db.close()
if __name__=='__main__':run()
