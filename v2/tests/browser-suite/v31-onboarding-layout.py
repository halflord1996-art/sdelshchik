"""Local browser regression for protected personal onboarding and mobile UI.
Run against a built, PWA-packaged test-v31 directory; no production or Supabase.
Pass the previous build plus --baseline to confirm old problems without failing.
"""
from pathlib import Path
import argparse, functools, http.server, os, re, shutil, threading
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright, expect

SIZES=((320,568),(360,800),(375,812),(390,844),(430,932),(1366,900))
THEMES=('green','light','dark','emerald')
PERSONAL_TABS=('Главная','Работа','История','Объекты','Прайс')
PASSWORD='Synthetic local QA password 2026'
LABEL='QA Монтажник'
KEY='sdelshchik-test-v31-personal'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass

def btn(p,name): return p.get_by_role('button',name=name,exact=True)
def set_theme(p,theme):
    p.locator('#sdel-settings-open').click()
    d=p.locator('#sdel-settings-dialog')
    d.locator('#sdel-appearance-theme').select_option(theme)
    expect(p.locator('html')).to_have_attribute('data-sdel-theme',theme)
    assert d.evaluate('e=>e.scrollWidth<=e.clientWidth+1'),theme
    d.get_by_role('button',name='Закрыть',exact=True).click()

def measure(p,personal):
    return p.evaluate("""personal=>{
      const gear=document.querySelector('#sdel-settings-open');
      const g=gear.getBoundingClientRect();
      const textRects=e=>{const range=document.createRange();range.selectNodeContents(e);return Array.from(range.getClientRects())};
      const overlaps=r=>r.right>g.left+.5&&r.left<g.right-.5&&r.bottom>g.top+.5&&r.top<g.bottom-.5;
      const nodes=personal?[document.querySelector('main h1'),document.querySelector('main > small'),document.querySelector('#vaultLock')]:[document.querySelector('main header h1'),document.querySelector('main header p'),document.querySelector('main header a')];
      const intersecting=nodes.filter(Boolean).filter(e=>textRects(e).some(overlaps)).map(e=>e.textContent);
      const nav=personal?document.querySelector('main > nav'):null;
      const broken=nav?[...nav.querySelectorAll('button')].filter(e=>{
        const r=e.getBoundingClientRect();
        return new Set(textRects(e).map(t=>Math.round(t.top))).size!==1||r.width<43.9||r.height<43.9;
      }).map(e=>e.textContent):[];
      return {overflow:document.documentElement.scrollWidth>innerWidth,intersecting,broken,
        navOverflow:!!nav&&nav.scrollWidth>nav.clientWidth+1,gearSize:g.width>=44&&g.height>=44};
    }""",personal)

def check_layout(p,personal,baseline,context):
    result=measure(p,personal)
    passed=not (result['overflow'] or result['intersecting'] or result['broken'] or result['navOverflow']) and result['gearSize']
    if not passed:
        print('LAYOUT FAIL',context,result,flush=True)
    if not baseline: assert passed,(context,result)
    return passed

def open_gate(p,create=True,label=LABEL):
    expect(p.locator('#sdel-personal-gate')).to_be_visible()
    expect(p.locator('main')).to_be_hidden()
    if create:
        if p.locator('#vaultProfile').is_visible():p.locator('#vaultProfile').select_option('')
        p.locator('#vaultName').fill(label)
        if p.locator('#vaultProfession').is_visible():p.locator('#vaultProfession').select_option(label='Монтаж дверей')
    else:p.locator('#vaultProfile').select_option(label=label)
    p.locator('#vaultPassword').fill(PASSWORD)
    if create:p.locator('#vaultRepeat').fill(PASSWORD)
    p.locator('#vaultSubmit').click()
    expect(p.locator('#sdel-personal-gate')).to_have_count(0,timeout=20000)

