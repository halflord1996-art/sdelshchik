"""Chromium with local intercepted V3 fixtures, no hosted accounts or backend.
Real WebCrypto encryption/localStorage, browser context offline flag and UI clicks."""
from pathlib import Path
import os
p=Path(__file__).with_name('v3-dashboard-ui.py')
ns={'__file__':str(p)}
exec(p.read_text().split('with sync_playwright() as pw:')[0],ns)
ns['FIXTURE']=ns['FIXTURE'].replace('v3:true});','v3:true,offlineV31:true});').replace("name:'Тестовая компания',object:","name:'Тестовая компания',expiresAt:Math.floor(Date.now()/1000)+3600,object:")
exec("""with sync_playwright() as pw:
 with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as browser:
  c,p=setup(browser,'master',width=360,extended=True);contains(p,'Мой заработок');start(p)
  phrase='QA secure phrase 2026';p.get_by_label('Пароль локальных черновиков',exact=True).fill(phrase);p.get_by_label('Повтори пароль локальных черновиков',exact=True).fill(phrase);p.get_by_role('button',name='Создать защищённое хранилище').click()
  form=p.get_by_test_id('crew-report-form');expect(form).to_be_visible(timeout=20000)
  p.get_by_role('button',name='Дверь · шт.',exact=True).click();form.get_by_label('Количество, работа 1',exact=True).fill('6')
  form.get_by_label('Комментарий (необязательно)').fill('Private QA memo 831')
  c.set_offline(True);expect(p.get_by_test_id('crew-sync-status')).to_contain_text('Нет интернета')
  expect(form.get_by_test_id('crew-save-report')).to_have_text('Сохранить локальный черновик')
  form.get_by_test_id('crew-save-report').click();expect(p.locator('.crew-notice')).to_contain_text('Серверное начисление не создано')
  assert rpc_calls(p,'v3_save_report')==[]
  raw=p.evaluate('JSON.stringify(localStorage)');assert 'Private QA memo 831' not in raw and phrase not in raw
  print('PASS 1 offline local save, no backend send; ciphertext only',flush=True)
  c.set_offline(False);p.wait_for_timeout(500);assert rpc_calls(p,'v3_save_report')==[]
  p.close();p=c.new_page();p.goto(ORIGIN+'/dashboard.html?role=master&extended=1');contains(p,'Мой заработок');start(p)
  p.get_by_label('Пароль локальных черновиков',exact=True).fill('wrong passphrase 2026');p.get_by_role('button',name='Открыть черновики').click();expect(p.get_by_role('dialog')).to_contain_text('Не удалось открыть')
  p.get_by_label('Пароль локальных черновиков',exact=True).fill(phrase);p.get_by_role('button',name='Открыть черновики').click();expect(p.get_by_label('Количество, работа 1',exact=True)).to_have_value('6');expect(p.get_by_label('Комментарий (необязательно)')).to_have_value('Private QA memo 831')
  assert rpc_calls(p,'v3_save_report')==[]
  print('PASS 2 reconnect never sends; close/reopen + wrong/right passphrase restore same draft',flush=True)
  p.get_by_test_id('crew-save-report').click();expect(p.get_by_test_id('crew-report-form')).to_be_hidden(timeout=20000);result=rpc_calls(p,'v3_save_report');assert len(result)==1 and result[0]['args']['p_items'][0]['quantity']==6
  print('PASS 3 manual send exact draft only once',flush=True)
  p.evaluate('dashboard.leave()');expect(p.locator('.crew-content')).to_be_empty();assert 'Private QA memo 831' not in p.locator('body').inner_text()
  p.goto(ORIGIN+'/dashboard.html?role=lead&extended=1');contains(p,'Управление компанией');assert 'Private QA memo 831' not in p.locator('body').inner_text()
  print('PASS 4 explicit dashboard leave and another role reveal no former draft',flush=True);c.close()
""",ns)
