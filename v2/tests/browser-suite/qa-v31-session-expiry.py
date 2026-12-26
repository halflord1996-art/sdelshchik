"""Simulated short expiry on actual Chromium clock; no clock override, no hosted Auth."""
from pathlib import Path
import os
p=Path(__file__).with_name('v3-dashboard-ui.py')
ns={'__file__':str(p)}
exec(p.read_text().split('with sync_playwright() as pw:')[0],ns)
ns['FIXTURE']=ns['FIXTURE'].replace('v3:true});','v3:true,offlineV31:true,pollMs:500});').replace("name:'Тестовая компания',object:","name:'Тестовая компания',expiresAt:Math.floor(Date.now()/1000)+5,object:")
exec("""
with sync_playwright() as pw:
 with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as browser:
  c,p=setup(browser,'master',width=360,extended=True)
  contains(p,'Мой заработок')
  c.set_offline(True)
  expect(p.get_by_test_id('crew-sync-status')).to_contain_text('Нет интернета')
  expect(p.get_by_test_id('crew-sync-status')).to_contain_text('Вход истёк',timeout=12000)
  expect(p.locator('.crew-content')).not_to_contain_text('Мой заработок')
  expect(p.locator('.crew-content')).to_contain_text('Данные компании не загружены')
  assert rpc_calls(p,'v3_save_report')==[]
  print('PASS synthetic short session naturally expires in offline tab, formerly visible company data is cleared',flush=True)
  c.close()
""",ns)