parser=argparse.ArgumentParser()
parser.add_argument('build',type=Path)
parser.add_argument('--baseline',action='store_true')
args=parser.parse_args()
with TemporaryDirectory() as tmp:
    shutil.copytree(args.build,Path(tmp)/'test-v31')
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=tmp))
    threading.Thread(target=server.serve_forever,daemon=True).start()
    origin=f'http://127.0.0.1:{server.server_port}'
    base=origin+'/test-v31/'
    try:
        with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox']) as browser:
            c=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
            c.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
            p=c.new_page(); p.goto(base)
            gate=p.locator('#sdel-personal-gate')
            expect(gate).to_be_visible()
            if not args.baseline:
                expect(gate.get_by_text('Выполнил работу — сразу узнал, сколько заработал.')).to_be_visible()
                expect(gate.get_by_role('heading',name='Работаю самостоятельно')).to_be_visible()
                expect(gate.locator('.vault-browser-note')).to_contain_text('в разных браузерах данные могут храниться отдельно')
                assert gate.locator('.vault-browser-note').bounding_box()['y']<gate.get_by_role('link',name='Подключаюсь к бригаде').bounding_box()['y']
                expect(gate.get_by_role('link',name='Подключаюсь к бригаде')).to_have_attribute('href','./team.html?open=join')
                expect(gate.get_by_role('link',name='Руководитель бригады')).to_have_attribute('href','./team.html?open=lead')
                warning=gate.locator('#vaultPasswordHint')
                expect(warning).to_contain_text('локальные данные восстановить невозможно')
                assert warning.bounding_box()['y']<gate.locator('#vaultSubmit').bounding_box()['y']
                for w,h in SIZES:
                    p.set_viewport_size({'width':w,'height':h})
                    assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
            # Three entries, one submit, profession, object, price, + x 3, save.
            actions=4+int(p.locator('#vaultProfession').is_visible())
            open_gate(p)
            prefilled=p.locator('#firstName').input_value()
            print('NAME PREFILL',repr(prefilled),flush=True)
            if args.baseline:
                if not prefilled:p.locator('#firstName').fill(LABEL);actions+=1
            else:expect(p.locator('#firstName')).to_have_value(LABEL)
            if not p.locator('#day').is_visible():p.locator('#welcomeJobs').get_by_role('button',name='Монтаж дверей',exact=True).click();actions+=1
            print('DIRECT WORK',p.locator('#day').is_visible(),flush=True)
            if args.baseline:
                if not p.locator('#day').is_visible():btn(p,'Работа').click();actions+=1
            else:expect(p.locator('#day')).to_be_visible()
            p.locator('#site').fill('QA '+('ДлинноеНазвание'*8));actions+=1
            p.get_by_label('Расценка: Обычная дверь').fill('800');actions+=1
            # Blur triggers the existing price change handler; simulated user action
            # is pressing +, not a separate explicit blur.
            for _ in range(3):btn(p,'Увеличить: Обычная дверь').click();actions+=1
            expect(p.locator('#total')).to_contain_text(re.compile(r'2\s*400'))
            p.locator('#saveWorks').click();actions+=1
            btn(p,'История').click()
            expect(p.locator('#records .entry')).to_have_count(1)
            expect(p.locator('#records .entry b')).to_contain_text(re.compile(r'2\s*400'))
            journal=p.evaluate('(key)=>JSON.parse(window.__SDEL_PERSONAL_STORE__.getItem(key))',KEY)
            assert journal['name']==LABEL and journal['records'][0]['rows'][0]['q']==3
            assert journal['records'][0]['rows'][0]['p']==800
            print('FIRST RECORD PASS',actions,'input/click actions (not elapsed human time), 3×800=2400 ₽',flush=True)
            # Long unspaced catalog labels must wrap within the work and rate cards.
            if not args.baseline:
                long_work='QA '+('ОченьДлиннаяРабота'*5)
                btn(p,'Прайс').click()
                p.locator('#newName').fill(long_work)
                p.locator('#newUnit').fill('шт.')
                p.locator('#newPrice').fill('100')
                btn(p,'Добавить работу').click()
                expect(p.locator('#rateRows')).to_contain_text(long_work)
                btn(p,'Работа').click()
                expect(p.locator('#quickRates')).to_contain_text(long_work)
                # Reduced viewport only: does not simulate the platform's actual
                # keyboard, but checks that the save control can still be reached.
                p.set_viewport_size({'width':320,'height':300})
                p.locator('#site').focus()
                p.locator('#saveWorks').scroll_into_view_if_needed()
                assert p.locator('#saveWorks').evaluate('e=>{const r=e.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===e}')
                assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
                print('LONG WORK + REDUCED VIEWPORT SAVE PASS (not actual phone keyboard)',flush=True)
            personal_ok=personal_total=0
            for w,h in SIZES:
                p.set_viewport_size({'width':w,'height':h})
                for theme in THEMES:
                    set_theme(p,theme)
                    for view in PERSONAL_TABS:
                        p.locator('nav').get_by_role('button',name=view,exact=True).click()
                        personal_total+=1;personal_ok+=check_layout(p,True,args.baseline,(w,h,theme,view))
            print('PERSONAL MATRIX',personal_ok,'/',personal_total,flush=True)
            # Verify optional rename after the first record, retained on reopen.
            p.locator('#sdel-settings-open').click();d=p.locator('#sdel-settings-dialog')
            if not args.baseline:expect(d.get_by_text(re.compile('встроенного браузера, обычного браузера и установленного приложения'))).to_be_visible()
            d.get_by_label('Имя',exact=True).fill('QA другое имя')
            d.get_by_role('button',name='Сохранить имя').click()
            expect(d.get_by_role('status')).to_have_text('Имя сохранено.')
            d.get_by_role('button',name='Закрыть',exact=True).click()
            p.reload();open_gate(p,False)
            p.locator('#sdel-settings-open').click()
            expect(d.get_by_label('Имя',exact=True)).to_have_value('QA другое имя')
            d.get_by_role('button',name='Закрыть',exact=True).click()
            btn(p,'История').click();expect(p.locator('#records .entry')).to_have_count(1)
            print('REOPEN/RENAME PASS',flush=True)
            team_ok=team_total=0
            for route,form in [('team.html?open=lead','#auth-form'),('team.html?open=join','#join-form')]:
                p.goto(base+route);expect(p.locator(form)).to_be_visible()
                for w,h in SIZES:
                    p.set_viewport_size({'width':w,'height':h})
                    for theme in THEMES:
                        set_theme(p,theme)
                        team_total+=1;team_ok+=check_layout(p,False,args.baseline,(w,h,theme,route))
            print('UNAUTHENTICATED TEAM FORMS MATRIX',team_ok,'/',team_total,'(network blocked; not auth)',flush=True)
            c.close()
    finally: server.shutdown()
