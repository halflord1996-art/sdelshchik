"""Real test Supabase only; new synthetic company in every run.
Use SDEL_V3_HOSTED_ALLOW=mfrlvfcizyzdasvlifde, SDEL_QA_LEADER_EMAIL,
SDEL_QA_LEADER_PASSWORD, SDEL_QA_SUPABASE_KEY (public client key), CHROMIUM_BIN.
Build test-v31 against approved test project before running. No production calls.
The deliberate lost response is injected after the actual test RPC commits.
"""
import importlib.util,os,re,json,secrets,sys
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('acceptance',Path(__file__).with_name('v3-acceptance.py'))
qa=importlib.util.module_from_spec(spec);spec.loader.exec_module(qa)
expect.set_options(timeout=60000)

def run():
 assert os.environ.get('SDEL_V3_HOSTED_ALLOW')=='mfrlvfcizyzdasvlifde'
 assert not os.environ.get('SDEL_V3_QA_REUSE_COMPANY'), 'Never reuse existing company in this test'
 assert 'test-v31' in (qa.DIST/'index.html').read_text(), 'Use a 3.1 build'
 db=qa.HostedAPI();phrase=secrets.token_urlsafe(24)
 try:
  with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as b:
   # The relay is serial and slow; suppress only the optional dashboard polls,
   # not network/auth APIs; explicit refresh and reload are real requests.
   original_context=qa.context
   def context_no_poll(browser,api,desktop=False):
    c,page=original_context(browser,api,desktop)
    c.add_init_script('''(() => {const t=window.setInterval.bind(window);window.setInterval=(f,ms,...a)=>ms===10000?0:t(f,ms,...a);})()''')
    return c,page
   qa.context=context_no_poll
   f=qa.BrowserScenario(None,qa.Suite(),b,db)
   f.open_lead();print('PASS H01 real test login and new company, dashboard reopened',flush=True)
   m=f.m;invite=f.issue_invite('Влад Browser QA');print('Invitation copied from UI; opening master form',flush=True)
   f.master=f.use_invite(m,invite);assert f.master
   print('PASS H02 real invitation, independent browser master session',flush=True)
   extra=[]
   for name in ('Денис Browser QA','Тимур Browser QA','Дима Browser QA'):
    cx,px=qa.context(b,db);extra.append((cx,px,name));f.use_invite(px,f.issue_invite(name))
   ids=[r['id'] for r in db.rpc(f.lead,'crew_app_state',p_crew=f.crew)['members'] if r['role']=='master']
   assert len(ids)==4 and f.master in ids
   print('PASS four independent authenticated master profiles',flush=True)
   obj=db.rpc(f.lead,'v3_create_object',p_crew=f.crew,p_name='Клевер 3.1 QA')
   db.rpc(f.lead,'v3_catalog_upsert',p_crew=f.crew,p_kind='Дверь',p_unit='шт.',p_rate_kopecks=80000)
   def snapshot():return db.rpc(f.lead,'v3_dashboard_state',p_crew=f.crew)
   assert not snapshot()['state']['reports']
   m.reload();f.open_dashboard(m)
   def open_draft(first=False):
    qa.nav(m,'Главная');qa.btn(m,'Добавить работы',f.dashboard(m)).click()
    m.get_by_label('Пароль локальных черновиков',exact=True).fill(phrase)
    if first:
     m.get_by_label('Повтори пароль локальных черновиков',exact=True).fill(phrase)
     qa.btn(m,'Создать защищённое хранилище').click()
    else:qa.btn(m,'Открыть черновики').click()
    form=m.get_by_test_id('crew-report-form');expect(form).to_be_visible(timeout=60000)
    return form
   form=open_draft(True);form.get_by_label('Объект',exact=True).select_option(obj)
   form.get_by_role('combobox',name='Выбрать работу из прайса, работа 1').select_option('0')
   form.get_by_role('spinbutton',name='Количество, работа 1').fill('12')
   form.get_by_label('Комментарий (необязательно)').fill('QA synthetic ciphertext marker 831')
   for _,_,name in extra:form.get_by_label(name,exact=True).check()
   expect(form.locator('.crew-tally')).to_contain_text(re.compile(r'2\s*400'))
   f.mctx.set_offline(True)
   expect(m.get_by_test_id('crew-sync-status')).to_contain_text('Нет интернета')
   expect(form.get_by_test_id('crew-save-report')).to_have_text('Сохранить локальный черновик')
   form.get_by_test_id('crew-save-report').click();expect(m.locator('.crew-notice')).to_contain_text('Серверное начисление не создано')
   raw=m.evaluate('JSON.stringify(localStorage)');assert 'QA synthetic ciphertext marker 831' not in raw and phrase not in raw
   assert not snapshot()['state']['reports']
   f.mctx.set_offline(False);m.wait_for_timeout(1200);assert not snapshot()['state']['reports']
   print('PASS H03 12×800=9600/4=2400 draft, actual DB empty offline and after reconnect; encrypted local draft',flush=True)
   lost=[]
   def drop(r):
    if r.request.method!='POST' or lost:return r.fallback()
    body=r.request.post_data_json;assert body['p_items'][0]['quantity']==12 and set(body['p_participants'])==set(ids)-{f.master} and body['p_items'][0]['expected_rate_kopecks']==80000
    report=db.rpc(f.master,'v3_save_report',**body);lost.append((report,body['p_key']));r.abort('failed')
   f.mctx.route('**/rest/v1/rpc/v3_save_report',drop);form.get_by_test_id('crew-save-report').click()
   expect(form.get_by_test_id('crew-save-report')).to_have_text('Повторить отправку');assert len(lost)==1
   after=snapshot();assert len(after['state']['reports'])==1 and after['state']['reports'][0]['id']==lost[0][0]
   assert sorted(x['amount_kopecks'] for x in after['finance']['accruals'] if x['report_id']==lost[0][0])==[240000]*4
   print('PASS H04 actual commit then deliberately lost response; four accruals 2400 per person',flush=True)
   url=m.url;m.close();m=f.mctx.new_page();m.goto(url);f.open_dashboard(m);form=open_draft()
   expect(form.get_by_role('spinbutton',name='Количество, работа 1')).to_have_value('12')
   expect(form.get_by_role('spinbutton',name='Количество, работа 1')).to_be_disabled()
   expect(form.get_by_test_id('crew-save-report')).to_have_text('Повторить отправку')
   form.get_by_test_id('crew-save-report').click();expect(form).to_be_hidden(timeout=60000)
   after=snapshot();assert len(after['state']['reports'])==1 and after['state']['reports'][0]['id']==lost[0][0]
   assert sorted(x['amount_kopecks'] for x in after['finance']['accruals'] if x['report_id']==lost[0][0])==[240000]*4
   assert [x['earned_kopecks'] for x in after['finance']['members'] if x['user_id']==f.master]==[240000]
   assert [x['balance_kopecks'] for x in after['finance']['members'] if x['user_id']==f.master]==[240000]
   for who in ids:
    personal=db.rpc(who,'v3_finance_state',p_crew=f.crew)
    assert len(personal['members'])==1 and personal['members'][0]['user_id']==who and personal['members'][0]['earned_kopecks']==240000
    if who!=f.master: db.rpc(who,'crew_review_report',p_report=lost[0][0],p_version=1)
   after=snapshot();assert len(after['state']['reports'])==1 and after['state']['reports'][0]['items'][0]['quantity']==12
   assert len(after['finance']['accruals'])==4 and all(x['status']=='confirmed' and x['amount_kopecks']==240000 for x in after['finance']['accruals'])
   assert sum(x['earned_kopecks'] for x in after['finance']['members'] if x['user_id'] in ids)==960000
   print('PASS all four personal finance views, confirmed shares 2400 each, actual physical quantity 12, total 9600',flush=True)
   qa.nav(m,'Главная');expect(f.dashboard(m).locator('.crew-today')).to_contain_text(re.compile(r'2\s*400'))
   print('PASS H05 closed/reopened encrypted retry; exact one physical report, 2400 earned and balance, master UI 2400',flush=True)
   # Compare an actual downloaded export with the same server's fresh dashboard snapshot.
   qa.nav(f.l,'Объекты')
   with f.l.expect_download(timeout=60000) as downloaded:qa.btn(f.l,'Экспорт компании JSON',f.dashboard(f.l)).click()
   payload=json.loads(Path(downloaded.value.path()).read_text())
   authoritative=snapshot();assert payload['synchronizedAt']
   assert [(x['id'],x['object_id'],x['version'],x['items'][0]['quantity']) for x in payload['reports']]==[(x['id'],x['object_id'],x['version'],x['items'][0]['quantity']) for x in authoritative['state']['reports']]
   assert payload['accruals']==authoritative['finance']['accruals'] and payload['payments']==authoritative['finance']['payments']
   print('PASS H06 downloaded company JSON matches live Supabase quantity, version, accruals and payments',flush=True)
   for c in [f.c,f.mctx,f.pctx,f.outctx]+[x[0] for x in extra]:c.close()
 finally:db.http.close()

if __name__=='__main__':
 try:run()
 except Exception as e:
  # Browser call logs can contain a bearer invite; never print them.
  print('BLOCKED/FAIL',type(e).__name__,qa.Suite().clean(str(e)).splitlines()[0][:220],flush=True)
  import traceback
  for frame in traceback.extract_tb(e.__traceback__):
   if 'browser-suite' in frame.filename:print('At',Path(frame.filename).name,frame.lineno,frame.name,flush=True)
  sys.exit(1)
