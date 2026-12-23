"""Production V3 build smoke in isolated Chromium; never connects to real production."""
import os,json
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright,expect
ROOT=Path(os.environ['SDEL_V3_PROD_DIST']).resolve()
BASE='https://sdelshchik.ru'
KEY='sdelshchik-preview-v2'
# A previous V2 local journal and price. All values are synthetic.
journal={'rates':[['Обычная дверь',800,'двер','шт.',True]],'jobs':{'Монтаж дверей':[['Обычная дверь',800,'двер','шт.',True]]},'activeJob':'Монтаж дверей','name':'QA','records':[{'id':1,'job':'Монтаж дверей','date':'2026-12-01','site':'Клевер QA','partner':'','comment':'старое','rows':[{'n':'Обычная дверь','q':4,'p':800,'c':1,'u':'шт.'}]}],'payments':[],'catalogVersion':4}
MIME={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css'}
def route(r):
 u=urlsplit(r.request.url)
 if u.scheme!='https' or u.netloc!='sdelshchik.ru' or not u.path.startswith('/preview/'):return r.abort()
 p=(ROOT/(u.path.removeprefix('/preview/') or 'index.html')).resolve()
 if not p.is_relative_to(ROOT) or not p.is_file():return r.fulfill(status=404,body='missing')
 r.fulfill(path=p,content_type=MIME.get(p.suffix,'text/plain'))
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox'])
 c=b.new_context(viewport={'width':390,'height':844});c.route('**/*',route)
 payload=json.dumps(json.dumps(journal,ensure_ascii=False))
 c.add_init_script(f"if(!localStorage.getItem('{KEY}'))localStorage.setItem('{KEY}',{payload});")
 page=c.new_page();page.goto(BASE+'/preview/')
 expect(page.locator('meta[name=sdel-release]')).to_have_attribute('content','production-v3')
 expect(page.get_by_role('heading',name='⚒ Сдельщик 3.0',exact=True)).to_be_visible()
 page.get_by_role('button',name='История',exact=True).click()
 expect(page.locator('#records')).to_contain_text('Клевер QA')
 assert '3200' in ''.join(page.locator('#records').inner_text().split())
 page.locator('#sdel-appearance-theme').select_option('emerald')
 expect(page.locator('html')).to_have_attribute('data-sdel-theme','emerald')
 page.reload();expect(page.locator('html')).to_have_attribute('data-sdel-theme','emerald')
 assert page.evaluate("(key)=>JSON.parse(localStorage.getItem(key)).records[0].rows[0].p",KEY)==800
 assert not page.evaluate("()=>Object.keys(localStorage).some(k=>k.startsWith('sdelshchik-test-v3-personal'))")
 page.goto(BASE+'/preview/team.html?open=lead')
 expect(page.locator('meta[name=sdel-release]')).to_have_attribute('content','production-v3')
 expect(page.locator('h1')).to_have_text('Сдельщик 3.0')
 expect(page.locator('html')).to_have_attribute('data-sdel-theme','emerald')
 expect(page.locator('#auth-form')).to_be_visible()
 # Turnstile script is intentionally blocked in this isolated test. Confirm required container.
 expect(page.locator('#auth-captcha')).to_be_visible()
 print('PASS production build: existing V2 local journal 4×800, correct namespace, themes across reload and team, leader form and required CAPTCHA container.')
 c.close();b.close()
