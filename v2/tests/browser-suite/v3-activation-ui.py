"""Local Chromium + actual PGlite RPC. Existing V2 company activation via UI.
No external network: every request intercepted by BrowserAPI.
"""
import importlib.util, os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
spec=importlib.util.spec_from_file_location('qa',Path(__file__).with_name('v3-acceptance.py'))
qa=importlib.util.module_from_spec(spec);spec.loader.exec_module(qa)
db=qa.DB()
try:
    api=qa.BrowserAPI(db)
    lead=api.ensure_user('qa-activation@example.invalid','Артём QA')
    master=api.ensure_user()
    rpc=db.rpc
    crew=rpc(lead,'create_crew',p_name='QA прежняя бригада')
    obj=rpc(lead,'create_work_object',p_crew=crew,p_name='QA старый объект')
    code=rpc(lead,'rotate_crew_device_code',p_crew=crew,p_role='master')
    assert rpc(master,'join_crew_device_code',p_code=code,p_name='Мастер QA')['status']=='joined'
    rid=rpc(master,'crew_save_report',p_crew=crew,p_object=obj,p_day=qa.DAY,p_items=[{'kind':'Двери QA','unit':'шт','quantity':4,'rate_kopecks':87500}],p_participants=[],p_note='QA история',p_key=qa.uid())
    rpc(master,'crew_update_report',p_report=rid,p_version=1,p_items=[{'kind':'Двери QA','unit':'шт','quantity':5,'rate_kopecks':87500}],p_note='QA исправлено',p_day=qa.DAY)
    rpc(lead,'crew_set_plan',p_object=obj,p_kind='Двери QA',p_qty=10,p_unit='шт')
    before=rpc(master,'crew_app_state',p_crew=crew)
    assert not rpc(lead,'v3_company_state',p_crew=crew)['enabled']
    with sync_playwright() as pw:
        with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/workspace/scratch/1110261485f3/.sdel-qa-tools/chromium'),args=['--no-sandbox']) as browser:
            c,p=qa.context(browser,api,True)
            p.on('dialog',lambda d:d.accept())
            p.goto(qa.BASE+'/team.html?open=lead')
            p.locator('#email').fill('qa-activation@example.invalid')
            p.locator('#password').fill('fixture-only-password')
            p.locator('#auth-form button[value=signin]').click()
            panel=p.locator('#dashboard-panel')
            expect(panel.or_(p.locator('#open-dashboard')).filter(visible=True).first).to_be_visible(timeout=45000)
            if not panel.is_visible():
                p.locator('#my-crews').select_option(crew)
                p.locator('#open-dashboard').click()
            activate=p.get_by_role('button',name='Включить общий учёт 3.0',exact=True)
            expect(activate).to_be_visible()
            activate.click()
            expect(activate).not_to_be_visible()
            expect(panel).to_contain_text('QA прежняя бригада')
            assert rpc(lead,'v3_company_state',p_crew=crew)['enabled']
            p.reload();expect(panel).to_be_visible(timeout=45000);expect(activate).not_to_be_visible()
            assert rpc(lead,'v3_finance_state',p_crew=crew)['accruals']==[]
            after=rpc(master,'crew_app_state',p_crew=crew)
            for key in ['members','objects','plans','reports']:
                assert before[key]==after[key],key
            assert len(after['reports'])==1
            assert after['reports'][0]['my_amount_kopecks']==437500
            c.close()
    print('PASS: pre-existing V2 company activation via leader UI + reload; members, objects, plan, rate, report/history unchanged; 0 retroactive company accruals')
finally:
    db.close()
