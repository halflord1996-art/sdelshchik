"""Isolated Chromium rollback HTTP-cache reproduction.
Fixtures: production-shaped 3.1, rollback generated with old or patched builder.
Serve actual static HTML/SW locally, max-age=600, no Playwright route() (which
disables cache), no real data/network access. Exit nonzero for a regression.
For before reproduction set SDEL_EXPECT_OLD_ROLLBACK=1.
"""
import functools,http.server,hashlib,os,shutil,threading
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright,expect,TimeoutError

NEW=Path(os.environ['SDEL_V31_DIST'])
ROLLBACK=Path(os.environ['SDEL_ROLLBACK_DIST'])
OLD=os.getenv('SDEL_EXPECT_OLD_ROLLBACK')=='1'
http_requests=[]
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
 def send_head(self):
  # Fixtures are copied with original (possibly decreasing) mtime.
  # Model deployment content validators, not an accidental stale 304 based
  # purely on fixture timestamps when the rollback/re-upgrade changes bytes.
  file=Path(self.translate_path(self.path))
  if file.is_dir():file=file/'index.html'
  self.etag='"'+hashlib.sha256(file.read_bytes()).hexdigest()+'"' if file.is_file() else None
  if self.etag and self.headers.get('If-None-Match')==self.etag:
   self.send_response(304);self.end_headers();return None
  if 'If-Modified-Since' in self.headers:del self.headers['If-Modified-Since']
  return super().send_head()
 def end_headers(self):
  if getattr(self,'etag',None):self.send_header('ETag',self.etag)
  self.send_header('Cache-Control','max-age=600')
  http_requests.append((self.path,self.headers.get('Cache-Control','')))
  super().end_headers()

