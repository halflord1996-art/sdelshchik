"""Five independent encrypted corporate drafts in Chromium with local synthetic backend."""
from pathlib import Path
import os,re
p=Path(__file__).with_name('v3-dashboard-ui.py')
ns={'__file__':str(p)}
exec(p.read_text().split('with sync_playwright() as pw:')[0],ns)
ns['FIXTURE']=ns['FIXTURE'].replace('v3:true});','v3:true,offlineV31:true});').replace("name:'Тестовая компания',object:","name:'Тестовая компания',expiresAt:Math.floor(Date.now()/1000)+3600,object:")
exec("""
with sync_playwright() as pw:
 with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as browser:
  c,p=setup(browser,'master',width=390,extended=True);contains(p,'Мой заработок');start(p)
  phrase='five QA synthetic secure phrase'
  p.get_by_label('Пароль локальных черновиков',exact=True).fill(phrase);p.get_by_label('Повтори пароль локальных черновиков',exact=True).fill(phrase);p.get_by_role('button',name='Создать защищённое хранилище').click()
  form=p.get_by_test_id('crew-report-form');expect(form).to_be_visible(timeout=20000)
  data=[('o1','Дверь · шт.','2026-12-01',2,[],1600),('o2','Планка · м','2026-12-02',4,['Денис'],600),('o1','Дверь · шт.','2026-12-03',6,['Денис','Тимур'],1600),('o2','Планка · м','2026-12-04',8,['Денис','Тимур','Дима'],600),('o1','Дверь · шт.','2026-12-05',5,[],4000)]
  # Different days, work kinds, objects, teams and notes.
  for i,(obj,kind,date,qty,people,amount) in enumerate(data):
   if i:p.get_by_role('button',name='Новый черновик').click()
   form.get_by_label('Объект',exact=True).select_option(obj);form.get_by_label('Дата работ',exact=True).fill(date)
   p.get_by_role('button',name=kind,exact=True).click();form.get_by_label('Количество, работа 1',exact=True).fill(str(qty))
   for person in people:form.get_by_label(person,exact=True).check()
   form.get_by_label('Комментарий (необязательно)').fill('QA five memo '+str(i))
   c.set_offline(True);form.get_by_test_id('crew-save-report').click();expect(p.locator('.crew-notice')).to_contain_text('Серверное начисление не создано')
   p.get_by_role('button',name='Все локальные черновики').click();expect(p.get_by_role('button',name='Открыть черновик')).to_have_count(i+1)
  assert rpc_calls(p,'v3_save_report')==[];assert 'QA five memo' not in p.evaluate('JSON.stringify(localStorage)')
  c.set_offline(False);p.wait_for_timeout(600);assert rpc_calls(p,'v3_save_report')==[]
  p.close();p=c.new_page();p.goto(ORIGIN+'/dashboard.html?role=master&extended=1');contains(p,'Мой заработок');form=p.get_by_test_id('crew-report-form')
  p.get_by_role('button',name='Локальные черновики',exact=True).click();p.get_by_label('Пароль локальных черновиков',exact=True).fill(phrase);p.get_by_role('button',name='Открыть черновики',exact=True).click()
  expect(p.get_by_role('button',name='Открыть черновик')).to_have_count(5)
  print('PASS 5 independent encrypted drafts after closing and reopening; no auto-send',flush=True)
  def card(i):return p.locator('.crew-card').filter(has_text=re.compile(r'0'+str(i+1)+r'\\.12\\.2026'))
  def openi(i):card(i).get_by_role('button',name='Открыть черновик').click()
  for i,(obj,kind,date,qty,people,amount) in enumerate(data):
   expect(card(i)).to_contain_text(re.compile(str(amount//1000)+r'\\s*'+str(amount%1000).zfill(3) if amount>=1000 else str(amount)))
   openi(i);expect(form.get_by_label('Объект',exact=True)).to_have_value(obj);expect(form.get_by_label('Дата работ',exact=True)).to_have_value(date);expect(form.get_by_label('Количество, работа 1',exact=True)).to_have_value(str(qty));expect(form.get_by_label('Комментарий (необязательно)')).to_have_value('QA five memo '+str(i))
   for name in ['Денис','Тимур','Дима']:assert form.get_by_label(name,exact=True).is_checked()==(name in people)
   if i==2:form.get_by_label('Количество, работа 1',exact=True).fill('9')
   p.get_by_role('button',name='Все локальные черновики').click()
  print('PASS 5 individual content and amounts; one edit without changing others',flush=True)
  p.once('dialog',lambda d:d.accept());card(1).get_by_role('button',name='Удалить черновик').click();expect(p.get_by_role('button',name='Открыть черновик')).to_have_count(4)
  keys=[]
  for i in [3,0,4,2]:
   openi(i);expect(form.get_by_label('Количество, работа 1',exact=True)).to_have_value(str(9 if i==2 else data[i][3]))
   form.get_by_test_id('crew-save-report').click();expect(form).to_be_hidden()
   r=rpc_calls(p,'v3_save_report')[-1]['args'];keys.append(r['p_key']);assert r['p_day']==data[i][2] and r['p_items'][0]['quantity']==(9 if i==2 else data[i][3])
   nav(p,'Главная');p.get_by_role('button',name=re.compile('Локальные черновики')).click();expect(p.get_by_role('button',name='Открыть черновик')).to_have_count(4-len(keys))
  assert len(keys)==len(set(keys))==4
  print('PASS selected delete, four manual out-of-order sends, distinct operation keys, no residual draft',flush=True)
  c.close()
""",ns)
