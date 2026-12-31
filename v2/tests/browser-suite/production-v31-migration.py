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
 with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox']) as b:
  ctx=b.new_context(viewport={'width':390,'height':844},accept_downloads=True)
  ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(base+'/') else r.abort())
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
  shutil.copytree(ROLLBACK,root/'preview',dirs_exist_ok=True);p.evaluate('navigator.serviceWorker.getRegistration().then(r=>r.update()).then(()=>true)')
  p.wait_for_function("navigator.serviceWorker.getRegistration().then(r=>!r)",timeout=25000)
  print('Rollback caches immediately:',p.evaluate('caches.keys()'));p.wait_for_function("caches.keys().then(ks=>!ks.some(k=>k.startsWith('sdel-pwa:'+location.origin+'/preview/')))",timeout=25000)
  p.goto(base+'/preview/');p.wait_for_url('**/preview/recovery-v31/index.html');unlock(p);button(p,'История').click();recovered=archive(p,root/'recovered.json')
  assert all(recovered[k]==post[k] for k in ('records','payments','rates'))
  print('PASS offline restart + company safe fallback + sibling isolation + rollback worker retirement and encrypted recovery including post-release saved work')
  # Repeat upgrade after rollback; recovered and 3.1-only records must stay exact.
  shutil.copytree(Path(os.environ.get("SDEL_V31_DIST",ROOT/"web/dist")),root/"preview",dirs_exist_ok=True)
  p.goto(base+"/preview/");unlock(p);button(p,"История").click();reupdated=archive(p,root/"reupdated.json")
  assert all(reupdated[k]==post[k] for k in ("records","payments","rates"))
  print("PASS repeated update after rollback preserves both records/payments/rates and no duplicate")
 server.shutdown()
