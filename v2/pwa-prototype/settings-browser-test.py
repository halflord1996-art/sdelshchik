"""Browser checks for isolated v3.1 settings. No network backend or real accounts."""
import functools, http.server, os, shutil, threading, json
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1]
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass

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
    shutil.copytree(ROOT/'web/dist',Path(tmp)/'test-v31')
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=tmp))
    threading.Thread(target=server.serve_forever,daemon=True).start()
    url=f'http://127.0.0.1:{server.server_port}/test-v31/'
    with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox']) as browser:
        ctx=browser.new_context(viewport={'width':360,'height':800},accept_downloads=True)
        page=ctx.new_page()
        page.goto(url)
        unlock(page,True)
        page.wait_for_selector('#sdel-settings-open')
        page.get_by_role('button',name='Настройки',exact=True).click()
        d=page.locator('#sdel-settings-dialog')
        expect(d).to_be_visible()
        version=page.locator('meta[name=sdel-build-version]').get_attribute('content') if page.locator('meta[name=sdel-build-version]').count() else '3.1'
        expect(d.get_by_text(f'Сдельщик {version} · тестовая версия')).to_be_visible()
        expect(d.get_by_role('link',name='Помочь улучшить приложение')).to_be_visible()
        expect(d.get_by_role('link',name='Восстановить доступ мастера')).to_have_attribute('href','./team.html?open=join&access=recover')
        expect(d.locator('[data-sdel-install-action]')).to_be_visible()
        d.get_by_label('Имя',exact=True).fill('Проба имени')
        d.get_by_role('button',name='Сохранить имя').click()
        expect(d.get_by_role('status')).to_have_text('Имя сохранено.')
        d.get_by_role('button',name='Закрыть').click()

        page.get_by_role('button',name='Настройки',exact=True).click()
        expect(d.get_by_label('Имя',exact=True)).to_have_value('Проба имени')
        d.get_by_label('Имя',exact=True).fill('Проверенный мастер')
        d.get_by_role('button',name='Сохранить имя').click()
        expect(d.get_by_role('status')).to_have_text('Имя сохранено.')
        print('PASS personal settings, first-time profile handoff, existing profile rename')
        for theme in ['green','light','dark','emerald']:
            d.locator('#sdel-appearance-theme').select_option(theme)
            expect(page.locator('html')).to_have_attribute('data-sdel-theme',theme)
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            assert d.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            assert page.locator('#sdel-appearance-theme').count()==1
        print('PASS all four themes; 360px no overflow, one appearance selector')
        export=d.get_by_role('button',name='Экспорт данных JSON',exact=True)
        assert page.get_by_role('button',name='Экспорт данных JSON',exact=True).count()==1
        with page.expect_download() as downloaded: export.click()
        archive=json.loads(Path(downloaded.value.path()).read_text())
        assert archive['name']=='Проверенный мастер' and isinstance(archive['records'],list)
        print('PASS existing personal backup is accessible from settings, no duplicate control')
        page.evaluate("window.settingsEvents=0;window.addEventListener('sdel-install-request',()=>window.settingsEvents++)")
        d.locator('[data-sdel-install-action]').click()
        assert page.evaluate('window.settingsEvents')==1
        expect(d).to_be_hidden()
        page.reload()
        unlock(page)
        page.get_by_role('button',name='Настройки',exact=True).click()
        expect(d.get_by_label('Имя',exact=True)).to_have_value('Проверенный мастер')
        expect(d.locator('#sdel-appearance-theme')).to_have_value('emerald')
        print('PASS persistence after reload and manual-install event (system installation tested separately)')
        page.goto(url+'team.html?open=lead')
        page.wait_for_selector('#sdel-settings-open')
        page.get_by_role('button',name='Настройки',exact=True).click()
        expect(d.locator('[data-sdel-install-action]')).to_be_visible()
        expect(d.get_by_role('link',name='Помочь улучшить приложение')).to_have_attribute('href','./feedback.html?from=crew')
        expect(d.locator('#sdel-appearance-theme')).to_have_value('emerald')
        print('PASS team unauthenticated settings and cross-view theme')
        d.get_by_role('button',name='Закрыть').click()
        # Explicit fixture simulates visibility only. Does not authenticate, access or modify any data.
        page.evaluate("""() => {document.getElementById('workspace').hidden=false;
          document.getElementById('profile-panel').hidden=false;
          document.getElementById('home-panel').hidden=true;document.getElementById('return-dashboard').hidden=false;
          document.getElementById('manage-companies').hidden=false}""")
        profile=page.locator('#profile-panel')
        expect(profile.get_by_role('heading',name='Настройки',exact=True)).to_be_visible()
        expect(profile.locator('#sdel-appearance-theme')).to_be_visible()
        expect(profile.locator('[data-sdel-install-action]')).to_be_visible()
        expect(profile.locator('#sdel-settings-company-export')).to_be_visible()
        expect(profile.locator('#sdel-settings-my-companies')).to_be_hidden()
        assert page.locator('#sdel-appearance-theme').count()==1
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        print('PASS team profile settings DOM projection (fixture only, no real authentication)')
        ctx.close()
    server.shutdown()
