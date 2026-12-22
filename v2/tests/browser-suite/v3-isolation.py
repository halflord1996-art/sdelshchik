"""Intercepted test of shared-origin namespaces; no live website or API writes."""
import os,json
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright,expect
BASE='https://sdelshchik.ru/test-v3/'
DIST=Path(os.environ.get('SDEL_V3_TEST_DIST',str(Path(__file__).resolve().parents[2]/'web/dist'))).resolve()
SENTINEL='existing-production-data-test-sentinel'
KEYS=['sdelshchik-preview-v2','sdelshchik-preview-v2-draft','sdelshchik-production-v2:qewjvqdjuqjwrxiemjie:auth','sdelshchik-test-v2-personal']
def route(r):
 u=urlsplit(r.request.url)
 if u.scheme=='https' and u.hostname=='sdelshchik.ru' and u.path.startswith('/test-v3/'):
  p=(DIST/(u.path.removeprefix('/test-v3/') or 'index.html')).resolve()
  if p.is_relative_to(DIST) and p.is_file():return r.fulfill(path=p,content_type={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css'}.get(p.suffix,'application/octet-stream'))
 return r.abort()
with sync_playwright() as pw:
 with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as b:
  c=b.new_context(viewport={'width':390,'height':844})
  c.route('**/*',route)
  p=c.new_page()
  p.add_init_script('if(location.origin==="https://sdelshchik.ru")for(const k of '+json.dumps(KEYS)+')if(localStorage.getItem(k)===null)localStorage.setItem(k,'+json.dumps(SENTINEL)+');')
  p.goto(BASE)
  expect(p.locator('#welcome')).to_be_visible()
  p.locator('#firstName').fill('Изоляция QA')
  p.locator('#welcomeJobs').get_by_role('button',name='Монтаж дверей',exact=True).click()
  expect(p.locator('#home')).to_be_visible()
  p.reload()
  expect(p.locator('#home')).to_be_visible()
  assert p.evaluate('(keys)=>keys.every(k=>localStorage.getItem(k)==="existing-production-data-test-sentinel")',KEYS)
  assert p.evaluate('localStorage.getItem("sdelshchik-test-v3-personal") !== null')
  assert p.evaluate('document.querySelector(\'meta[name="sdel-release"]\').content==="test-v3"')
  print('PASS V3 on same public origin uses separate personal storage, preserves 4 sentinel keys across reload, fixture only.')
