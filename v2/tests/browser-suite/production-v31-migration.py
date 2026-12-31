"""Real Chromium same-origin 3.0 -> production-v31 -> rollback, entirely localhost.
All external requests blocked; fake public build credentials; no production or test writes.
Requires actual 3.0 static dist, fixture production 3.1 build and assembled rollback directory."""
from pathlib import Path
from tempfile import TemporaryDirectory
import http.server,functools,threading,os,shutil,json,hashlib
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2]
CLASSIC=Path(os.environ['SDEL_V30_DIST']).resolve()
ROLLBACK=Path(os.environ['SDEL_ROLLBACK_DIST']).resolve()
PAGES_CACHE=os.getenv('SDEL_PAGES_CACHE','0')=='1'
HTTP_REQUESTS=[]
PASSWORD='QA release migration long password'
def button(p,name):return p.get_by_role('button',name=name,exact=True)
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
 def send_head(self):
  file=Path(self.translate_path(self.path))
  if file.is_dir():file=file/'index.html'
  self.etag='"'+hashlib.sha256(file.read_bytes()).hexdigest()+'"' if file.is_file() else None
  if self.etag and self.headers.get('If-None-Match')==self.etag:
   self.send_response(304);self.end_headers();return None
  if 'If-Modified-Since' in self.headers:del self.headers['If-Modified-Since']
  return super().send_head()
 def end_headers(self):
  if getattr(self,'etag',None):self.send_header('ETag',self.etag)
  if PAGES_CACHE:self.send_header('Cache-Control','max-age=600')
  HTTP_REQUESTS.append((self.path,self.headers.get('Cache-Control','')))
  super().end_headers()
def archive(p,dest):
 # Exercise the real UI for each release. In 3.0 the button is in History;
 # in 3.1 (including recovery after rollback) it is inside unified Settings.
 release=p.locator('meta[name="sdel-release"]').get_attribute('content')
 if release=='production-v31':
  button(p,'Экспорт и резервные копии → Настройки').click()
  dialog=p.locator('#sdel-settings-dialog')
  expect(dialog).to_be_visible()
  export=dialog.get_by_role('button',name='Экспорт данных JSON',exact=True)
  expect(export).to_have_count(1)
  with p.expect_download() as dl:export.click()
  dl.value.save_as(dest)
  dialog.get_by_role('button',name='Закрыть',exact=True).click()
  expect(dialog).to_be_hidden()
 elif release=='production-v3':
  with p.expect_download() as dl:button(p,'Экспорт данных JSON').click()
  dl.value.save_as(dest)
 else:raise AssertionError(f'Unexpected release for export: {release}')
 return json.loads(dest.read_text())
