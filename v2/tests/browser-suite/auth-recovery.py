"""Recovery regression through built app, actual pinned Supabase client, intercepted API.
Every account, mail token, password and request in this fixture is synthetic.
Run against a test-v3 build with VITE_SUPABASE_URL=https://abcdefghijklmno12345.supabase.co.
"""
import base64,json,os,time
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from playwright.sync_api import sync_playwright,expect
BASE='http://127.0.0.1:4173'
UP='https://abcdefghijklmno12345.supabase.co'
DIST=Path(os.environ.get('SDEL_DIST',Path(__file__).resolve().parents[2]/'web/dist'))
UID='12345678-1234-4234-8234-123456789012'
MID='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
CID='87654321-4321-4321-8321-210987654321'
TOKEN='pkce_'+'ab'*32
MASTER_TOKEN='cd'*32
def enc(x):return base64.urlsafe_b64encode(json.dumps(x).encode()).decode().rstrip('=')
def user(uid=UID):
 return dict(id=uid,aud='authenticated',role='authenticated',email='fixture@example.invalid' if uid==UID else '',is_anonymous=uid==MID,app_metadata={},user_metadata={},created_at='2026-12-22T00:00:00Z',email_confirmed_at='2026-12-22T00:00:00Z')
def session(uid=UID):
 return dict(access_token=enc({'alg':'HS256','typ':'JWT'})+'.'+enc({'sub':uid,'session_id':'session-qa-'+uid,'exp':int(time.time())+3600,'role':'authenticated'})+'.fixture',token_type='bearer',expires_in=3600,refresh_token='fixture-refresh',user=user(uid))
