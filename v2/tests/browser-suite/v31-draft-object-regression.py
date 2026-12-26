"""QA3.1 fixture regression. No Supabase traffic or physical device assertions."""
from pathlib import Path
import os, re
p=Path(__file__).with_name('v3-dashboard-ui.py')
ns={'__file__':str(p)}
exec(p.read_text().split('with sync_playwright() as pw:')[0],ns)
ns['FIXTURE']=ns['FIXTURE'].replace('v3:true});','v3:true,offlineV31:true});').replace("name:'Тестовая компания',object:","name:'Тестовая компания',expiresAt:Math.floor(Date.now()/1000)+3600,object:")
ns['FIXTURE']=ns['FIXTURE'].replace("let objects=[","let aliases=[{id:'old',target_id:'o1'}];let objects=[{id:'temp',name:'Временный',archived_at:null},{id:'merged',name:'До объединения',archived_at:null},").replace("merged_objects:[{id:'old',target_id:'o1'}]","merged_objects:aliases")
ns['FIXTURE']=ns['FIXTURE'].replace('let recovery=false,','let raceMerge=null;let recovery=false,')
ns['FIXTURE']=ns['FIXTURE'].replace("if(!r){let people", """if(!r&&raceMerge){objects.find(o=>o.id===args.p_object).archived_at='2026-12-26';aliases.push({id:args.p_object,target_id:raceMerge});raceMerge=null;} if(!r&&objects.find(o=>o.id===args.p_object)?.archived_at)throw Object.assign(Error('permission denied'),{code:'42501'});
   if(!r){let people""")
