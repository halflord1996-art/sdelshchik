"""Actual old 3.1 shell→3.2 shell update on same isolated local origin.
No real account, no hosted backend, no production edits."""
from pathlib import Path
from tempfile import TemporaryDirectory
import http.server,functools,threading,shutil,os,json,time
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2];BASE=Path(os.environ['SDEL_BASELINE31']);KEY='sdelshchik-test-v31-personal';PW='QA upgrade 3.2 only'
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
def button(p,text):return p.get_by_role('button',name=text,exact=True)
def unlock(p,new=False):
 p.wait_for_selector('#vaultPassword',timeout=30000)
 if new:p.locator('#vaultName').fill('QA Upgrade');p.locator('#vaultProfession').select_option(label='Монтаж дверей');p.locator('#vaultRepeat').fill(PW)
 p.locator('#vaultPassword').fill(PW);p.locator('#vaultSubmit').click();expect(p.locator('#vaultLock')).to_be_visible(timeout=30000)
def read(p):
 return p.evaluate("(k)=>({journal:JSON.parse(window.__SDEL_PERSONAL_STORE__.getItem(k)),draft:JSON.parse(window.__SDEL_PERSONAL_STORE__.getItem(k+'-draft-'+encodeURIComponent('Монтаж дверей'))),cipher:Object.fromEntries(Object.entries(localStorage).filter(([key])=>key.startsWith('sdelshchik-test-v31:vault:')))})",KEY)
with TemporaryDirectory() as tmp:
 root=Path(tmp);site=root/'test-v31';shutil.copytree(BASE,site)
 server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=tmp));threading.Thread(target=server.serve_forever,daemon=True).start()
 origin=f'http://127.0.0.1:{server.server_port}'
 try:
  with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM_BIN'],args=['--no-sandbox']) as b:
   c=b.new_context(viewport={'width':390,'height':844});c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort());p=c.new_page();p.on('dialog',lambda x:x.accept())
   p.goto(origin+'/test-v31/');unlock(p,True);p.wait_for_function('navigator.serviceWorker.controller !== null',timeout=30000)
   p.locator('#site').fill('QA historical object');p.get_by_label('Расценка: Обычная дверь',exact=True).fill('800');p.get_by_label('Расценка: Запенивание',exact=True).fill('0');button(p,'Увеличить: Обычная дверь').click();p.locator('#rows .entry input[type=number]').nth(0).fill('4');p.locator('#saveWorks').click()
   button(p,'История').click();p.locator('#payment').fill('500');button(p,'Записать выплату').click()
   p.reload();unlock(p);button(p,'Работа').click();p.locator('#site').fill('QA preserved draft');button(p,'Увеличить: Обычная дверь').click();p.locator('#rows .entry input[type=number]').nth(0).fill('8');p.locator('#rows .entry input[type=number]').nth(1).fill('700');p.locator('#workDetails summary').click();p.locator('#comment').fill('QA draft memo')
   before=read(p);assert before['journal']['rates'][0][1]==800 and before['journal']['rates'][2][1]==0;assert before['draft']['rows'][0]['q']==8 and before['draft']['rows'][0]['p']==700
   # Preserve any old hashed assets until last old page reload, install full new
   # version with its actual new manifest and sw.js, not fabricated version tags.
   shutil.copytree(ROOT/'web/dist',site,dirs_exist_ok=True)
   p.evaluate('navigator.serviceWorker.getRegistration().then(r=>r.update()).then(()=>true)')
   expect(p.locator('.pwa-update')).to_be_visible(timeout=30000);button(p,'Доступно обновление · обновить').click();p.wait_for_selector('meta[name=sdel-build-version][content="3.2"]',state='attached',timeout=30000)
   unlock(p);after=read(p);assert before['journal']==after['journal'],(before['journal'],after['journal']);assert before['draft']==after['draft'];assert before['cipher']==after['cipher']
   expect(p.locator('#site')).to_have_value('QA preserved draft');expect(p.locator('#rows .entry input[type=number]').nth(0)).to_have_value('8');expect(p.locator('#rows .entry input[type=number]').nth(1)).to_have_value('700')
   # Historical rate remains, and new catalog is available only explicitly.
   button(p,'Прайс').click();p.get_by_text('Добавить из шаблона профессии',exact=True).click();p.locator('#templateRateSelect').select_option(label='Распаковка двери · шт.');button(p,'Добавить').click();after_add=read(p)
   assert after_add['journal']['rates'][-1][0]=='Распаковка двери' and after_add['journal']['rates'][-1][1] is None
   assert after_add['journal']['rates'][:-1]==before['journal']['rates'] and after_add['journal']['records']==before['journal']['records'] and after_add['journal']['payments']==before['journal']['payments']
   assert before['draft']==after_add['draft']
   assert p.evaluate('caches.keys().then(keys=>keys.filter(x=>x.startsWith("sdel-pwa:")).length)')==1
   # No real legacy price seeded or overwritten; old history paid 500, earned 3200.
   print('PASS actual 3.1→3.2 Service Worker update; exact journal/cipher/draft preserved (800 / 0 / null), one explicit blank new work, pricing, history and payment unchanged',flush=True);c.close()
 finally:server.shutdown()
