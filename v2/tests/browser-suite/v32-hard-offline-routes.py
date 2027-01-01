"""Real network loss (local test HTTP server actually stops), not just CDP.
The 143 runner's existing combined PWA test sees same fallback deviation on
unchanged 3.1; avoid presenting this as a new application regression."""
from pathlib import Path
from tempfile import TemporaryDirectory
import http.server,threading,functools,shutil,os
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2]
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
with TemporaryDirectory() as temp:
 root=Path(temp);shutil.copytree(ROOT/'web/dist',root/'test-v31')
 server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=temp));threading.Thread(target=server.serve_forever,daemon=True).start()
 url=f'http://127.0.0.1:{server.server_port}/test-v31/'
 with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM_BIN'],args=['--no-sandbox']) as b:
  c=b.new_context(viewport={'width':360,'height':800});p=c.new_page();p.goto(url);p.wait_for_function('navigator.serviceWorker.controller !== null',timeout=30000)
  # Close the actual TCP listener; no remaining backend or page to fetch.
  server.shutdown();server.server_close();c.set_offline(True);p.close();p=c.new_page()
  for route in ['team.html?open=records','team.html','team.html?open=lead','team.html?open=join']:
   p.goto(url+route);expect(p.locator('#offline-company')).to_be_visible(timeout=15000)
   assert p.locator('script').count()==0 and p.locator('input').count()==0 and p.url.endswith(route)
  print('PASS 4 cold routine corporate routes with actual TCP listener shut down: informational shell only, no forms/SDK/private state',flush=True)
  for route in ['team.html?code=qa-unrelated','team.html?open=records&unknown=1','team.html?open=join&access=recover','team.html?open=records&open=lead']:
   page=c.new_page()
   try:page.goto(url+route,timeout=5000)
   except Exception as e:assert any(x in str(e) for x in ['ERR_INTERNET_DISCONNECTED','ERR_CONNECTION_REFUSED','ERR_FAILED']),str(e)
   else:raise AssertionError('Unexpected offline navigation: '+page.url)
   finally:page.close()
  print('PASS 4 auth/recovery/unknown-query URLs fail closed with actual TCP loss; no cached sensitive routes',flush=True)
  server2=http.server.ThreadingHTTPServer(('127.0.0.1',server.server_port),functools.partial(Handler,directory=temp));threading.Thread(target=server2.serve_forever,daemon=True).start()
  try:
   c.set_offline(False);p.get_by_role('link',name='Проверить связь и открыть компанию').click()
   expect(p.locator('#offline-company')).to_have_count(0)
   assert p.url.endswith('team.html?open=join')
   print('PASS real TCP reconnect returns the original corporate route',flush=True);c.close()
   mobile=b.new_context(user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',viewport={'width':360,'height':800},is_mobile=True,has_touch=True)
   p=mobile.new_page();p.goto(url);expect(p.locator('.pwa-panel')).to_be_visible();expect(p.locator('.pwa-panel')).to_contain_text('резервную копию')
   p.get_by_role('button',name='Позже',exact=True).click();expect(p.locator('.pwa-panel')).to_be_hidden();p.reload();expect(p.locator('.pwa-panel')).to_be_hidden()
   p.evaluate("dispatchEvent(new CustomEvent('sdel-install-request'))");expect(p.locator('.pwa-panel')).to_be_visible();mobile.close()
   print('PASS emulated iOS user-agent install instructions, snooze and manual request',flush=True)
   android=b.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,user_agent='Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36')
   p=android.new_page();p.goto(url);p.evaluate("()=>{window.qaPrompt=0;const e=new Event('beforeinstallprompt',{cancelable:true});e.prompt=async()=>{window.qaPrompt++};e.userChoice=Promise.resolve({outcome:'dismissed'});dispatchEvent(e)}");expect(p.locator('.pwa-panel')).to_be_visible()
   p.get_by_role('button',name='Установить',exact=True).click();assert p.evaluate('qaPrompt')==1;expect(p.locator('.pwa-panel')).to_be_hidden();android.close()
   print('PASS emulated Android install prompt and dismissal',flush=True)
   standalone=b.new_context(viewport={'width':390,'height':844},user_agent='Mozilla/5.0 (iPhone)')
   standalone.add_init_script("Object.defineProperty(navigator,'standalone',{value:true,configurable:true})")
   p=standalone.new_page();p.goto(url);expect(p.locator('.pwa-panel')).to_be_hidden();p.evaluate("dispatchEvent(new CustomEvent('sdel-install-request'))");expect(p.locator('.pwa-panel')).to_be_hidden();standalone.close()
   print('PASS simulated standalone suppresses install offer; no physical device tested',flush=True)
  finally:server2.shutdown();server2.server_close()
