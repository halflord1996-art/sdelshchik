"""Hosted test project only. Uses previously provisioned synthetic leader, creates a uniquely named QA crew and one anonymous QA master. Never points to production. No credentials in output."""
import os, json, time
from urllib.parse import urlsplit
from urllib.request import Request,urlopen
from urllib.error import HTTPError,URLError
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
BASE='http://127.0.0.1:4173';UP='https://mfrlvfcizyzdasvlifde.supabase.co';DIST=Path(os.environ.get('SDEL_DIST',Path(__file__).resolve().parents[2]/'web/dist')).resolve();CALLS=[]
def route(r):
 u=urlsplit(r.request.url);origin=f'{u.scheme}://{u.netloc}'
 if origin==BASE:
  p=(DIST/(u.path.lstrip('/') or 'index.html')).resolve()
  if not p.is_relative_to(DIST) or not p.is_file():return r.fulfill(status=404,body='missing')
  return r.fulfill(path=p,content_type={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css'}.get(p.suffix,'application/octet-stream'))
 if origin!=UP or not u.path.startswith(('/auth/v1/','/rest/v1/')):return r.abort()
 hdr={'access-control-allow-origin':BASE,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS,PATCH,DELETE','access-control-expose-headers':'content-range,x-supabase-api-version'}
 if r.request.method=='OPTIONS':return r.fulfill(status=204,headers=hdr)
 q=Request(r.request.url,data=r.request.post_data_buffer,headers={k:v for k,v in r.request.headers.items() if k.lower() in {'apikey','authorization','accept','content-type','prefer','accept-profile','content-profile','x-supabase-api-version','x-client-info'}},method=r.request.method)
 try:
  with urlopen(q,timeout=18) as res:code=res.status;data=res.read();hdr.update({k:v for k,v in res.headers.items() if k.lower() in {'content-type','content-range','x-supabase-api-version'}})
 except HTTPError as e:code=e.code;data=e.read();hdr['content-type']='application/json'
 except (URLError,TimeoutError):code=502;data=b'{"message":"test upstream unavailable"}';hdr['content-type']='application/json'
 CALLS.append((u.path,code));print(u.path,code,flush=True);r.fulfill(status=code,headers=hdr,body=data)
with sync_playwright() as pw:
 with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as b:
  c=b.new_context(viewport={'width':390,'height':844});c.route('**/*',route);p=c.new_page();p.goto(BASE+'/team.html?open=lead');p.locator('#email').fill(os.environ['SDEL_QA_LEADER_EMAIL']);p.locator('#password').fill(os.environ['SDEL_QA_LEADER_PASSWORD']);p.locator('#auth-form button[value=signin]').click();expect(p.locator('#crew-form')).to_be_visible(timeout=35000)
  name='QA onboarding '+str(int(time.time()));p.locator('#crew-name').fill(name);p.locator('#crew-form button').click();p.locator('#lead-crews').select_option(label=name,timeout=35000);assert sum(path.endswith('/create_crew') for path,code in CALLS)==1
  p.locator('#my-crews').select_option(label=name);p.locator('#open-dashboard').click();expect(p.locator('#dashboard-panel')).to_contain_text(name,timeout=35000);print('PASS: existing isolated leader login, create once, open',flush=True)
  p.reload();expect(p.locator('#open-dashboard')).to_be_visible(timeout=35000);p.locator('#my-crews').select_option(label=name);p.locator('#open-dashboard').click();expect(p.locator('#dashboard-panel')).to_contain_text(name,timeout=35000);print('PASS: reload and reopen',flush=True)
  p.goto(BASE+'/team.html?open=lead');p.locator('#lead-crews').select_option(label=name);p.locator('#invite-form button[type=submit]').click();expect(p.locator('#created-code')).to_be_visible(timeout=35000);code=p.locator('#created-code').input_value();m=b.new_context(viewport={'width':390,'height':844});m.route('**/*',route);mp=m.new_page();mp.goto(BASE+'/team.html?open=join');mp.locator('#join-name').fill('QA onboarding master');mp.locator('#invite-code').fill(code);mp.locator('#join-form button.primary').click();expect(mp.locator('#dashboard-panel')).to_contain_text(name,timeout=35000);print('PASS: distinct test master joins',flush=True)
