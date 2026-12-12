"""Smoke test using real Chromium, fake transport only. Run after starting
VITE_SUPABASE_URL=https://feedback-fixture.invalid VITE_SUPABASE_PUBLISHABLE_KEY=fixture npm run dev -- --host 127.0.0.1 --port 4219
"""
import time
from playwright.sync_api import sync_playwright, expect
BASE = 'http://127.0.0.1:4219'
TOKEN = 'sdelshchik-test-v2:feedback-fixture.invalid:auth'
SESSION = {"access_token": "fixture_session", "refresh_token": "fixture_refresh", "expires_at": int(time.time())+3600, "user":{"id":"fixture-owner", "aud":"authenticated", "is_anonymous":False}}
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=__import__('os').environ.get('SDEL_CHROMIUM','/usr/bin/chromium'), args=['--no-sandbox'])
    def scenario(admin):
        page=browser.new_page(viewport={"width":390,"height":844})
        page.add_init_script('localStorage.setItem('+repr(TOKEN)+','+repr(__import__('json').dumps(SESSION))+')')
        seen=[]
        def intercept(route):
            method=route.request.url.split('/')[-1]
            body=route.request.post_data_json
            seen.append((method,body))
            replies={'app_feedback_is_admin':admin,'list_app_feedback':[{'id':'one','category':'bug','message':'<img src=oops> sample','app_version':'2.0','status':'new','created_at':'2026-12-01'}], 'submit_app_feedback':'receipt','update_app_feedback_status':None}
            assert method in replies, method
            route.fulfill(json=replies[method],headers={'Access-Control-Allow-Origin':'*'})
        page.route('https://feedback-fixture.invalid/**',intercept)
        return page,seen
    page,calls=scenario(False)
    page.goto(BASE+'/feedback.html')
    page.get_by_label('Тема').select_option('bug')
    page.get_by_label('Сообщение').fill('Нужна кнопка возврата')
    page.get_by_role('button',name='Отправить отзыв').click()
    expect(page.get_by_text('Спасибо! Отзыв отправлен.')).to_be_visible()
    assert calls==[('submit_app_feedback',{'p_category':'bug','p_message':'Нужна кнопка возврата','p_app_version':'2.0','p_screenshot_path':None})]
    page.goto(BASE+'/feedback.html?admin=1')
    expect(page.get_by_text('Этот раздел доступен только администратору приложения.')).to_be_visible()
    assert [name for name,_ in calls]==['submit_app_feedback','app_feedback_is_admin']
    page.close()
    page,calls=scenario(True)
    page.goto(BASE+'/feedback.html?admin=1')
    expect(page.get_by_text('<img src=oops> sample')).to_be_visible()
    page.locator('#admin-results select').select_option('fixed')
    page.get_by_role('button',name='Сохранить статус').click()
    expect(page.get_by_text('Статус сохранён.')).to_be_visible()
    assert ('update_app_feedback_status',{'p_id':'one','p_status':'fixed'}) in calls
    print('Chromium mocked: text submit, non-admin denial, admin list/safe text rendering/status update all passed')
