"""Run after packaging test-v31 build. Actual Chromium offline test."""
from pathlib import Path
from tempfile import TemporaryDirectory
import http.server,functools,threading,os,shutil
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2]
PASS='Long local QA password 123'
def create(p,label):
 p.locator('#vaultProfile').select_option('')
 p.locator('#vaultName').fill(label)
 p.locator('#vaultPassword').fill(PASS)
 p.locator('#vaultRepeat').fill(PASS)
 if p.locator('#vaultMigrate').is_visible():p.locator('#vaultMigrate').check()
 p.locator('#vaultSubmit').click()
 expect(p.locator('#sdel-personal-gate')).to_have_count(0,timeout=15000)
def unlock(p,label):
 p.locator('#vaultProfile').select_option(label=label)
 p.locator('#vaultPassword').fill(PASS)
 p.locator('#vaultSubmit').click()
 expect(p.locator('#sdel-personal-gate')).to_have_count(0,timeout=15000)
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
with TemporaryDirectory() as tmp:
 shutil.copytree(ROOT/'web/dist',Path(tmp)/'test-v31')
 server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=tmp))
 threading.Thread(target=server.serve_forever,daemon=True).start()
 base=f'http://127.0.0.1:{server.server_port}/test-v31/'
 with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox']) as browser:
  ctx=browser.new_context(viewport={'width':360,'height':800});p=ctx.new_page();p.goto(base)
  expect(p.locator('main')).to_be_hidden()
  create(p,'Alice')
  p.locator('#firstName').fill('Alice')
  p.locator('#welcomeJobs').get_by_role('button',name='Монтаж дверей',exact=True).click()
  p.get_by_role('button',name='Работа',exact=True).click()
  p.locator('#site').fill('Private OBJ 234')
  p.get_by_role('button',name='Увеличить: Обычная дверь',exact=True).click()
  p.locator('#rows .entry input[type=number]').nth(0).fill('4')
  p.locator('#rows .entry input[type=number]').nth(1).fill('800')
  p.wait_for_function('navigator.serviceWorker.controller !== null')
  assert p.evaluate("!Object.values(localStorage).some(x=>x.includes('Private OBJ 234'))")
  ctx.set_offline(True)
  p.close(); p=ctx.new_page();p.goto(base)
  expect(p.locator('main')).to_be_hidden()
  unlock(p,'Alice')
  p.get_by_role('button',name='Работа',exact=True).click()
  expect(p.locator('#site')).to_have_value('Private OBJ 234')
  p.locator('#saveWorks').click()
  p.get_by_role('button',name='История',exact=True).click()
  assert '3200' in ''.join(p.locator('#records .entry b').inner_text().split())
  p.locator('#vaultLock').click();expect(p.locator('#sdel-personal-gate')).to_be_visible()
  create(p,'Bob')
  p.locator('#firstName').fill('Bob')
  p.locator('#welcomeJobs').get_by_role('button',name='Монтаж дверей',exact=True).click()
  p.get_by_role('button',name='История',exact=True).click()
  expect(p.locator('#records .entry')).to_have_count(0)
  p.locator('#vaultLock').click()
  unlock(p,'Alice')
  p.get_by_role('button',name='История',exact=True).click()
  expect(p.locator('#records .entry')).to_have_count(1)
  print('PASS: protected shell, offline draft after close, save 4 × 800, encrypted storage, two independent profiles, lock/reopen')
  # Another profile in a second tab must hide the previously unlocked diary.
  ctx.set_offline(False)
  other=ctx.new_page();other.goto(base);unlock(other,'Bob')
  expect(p.locator('#sdel-personal-gate')).to_be_visible(timeout=15000)
  expect(p.locator('main')).to_be_hidden()
  for width,height in [(360,800),(390,844),(430,932),(1366,900)]:
   other.set_viewport_size({'width':width,'height':height})
   assert other.evaluate('document.documentElement.scrollWidth <= innerWidth'),width
  print('PASS: opening another profile locks first tab; no overflow at four viewport sizes')

 server.shutdown()
