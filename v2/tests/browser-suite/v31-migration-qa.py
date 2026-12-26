"""Rehearsal: isolated 3.0 personal local journal → explicit JSON import into 3.1.
No production or hosted DB requests; source journal remains unchanged. Corporate data
are unchanged server-side (separate real hosted acceptance and SQL migration tests).
"""
from pathlib import Path
from tempfile import TemporaryDirectory
import http.server,functools,threading,os,shutil,re,json
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2]
CLASSIC=Path(os.environ['SDEL_V30_DIST']).resolve()
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args): pass
def button(page,label):return page.get_by_role('button',name=label,exact=True)
def archive(p,dest):
 with p.expect_download() as dl:button(p,'Экспорт данных JSON').click()
 dl.value.save_as(dest)
 return json.loads(dest.read_text())
with TemporaryDirectory() as tmp:
 root=Path(tmp);shutil.copytree(ROOT/'web/dist',root/'test-v31');shutil.copytree(CLASSIC,root/'test-v3')
 server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=tmp));threading.Thread(target=server.serve_forever,daemon=True).start()
 base=f'http://127.0.0.1:{server.server_port}'
 with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox']) as b:
  c=b.new_context(viewport={'width':390,'height':844},accept_downloads=True);c.route('**/*',lambda route:route.continue_() if route.request.url.startswith(base+'/') else route.abort())
  p=c.new_page();p.goto(base+'/test-v3/');p.locator('#firstName').fill('QA Сохранность');p.locator('#welcomeJobs').get_by_role('button',name='Монтаж дверей',exact=True).click();button(p,'Работа').click();p.locator('#site').fill('QA Архив');p.locator('#quickRates .quickPrice').first.fill('800');p.locator('#site').click();button(p,'Увеличить: Обычная дверь').click();p.locator('#rows .entry input[type=number]').nth(0).fill('4');p.locator('#rows .entry input[type=number]').nth(1).fill('800');p.locator('#saveWorks').click();button(p,'История').click();expect(p.locator('#records .entry')).to_have_count(1);p.locator('#payment').fill('500');button(p,'Записать выплату').click()
  file=root/'before.json';before=archive(p,file);assert len(before['records'])==1 and len(before['payments'])==1;assert next(r[1] for r in before['rates'] if r[0]=='Обычная дверь')==800
  original=p.evaluate("Object.fromEntries(Object.entries(localStorage).filter(([k])=>k.startsWith('sdelshchik-test-v3-personal')))");p.goto(base+'/test-v31/');p.locator('#vaultName').fill('QA перенос');p.locator('#vaultPassword').fill('QA password 3.1 migration');p.locator('#vaultRepeat').fill('QA password 3.1 migration');p.locator('#vaultSubmit').click();expect(p.locator('#vaultLock')).to_be_visible(timeout=20000);p.locator('#firstName').fill('QA Сохранность');p.locator('#welcomeJobs').get_by_role('button',name='Монтаж дверей',exact=True).click();button(p,'История').click();p.on('dialog',lambda dialog:dialog.accept())
  button(p,'Экспорт и резервные копии → Настройки').click();p.locator('#sdel-settings-dialog input[type=file]').set_input_files(file);expect(p.locator('#records .entry')).to_have_count(1);p.locator('#sdel-settings-dialog input[type=file]').set_input_files(file);expect(p.locator('#records .entry')).to_have_count(1);p.wait_for_function("document.querySelector('#sdel-settings-dialog input[type=file]').value === ''")
  after=archive(p,root/'after.json');assert before['records']==after['records'] and before['payments']==after['payments'];assert next(r[1] for r in after['rates'] if r[0]=='Обычная дверь')==800;assert p.evaluate('JSON.stringify(localStorage)').find('QA Архив')>=0 # source v3 still retains original data; test-v31 encrypted
  assert p.evaluate("Object.fromEntries(Object.entries(localStorage).filter(([k])=>k.startsWith('sdelshchik-test-v3-personal')))")==original
  p.goto(base+'/test-v3/');button(p,'История').click();recheck=archive(p,root/'source-recheck.json');assert recheck['records']==before['records'] and recheck['payments']==before['payments'];assert next(r[1] for r in recheck['rates'] if r[0]=='Обычная дверь')==800
  print('PASS 3.0 journal → 3.1 import, records/payments exactly preserved; repeat import no duplicates; original unchanged')
 server.shutdown()
