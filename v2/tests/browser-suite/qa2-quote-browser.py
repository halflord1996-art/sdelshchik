"""Test the real bundled UI with a real local migrated PGlite backend.
Two separated browser actors, not a real hosted company."""
import importlib.util,os,re,json
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('acceptance',Path(__file__).with_name('v3-acceptance.py'))
qa=importlib.util.module_from_spec(spec);spec.loader.exec_module(qa)
expect.set_options(timeout=30000)
def run():
 hosted=os.environ.get("SDEL_V3_HOSTED_ALLOW") is not None
 db=qa.HostedAPI() if hosted else qa.DB()
 try:
  with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as b:
   f=qa.BrowserScenario(None if hosted else db,qa.Suite(),b,db if hosted else None);f.open_lead();m=f.m;f.master=f.use_invite(m,f.issue_invite('Влад Browser QA'))
   obj=db.rpc(f.lead,'v3_create_object',p_crew=f.crew,p_name='Клевер QA')
   def rate(v):db.rpc(f.lead,'v3_catalog_upsert',p_crew=f.crew,p_kind='Дверь',p_unit='шт.',p_rate_kopecks=v)
   def data():return db.rpc(f.lead,'v3_dashboard_state',p_crew=f.crew)
   rate(80000);m.reload();f.open_dashboard(m)
   def editor(q):
    qa.nav(m,'Главная');qa.btn(m,'Добавить работы',f.dashboard(m)).click()
    form=m.get_by_test_id('crew-report-form');form.get_by_label('Объект',exact=True).select_option(obj)
    form.get_by_role('combobox',name='Выбрать работу из прайса, работа 1').select_option('0')
    form.get_by_role('spinbutton',name='Количество, работа 1').fill(str(q));return form
   form=editor(5);expect(form.locator('.crew-tally')).to_contain_text(re.compile(r'4\s*000'))
   rate(100000);form.get_by_test_id('crew-save-report').click();review=m.get_by_test_id('crew-quote-review')
   expect(review).to_be_visible();expect(review).to_contain_text(re.compile(r'4\s*000.*5\s*000'));assert not data()['state']['reports']
   if os.environ.get('SDEL_QA_EVIDENCE_DIR'):
    evidence=Path(os.environ['SDEL_QA_EVIDENCE_DIR']);evidence.mkdir(parents=True,exist_ok=True);review.screenshot(path=evidence/'quote-review.png')
   expect(form.get_by_role('spinbutton',name='Количество, работа 1')).to_have_value('5')
   # Reload before explicitly accepting: comparison and draft remain.
   m.reload();f.open_dashboard(m);qa.btn(m,'Продолжить черновик',f.dashboard(m)).click();expect(review).to_be_visible()
   qa.btn(m,'Принять новые расценки',review).click();expect(form.locator('.crew-tally')).to_contain_text(re.compile(r'5\s*000'))
   form.get_by_test_id('crew-save-report').click();expect(form).to_be_hidden()
   assert len(data()['state']['reports'])==1 and data()['finance']['accruals'][0]['amount_kopecks']==500000
   print('PASS price rise: 4000→5000, no pre-consent record; draft and comparison survive reload, explicit acceptance saves 5000',flush=True)
   form=editor(4);expect(form.locator('.crew-tally')).to_contain_text(re.compile(r'4\s*000'))
   lost=[]
   def drop(r):
    if r.request.method!='POST' or lost:return r.fallback()
    body=r.request.post_data_json;assert body['p_items'][0]['expected_rate_kopecks']==100000
    report=db.rpc(f.master,'v3_save_report',**body);lost.append(report);r.abort('failed')
   f.mctx.route('**/rest/v1/rpc/v3_save_report',drop);form.get_by_test_id('crew-save-report').click()
   expect(form.get_by_test_id('crew-save-report')).to_have_text('Повторить отправку')
   rate(80000);m.reload();f.open_dashboard(m);qa.btn(m,'Продолжить черновик',f.dashboard(m)).click()
   expect(form.locator('.crew-tally')).to_contain_text(re.compile(r'4\s*000'))
   form.get_by_test_id('crew-save-report').click();expect(form).to_be_hidden()
   snapshot=data();assert len(snapshot['state']['reports'])==2
   assert [x['amount_kopecks'] for x in snapshot['finance']['accruals'] if x['report_id']==lost[0]]==[400000]
   print('PASS commit, lost response, rate fall, reload/retry preserves single report at 4000',flush=True)
   for c in [f.c,f.mctx,f.pctx,f.outctx]:c.close()
 finally:
  if hosted:db.http.close()
  else:db.close()
if __name__=='__main__':run()
