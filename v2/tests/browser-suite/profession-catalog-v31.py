"""Run against an already-built v3.1 isolated static personal frontend.
Real Chromium controls and local storage, no network/production data.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
import http.server, functools, os, shutil, threading
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[2]
KEY='sdelshchik-test-v31-personal'
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass

def button(page,label): return page.get_by_role('button',name=label,exact=True)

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
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=tmp))
    threading.Thread(target=server.serve_forever,daemon=True).start()
    base=f'http://127.0.0.1:{server.server_port}/test-v31/'
    try:
        with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox']) as browser:
            context=browser.new_context(viewport={'width':360,'height':800})
            p=context.new_page(); p.on('dialog',lambda dialog:dialog.accept())
            p.goto(base);unlock(p,True)

            button(p,'Прайс').click()
            first=p.locator('#rateRows .entry').filter(has_text='Обычная дверь')
            expect(first.locator('input')).to_have_value('')
            first.locator('input').fill('875');first.locator('input').press('Tab')
            removed=p.locator('#rateRows .entry').filter(has_text='Полуторка')
            removed.get_by_role('button',name='Удалить: Полуторка',exact=True).click()
            expect(removed).to_have_count(0)
            p.get_by_text('Добавить из шаблона профессии',exact=True).click()
            p.locator('#templateRateSelect').select_option(label='Полуторка · шт.')
            button(p,'Добавить').click()
            expect(removed.locator('input')).to_have_value('')
            expect(first.locator('input')).to_have_value('875')
            assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
            p.reload();unlock(p);button(p,'Прайс').click()
            expect(first.locator('input')).to_have_value('875');expect(removed.locator('input')).to_have_value('')
            button(p,'Работа').click();button(p,'Увеличить: Обычная дверь').click()
            p.locator('#rows .entry input[type=number]').nth(0).fill('4')
            total=p.locator('#total');assert '3500' in ''.join(total.inner_text().split())
            p.locator('#saveWorks').click()
            journal=p.evaluate('(key)=>JSON.parse(window.__SDEL_PERSONAL_STORE__.getItem(key))',KEY)
            assert journal['records'][0]['rows'][0]['p']==875
            assert journal['rates'][0][1]==875
            print('PASS 360px: empty prices, editable personal rate, delete/restore one template work, retained price after reload, save 4 × 875 = 3500 ₽')
            context.close()
    finally:server.shutdown()
