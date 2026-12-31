"""Run after building the isolated 3.1 prototype. Real HTTP and SW; no backend."""
from pathlib import Path
from tempfile import TemporaryDirectory
import http.server, functools, threading, os, shutil, time
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[1]
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass

def button(page,title): return page.get_by_role('button', name=title, exact=True)


def unlock(page, create=False):
    page.wait_for_selector('#vaultPassword', state='visible', timeout=60000)
    if create:
        if page.locator('#vaultProfile').is_visible():page.locator('#vaultProfile').select_option('')
        page.locator('#vaultName').fill('QA Личный профиль')
        if page.locator('#vaultProfession').is_visible():page.locator('#vaultProfession').select_option(label='Монтаж дверей')
    page.locator('#vaultPassword').fill('qa-local-vault-password-2026')
    if create: page.locator('#vaultRepeat').fill('qa-local-vault-password-2026')
    page.locator('#vaultSubmit').click()
    page.wait_for_selector('#vaultLock', state='visible', timeout=60000)

with TemporaryDirectory() as tmp:
    root=Path(tmp)
    shutil.copytree(ROOT/'web/dist',root/'test-v31')
    for path in ('preview','test-v3'):
        (root/path).mkdir()
        (root/path/'index.html').write_text('<h1>Outside prototype</h1>')
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=tmp))
    threading.Thread(target=server.serve_forever,daemon=True).start()
    base=f'http://127.0.0.1:{server.server_port}'
    with sync_playwright() as pw, pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'), args=['--no-sandbox']) as browser:
        ctx=browser.new_context(viewport={'width':360,'height':800})
        p=ctx.new_page()
        p.goto(base+'/test-v31/')
        p.wait_for_function('navigator.serviceWorker.controller !== null')
        expect(p.locator('.pwa-status')).to_contain_text('доступен без интернета')
        expect(p.locator('.pwa-update')).to_be_hidden()
        assert p.evaluate("navigator.serviceWorker.getRegistration().then(r=>r.scope)") == base+'/test-v31/'
        cached=p.evaluate("caches.keys().then(async keys=>(await Promise.all(keys.map(async k=>(await (await caches.open(k)).keys()).map(r=>r.url)))).flat())")
        assert len(cached)>=10 and all(url.startswith(base+'/test-v31/') and '?' not in url and '#' not in url and 'feedback.html' not in url and 'former.html' not in url for url in cached)
        print('PASS static cache scope and static team shell only; no feedback/recovery/query URLs')
        unlock(p,True)

        button(p,'Работа').click()
        p.locator('#site').fill('QA Offline')
        button(p,'Увеличить: Обычная дверь').click()
        p.locator('#rows .entry input[type=number]').nth(0).fill('4')
        p.locator('#rows .entry input[type=number]').nth(1).fill('800')
        ctx.set_offline(True)
        expect(p.locator('.pwa-status')).to_contain_text('Нет интернета')
        p.close()
        p=ctx.new_page()
        p.goto(base+'/test-v31/')
        unlock(p)
        button(p,'Работа').click()
        expect(p.locator('#site')).to_have_value('QA Offline')
        expect(p.locator('#rows .entry input[type=number]').nth(0)).to_have_value('4')
        print('PASS cold offline restart preserves unfinished draft')
        p.locator('#saveWorks').click()
        button(p,'История').click()
        expect(p.locator('#records .entry')).to_have_count(1)
        assert '3200' in ''.join(p.locator('#records .entry b').inner_text().split())
        p.reload()
        unlock(p)
        button(p,'История').click()
        expect(p.locator('#records .entry')).to_have_count(1)
        assert '3200' in ''.join(p.locator('#records .entry b').inner_text().split())
        ctx.set_offline(False)
        expect(p.locator('.pwa-status')).to_contain_text('доступен без интернета')
        p.reload()
        unlock(p)
        button(p,'История').click()
        expect(p.locator('#records .entry')).to_have_count(1)
        print('PASS offline 4 × 800 = 3200; restart/reconnect no duplicates')
        # Keep a second, unfinished journal draft while updating the service worker.
        button(p,'Работа').click()
        p.locator('#site').fill('QA unsent draft update')
        button(p,'Увеличить: Обычная дверь').click()
        p.locator('#rows .entry input[type=number]').nth(0).fill('8')
        p.locator('#rows .entry input[type=number]').nth(1).fill('700')
        before_update=ctx.new_page()
        before_update.goto(base+'/test-v31/team.html?open=lead')
        expect(before_update.locator('.pwa-update')).to_be_hidden()
        # Simulate the next built release with a changed cache version and page marker.
        html=root/'test-v31'/'index.html'
        sw=root/'test-v31'/'sw.js'
        old_sw=sw.read_text()
        import re
        version=re.search(r"const name = prefix \+ '([a-f0-9]+)'",old_sw).group(1)
        html.write_text(html.read_text().replace('</title>','</title><meta name="qa-next-version" content="new">',1))
        sw.write_text(old_sw.replace(version,'00000000000000000000'))
        p.evaluate('navigator.serviceWorker.getRegistration().then(r=>r.update()).then(()=>true)')
        p.wait_for_function('document.querySelector(".pwa-update") && !document.querySelector(".pwa-update").hidden')
        p.on('dialog',lambda dialog:dialog.accept())
        button(p,'Доступно обновление · обновить').click()
        p.wait_for_selector('meta[name="qa-next-version"]',state='attached')
        unlock(p)
        button(p,'История').click()
        expect(p.locator('#records .entry')).to_have_count(1)
        assert '3200' in ''.join(p.locator('#records .entry b').inner_text().split())
        assert p.evaluate('caches.keys().then(keys=>keys.filter(x=>x.startsWith("sdel-pwa:")).length)') == 1
        button(p,'Работа').click()
        expect(p.locator('#site')).to_have_value('QA unsent draft update')
        expect(p.locator('#rows .entry input[type=number]').nth(0)).to_have_value('8')
        expect(p.locator('#rows .entry input[type=number]').nth(1)).to_have_value('700')
        expect(before_update.locator('.pwa-update')).to_be_visible(timeout=20000)
        print('PASS waiting update accepted; saved record and unfinished draft preserved, stale second tab offered reload')
        # A *third* release may be waiting while the aged second tab still has
        # changedElsewhere=true from the prior activation. One click must
        # activate that real waiting worker rather than just reload the old page.
        teamhtml=root/'test-v31'/'team.html'
        teamhtml.write_text(teamhtml.read_text().replace('</title>','</title><meta name="qa-third-version" content="third">',1))
        third='11111111111111111111'
        sw.write_text(old_sw.replace(version,third))
        p.evaluate('navigator.serviceWorker.getRegistration().then(r=>r.update()).then(()=>true)')
        # Direct asynchronous state reads, not the Promise object returned
        # by a wait predicate, avoid racing installation of the new cache.
        deadline=time.monotonic()+45
        while p.evaluate('navigator.serviceWorker.getRegistration().then(r=>r.waiting?.state)')!='installed' and time.monotonic()<deadline:
            time.sleep(.2)
        assert p.evaluate('navigator.serviceWorker.getRegistration().then(r=>r.waiting?.state)')=='installed'
        before_update.on('dialog',lambda dialog:dialog.accept())
        button(before_update,'Доступно обновление · обновить').click()
        before_update.wait_for_selector('meta[name="qa-third-version"]',state='attached',timeout=30000)
        deadline=time.monotonic()+20
        while not p.evaluate('caches.keys().then(keys=>keys.length===1&&keys[0].endsWith("'+third+'"))') and time.monotonic()<deadline:
            time.sleep(.2)
        assert p.evaluate('caches.keys().then(keys=>keys.length===1&&keys[0].endsWith("'+third+'"))')
        assert not before_update.evaluate('navigator.serviceWorker.getRegistration().then(r=>!!r.waiting)')
        expect(p.locator('#site')).to_have_value('QA unsent draft update')
        expect(p.locator('#rows .entry input[type=number]').nth(0)).to_have_value('8')
        expect(p.locator('.pwa-update')).to_be_visible(timeout=15000)
        before_update.close()
        print('PASS actual waiting worker takes precedence in stale routine auth tab; third version active, old caches removed, unrelated unfinished draft remains')
        assert p.evaluate("!Object.values(localStorage).some(x=>x.includes('QA Offline')||x.includes('QA PWA'))")
        for path in ('preview','test-v3'):
            p.goto(base+'/'+path+'/')
            assert p.evaluate('navigator.serviceWorker.controller===null')
            assert p.evaluate('navigator.serviceWorker.getRegistration().then(r=>!r)')
        print('PASS no service-worker control of production or existing QA path')
        p.goto(base+'/test-v31/?open=records')
        assert p.locator('.pwa-panel').count()==0
        assert p.evaluate("caches.keys().then(async keys=>(await Promise.all(keys.map(async k=>(await (await caches.open(k)).keys()).every(r=>!r.url.includes('?'))))).every(Boolean))")
        print('PASS normal query route receives no install prompt and is not cached')
        # On routine team routes, update control is available but install prompt is not.
        for route in ('team.html?open=lead','team.html?open=join','team.html?open=records'):
            p.goto(base+'/test-v31/'+route)
            assert p.locator('.pwa-update').count()==1,route
            assert p.locator('.pwa-panel').count()==0,route
        for route in ('team.html?open=lead&code=example','team.html?open=join&object=example','team.html#access_token=example'):
            p.goto(base+'/test-v31/'+route)
            assert p.locator('.pwa-update').count()==0,route
            assert p.locator('.pwa-panel').count()==0,route
        print('PASS routine auth pages retain update control; sensitive/deep links never receive update/install prompt')
        # Full cold company routes: a static informational screen rather than
        # cached financial data or a stale authenticated application.
        ctx.set_offline(True)
        p.close()
        p=ctx.new_page()
        for route in ['team.html?open=records','team.html','team.html?open=lead','team.html?open=join']:
            p.goto(base+'/test-v31/'+route)
            expect(p.locator('#offline-company')).to_be_visible(timeout=15000)
            expect(p.locator('#offline-company')).to_contain_text('срок сессии')
            expect(p.locator('#offline-company')).to_contain_text('черновики остаются')
            assert p.locator('script').count()==0 and p.locator('input').count()==0
            assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
            assert p.url.endswith(route)
        print('PASS four corporate cold offline routes return only static information, no auth SDK or stale records')
        # Auth callbacks and unknown query strings must not be handled by the worker.
        p.close()
        for route in ['team.html?code=qa-unrelated','team.html?open=records&unknown=1','team.html?open=join&access=recover','team.html?open=records&open=lead']:
            p=ctx.new_page()
            try:
                p.goto(base+'/test-v31/'+route,timeout=5000)
                raise AssertionError('Unexpected offline navigation to sensitive/unknown route')
            except Exception as exc:
                assert 'ERR_INTERNET_DISCONNECTED' in str(exc),str(exc)
            finally:
                p.close()
        print('PASS callbacks, recovery links and unrecognized queries are not intercepted or cached')
        p=ctx.new_page()
        p.goto(base+'/test-v31/team.html?open=records')
        ctx.set_offline(False)
        p.get_by_role('link',name='Проверить связь и открыть компанию').click()
        expect(p.locator('#offline-company')).to_have_count(0)
        expect(p.locator('#status')).to_be_attached()
        assert p.url.endswith('team.html?open=records')
        assert p.evaluate("caches.keys().then(async keys=>(await Promise.all(keys.map(async k=>(await (await caches.open(k)).keys()).every(r=>!r.url.includes('?'))))).every(Boolean))")
        print('PASS reconnect opens original corporate journal route, no query cache entries')

        ctx.close()
        mobile=browser.new_context(user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',viewport={'width':360,'height':800},is_mobile=True,has_touch=True)
        p=mobile.new_page();p.goto(base+'/test-v31/')
        expect(p.locator('.pwa-panel')).to_be_visible()
        expect(p.locator('.pwa-panel')).to_contain_text('резервную копию')
        assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
        button(p,'Позже').click()
        expect(p.locator('.pwa-panel')).to_be_hidden()
        p.reload();expect(p.locator('.pwa-panel')).to_be_hidden()
        p.evaluate("dispatchEvent(new CustomEvent('sdel-install-request'))")
        expect(p.locator('.pwa-panel')).to_be_visible()
        button(p,'Позже').click(); expect(p.locator('.pwa-panel')).to_be_hidden()
        print('PASS iOS-UA instructions, 360 px and snooze; physical Safari NOT tested')
        mobile.close()
        android=browser.new_context(user_agent='Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
        p=android.new_page();p.goto(base+'/test-v31/')
        p.evaluate("""()=>{window.qaPrompt=0;const ev=new Event('beforeinstallprompt',{cancelable:true});ev.prompt=async()=>{window.qaPrompt++};ev.userChoice=Promise.resolve({outcome:'dismissed'});window.dispatchEvent(ev)}""")
        expect(p.locator('.pwa-panel')).to_be_visible()
        button(p,'Установить').click()
        assert p.evaluate('window.qaPrompt')==1
        expect(p.locator('.pwa-panel')).to_be_hidden()
        p.reload()
        p.evaluate("""()=>{const ev=new Event('beforeinstallprompt',{cancelable:true});ev.prompt=()=>Promise.resolve();ev.userChoice=Promise.resolve({outcome:'accepted'});window.dispatchEvent(ev)}""")
        expect(p.locator('.pwa-panel')).to_be_hidden()
        print('PASS simulated Android install event calls native prompt and respects decline cooldown (not physical install)')
        android.close()
        installed=browser.new_context(viewport={'width':390,'height':844},user_agent='Mozilla/5.0 (iPhone)')
        installed.add_init_script("Object.defineProperty(navigator,'standalone',{value:true,configurable:true})")
        p=installed.new_page();p.goto(base+'/test-v31/');expect(p.locator('.pwa-panel')).to_be_hidden()
        p.evaluate("dispatchEvent(new CustomEvent('sdel-install-request'))");expect(p.locator('.pwa-panel')).to_be_hidden()
        print('PASS simulated standalone launch never shows install offer')
        installed.close()
    server.shutdown()
