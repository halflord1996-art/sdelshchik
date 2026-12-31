"""Real Chromium same-origin 3.0 -> production-v31 -> rollback, entirely localhost.
All external requests blocked; fake public build credentials; no production or test writes.
Requires actual 3.0 static dist, fixture production 3.1 build and assembled rollback directory."""
from pathlib import Path
from tempfile import TemporaryDirectory
import http.server,functools,threading,os,shutil,json
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2]
CLASSIC=Path(os.environ['SDEL_V30_DIST']).resolve()
ROLLBACK=Path(os.environ['SDEL_ROLLBACK_DIST']).resolve()
PASSWORD='QA release migration long password'
def button(p,name):return p.get_by_role('button',name=name,exact=True)
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
def archive(p,dest):
 with p.expect_download() as dl:button(p,'Экспорт данных JSON').click()
 dl.value.save_as(dest);return json.loads(dest.read_text())
def unlock(p,create=False):
 expect(p.locator('#vaultPassword')).to_be_visible()
 if create:
  p.locator('#vaultName').fill('QA original');p.locator('#vaultRepeat').fill(PASSWORD);p.locator('#vaultMigrate').check()
 p.locator('#vaultPassword').fill(PASSWORD);p.locator('#vaultSubmit').click()
 expect(p.locator('#vaultLock')).to_be_visible(timeout=25000)