ns['FIXTURE']=ns['FIXTURE'].replace("fixture:{setRate:", """fixture:{raceMerge:target=>raceMerge=target,archive:id=>{objects.find(o=>o.id===id).archived_at='2026-12-26'},merge:(id,target)=>{objects.find(o=>o.id===id).archived_at='2026-12-26';aliases.push({id,target_id:target});},setRate:""")
exec("""with sync_playwright() as pw:
 with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as browser:
  c,p=setup(browser,'master',width=390,extended=True);contains(p,'Мой заработок');start(p)
  phrase='QA secure phrase 2026';p.get_by_label('Пароль локальных черновиков',exact=True).fill(phrase);p.get_by_label('Повтори пароль локальных черновиков',exact=True).fill(phrase);p.get_by_role('button',name='Создать защищённое хранилище').click()
  form=p.get_by_test_id('crew-report-form');expect(form).to_be_visible(timeout=20000)
  form.get_by_label('Объект',exact=True).select_option('temp')
  p.get_by_role('button',name='Дверь · шт.',exact=True).click();form.get_by_label('Количество, работа 1',exact=True).fill('8');form.get_by_label('Комментарий (необязательно)').fill('archive memo')
  c.set_offline(True);form.get_by_test_id('crew-save-report').click();expect(p.locator('.crew-notice')).to_contain_text('Серверное начисление не создано')
  p.evaluate("fixture.archive('temp')");c.set_offline(False)
  # Reconfirm latest snapshot after going back. The previous buggy UI silently selected another active object.
  p.get_by_role('button',name='Назад, сохранить черновик').click();p.wait_for_timeout(500)
  p.get_by_role('button',name='Продолжить черновик').click();expect(form.get_by_label('Объект',exact=True)).to_have_value('temp')
  expect(form.get_by_label('Количество, работа 1',exact=True)).to_have_value('8');expect(form.get_by_label('Комментарий (необязательно)')).to_have_value('archive memo')
  expect(form).to_contain_text('архивирован')
  form.get_by_test_id('crew-save-report').click();expect(p.locator('.crew-notice')).to_contain_text('архивирован');assert rpc_calls(p,'v3_save_report')==[]
  print('PASS 1 archive after offline draft and reopen: original object and all values retained, no RPC',flush=True)
  p.get_by_role('button',name='Все локальные черновики').click();contains(p,'Временный')
  p.get_by_role('button',name='Новый черновик').click();form.get_by_label('Объект',exact=True).select_option('merged')
  p.get_by_role('button',name='Дверь · шт.',exact=True).click();form.get_by_label('Количество, работа 1',exact=True).fill('3')
  c.set_offline(True);form.get_by_test_id('crew-save-report').click();expect(p.locator('.crew-notice')).to_contain_text('Серверное начисление не создано')
  p.evaluate("fixture.merge('merged','o2')");c.set_offline(False);form.get_by_test_id('crew-save-report').click()
  expect(form).to_contain_text('объединён с «Панорама»');expect(form.get_by_label('Объект',exact=True)).to_have_value('merged');assert rpc_calls(p,'v3_save_report')==[]
  p.get_by_role('button',name='Выбрать «Панорама»').click();expect(form.get_by_label('Объект',exact=True)).to_have_value('o2')
  expect(form.get_by_label('Количество, работа 1',exact=True)).to_have_value('3')
  form.get_by_test_id('crew-save-report').click();contains(p,'Версия 1');assert rpc_calls(p,'v3_save_report')[-1]['args']['p_object']=='o2'
  print('PASS 2 merge while form open: explanatory notice, explicit successor, exact quantity and no reopen',flush=True)
  nav(p,'Главная');p.get_by_role('button',name=re.compile('Локальные черновики')).click();contains(p,'Временный')
  assert p.get_by_role('button',name='Открыть черновик').count()==1
  p.get_by_role('button',name='Новый черновик').click();form.get_by_label('Объект',exact=True).select_option('o1')
  p.get_by_role('button',name='Дверь · шт.',exact=True).click();form.get_by_label('Количество, работа 1',exact=True).fill('4')
  p.get_by_role('button',name='Все локальные черновики').click();assert p.get_by_role('button',name='Открыть черновик').count()==2
  p.close();p=c.new_page();p.goto(ORIGIN+'/dashboard.html?role=master&extended=1');contains(p,'Мой заработок');form=p.get_by_test_id('crew-report-form')
  p.get_by_role('button',name='Локальные черновики',exact=True).click();p.get_by_label('Пароль локальных черновиков',exact=True).fill(phrase);p.get_by_role('button',name='Открыть черновики',exact=True).click()
  expect(p.get_by_role('button',name='Открыть черновик')).to_have_count(2);contains(p,'Временный');contains(p,'Клевер')
  assert 'archive memo' not in p.evaluate('JSON.stringify(localStorage)')
  # The fixture reload resets backend state; this test is for encrypted local list survival and independent UUIDs.
  p.locator('.crew-card').filter(has_text='Клевер').get_by_role('button',name='Открыть черновик').click();expect(form.get_by_label('Количество, работа 1',exact=True)).to_have_value('4')
  form.get_by_test_id('crew-save-report').click();contains(p,'Версия 1');first=rpc_calls(p,'v3_save_report')[-1]['args']['p_key']
  nav(p,'Главная');p.get_by_role('button',name=re.compile('Локальные черновики')).click();expect(p.get_by_role('button',name='Открыть черновик')).to_have_count(1)
  p.locator('.crew-card').filter(has_text='Временный').get_by_role('button',name='Открыть черновик').click();expect(form.get_by_label('Количество, работа 1',exact=True)).to_have_value('8')
  form.get_by_test_id('crew-save-report').click();contains(p,'Версия 1');second=rpc_calls(p,'v3_save_report')[-1]['args']['p_key'];assert first!=second
  print('PASS 3 independent encrypted drafts survive close/reopen; separate operation keys and manual submissions',flush=True)
  nav(p,'Главная');start(p);p.get_by_role('button',name='Дверь · шт.',exact=True).click();p.get_by_role('button',name='Все локальные черновики').click()
  p.once('dialog',lambda d:d.accept());p.get_by_role('button',name='Удалить черновик').click();expect(p.get_by_role('button',name='Открыть черновик')).to_have_count(0)
  print('PASS 4 delete removes only chosen unsent draft',flush=True)
  nav(p,'Главная');start(p);form.get_by_label('Объект',exact=True).select_option('merged');p.get_by_role('button',name='Дверь · шт.',exact=True).click();form.get_by_label('Количество, работа 1',exact=True).fill('2')
  p.evaluate("fixture.raceMerge('o2')");form.get_by_test_id('crew-save-report').click();expect(form).to_contain_text('объединён с «Панорама»')
  failed=rpc_calls(p,'v3_save_report')[-1]['args'];assert failed['p_object']=='merged'
  p.get_by_role('button',name='Выбрать «Панорама»').click();form.get_by_test_id('crew-save-report').click();contains(p,'Версия 1');sent=rpc_calls(p,'v3_save_report')[-1]['args'];assert sent['p_key']==failed['p_key'] and sent['p_object']=='o2'
  print('PASS 5 merge raced with RPC, definite server rejection explained; same operation key after explicit choice',flush=True)
  c.close()
""",ns)
