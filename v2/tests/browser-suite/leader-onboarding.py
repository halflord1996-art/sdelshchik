"""Local Chromium; every HTTP request is intercepted. No real accounts or production rows."""
import base64, json, os, time
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from playwright.sync_api import sync_playwright, expect
BASE='http://127.0.0.1:4173'
UP='https://abcdefghijklmno12345.supabase.co'
DIST=Path(__file__).resolve().parents[2]/'web/dist'
UID='12345678-1234-4234-8234-123456789012'
CID='87654321-4321-4321-8321-210987654321'
MASTER='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
def enc(x): return base64.urlsafe_b64encode(json.dumps(x).encode()).decode().rstrip('=')
def user(uid=UID):
 return dict(id=uid,aud='authenticated',role='authenticated',email='fixture@example.invalid' if uid==UID else '',is_anonymous=uid==MASTER,app_metadata={},user_metadata={},created_at='2026-12-22T00:00:00Z',email_confirmed_at='2026-12-22T00:00:00Z')
def session(uid=UID):
 return dict(access_token=enc({'alg':'HS256','typ':'JWT'})+'.'+enc({'sub':uid,'exp':int(time.time())+3600,'role':'authenticated'})+'.fixture',token_type='bearer',expires_in=3600,refresh_token='fixture-refresh',user=user(uid))
class Fixture:
 def __init__(self):self.created=False;self.joined=False;self.calls=[];self.redirect=None
 def route(self,r):
  u=urlsplit(r.request.url); origin=f'{u.scheme}://{u.netloc}'; path=u.path
  if origin==BASE:
   p=(DIST/(path.lstrip('/') or 'index.html')).resolve()
   if not p.is_relative_to(DIST) or not p.is_file():return r.fulfill(status=404,body='missing')
   return r.fulfill(path=p,content_type={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css'}.get(p.suffix,'application/octet-stream'))
  if origin!=UP:return r.abort()
  q=parse_qs(u.query);self.calls.append((path,q.get('grant_type',[''])[0]));hdr={'access-control-allow-origin':BASE,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'}
  if r.request.method=='OPTIONS':return r.fulfill(status=204,headers=hdr)
  if path=='/auth/v1/signup':
   if r.request.post_data_json.get('email'):
    self.redirect=q.get('redirect_to',[None])[0];body=user()
   else:body=session(MASTER)
  elif path=='/auth/v1/token':body=session()
  elif path=='/auth/v1/user':body=user()
  elif path=='/rest/v1/profiles':body={'name':'QA'}
  elif path=='/rest/v1/crew_members':
   uid=q.get('user_id',[''])[0];body=[dict(role='master' if MASTER in uid else 'lead',crews={'id':CID,'name':'QA Бригада'})] if (self.joined if MASTER in uid else self.created) else []
  elif path=='/rest/v1/rpc/create_crew':self.created=True;body=CID
  elif path=='/rest/v1/rpc/rotate_crew_device_code':body='ABCD2345'
  elif path=='/rest/v1/rpc/join_crew_device_code':self.joined=True;body={'status':'joined','crew_id':CID}
  elif path=='/rest/v1/rpc/crew_app_state':body={'my_user_id':UID,'my_role':'lead','objects':[],'members':[],'reports':[],'notifications':[]}
  else:raise AssertionError(path)
  r.fulfill(status=200,headers=hdr,body=json.dumps(body))
def open_context(browser,fixture):
 c=browser.new_context(viewport={'width':390,'height':844});c.route('**/*',fixture.route);p=c.new_page();p.set_default_timeout(12000);return c,p
def credentials(p):
 p.locator('#email').fill('fixture@example.invalid');p.locator('#password').fill('fixture123456789')
def sign_in(p):
 p.goto(BASE+'/team.html?open=lead');credentials(p);p.locator('#auth-form button[value=signin]').click();expect(p.locator('#crew-form')).to_be_visible(timeout=12000)
def create(p,f):
 p.locator('#crew-name').fill('QA Бригада');p.locator('#crew-form button').click();expect(p.locator('#lead-crews')).to_have_value(CID,timeout=12000)
 assert sum(path=='/rest/v1/rpc/create_crew' for path,_ in f.calls)==1
 p.locator('#open-dashboard').click();expect(p.locator('#dashboard-panel')).to_be_visible();p.reload();expect(p.locator('#open-dashboard')).to_be_visible(timeout=12000)
with sync_playwright() as pw:
 with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as b:
  f=Fixture();c,p=open_context(b,f);sign_in(p);create(p,f);print('PASS password -> create one -> cabinet -> reload',flush=True)
  p.locator('#invite-form button[type=submit]').click();expect(p.locator('#created-code')).to_have_value('ABCD2345');m,mp=open_context(b,f);mp.goto(BASE+'/team.html?open=join');mp.locator('#join-name').fill('QA мастер');mp.locator('#invite-code').fill('ABCD2345');mp.locator('#join-form button[type=submit],#join-form button.primary').last.click();expect(mp.locator('#dashboard-panel')).to_be_visible();print('PASS master code -> cabinet',flush=True);m.close();c.close()
  f=Fixture();c,p=open_context(b,f);p.goto(BASE+'/team.html?open=lead');credentials(p);p.locator('#auth-form button[value=signup]').click();expect(p.locator('#status')).to_contain_text('Подтверди почту');assert f.redirect
  p.goto(f.redirect+('' if '?' not in f.redirect else '&')+('?code=fixture-code' if '?' not in f.redirect else 'code=fixture-code'));expect(p.locator('#crew-form')).to_be_visible(timeout=12000);create(p,f);print('PASS email callback -> create one -> cabinet -> reload',flush=True);c.close()
  # Simulate a network dropping the actual password request after browser preflight.
  # No real API credentials are sent; no production requests.
  f=Fixture();c,p=open_context(b,f)
  p.add_init_script("""(() => {
   const original=window.fetch.bind(window);let attempts=0;
   window.fetch=(input,init)=>{
    const url=typeof input==='string'?input:input.url;
    if(url.includes('/auth/v1/token?grant_type=password')&&++attempts===1){
      return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true}));
    }
    return original(input,init);
   };
  })()""")
  p.goto(BASE+'/team.html?open=lead');credentials(p)
  login=p.locator('#auth-form button[value=signin]');login.click()
  expect(p.locator('#status')).to_contain_text('Входим')
  expect(login).to_be_disabled()
  expect(p.locator('#status')).to_contain_text('Сервер входа не ответил',timeout=20000)
  expect(login).to_be_enabled()
  assert sum(path=='/auth/v1/token' for path,_ in f.calls)==0
  login.click();expect(p.locator('#crew-form')).to_be_visible(timeout=12000)
  create(p,f);print('PASS stalled password request -> explicit error -> retry -> cabinet',flush=True);c.close()
