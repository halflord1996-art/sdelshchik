"""Real isolated hosted project; new synthetic company, independent browser master/lead.
Verifies archived/merged objects never redirect draft automatically and no false earnings.
"""
import importlib.util,os,re,secrets,json
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('acceptance',Path(__file__).with_name('v3-acceptance.py'))
qa=importlib.util.module_from_spec(spec);spec.loader.exec_module(qa)
expect.set_options(timeout=60000)
assert os.environ.get('SDEL_V3_HOSTED_ALLOW')=='mfrlvfcizyzdasvlifde' and not os.environ.get('SDEL_V3_QA_REUSE_COMPANY')
api=qa.HostedAPI()
try:
 with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as b:
  original_context=qa.context
  def context(browser,api,desktop=False):
   c,p=original_context(browser,api,desktop);c.add_init_script("const t=window.setInterval.bind(window);window.setInterval=(f,ms,...a)=>ms===10000?0:t(f,ms,...a)");return c,p
  qa.context=context
  f=qa.BrowserScenario(None,qa.Suite(),b,api);f.open_lead();m=f.m;f.master=f.use_invite(m,f.issue_invite('Влад Browser QA'))
  create=lambda name:api.rpc(f.lead,'v3_create_object',p_crew=f.crew,p_name=name)
  active=create('Клевер QA');temp=create('Временный QA');source=create('До объединения QA')
  api.rpc(f.lead,'v3_catalog_upsert',p_crew=f.crew,p_kind='Дверь',p_unit='шт.',p_rate_kopecks=12000,p_active=True)
  snap=lambda:api.rpc(f.lead,'v3_dashboard_state',p_crew=f.crew)
  m.reload();f.open_dashboard(m);qa.nav(m,'Главная');qa.btn(m,'Добавить работы',f.dashboard(m)).click()
  phrase=secrets.token_urlsafe(24);m.get_by_label('Пароль локальных черновиков',exact=True).fill(phrase);m.get_by_label('Повтори пароль локальных черновиков',exact=True).fill(phrase);qa.btn(m,'Создать защищённое хранилище').click()
  form=m.get_by_test_id('crew-report-form');expect(form).to_be_visible(timeout=60000)
  def entry(obj,q,note):
   form.get_by_label('Объект',exact=True).select_option(obj);form.get_by_role('combobox',name='Выбрать работу из прайса, работа 1').select_option('0');form.get_by_role('spinbutton',name='Количество, работа 1').fill(str(q));form.get_by_label('Комментарий (необязательно)').fill(note)
   f.mctx.set_offline(True);form.get_by_test_id('crew-save-report').click();expect(m.locator('.crew-notice')).to_contain_text('Серверное начисление не создано')
  entry(temp,8,'QA архив');api.rpc(f.lead,'set_object_archive',p_object=temp,p_archive=True);f.mctx.set_offline(False)
  qa.btn(m,'Назад, сохранить черновик').click();qa.btn(m,'Продолжить черновик').click();expect(form.get_by_label('Объект',exact=True)).to_have_value(temp);expect(form.get_by_role('spinbutton',name='Количество, работа 1')).to_have_value('8');expect(form.get_by_label('Комментарий (необязательно)')).to_have_value('QA архив')
  form.get_by_test_id('crew-save-report').click();expect(m.locator('.crew-notice')).to_contain_text('архивирован');assert not snap()['state']['reports']
  print('PASS actual archive: 8×120 remains draft, zero report/accrual on server',flush=True)
  qa.btn(m,'Все локальные черновики').click();qa.btn(m,'Новый черновик').click();entry(source,3,'QA объединение');api.rpc(f.lead,'v3_merge_objects',p_source=source,p_target=active);f.mctx.set_offline(False);form.get_by_test_id('crew-save-report').click()
  expect(form).to_contain_text('объединён с «Клевер QA»');expect(form.get_by_label('Объект',exact=True)).to_have_value(source);assert not snap()['state']['reports']
  qa.btn(m,'Выбрать «Клевер QA»').click();expect(form.get_by_label('Объект',exact=True)).to_have_value(active);expect(form.get_by_role('spinbutton',name='Количество, работа 1')).to_have_value('3');form.get_by_test_id('crew-save-report').click();expect(form).to_be_hidden(timeout=60000)
  result=snap();assert len(result['state']['reports'])==1 and result['state']['reports'][0]['object_id']==active and result['state']['reports'][0]['items'][0]['quantity']==3;assert sum(x['amount_kopecks'] for x in result['finance']['accruals'])==36000
  print('PASS actual merge: explicit old/new object selection, one report, 360 rubles only',flush=True)
  qa.nav(m,'Главная');qa.btn(m,'Локальные черновики (1)').click();expect(m.get_by_role('button',name='Открыть черновик')).to_have_count(1);expect(m.get_by_text('Временный QA',exact=False).first).to_be_visible();print('PASS independent archived draft still exists after sending merged draft',flush=True)
  for c in [f.c,f.mctx,f.pctx,f.outctx]:c.close()
finally:api.http.close()