class Fixture:
 def __init__(self):self.password='old-password-fixture';self.calls=[];self.used=False;self.rate=False;self.joined=False
 def route(self,r):
  u=urlsplit(r.request.url);origin=f'{u.scheme}://{u.netloc}';path=u.path
  if origin==BASE:
   p=(DIST/(path.lstrip('/') or 'index.html')).resolve()
   if not p.is_relative_to(DIST.resolve()) or not p.is_file():return r.fulfill(status=404,body='missing')
   return r.fulfill(path=p,content_type={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css'}.get(p.suffix,'application/octet-stream'))
  if origin!=UP:return r.abort()
  hdr={'access-control-allow-origin':BASE,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PUT,OPTIONS','content-type':'application/json'}
  if r.request.method=='OPTIONS':return r.fulfill(status=204,headers=hdr)
  q=parse_qs(u.query);data=r.request.post_data_json if r.request.method in ['POST','PUT'] else None
  self.calls.append((path,r.request.method,data))
  status=200
  if path=='/auth/v1/recover':
   assert data.get('code_challenge') and data.get('code_challenge_method')=='s256'
   if self.rate:status,body=429,{'code':'over_email_send_rate_limit','message':'limit'}
   else:body={}
  elif path=='/auth/v1/verify':
   assert data['type']=='recovery'
   if data['token_hash']!=TOKEN or self.used:status,body=403,{'code':'otp_expired','message':'expired'}
   else:self.used=True;body=session()
  elif path=='/auth/v1/user':
   if r.request.method=='PUT':self.password=data['password'];body=user()
   else:body=user()
  elif path=='/auth/v1/token':
   if q.get('grant_type')==['password'] and data['password']==self.password:body=session()
   else:status,body=400,{'code':'invalid_credentials','message':'invalid'}
  elif path=='/auth/v1/signup':body=session(MID)
  elif path=='/rest/v1/profiles':body={'name':'QA'}
  elif path=='/rest/v1/crew_members':
   uid=q.get('user_id',[''])[0]
   body=[dict(role='master',crews={'id':CID,'name':'QA Бригада'})] if self.joined and MID in uid else []
  elif path=='/rest/v1/rpc/v3_recover':
   assert data['p_token']==MASTER_TOKEN;self.joined=True;body={'status':'recovered','crew_id':CID}
  elif path=='/rest/v1/rpc/v3_dashboard_state':body={'state':{'my_user_id':MID,'my_role':'master','members':[],'objects':[],'reports':[],'notifications':[]},'company':{'enabled':True,'has_recovery':False,'members':[],'catalog':[]},'finance':{'members':[],'payments':[],'accruals':[],'rate_proposals':[]},'notifications':{'notifications':[],'unread':0}}
  elif path=='/rest/v1/rpc/crew_app_state':body={'my_user_id':MID,'my_role':'master','members':[],'objects':[],'reports':[],'notifications':[]}
  elif path=='/rest/v1/rpc/v3_company_state':body={'enabled':True,'has_recovery':False,'members':[],'catalog':[]}
  elif path=='/rest/v1/rpc/v3_finance_state':body={'members':[],'payments':[],'accruals':[],'rate_proposals':[]}
  elif path=='/rest/v1/rpc/v3_notifications':body=[]
  else:raise AssertionError(path)
  r.fulfill(status=status,headers=hdr,body=json.dumps(body))
def opened(browser,f,width=390):
 c=browser.new_context(viewport={'width':width,'height':844});c.route('**/*',f.route);p=c.new_page();p.set_default_timeout(30000);return c,p
def login(p,pwd):
 p.goto(BASE+'/team.html?open=lead',wait_until='commit');p.locator('#email').fill('fixture@example.invalid');p.locator('#password').fill(pwd);p.locator('#auth-form button[value=signin]').click()
def done(s):print('PASS',s,flush=True)
with sync_playwright() as pw:
 with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as b:
  f=Fixture();c,p=opened(b,f,1366);p.goto(BASE+'/team.html?open=lead',wait_until='commit')
  p.locator('#email').fill('fixture@example.invalid');p.locator('#auth-form button[value=reset]').click();expect(p.locator('#status')).to_contain_text('придёт письмо')
  # Email link opened from a fresh profile on a mobile-sized screen: no PKCE verifier.
  m,mp=opened(b,f);mp.goto(BASE+'/#type=recovery&token_hash='+TOKEN,wait_until='commit')
  expect(mp.locator('#recovery-check')).to_be_visible()
  assert '/team.html?open=lead' in mp.url and TOKEN not in mp.url
  assert not f.used
  mp.locator('#recovery-verify').click();expect(mp.locator('#recovery-form')).to_be_visible();expect(mp.locator('#status')).to_contain_text('Ссылка подтверждена')
  assert f.used and not mp.locator('#workspace').is_visible();done('cross-profile root redirect, explicit token verification and new password form');c.close()
  mp.reload();expect(mp.locator('#recovery-form')).to_be_visible();done('verified recovery form survives reload on same browser session')
  mp.locator('#new-password').fill('new-password-fixture');mp.locator('#recovery-form button').click();expect(mp.locator('#status')).to_contain_text('Пароль обновлён')
  assert f.password=='new-password-fixture';m.close()
  n,np=opened(b,f);login(np,'old-password-fixture');expect(np.locator('#status')).to_contain_text('Не удалось')
  login(np,'new-password-fixture');expect(np.locator('#crew-form')).to_be_visible();done('old password rejected, new password logs in');n.close()
  x,xp=opened(b,f);xp.goto(BASE+'/#type=recovery&token_hash='+TOKEN,wait_until='commit');xp.locator('#recovery-verify').click();expect(xp.locator('#status')).to_contain_text('просрочена');assert not xp.locator('#recovery-form').is_visible();done('consumed recovery token rejected without password update')
  xp.goto(BASE+'/#type=recovery&token_hash=invalid',wait_until='commit');expect(xp.locator('#status')).to_contain_text('просрочена');assert not xp.locator('#recovery-form').is_visible();done('malformed recovery token explicit error')
  xp.goto(BASE+'/?code=legacy-without-verifier',wait_until='commit');expect(xp.locator('#status')).to_contain_text('Не удалось открыть ссылку');assert not xp.locator('#recovery-form').is_visible();done('old PKCE link out of browser fails explicitly')
  xp.goto(BASE+'/team.html?open=lead',wait_until='commit');f.rate=True;xp.locator('#email').fill('fixture@example.invalid');xp.locator('#auth-form button[value=reset]').click();expect(xp.locator('#status')).to_contain_text('Слишком много запросов')
  expect(xp.locator('#auth-form button[value=reset]')).to_be_enabled();done('429 rate limit shown with retry')
  x.close();x,xp=opened(b,Fixture());xp.goto(BASE+'/team.html?open=join',wait_until='commit')
  expect(xp.locator('#join-form button.primary')).to_have_text('Вступить')
  xp.locator('#join-mode').select_option('recover');expect(xp.locator('#join-form button.primary')).to_have_text('Восстановить доступ');expect(xp.locator('#v3-access-help')).to_contain_text('старый доступ')
  xp.goto(BASE+'/team.html?open=join&access=recover#recover='+MASTER_TOKEN,wait_until='commit');expect(xp.locator('#join-form button.primary')).to_have_text('Восстановить доступ');expect(xp.locator('#join-mode')).to_be_disabled()
  xp.locator('#join-form button.primary').click();expect(xp.locator('#status')).to_contain_text('Доступ восстановлен')
  expect(xp.locator('#dashboard-panel')).to_be_visible();expect(xp.locator('#v3-recovery-heading')).to_be_visible();expect(xp.get_by_role('button',name='Создать код восстановления')).to_be_visible();done('master dedicated recovery route and action; restored access not new invite; new recovery link offered')
