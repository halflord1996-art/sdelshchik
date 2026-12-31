"""Offline browser fixture. Exact production hostname and project are intercepted.
No real keys/tokens, CAPTCHAs solved or network requests sent. First two arguments
are synthetic production-v31 hCaptcha and production-v3 Turnstile dist directories.
"""
import json,sys,os
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from playwright.sync_api import sync_playwright,expect

SITE='https://sdelshchik.ru'
UP='https://qewjvqdjuqjwrxiemjie.supabase.co'
dist_h,dist_old=(Path(p).resolve() for p in sys.argv[1:3])
TYPES={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png'}
class Fixture:
 def __init__(self,dist,provider):self.dist=dist;self.provider=provider;self.auth=[];self.scripts=[];self.other=[]
 def route(self,r):
  u=urlsplit(r.request.url);origin=f'{u.scheme}://{u.netloc}'
  if origin==SITE:
   # All site requests intercepted and served from fictional build, never continued.
   path=u.path.removeprefix('/preview/') if u.path.startswith('/preview/') else u.path.removeprefix('/test-v31/')
   f=(self.dist/(path or 'index.html')).resolve()
   if not f.is_relative_to(self.dist) or not f.is_file():return r.fulfill(status=404,body='fixture missing')
   return r.fulfill(path=f,content_type=TYPES.get(f.suffix,'application/octet-stream'))
  if origin in ['https://js.hcaptcha.com','https://challenges.cloudflare.com']:
   provider='hcaptcha' if origin=='https://js.hcaptcha.com' else 'turnstile'
   self.scripts.append(provider)
   assert provider==self.provider
   callback=parse_qs(u.query).get('onload',[''])[0]
   # Emulates only the documented provider interface for fixture tests. Never
   # speaks to a CAPTCHA provider and does not represent a solved human challenge.
   body="""(()=>{
    let wid=0;
    window.fixtureCaptchaOptions={};
    window[%s]={render(m,o){
      const f=document.createElement('iframe');f.title='synthetic widget fixture';f.width=o.size==='compact'?158:200;f.height=80;m.append(f);
      window.fixtureCaptchaOptions[m.id]=o;return ++wid;
    },reset(){},remove(){document.querySelector('iframe[title="synthetic widget fixture"]')?.remove()}};
    %s
   })()"""%(json.dumps(provider),('window['+json.dumps(callback)+']()') if callback else '')
   return r.fulfill(status=200,content_type='application/javascript',body=body)
  if origin==UP:
   hdr={'access-control-allow-origin':SITE,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS,PUT','content-type':'application/json','x-supabase-api-version':'2024-01-01','access-control-expose-headers':'x-supabase-api-version'}
   if r.request.method=='OPTIONS':return r.fulfill(status=204,headers=hdr)
   self.auth.append((u.path,r.request.post_data_json))
   # Explicit server rejection, including a cached old Turnstile client after a
   # hypothetical hCaptcha switch. No successful Auth ever returned.
   return r.fulfill(status=400,headers=hdr,body=json.dumps({'code':'captcha_failed','error_code':'captcha_failed','msg':'fixture mismatch'}))
  self.other.append(origin);return r.abort()

def token(page,slot='auth',value='synthetic-fixture-token'):
 page.evaluate('([slot,value])=>window.fixtureCaptchaOptions[slot+"-captcha-widget"].callback(value)',[slot,value])

with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/tmp/chromium'),args=['--no-sandbox']) as browser:
 for provider,dist in [('hcaptcha',dist_h),('turnstile',dist_old)]:
  f=Fixture(dist,provider);c=browser.new_context(viewport={'width':390,'height':844},service_workers='block');c.route('**/*',f.route);p=c.new_page();p.set_default_timeout(15000)
  p.goto(SITE+'/preview/team.html?open=lead');expect(p.locator('#auth-captcha iframe')).to_be_visible()
  assert f.scripts==[provider]
  p.locator('#email').fill('fixture@example.invalid');p.locator('#password').fill('fixture-password-long')
  if provider=='hcaptcha':
   expect(p.locator('#auth-captcha-status')).to_contain_text('Я человек')
   assert 'пройдена' not in p.locator('#auth-captcha-status').inner_text()
  p.locator('#auth-form button[value=signin]').click();expect(p.locator('#status')).to_contain_text('Пройди проверку')
  assert not f.auth
  token(p);expect(p.locator('#auth-captcha-status')).to_contain_text('Проверка пройдена')
  p.locator('#auth-form button[value=signin]').click();expect(p.locator('#status')).to_contain_text('Сервер не подтвердил проверку')
  assert len(f.auth)==1 and f.auth[0][0]=='/auth/v1/token' and f.auth[0][1]['gotrue_meta_security']['captcha_token']=='synthetic-fixture-token'
  assert p.locator('#workspace').is_hidden()
  p.locator('#auth-form button[value=signin]').click();expect(p.locator('#status')).to_contain_text('Пройди проверку');assert len(f.auth)==1
  print('PASS',provider,'leader readiness, one form token; rejected server response, no session and no token replay',flush=True)
  if provider=='hcaptcha':
   p.goto(SITE+'/preview/team.html?open=join');expect(p.locator('#join-captcha iframe')).to_be_visible();expect(p.locator('#join-captcha-status')).to_contain_text('Я человек')
   p.locator('#v3-token').fill('ab'*32);p.locator('#join-form button.primary').click()
   expect(p.locator('#status')).to_contain_text('Пройди проверку');assert len(f.auth)==1
   token(p,'join');p.locator('#join-form button.primary').click();expect(p.locator('#status')).to_contain_text('Сервер не подтвердил проверку')
   assert len(f.auth)==2 and f.auth[-1][0]=='/auth/v1/signup';assert p.locator('#profile-panel').is_hidden()
   print('PASS hcaptcha master join required/rejected without a session; invitation RPC not invoked',flush=True)
  c.close()
 # Candidate build at wrong release path must refuse before loading provider.
 f=Fixture(dist_h,'hcaptcha');c=browser.new_context(service_workers='block');c.route('**/*',f.route);p=c.new_page()
 p.goto(SITE+'/test-v31/team.html?open=lead');expect(p.locator('#status')).to_contain_text('не по своему адресу')
 assert not f.auth and not f.scripts
 print('PASS prod-shaped bundle copied to test path refuses before requesting a provider or backend',flush=True)
 c.close()
