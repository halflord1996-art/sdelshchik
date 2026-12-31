"""Actual Chromium process/profile close and relaunch, with network disabled.
Local static fixture only; no physical phone or hosted server."""
import functools,http.server,os,shutil,threading
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1]
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
with TemporaryDirectory() as tmp:
 directory=Path(tmp)/'www';directory.mkdir()
 shutil.copytree(ROOT/'web/dist',directory/'test-v31')
 server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=directory))
 threading.Thread(target=server.serve_forever,daemon=True).start()
 base=f'http://127.0.0.1:{server.server_port}/test-v31/'
 profile=str(Path(tmp)/'profile')
 with sync_playwright() as pw:
  def open_browser(**extra):
   return pw.chromium.launch_persistent_context(profile,executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),headless=True,args=['--no-sandbox'],viewport={'width':360,'height':800},**extra)
  ctx=open_browser()
  page=ctx.pages[0];page.goto(base)
  page.wait_for_function('navigator.serviceWorker.controller!==null')
  page.wait_for_selector('#vaultPassword',state='visible')
  if page.locator('#vaultProfile').is_visible():page.locator('#vaultProfile').select_option('')
  page.locator('#vaultName').fill('QA холодное открытие')
  if page.locator('#vaultProfession').is_visible():page.locator('#vaultProfession').select_option(label='Монтаж дверей')
  page.locator('#vaultPassword').fill('QA cold vault phrase 2026')
  page.locator('#vaultRepeat').fill('QA cold vault phrase 2026')
  page.locator('#vaultSubmit').click()
  expect(page.locator('#vaultLock')).to_be_visible(timeout=60000)

  page.get_by_role('button',name='Работа',exact=True).click()
  page.locator('#site').fill('QA черновик после выключения')
  page.get_by_role('button',name='Увеличить: Обычная дверь',exact=True).click()
  page.locator('#rows .entry input[type=number]').nth(0).fill('8')
  page.locator('#rows .entry input[type=number]').nth(1).fill('800')
  ctx.close() # persistent context owns browser process; complete shutdown
  # CDP offline emulation on a relaunched page may not affect the service worker's own network. Stop the origin to prove it is genuinely unreachable.
  server.shutdown();server.server_close()
  ctx=open_browser(offline=True)
  page=ctx.pages[0]
  page.goto(base+'team.html?open=records')
  expect(page.locator('#offline-company')).to_be_visible(timeout=20000)
  assert page.locator('script').count()==0
  page.get_by_role('link',name='Открыть личный журнал').click()
  page.locator('#vaultPassword').fill('QA cold vault phrase 2026')
  page.locator('#vaultSubmit').click()
  expect(page.locator('#vaultLock')).to_be_visible(timeout=60000)
  page.get_by_role('button',name='Работа',exact=True).click()
  expect(page.locator('#site')).to_have_value('QA черновик после выключения')
  expect(page.locator('#rows .entry input[type=number]').nth(0)).to_have_value('8')
  expect(page.locator('#rows .entry input[type=number]').nth(1)).to_have_value('800')
  ctx.close()
 print('PASS actual Chromium profile process close/relaunch while offline: safe corporate screen and personal unsent draft unchanged')
