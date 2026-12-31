"""Old encrypted profile and unfinished draft move to a fresh browser context
on the local replacement build, with a 60-character synthetic profile label.
The fixture explicitly copies only synthetic localStorage between contexts;
this is compatibility checking, not a real-device or SW-update test."""
import argparse,functools,http.server,json,os,shutil,threading
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright,expect
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
parser=argparse.ArgumentParser()
parser.add_argument('before',type=Path)
parser.add_argument('after',type=Path)
args=parser.parse_args()
LABEL=('QA '+'ОченьДлинноеИмяМастера'*4)[:60]
PASSWORD='QA compatibility 2026!'
PREFIX='sdelshchik-test-v31-personal'
def btn(p,label):return p.get_by_role('button',name=label,exact=True)
with TemporaryDirectory() as temp:
    root=Path(temp)
    path=root/'test-v31'
    shutil.copytree(args.before,path)
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=temp))
    threading.Thread(target=server.serve_forever,daemon=True).start()
    origin=f'http://127.0.0.1:{server.server_port}';base=origin+'/test-v31/'
    try:
        with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox']) as b:
            c=b.new_context(viewport={'width':320,'height':568},is_mobile=True,has_touch=True)
            c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
            p=c.new_page();p.goto(base)
            p.locator('#vaultName').fill(LABEL)
            p.locator('#vaultProfession').select_option(label='Монтаж дверей')
            p.locator('#vaultPassword').fill(PASSWORD)
            p.locator('#vaultRepeat').fill(PASSWORD)
            p.locator('#vaultSubmit').click()
            expect(p.locator('#day')).to_be_visible(timeout=20000)
            p.locator('#site').fill('QA старая запись')
            p.get_by_label('Расценка: Обычная дверь',exact=True).fill('800')
            btn(p,'Увеличить: Обычная дверь').click()
            p.locator('#rows .entry input[type=number]').nth(0).fill('3')
            p.locator('#saveWorks').click()
            expect(p.locator('#home')).to_be_visible()
            p.locator('nav').get_by_role('button',name='Работа',exact=True).click()
            p.locator('#site').fill('QA старый черновик')
            btn(p,'Увеличить: Обычная дверь').click()
            p.locator('#rows .entry input[type=number]').nth(0).fill('7')
            old=p.evaluate("Object.fromEntries(Object.entries(localStorage).filter(([k])=>k.includes(':vault:')))")
            assert len(old)==1 and 'QA старая запись' not in json.dumps(old,ensure_ascii=False) and 'QA старый черновик' not in json.dumps(old,ensure_ascii=False)
            c.close()
            shutil.rmtree(path);shutil.copytree(args.after,path)
            c=b.new_context(viewport={'width':320,'height':568},is_mobile=True,has_touch=True)
            c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
            c.add_init_script("if(!Object.keys(localStorage).some(k=>k.includes(':vault:')))for(const [k,v] of Object.entries("+json.dumps(old,ensure_ascii=False)+"))localStorage.setItem(k,v)")
            p=c.new_page();p.goto(base)
            expect(p.locator('#vaultProfile')).to_be_visible()
            expect(p.locator('#vaultProfile option:checked')).to_have_text(LABEL)
            assert not p.locator('#vaultProfession').is_visible() and not p.locator('#vaultRepeat').is_visible()
            assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
            p.locator('#vaultPassword').fill(PASSWORD);p.locator('#vaultSubmit').click()
            expect(p.locator('#vaultLock')).to_be_visible(timeout=20000)
            p.locator('nav').get_by_role('button',name='Работа',exact=True).click()
            expect(p.locator('#site')).to_have_value('QA старый черновик')
            expect(p.locator('#rows .entry input[type=number]').nth(0)).to_have_value('7')
            expect(p.locator('#rows .entry input[type=number]').nth(1)).to_have_value('800')
            saved=p.evaluate('(key)=>JSON.parse(window.__SDEL_PERSONAL_STORE__.getItem(key))',PREFIX)
            assert saved['name']==LABEL and len(saved['records'])==1
            assert saved['records'][0]['rows'][0]['q']==3 and saved['records'][0]['rows'][0]['p']==800
            assert p.evaluate("localStorage.getItem('sdelshchik-test-v31-personal')===null")
            assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
            c.close()
            print('PASS exact previous encrypted 60-character profile, 2400 RUB saved record, 7×800 draft, no plaintext, 320px no overflow')
    finally:server.shutdown()