with TemporaryDirectory() as tmp:
 root=Path(tmp);shutil.copytree(CLASSIC,root/'preview')
 (root/'test-v31').mkdir();(root/'test-v31'/'index.html').write_text('<h1>Other release</h1>')
 server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=tmp));threading.Thread(target=server.serve_forever,daemon=True).start()
 base=f'http://127.0.0.1:{server.server_port}'
 with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox']) as b:
  ctx=b.new_context(viewport={'width':390,'height':844},accept_downloads=True)
  ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(base+'/') else r.abort())
  p=ctx.new_page();p.goto(base+'/preview/')
  p.locator('#firstName').fill('QA Private');p.locator('#welcomeJobs').get_by_role('button',name='Монтаж дверей',exact=True).click();button(p,'Работа').click();p.locator('#site').fill('QA old saved object');button(p,'Увеличить: Обычная дверь').click();p.locator('#rows .entry input[type=number]').nth(0).fill('1');p.locator('#rows .entry input[type=number]').nth(1).fill('48500');p.locator('#saveWorks').click();button(p,'История').click()
  expect(p.locator('#records .entry')).to_have_count(1);p.locator('#payment').fill('500');button(p,'Записать выплату').click()
  p.evaluate('data.goal=100000;persist()');before=archive(p,root/'before.json')
  assert len(before['records'])==1 and len(before['payments'])==1
  button(p,'Работа').click();p.locator('#site').fill('QA old unfinished private');button(p,'Увеличить: Обычная дверь').click();p.locator('#rows .entry input[type=number]').nth(0).fill('8');p.locator('#rows .entry input[type=number]').nth(1).fill('800')
  # Retain a separate test release key and actual production auth storage key, no auth API requests.
  p.evaluate("localStorage.setItem('sdelshchik-test-v31-personal','UNRELATED-TEST');localStorage.setItem('sdelshchik-production-v2:qewjvqdjuqjwrxiemjie:auth','QA-SYNTHETIC-AUTH-KEY');localStorage.setItem('sdelshchik-production-v3-theme','dark')")
  p.close();shutil.copytree(Path(os.environ.get('SDEL_V31_DIST',ROOT/'web/dist')),root/'preview',dirs_exist_ok=True)
  p=ctx.new_page();p.goto(base+'/preview/');expect(p.locator('main')).to_be_hidden();expect(p.locator('#vaultMigrate')).to_be_visible()
  unlock(p,True)
  assert p.evaluate("localStorage.getItem('sdelshchik-test-v31-personal')")=='UNRELATED-TEST'
  assert p.evaluate("localStorage.getItem('sdelshchik-production-v2:qewjvqdjuqjwrxiemjie:auth')")=='QA-SYNTHETIC-AUTH-KEY'
  assert p.evaluate("localStorage.getItem('sdelshchik-production-v3-theme')")=='dark'
  assert p.evaluate("!Object.entries(localStorage).some(([k,v])=>k.startsWith('sdelshchik-preview-v2')||v.includes('QA old unfinished private')||v.includes('QA old saved object'))")
  p.wait_for_function('navigator.serviceWorker.controller!==null')
  assert p.evaluate('navigator.serviceWorker.getRegistration().then(r=>r.scope)')==base+'/preview/'
  assert p.evaluate("caches.keys().then(async ks=>(await Promise.all(ks.map(async k=>(await(await caches.open(k)).keys()).map(r=>r.url)))).flat().every(u=>u.includes('/preview/')&&!u.includes('?')&&!u.includes('#')))")
  button(p,'Главная').click();p.locator('details.goal summary').click();expect(p.locator('#goalText')).to_contain_text('48,5%')
  expect(p.locator('#goalText')).to_contain_text('51')
  button(p,'Моя статистика').click();expect(p.get_by_test_id('stat-goal-progress')).to_contain_text('48,5%')
  # Change only this fixture's saved record to second control example; payment remains.
  p.evaluate("data.records[0].rows[0].p=42500;persist()")
  button(p,'Главная').click();expect(p.locator('#goalText')).to_contain_text('42,5%')
  button(p,'Моя статистика').click();expect(p.get_by_test_id('stat-goal-progress')).to_contain_text('42,5%')
  p.evaluate("data.records[0].rows[0].p=48500;persist()")
  button(p,'История').click();after=archive(p,root/'after.json')
  assert before['records']==after['records'] and before['payments']==after['payments'],(before['records'],after['records'])
  button(p,'Работа').click();expect(p.locator('#site')).to_have_value('QA old unfinished private');expect(p.locator('#rows .entry input[type=number]').nth(0)).to_have_value('8')
  print('PASS same-origin automatic consent migration: saved record/payment/rates, draft, old auth storage key/theme, no test-key collision, encrypted storage, goal 48.5% and 42.5%')
  ctx.set_offline(True);p.close();p=ctx.new_page();p.goto(base+'/preview/');unlock(p);button(p,'Работа').click();expect(p.locator('#site')).to_have_value('QA old unfinished private')
  p.goto(base+'/preview/team.html?open=records');expect(p.locator('#offline-company')).to_be_visible()
  ctx.set_offline(False);p.goto(base+'/test-v31/');assert p.evaluate('navigator.serviceWorker.controller===null')
  p.goto(base+'/preview/');unlock(p);button(p,'Работа').click();expect(p.locator('#site')).to_have_value('QA old unfinished private')
  # Save new 3.1-only journal operation before rolling back the UI, so recovery proves post-release data survive.
  p.locator('#saveWorks').click();button(p,'История').click();post=archive(p,root/'post.json');assert len(post['records'])==2
  shutil.copytree(ROLLBACK,root/'preview',dirs_exist_ok=True);p.evaluate('navigator.serviceWorker.getRegistration().then(r=>r.update()).then(()=>true)')
  p.wait_for_function("navigator.serviceWorker.getRegistration().then(r=>!r)",timeout=25000)
  print('Rollback caches immediately:',p.evaluate('caches.keys()'));p.wait_for_function("caches.keys().then(ks=>!ks.some(k=>k.startsWith('sdel-pwa:'+location.origin+'/preview/')))",timeout=25000)
  p.goto(base+'/preview/');p.wait_for_url('**/preview/recovery-v31/index.html');unlock(p);button(p,'История').click();recovered=archive(p,root/'recovered.json')
  assert recovered['records']==post['records'] and recovered['payments']==post['payments']
  print('PASS offline restart + company safe fallback + sibling isolation + rollback worker retirement and encrypted recovery including post-release saved work')
  # Repeat upgrade after rollback; recovered and 3.1-only records must stay exact.
  shutil.copytree(Path(os.environ.get("SDEL_V31_DIST",ROOT/"web/dist")),root/"preview",dirs_exist_ok=True)
  p.goto(base+"/preview/");unlock(p);button(p,"История").click();reupdated=archive(p,root/"reupdated.json")
  assert reupdated["records"]==post["records"] and reupdated["payments"]==post["payments"]
  print("PASS repeated update after rollback preserves both records/payments and no duplicate")
 server.shutdown()