def canonical_legacy_rates(rates):
 # 3.1 expands older [name, price, key] tuples with the effective legacy
 # defaults (unit=шт., favorite=True). Preserve every actual value,
 # including custom prices, null prices, custom units and favorites.
 return [[r[0],r[1],r[2],r[3] if len(r)>3 else 'шт.',r[4] if len(r)>4 else True] for r in rates]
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
 with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox','--proxy-server=http://127.0.0.1:9']) as b:
  ctx=b.new_context(viewport={'width':390,'height':844},accept_downloads=True)
  # Playwright routing disables HTTP cache; do not route requests in the
  # cache regression. The unreachable local proxy blocks all external traffic
  # while Chromium bypasses it for loopback requests.
  if not PAGES_CACHE:ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(base+'/') else r.abort())
  p=ctx.new_page();p.goto(base+'/preview/')
  p.locator('#firstName').fill('QA Private');p.locator('#welcomeJobs').get_by_role('button',name='Монтаж дверей',exact=True).click();button(p,'Работа').click();p.locator('#site').fill('QA old saved object');button(p,'Увеличить: Обычная дверь').click();p.locator('#rows .entry input[type=number]').nth(0).fill('1');p.locator('#rows .entry input[type=number]').nth(1).fill('48500');p.locator('#saveWorks').click();button(p,'История').click()
  expect(p.locator('#records .entry')).to_have_count(1);p.locator('#payment').fill('500');button(p,'Записать выплату').click()
  # A real user-edited price and a custom rate with nondefault units must migrate.
  button(p,'Прайс').click()
  custom_price=p.locator('#rateRows .entry').filter(has_text='Полуторка').locator('input[type=number]')
  custom_price.fill('1777');custom_price.press('Tab')
  p.locator('#newName').fill('QA custom rate');p.locator('#newUnit').fill('м²');p.locator('#newPrice').fill('1234')
  button(p,'Добавить работу').click()
  button(p,'История').click()
  p.evaluate('data.goal=100000;persist()');before=archive(p,root/'before.json')
  assert any(r[0]=='Полуторка' and r[1]==1777 for r in before['rates'])
  assert any(r[0]=='QA custom rate' and r[1]==1234 and r[3]=='м²' for r in before['rates'])
  assert len(before['records'])==1 and len(before['payments'])==1
  button(p,'Работа').click();p.locator('#site').fill('QA old unfinished private');button(p,'Увеличить: Обычная дверь').click();p.locator('#rows .entry input[type=number]').nth(0).fill('8');p.locator('#rows .entry input[type=number]').nth(1).fill('800')
  # Retain a separate test release key and actual production auth storage key, no auth API requests.
  p.evaluate("localStorage.setItem('sdelshchik-test-v31-personal','UNRELATED-TEST');localStorage.setItem('sdelshchik-production-v2:qewjvqdjuqjwrxiemjie:auth','QA-SYNTHETIC-AUTH-KEY');localStorage.setItem('sdelshchik-production-v3-theme','dark')")
  p.close();shutil.copytree(Path(os.environ.get('SDEL_V31_DIST',ROOT/'web/dist')),root/'preview',dirs_exist_ok=True)
  p=ctx.new_page()
  if PAGES_CACHE:
   # The prior 3.0 HTML can remain fresh in the HTTP cache for ten minutes.
   # Start upgrade on a new routine URL (no auth); worker then controls /preview/.
   p.goto(base+'/preview/?utm_source=qa-upgrade')
   p.wait_for_function('navigator.serviceWorker.controller!==null',timeout=25000)
  p.goto(base+'/preview/');expect(p.locator('main')).to_be_hidden();expect(p.locator('#vaultMigrate')).to_be_visible()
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
  assert all(before[k]==after[k] for k in ('records','payments'))
  assert canonical_legacy_rates(before['rates'])==after['rates'], 'legacy rate/custom units or prices were changed'
  button(p,'Работа').click();expect(p.locator('#site')).to_have_value('QA old unfinished private');expect(p.locator('#rows .entry input[type=number]').nth(0)).to_have_value('8')
  print('PASS same-origin automatic consent migration: saved record/payment/rates, draft, old auth storage key/theme, no test-key collision, encrypted storage, custom rate and legacy default metadata, goal 48.5% and 42.5%')
  ctx.set_offline(True);p.close();p=ctx.new_page();p.goto(base+'/preview/');unlock(p);button(p,'Работа').click();expect(p.locator('#site')).to_have_value('QA old unfinished private')
  p.goto(base+'/preview/team.html?open=records');expect(p.locator('#offline-company')).to_be_visible()
  ctx.set_offline(False);p.goto(base+'/test-v31/');assert p.evaluate('navigator.serviceWorker.controller===null')
  p.goto(base+'/preview/');unlock(p);button(p,'Работа').click();expect(p.locator('#site')).to_have_value('QA old unfinished private')
  # Save new 3.1-only journal operation before rolling back the UI, so recovery proves post-release data survive.
  p.locator('#saveWorks').click();button(p,'История').click();post=archive(p,root/'post.json');assert len(post['records'])==2 and len(post['payments'])==1
  assert post['payments']==before['payments'] and post['rates']==after['rates']
  # Re-create an unsaved draft in 3.1. Both records and this new draft
  # must survive the rollback and the repeat upgrade without plaintext copies.
  button(p,'Работа').click();p.locator('#site').fill('QA post-release unfinished');button(p,'Увеличить: Обычная дверь').click();p.locator('#rows .entry input[type=number]').nth(0).fill('3');p.locator('#rows .entry input[type=number]').nth(1).fill('800')
  p.wait_for_timeout(500)
  before_cipher=p.evaluate("Object.fromEntries(Object.entries(localStorage).filter(([k])=>k.startsWith('sdelshchik-production-v31:vault:')))")
  before_hash=hashlib.sha256(json.dumps(before_cipher,sort_keys=True).encode()).hexdigest()
  assert before_cipher
  assert not any('QA post-release unfinished' in v or 'QA old saved object' in v for v in before_cipher.values())
  # A separate cache and a stale tab must be left alone during rollback.
  p.evaluate("caches.open('sdel-pwa:'+location.origin+'/test-v31/:qa-sibling').then(c=>c.put(location.origin+'/test-v31/',new Response('sibling')))")
  stale=ctx.new_page();stale.goto(base+'/preview/');expect(stale.locator('#vaultPassword')).to_be_visible()
  for cycle in range(2 if PAGES_CACHE else 1):
   shutil.copytree(ROLLBACK,root/'preview',dirs_exist_ok=True)
   p.evaluate('navigator.serviceWorker.getRegistration().then(r=>r.update()).then(()=>true)')
   p.wait_for_function("navigator.serviceWorker.getRegistration().then(r=>r?.active?.state==='activated')",timeout=25000)
   p.wait_for_function("caches.keys().then(ks=>!ks.some(k=>k.startsWith('sdel-pwa:'+location.origin+'/preview/')))",timeout=25000)
   assert p.evaluate("caches.keys().then(ks=>ks.some(k=>k.startsWith('sdel-pwa:'+location.origin+'/test-v31/')))")
   assert stale.url==base+'/preview/', 'existing tabs must not be forced to navigate'
   root_before=len([r for r in HTTP_REQUESTS if r[0]=='/preview/'])
   p.goto(base+'/preview/')
   p.wait_for_url('**/preview/recovery-v31/index.html',timeout=15000)
   assert len([r for r in HTTP_REQUESTS if r[0]=='/preview/'])>root_before
   assert p.evaluate('navigator.serviceWorker.controller!==null')
   assert p.evaluate("Object.fromEntries(Object.entries(localStorage).filter(([k])=>k.startsWith('sdelshchik-production-v31:vault:')))")==before_cipher
   unlock(p);button(p,'История').click();recovered=archive(p,root/f'recovered{cycle}.json')
   assert all(recovered[k]==post[k] for k in ('records','payments','rates'))
   button(p,'Работа').click();expect(p.locator('#site')).to_have_value('QA post-release unfinished')
   expect(p.locator('#rows .entry input[type=number]').nth(0)).to_have_value('3')
   print(f'PASS rollback cycle {cycle+1}: fresh HTTP root, protected recovery, sibling cache unchanged, encrypted journal, both records and payout, tariffs and unsaved draft')
   # A stale controlled tab also sees the recovery gate on its next navigation.
   stale.goto(base+'/preview/index.html');stale.wait_for_url('**/preview/recovery-v31/index.html')
   expect(stale.locator('#vaultPassword')).to_be_visible()
   stale.close()
   # Repeat 3.1 upgrade. The rollback SW is still the controller and forces a
   # fresh HTML navigation. It does not register in the recovery subpath.
   shutil.copytree(Path(os.environ.get("SDEL_V31_DIST",ROOT/"web/dist")),root/"preview",dirs_exist_ok=True)
   p.goto(base+"/preview/")
   assert p.locator('meta[name="sdel-release"]').get_attribute('content')=='production-v31'
   unlock(p);button(p,"История").click();reupdated=archive(p,root/f"reupdated{cycle}.json")
   assert all(reupdated[k]==post[k] for k in ("records","payments","rates"))
   button(p,'Работа').click();expect(p.locator('#site')).to_have_value('QA post-release unfinished')
   if PAGES_CACHE:
    # The actual release may install as waiting while the rollback guard
    # still controls the tab. Explicitly use the existing update affordance.
    p.wait_for_function("navigator.serviceWorker.getRegistration().then(r=>r?.waiting || caches.keys().then(ks=>ks.some(k=>k.startsWith('sdel-pwa:'+location.origin+'/preview/'))))",timeout=25000)
   p.wait_for_function("navigator.serviceWorker.getRegistration().then(r=>r?.active?.state==='activated')",timeout=25000)
   if PAGES_CACHE:
    waiting=p.evaluate("navigator.serviceWorker.getRegistration().then(r=>!!r?.waiting)")
    if waiting:
     p.once('dialog',lambda d:d.accept())
     p.locator('.pwa-update').click(timeout=25000)
     expect(p.locator('#vaultPassword')).to_be_visible(timeout=25000)
     unlock(p);button(p,'Работа').click();expect(p.locator('#site')).to_have_value('QA post-release unfinished')
   print(f'PASS repeated update {cycle+1}: no duplicate, protected draft and financial JSON intact')
   # Unlock/export can re-encrypt the identical semantic data; compare exact
   # ciphertext against the immediately pre-rollback state on the next cycle.
   before_cipher=p.evaluate("Object.fromEntries(Object.entries(localStorage).filter(([k])=>k.startsWith('sdelshchik-production-v31:vault:')))")
   assert not any('QA post-release unfinished' in v or 'QA old saved object' in v for v in before_cipher.values())
   stale=ctx.new_page();stale.goto(base+'/preview/');expect(stale.locator('#vaultPassword')).to_be_visible()
  print('PASS original encrypted vault snapshot SHA-256 (synthetic fixture)',before_hash)
 server.shutdown()
