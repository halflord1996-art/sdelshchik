"""Fresh custom profession and mismatched password refusal in a packaged
test-v31 build. Only localhost and synthetic data."""
import argparse,functools,http.server,os,shutil,threading
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright,expect
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
parser=argparse.ArgumentParser()
parser.add_argument('build',type=Path)
args=parser.parse_args()
with TemporaryDirectory() as temp:
    shutil.copytree(args.build,Path(temp)/'test-v31')
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=temp))
    threading.Thread(target=server.serve_forever,daemon=True).start()
    base=f'http://127.0.0.1:{server.server_port}/test-v31/'
    try:
        with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox']) as b:
            c=b.new_context(viewport={'width':360,'height':800})
            c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(base) else r.abort())
            p=c.new_page();p.goto(base);expect(p.locator('#vaultProfession')).to_be_visible()
            assert p.locator('#vaultProfession option').count()==22
            p.locator('#vaultName').fill('QA своё');p.locator('#vaultProfession').select_option(label='Своё направление')
            p.locator('#vaultCustomProfession').fill('QA Нестандартная работа')
            p.locator('#vaultPassword').fill('QA password 123')
            p.locator('#vaultRepeat').fill('QA password 456')
            p.locator('#vaultSubmit').click()
            expect(p.locator('#sdel-personal-gate')).to_contain_text('Пароли не совпадают.')
            assert p.evaluate("!Object.keys(localStorage).some(k=>k.includes(':vault:'))")
            p.locator('#vaultRepeat').fill('QA password 123')
            p.locator('#vaultSubmit').click();expect(p.locator('#day')).to_be_visible(timeout=20000)
            expect(p.locator('#jobTitle')).to_have_text('QA Нестандартная работа');expect(p.locator('#emptyCatalog')).to_be_visible()
            actual=p.evaluate("JSON.parse(window.__SDEL_PERSONAL_STORE__.getItem('sdelshchik-test-v31-personal'))")
            assert actual['name']=='QA своё' and actual['activeJob']=='QA Нестандартная работа' and not actual['records']
            assert p.evaluate("localStorage.getItem('sdelshchik-test-v31-personal')===null")
            c.close()
            print('PASS 20 predefined professions + custom, password mismatch creates no vault, custom Work stored encrypted')
    finally:server.shutdown()
