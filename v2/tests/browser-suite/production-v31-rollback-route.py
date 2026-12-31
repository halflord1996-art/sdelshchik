"""Actual rollback entry-link browser regression, synthetic build and isolated origin.
All requests intercepted; never contacts production Supabase or a CAPTCHA vendor.
The synthetic widget has no challenge token and never authenticates.
Pass an assembled rollback directory; --expect-blocked shows the old regression.
"""
import argparse,json,os
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from playwright.sync_api import sync_playwright,expect

parser=argparse.ArgumentParser()
parser.add_argument('rollback',type=Path)
parser.add_argument('--expect-blocked',action='store_true')
args=parser.parse_args()
dist=args.rollback.resolve()
site='https://sdelshchik.ru'
hostile='https://untrusted.invalid'
types={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png'}
draft_key='["sdelshchik-production-v2:fixture","crew","master"]:encrypted-drafts'
draft_value='synthetic-encrypted-marker-not-real-draft'
requests=[]
widgets=[]

def route(r):
 u=urlsplit(r.request.url);origin=f'{u.scheme}://{u.netloc}'
 if origin in (site,hostile):
  # Deliberately serve the same recovery assets even on invalid paths; test
  # runtime guard rejection instead of simply proving a missing HTTP file.
  if u.path.startswith('/preview/'):
   relative=u.path.removeprefix('/preview/')
   if relative.startswith('other-recovery/') or relative.startswith('recovery-v31-evil/'):
    relative='recovery-v31/'+relative.split('/',1)[1]
   if relative=='recovery-v31/other.html':
    relative='recovery-v31/team.html'
  elif u.path.startswith('/test-v31/'):
   relative='recovery-v31/'+u.path.removeprefix('/test-v31/')
  else:return r.fulfill(status=404,body='fixture path absent')
  f=(dist/(relative or 'index.html')).resolve()
  if not f.is_relative_to(dist) or not f.is_file():return r.fulfill(status=404,body='fixture missing')
  return r.fulfill(path=f,content_type=types.get(f.suffix,'application/octet-stream'))
 if origin in ('https://js.hcaptcha.com','https://challenges.cloudflare.com'):
  provider='hcaptcha' if origin=='https://js.hcaptcha.com' else 'turnstile'
  widgets.append(provider)
  callback=parse_qs(u.query).get('onload',[''])[0]
  # No fake positive token. Just a deterministic readiness/render fixture.
  body="""(()=>{window[%s]={render(m){const f=document.createElement('iframe');f.title='synthetic fixture';m.append(f);return 'widget';},reset(){},remove(){}};%s})()"""%(json.dumps(provider),('window['+json.dumps(callback)+']()') if callback else '')
  return r.fulfill(status=200,content_type='application/javascript',body=body)
 if u.hostname and u.hostname.endswith('.supabase.co'):
  requests.append((r.request.method,u.path))
 return r.abort()

with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/tmp/chromium'),args=['--no-sandbox']) as browser:
 ctx=browser.new_context(service_workers='block',viewport={'width':390,'height':844})
 ctx.route('**/*',route)
 p=ctx.new_page()
 p.goto(site+'/preview/team.html?open=records')
 p.evaluate('([k,v])=>localStorage.setItem(k,v)',[draft_key,draft_value])
 p.reload()
 link=p.get_by_role('link',name='Открыть защищённые черновики',exact=True)
 expect(link).to_be_visible()
 link.click()
 p.wait_for_url(site+'/preview/recovery-v31/team.html?open=records')
 assert p.evaluate('(k)=>localStorage.getItem(k)',draft_key)==draft_value
 if args.expect_blocked:
  expect(p.locator('#status')).to_contain_text('не по своему адресу')
  assert p.locator('#workspace').is_hidden()
  assert 'hcaptcha' not in widgets
  assert not requests
  print('REPRODUCED: actual rollback link opens nested team page but hCaptcha route guard blocks before auth')
 else:
  expect(p.locator('#join-form')).to_be_visible()
  expect(p.locator('#join-captcha iframe')).to_be_visible()
  expect(p.locator('#join-captcha-status')).to_contain_text('Я человек')
  assert 'не по своему адресу' not in p.locator('#status').inner_text()
  assert p.locator('#dashboard-panel').is_hidden()
  assert widgets.count('hcaptcha')==1 and not requests
  p.locator('#v3-token').fill('ab'*32)
  p.locator('#join-form button.primary').click()
  expect(p.locator('#status')).to_contain_text('Пройди проверку')
  assert not requests and p.locator('#dashboard-panel').is_hidden()
  assert p.evaluate('(k)=>localStorage.getItem(k)',draft_key)==draft_value
  print('PASS old 3.0 rollback link -> nested 3.1 team: normal protected route; no token, no request, no dashboard; draft marker intact')
  p.goto(site+'/preview/recovery-v31/team.html?open=lead')
  expect(p.locator('#auth-form')).to_be_visible()
  expect(p.locator('#auth-captcha iframe')).to_be_visible()
  p.locator('#email').fill('fixture@example.invalid')
  p.locator('#password').fill('synthetic fixture password')
  p.locator('#auth-form button[value=signin]').click()
  expect(p.locator('#status')).to_contain_text('Пройди проверку')
  assert not requests and p.locator('#dashboard-panel').is_hidden()
  print('PASS nested leader route retains CAPTCHA requirement; no token or credentials sent')
  for invalid in (
   hostile+'/preview/recovery-v31/team.html?open=records',
   site+'/test-v31/team.html?open=records',
   site+'/preview/recovery-v31-evil/team.html?open=records',
   site+'/preview/other-recovery/team.html?open=records',
   site+'/preview/recovery-v31/other.html?open=records',
  ):
   count=len(widgets)
   p.goto(invalid)
   expect(p.locator('#status')).to_contain_text('не по своему адресу')
   assert not requests and len(widgets)==count and p.locator('#workspace').is_hidden()
   print('PASS reject wrong origin/path before provider or backend:',invalid)
 ctx.close()