with TemporaryDirectory() as tmp:
 root=Path(tmp);shutil.copytree(NEW,root/'preview')
 (root/'test-v31').mkdir()
 (root/'test-v31'/'index.html').write_text('<h1>Unrelated test release</h1>')
 server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=tmp))
 threading.Thread(target=server.serve_forever,daemon=True).start()
 base=f'http://127.0.0.1:{server.server_port}'
 try:
  with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox','--proxy-server=http://127.0.0.1:9']) as b:
   for case in range(2):
    # Independent browser profiles, first and repeat rollback; never cache
    # credentials or inspect actual private data. Marker is synthetic.
    if case:shutil.copytree(NEW,root/'preview',dirs_exist_ok=True)
    ctx=b.new_context();p=ctx.new_page();p.goto(base+'/preview/')
    expect(p.locator('#vaultPassword')).to_be_visible(timeout=25000)
    p.wait_for_function("navigator.serviceWorker.controller!==null",timeout=25000)
    assert p.locator('meta[name="sdel-release"]').get_attribute('content')=='production-v31'
    p.evaluate("""async()=>{localStorage.setItem('sdelshchik-production-v31:vault:qa-marker','synthetic-sentinel'); const c=await caches.open('sdel-pwa:'+location.origin+'/test-v31/:sibling');await c.put(location.origin+'/test-v31/',new Response('safe sibling'))}""")
    old_tab=ctx.new_page();old_tab.goto(base+'/preview/')
    count=len([r for r in http_requests if r[0]=='/preview/'])
    shutil.copytree(ROLLBACK,root/'preview',dirs_exist_ok=True)
    p.evaluate("navigator.serviceWorker.getRegistration().then(r=>r.update())")
    p.wait_for_function("caches.keys().then(ks=>!ks.some(k=>k.startsWith('sdel-pwa:'+location.origin+'/preview/')))",timeout=25000)
    if OLD:p.wait_for_function("navigator.serviceWorker.getRegistration().then(r=>!r)",timeout=25000)
    assert old_tab.url==base+'/preview/' # no forced navigation
    if not OLD:
     # The stale controlled page was not reloaded: its original JS could
     # still try to register a payout. The active rollback worker must reject
     # the exact production-shaped RPC before network. Browser uses a
     # blackhole proxy; no outbound request or credential is possible here.
     blocked=old_tab.evaluate("""async()=>{const r=await fetch('https://qewjvqdjuqjwrxiemjie.supabase.co/rest/v1/rpc/v3_register_payment',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});return [r.status,(await r.json()).code];}""")
     assert blocked==[409,'P0001'],blocked
     print('PASS rollback worker prohibits payout from stale controlled tab before network')

    assert p.evaluate("caches.keys().then(ks=>ks.some(k=>k.endsWith('/test-v31/:sibling')))")
    # A new tab guarantees a real next navigation, while the old tab remains
    # untouched and the HTTP cache is still fresh.
    new_tab=ctx.new_page();new_tab.goto(base+'/preview/')
    if OLD:
     try:new_tab.wait_for_url('**/preview/recovery-v31/index.html',timeout=3000)
     except TimeoutError:
      release=new_tab.locator('meta[name="sdel-release"]').get_attribute('content')
      assert release=='production-v31'
      assert new_tab.url==base+'/preview/'
      assert len([r for r in http_requests if r[0]=='/preview/'])==count
      print('BEFORE FAIL reproduced',case+1,': stale HTTP',release,'served at /preview/, 0 new root HTTP requests')
     else:raise AssertionError('Before failure did not reproduce')
    else:
     new_tab.wait_for_url('**/preview/recovery-v31/index.html',timeout=15000)
     assert len([r for r in http_requests if r[0]=='/preview/'])>count
     assert new_tab.evaluate("localStorage.getItem('sdelshchik-production-v31:vault:qa-marker')")=='synthetic-sentinel'
     assert new_tab.evaluate("navigator.serviceWorker.controller!==null")
     old_tab.goto(base+'/preview/index.html')
     old_tab.wait_for_url('**/preview/recovery-v31/index.html',timeout=15000)
     assert old_tab.evaluate("localStorage.getItem('sdelshchik-production-v31:vault:qa-marker')")=='synthetic-sentinel'
     assert new_tab.evaluate("caches.keys().then(ks=>!ks.some(k=>k.startsWith('sdel-pwa:'+location.origin+'/preview/')))")
     # Auth-shaped query / hash must not be diverted to personal recovery.
     auth=ctx.new_page();auth.goto(base+'/preview/?code=qa-auth-marker#access_token=qa-only')
     assert '/recovery-v31/' not in auth.url
     assert any(path=='/preview/?code=qa-auth-marker' for path,_ in http_requests)
     assert auth.evaluate("localStorage.getItem('sdelshchik-production-v31:vault:qa-marker')")=='synthetic-sentinel'
     # Outside scope, no interception or cache changes.
     auth.goto(base+'/test-v31/');assert auth.evaluate('navigator.serviceWorker.controller===null')
     assert auth.evaluate("caches.open('sdel-pwa:'+location.origin+'/test-v31/:sibling').then(c=>c.match(location.origin+'/test-v31/')).then(r=>r.text())")=='safe sibling'
     print('AFTER PASS',case+1,': cache bypass, protected recovery in new/stale tab, exact auth query, sibling cache and marker preserved')
     # Re-upgrade must replace the guard with the actual 3.1 worker, including
     # offline capability; a newly created CacheStorage entry alone cannot
     # prove the new worker is active.
     old_tab.close();new_tab.close();auth.close()
     shutil.copytree(NEW,root/'preview',dirs_exist_ok=True)
     p.goto(base+'/preview/')
     p.wait_for_function("navigator.serviceWorker.getRegistration().then(r=>r?.waiting?.state==='installed')",timeout=25000)
     p.once('dialog',lambda d:d.accept())
     p.locator('.pwa-update').click(timeout=25000)
     p.wait_for_function("navigator.serviceWorker.getRegistration().then(r=>r?.active?.state==='activated'&&!r.waiting&&!r.installing)",timeout=25000)
     ctx.set_offline(True)
     cold=ctx.new_page();cold.goto(base+'/preview/')
     expect(cold.locator('#vaultPassword')).to_be_visible(timeout=25000)
     assert cold.locator('meta[name="sdel-release"]').get_attribute('content')=='production-v31'
     assert cold.evaluate("localStorage.getItem('sdelshchik-production-v31:vault:qa-marker')")=='synthetic-sentinel'
     ctx.set_offline(False)
     print('AFTER PASS',case+1,': confirmed user-facing update replaces rollback guard, cold offline protected gate opens')
    ctx.close()
 finally:server.shutdown()
