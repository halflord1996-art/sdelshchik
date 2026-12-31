"""Browser regression of loading/ready/challenge/error status only.

All assets and provider callbacks are simulated locally. No CAPTCHA is solved,
no real token generated, and no provider/Auth network requests are continued.
Run: v31-captcha-status.py turnstile-build hcaptcha-build [--expect-old-turnstile]
"""
import argparse,json,os
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from playwright.sync_api import sync_playwright,expect

ap=argparse.ArgumentParser()
ap.add_argument('turnstile',type=Path);ap.add_argument('hcaptcha',type=Path)
ap.add_argument('--expect-old-turnstile',action='store_true')
args=ap.parse_args()
SITE='https://sdelshchik.ru'; PREFIX='/test-v31/'
TYPES={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png'}
providers=(('turnstile',args.turnstile.resolve()),('hcaptcha',args.hcaptcha.resolve()))
with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox']) as browser:
 for provider,dist in providers:
  for mode,slot in [('lead','auth'),('join','join')]:
   for theme in ('green','light','dark','emerald'):
    auth_attempts=[];provider_requests=[]
    c=browser.new_context(viewport={'width':320,'height':568},is_mobile=True,has_touch=True,service_workers='block')
    c.add_init_script("localStorage.setItem('sdelshchik-test-v31-theme',"+json.dumps(theme)+")")
    def route(r):
     u=urlsplit(r.request.url);origin=f'{u.scheme}://{u.netloc}'
     if origin==SITE and u.path.startswith(PREFIX):
      f=(dist/(u.path.removeprefix(PREFIX) or 'index.html')).resolve()
      if not f.is_relative_to(dist) or not f.is_file():return r.fulfill(status=404,body='fixture missing')
      return r.fulfill(path=f,content_type=TYPES.get(f.suffix,'application/octet-stream'))
     if origin in ('https://js.hcaptcha.com','https://challenges.cloudflare.com'):
      expected='hcaptcha' if origin=='https://js.hcaptcha.com' else 'turnstile'
      assert provider==expected;provider_requests.append(expected)
      callback=parse_qs(u.query).get('onload',[''])[0]
      body="""(()=>{window.fixtureEvents=[];window[%s]={
      render(m,o){const f=document.createElement('iframe');f.title='synthetic visual fixture';f.width=o.size==='compact'?158:200;f.height=o.size==='compact'?138:80;m.append(f);window.fixtureEvents.push(o);return window.fixtureEvents.length;},
      reset(){},remove(){document.querySelector('iframe[title="synthetic visual fixture"]')?.remove()}
      };%s})()"""%(json.dumps(provider),('window['+json.dumps(callback)+']()') if callback else '')
      return r.fulfill(status=200,content_type='application/javascript',body=body)
     if u.path.startswith('/auth/v1/'):auth_attempts.append((u.path,r.request.method))
     return r.abort()
    c.route('**/*',route);p=c.new_page();p.set_default_timeout(15000)
    p.goto(SITE+PREFIX+'team.html?open='+mode)
    status=p.locator('#'+slot+'-captcha-status');mount=p.locator('#'+slot+'-captcha-widget iframe')
    expect(mount).to_be_visible()
    expect(p.locator('html')).to_have_attribute('data-sdel-theme',theme)
    if provider=='turnstile' and args.expect_old_turnstile:
     expect(status).to_contain_text('Загружаю проверку безопасности')
     print('REPRODUCED old Turnstile',mode,theme,'rendered widget with loading label',flush=True)
    else:
     ready_text='Я человек' if provider=='hcaptcha' else 'Дождись завершения проверки'
     expect(status).to_contain_text(ready_text)
     assert 'пройдена' not in status.inner_text()
    assert len(provider_requests)==1
    if mode=='lead':
     p.locator('#email').fill('fixture@example.invalid');p.locator('#password').fill('fixture-password-long')
     p.locator('#auth-form button[value=signin]').click()
    else:
     p.locator('#v3-token').fill('ab'*32);p.locator('#join-form button.primary').click()
    expect(p.locator('#status')).to_contain_text('Пройди проверку')
    assert not auth_attempts
    if provider=='hcaptcha':
     p.evaluate("window.fixtureEvents.at(-1)['open-callback']()")
     expect(status).to_contain_text('открывшемся окне')
     p.evaluate("window.fixtureEvents.at(-1)['close-callback']()")
     expect(status).to_contain_text('Я человек')
    p.evaluate("window.fixtureEvents.at(-1)['error-callback']('network-error')")
    expect(status).to_contain_text('по сети')
    expect(p.locator('#'+slot+'-captcha-retry')).to_be_visible()
    p.locator('#'+slot+'-captcha-retry').click()
    expect(mount).to_be_visible()
    if provider=='turnstile' and args.expect_old_turnstile:
     expect(status).to_contain_text('Загружаю проверку безопасности')
    else:
     expect(status).to_contain_text(ready_text)
    # The old, disposed widget may not update the current UI.
    p.evaluate("window.fixtureEvents[0].callback('outdated-fixture-value')")
    assert 'пройдена' not in status.inner_text()
    # Synthetic callback demonstrates only the displayed success state.
    # Do NOT submit it or exercise a real verification service.
    p.evaluate("window.fixtureEvents.at(-1).callback('synthetic-ui-only-value')")
    expect(status).to_have_text('Проверка пройдена.')
    expect(p.locator('#'+slot+'-captcha-retry')).to_be_hidden()
    assert not auth_attempts
    assert p.evaluate('document.documentElement.scrollWidth')<=320
    print('PASS local callback state',provider,mode,theme,'without Auth calls or a real token',flush=True)
    c.close()
