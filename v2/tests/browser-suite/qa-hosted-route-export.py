"""Actual hosted QA Supabase, isolated new synthetic company; no production.
Uses the same explicitly allowed fixture leader and real HTTP relay as v3-acceptance."""
import importlib.util,json,os,re,uuid
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('acceptance',Path(__file__).with_name('v3-acceptance.py'))
qa=importlib.util.module_from_spec(spec);spec.loader.exec_module(qa)
expect.set_options(timeout=60000)
api=qa.HostedAPI()
try:
 with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as b:
  f=qa.BrowserScenario(None,qa.Suite(),b,api);f.open_lead()
  lead=f.l;m=f.m
  f.master=f.use_invite(m,f.issue_invite('Влад Browser QA'))
  obj=api.rpc(f.lead,'v3_create_object',p_crew=f.crew,p_name='ЖК Клевер QA свежесть')
  api.rpc(f.lead,'v3_catalog_upsert',p_crew=f.crew,p_kind='Дверь',p_unit='шт.',p_rate_kopecks=100000,p_active=True)
  def save(q):return api.rpc(f.master,'v3_save_report',p_crew=f.crew,p_object=obj,p_day=qa.TODAY,p_items=[dict(kind='Дверь',unit='шт.',quantity=q,expected_rate_kopecks=100000)],p_participants=[],p_note='Synthetic QA',p_key=str(uuid.uuid4()))
  rid=save(5)
  m.goto(qa.BASE+'/team.html?open=records');expect(f.dashboard(m)).to_contain_text('Корпоративный журнал');expect(f.dashboard(m)).to_contain_text('Дверь — 5')
  assert m.locator('#history-panel').is_hidden()
  m.reload();expect(f.dashboard(m)).to_contain_text('Дверь — 5')
  print('PASS hosted direct crew history/reload',flush=True)
  qa.nav(lead,'Финансы');expect(f.dashboard(lead)).to_contain_text(re.compile(r'5\s*000'))
  api.rpc(f.master,'crew_update_report',p_report=rid,p_version=1,p_items=[dict(kind='Дверь',unit='шт.',quantity=7)],p_note='Synthetic QA',p_day=qa.TODAY)
  save(3)
  with lead.expect_download() as d:qa.btn(lead,'Экспорт компании JSON',f.dashboard(lead)).click()
  raw=json.loads(Path(d.value.path()).read_text());r=next(x for x in raw['reports'] if x['id']==rid)
  assert r['version']==2 and r['items'][0]['quantity']==7 and len(raw['reports'])==2
  assert sum(x['amount_kopecks'] for x in raw['accruals'])==1000000 and raw.get('synchronizedAt')
  print('PASS hosted export 7 doors v2=7000 rubles plus 3 new doors, one fresh export without manual refresh',flush=True)
  qa.nav(m,'Главная');box=f.dashboard(m)
  qa.btn(m,'Настроить восстановление',box).click();qa.btn(m,'Создать код восстановления',box).click()
  field=box.get_by_label('Ссылка восстановления');expect(field).to_be_visible();link=field.input_value()
  qa.btn(m,'Я сохранил ссылку',box).click()
  c,new=qa.context(b,api);new.goto(qa.BASE+'/team.html?open=join&access=recover')
  new.locator('#v3-token').fill(link);new.get_by_role('button',name='Восстановить доступ',exact=True).click()
  newbox=f.dashboard(new);expect(newbox.get_by_role('heading',name='Восстановление доступа',exact=True)).to_be_visible()
  expect(newbox.get_by_role('button',name='Создать код восстановления',exact=True)).to_be_visible()
  qa.nav(new,'Финансы');expect(newbox).to_contain_text(re.compile(r'10\s*000'))
  qa.denied(lambda:api.rpc(f.master,'v3_finance_state',p_crew=f.crew))
  print('PASS hosted recovery opens replacement link setup, 10000 rubles preserved, old access denied',flush=True)
  for c in [f.c,f.mctx,f.pctx,f.outctx,c]:c.close()
finally:api.http.close()
