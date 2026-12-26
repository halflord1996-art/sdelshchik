"""Real test-project email and fresh browser contexts. Requires controlled test alias,
public key and private mailbox link files supplied only for the matching QA alias.
Does not access real accounts or production."""
import os,time,re,json,secrets,urllib.request
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
import httpx
from playwright.sync_api import sync_playwright,expect
BASE='https://sdelshchik.ru';CALLBACK=BASE+'/test-v31/'
UP='https://mfrlvfcizyzdasvlifde.supabase.co'
DIST=Path(os.environ['SDEL_V31_TEST_DIST']).resolve()
MAIL=Path(os.environ['SDEL_QA_MAIL_DIR']).resolve()
EMAIL=os.environ['SDEL_QA_MAIL_ALIAS'];assert '+sdelqa31' in EMAIL and EMAIL.endswith('@gmail.com')
PWD=secrets.token_urlsafe(24);NEW=secrets.token_urlsafe(24)
assert os.environ.get('SDEL_V31_HOSTED_ALLOW')=='mfrlvfcizyzdasvlifde'
http=httpx.Client(timeout=25,follow_redirects=False,proxy=urllib.request.getproxies().get('https'))
calls=[];redirect=[]
def route(r):
 req=r.request;u=urlsplit(req.url);origin=f'{u.scheme}://{u.netloc}'
 if origin==BASE and u.path.startswith('/test-v31/'):
  p=(DIST/(u.path.removeprefix('/test-v31/') or 'index.html')).resolve()
  if not p.is_relative_to(DIST) or not p.is_file():return r.fulfill(status=404,body='missing')
  return r.fulfill(path=p,content_type={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css'}.get(p.suffix,'application/octet-stream'))
 if origin!=UP or not u.path.startswith(('/auth/v1/','/rest/v1/')):return r.abort()
 hdr={'access-control-allow-origin':BASE,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS,PATCH,DELETE','access-control-expose-headers':'content-range,x-supabase-api-version'}
 if req.method=='OPTIONS':return r.fulfill(status=204,headers=hdr)
 try:
  res=http.request(req.method,req.url,content=req.post_data_buffer,headers={k:v for k,v in req.headers.items() if k.lower() in {'apikey','authorization','accept','content-type','prefer','accept-profile','content-profile','x-supabase-api-version','x-client-info'}})
  code=res.status_code;data=res.content;hdr.update({k:v for k,v in res.headers.items() if k.lower() in {'content-type','content-range','x-supabase-api-version','location'}})
 except httpx.RequestError:code=502;data=b'{"message":"test upstream unavailable"}';hdr['content-type']='application/json'
 calls.append((u.path,code));print(u.path,code,flush=True)
 if u.path=='/auth/v1/verify' and code in (301,302,303,307,308):
  dest=hdr.get('location','');assert dest.startswith(CALLBACK);redirect.append(dest)
  return r.fulfill(status=200,headers={'content-type':'text/html'},body='<p>Verification redirect received</p>')
 r.fulfill(status=code,headers=hdr,body=data)
def wait_link(name):
 p=MAIL/name
 print('WAIT '+name,flush=True)
 for i in range(240):
  if p.is_file() and p.stat().st_size:
   val=p.read_text().strip();p.unlink();return val
  time.sleep(1)
 raise RuntimeError('Controlled QA email not delivered')
def context(b):
 c=b.new_context(viewport={'width':390,'height':844});c.route('**/*',route);p=c.new_page();p.set_default_timeout(35000);return c,p
def login(p,pw):
 p.goto(CALLBACK+'team.html?open=lead');p.locator('#email').fill(EMAIL);p.locator('#password').fill(pw);p.locator('#auth-form button[value=signin]').click()
try:
 with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM_BIN'],args=['--no-sandbox']) as b:
  c,p=context(b)
  independent=os.environ.get('SDEL_QA_SIGNUP_INDEPENDENT')=='1'
  p.goto(CALLBACK+'team.html?open=lead');p.locator('#email').fill(EMAIL);p.locator('#password').fill(PWD);p.locator('#auth-form button[value=signup]').click()
  expect(p.locator('#status')).to_contain_text('Подтверди почту',timeout=40000)
  assert ('/auth/v1/signup',200) in calls
  link=wait_link('signup.txt');u=urlsplit(link);assert u.scheme=='https' and u.netloc==urlsplit(UP).netloc and u.path=='/auth/v1/verify' and parse_qs(u.query).get('type')==['signup'] and parse_qs(u.query).get('redirect_to')==[CALLBACK]
  if independent:
   other,v=context(b);v.goto(link,wait_until='domcontentloaded');assert len(redirect)==1;v.goto(redirect[0],wait_until='domcontentloaded')
   expect(v.locator('#recovery-restart')).to_be_visible(timeout=40000)
   v.locator('#recovery-restart').click();v.locator('#email').fill(EMAIL);v.locator('#password').fill(PWD);v.locator('#auth-form button[value=signin]').click();expect(v.locator('#crew-form')).to_be_visible(timeout=40000);other.close();print('PASS actual Gmail signup in independent profile and manual login after confirmation',flush=True)
  else:
   p.goto(link,wait_until='domcontentloaded');assert len(redirect)==1;p.goto(redirect[0],wait_until='domcontentloaded')
   expect(p.locator('#crew-form')).to_be_visible(timeout=40000);print('PASS actual Gmail signup and confirmed account',flush=True)
  c.close()
  request,r=context(b);r.goto(CALLBACK+'team.html?open=lead');r.locator('#email').fill(EMAIL);r.locator('#auth-form button[value=reset]').click()
  expect(r.locator('#status')).to_contain_text(re.compile('письм|почт',re.I),timeout=40000)
  assert ('/auth/v1/recover',200) in calls
  link=wait_link('recovery.txt');u=urlsplit(link);assert u.scheme=='https' and u.netloc==urlsplit(BASE).netloc and u.path=='/test-v31/' and parse_qs(u.fragment).get('type')==['recovery'] and len(parse_qs(u.fragment).get('token_hash',[''])[0])>=32
  fresh,n=(request,r) if independent else context(b);n.goto(link,wait_until='domcontentloaded');expect(n.get_by_role('button',name='Проверить ссылку',exact=True)).to_be_visible();n.get_by_role('button',name='Проверить ссылку',exact=True).click()
  expect(n.locator('#recovery-form')).to_be_visible(timeout=40000)
  # fields discovered from actual form IDs/DOM
  pwfield=n.locator('#recovery-form input[type=password]').first;pwfield.fill(NEW)
  if n.locator('#recovery-form input[type=password]').count()>1:n.locator('#recovery-form input[type=password]').nth(1).fill(NEW)
  n.locator('#recovery-form button').click()
  expect(n.locator('#recovery-form')).to_be_hidden(timeout=40000);assert ('/auth/v1/user',200) in calls
  fresh.close();
  if not independent:request.close()
  cold,o=context(b);login(o,PWD);expect(o.locator('#auth-form')).to_be_visible();expect(o.locator('#auth-form button[value=signin]')).to_be_enabled(timeout=40000);assert calls[-1]==('/auth/v1/token',400);expect(o.locator('#status')).to_contain_text('Не удалось выполнить действие');cold.close()
  newContext,q=context(b);login(q,NEW);expect(q.locator('#crew-form')).to_be_visible(timeout=40000);print('PASS real recovery in '+('requesting profile' if independent else 'independent profile')+', new password works, old rejects',flush=True);newContext.close()
  replay,x=context(b);x.goto(link,wait_until='domcontentloaded');expect(x.get_by_role('button',name='Проверить ссылку',exact=True)).to_be_visible();x.get_by_role('button',name='Проверить ссылку',exact=True).click();expect(x.locator('#status')).to_contain_text(re.compile('недейств|истек|использ',re.I),timeout=40000)
  print('PASS consumed real recovery link rejected',flush=True);replay.close()
finally:http.close()
