"""Regression: actual bundled team.html entrypoint, intercepted test server/auth
only. No production or hosted requests; distinguish fixture results from hosted QA.
Run against a fake test-v3 build: VITE_SUPABASE_URL=https://abcdefghijklmno12345.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_fixture VITE_SDELSHCHIK_PROFILE=test-v3 npm run build
"""
import base64, copy, json, os, re, time
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from playwright.sync_api import sync_playwright, expect
expect.set_options(timeout=25000)
BASE='http://127.0.0.1:4173'
UP='https://abcdefghijklmno12345.supabase.co'
DIST=Path(os.environ.get('SDEL_DIST',Path(__file__).resolve().parents[2]/'web/dist')).resolve()
LEAD='12345678-1234-4234-8234-123456789012'
MASTER='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
CREW='87654321-4321-4321-8321-210987654321'
SECOND='87654321-4321-4321-8321-210987654322'
TODAY=time.strftime('%Y-%m-%d')
def enc(x):return base64.urlsafe_b64encode(json.dumps(x).encode()).decode().rstrip('=')
def session(uid):
 user=dict(id=uid,aud='authenticated',role='authenticated',email='fixture@example.invalid' if uid==LEAD else '',is_anonymous=uid==MASTER,app_metadata={},user_metadata={},created_at='2026-12-22T00:00:00Z',email_confirmed_at='2026-12-22T00:00:00Z')
 return dict(access_token=enc({'alg':'HS256','typ':'JWT'})+'.'+enc({'sub':uid,'exp':int(time.time())+3600,'role':'authenticated'})+'.fixture',token_type='bearer',expires_in=3600,expires_at=int(time.time())+3600,refresh_token='fixture-refresh',user=user)
class Fixture:
 def __init__(self,uid=MASTER,multi=False):
  self.uid=uid;self.multi=multi;self.calls=[];self.qty=5;self.version=1;self.extra=False;self.fail=False;self.delay=0;self.bell=False
 def data(self,crew):
  a=self.uid;lead=a==LEAD;role='lead' if lead else 'master'; me=MASTER
  name='ЖК Клевер' if crew==CREW else 'ЖК Море';quantity=self.qty if crew==CREW else 2;version=self.version if crew==CREW else 1
  def report(id,qty,ver):
   return dict(id=id,company=True,object_id='object-'+crew,owner_id=me,owner_name='Денис',created_at=TODAY+'T00:00:00Z',work_date=TODAY,version=ver,note='',items=[dict(kind='Дверь',unit='шт.',quantity=qty)],participants=[dict(user_id=me,name='Денис',status='confirmed')],history=[],my_amount_kopecks=qty*100000)
  reports=[report('report-'+crew,quantity,version)]
  if crew==CREW and self.extra:reports.append(report('new-report',3,1))
  objects=[dict(id='object-'+crew,name=name,archived_at=None)]
  members=[dict(id=LEAD,role='lead',name='Артём'),dict(id=me,role='master',name='Денис')]
  accruals=[dict(report_id=r['id'],user_id=me,name='Денис',status='confirmed',object_id=r['object_id'],object_name=name,work_date=TODAY,amount_kopecks=r['my_amount_kopecks'],unknown_count=0,items=[dict(**r['items'][0],rate_kopecks=100000)]) for r in reports]
  total=sum(x['amount_kopecks'] for x in accruals)
  money=dict(user_id=me,name='Денис',role='master',earned_kopecks=total,accrued_kopecks=total,paid_kopecks=0,pending_kopecks=0,disputed_kopecks=0,balance_kopecks=total)
  return dict(state=dict(my_user_id=a,my_role=role,reports=reports,objects=objects,members=members,plans=[dict(object_id=objects[0]['id'],kind='Дверь',unit='шт.',quantity=10)],notifications=[],proposals=[],comments=[]),company=dict(enabled=True,members=members,catalog=[dict(id='rate',kind='Дверь',unit='шт.',rate_kopecks=100000,active=True)],has_recovery=True,invites=[],merged_objects=[],object_audit=[]),finance=dict(members=[money],accruals=accruals,payments=[],accrual_history=[],rate_proposals=[]),notifications=dict(unread=int(self.bell),notifications=[dict(id='note-1',kind='report_edited',payload=dict(report_id='report-'+crew),created_at=TODAY+'T00:00:00Z')] if self.bell else []))
 def route(self,r):
  u=urlsplit(r.request.url);origin=f'{u.scheme}://{u.netloc}';path=u.path
  if origin==BASE:
   p=(DIST/(path.lstrip('/') or 'index.html')).resolve()
   if not p.is_relative_to(DIST) or not p.is_file():return r.fulfill(status=404,body='missing')
   return r.fulfill(path=p,content_type={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css'}.get(p.suffix,'application/octet-stream'))
  if origin!=UP:return r.abort()
  hdr={'access-control-allow-origin':BASE,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'}
  if r.request.method=='OPTIONS':return r.fulfill(status=204,headers=hdr)
  self.calls.append(path)
  if path=='/auth/v1/user':body=session(self.uid)['user']
  elif path=='/auth/v1/token':body=session(self.uid)
  elif path=='/rest/v1/profiles':body={'name':'Денис' if self.uid==MASTER else 'Артём'}
  elif path=='/rest/v1/crew_members':
   body=[dict(role='master' if self.uid==MASTER else 'lead',crews={'id':c,'name':n}) for c,n in [(CREW,'QA Компания 1')]+([(SECOND,'QA Компания 2')] if self.multi else [])]
  elif path=='/rest/v1/work_entries':body=[]
  elif path.startswith('/rest/v1/rpc/'):
   name=path.split('/')[-1];crew=r.request.post_data_json.get('p_crew')
   if name=='v3_dashboard_state':
    if self.delay:time.sleep(self.delay)
    if self.fail:return r.fulfill(status=503,headers=hdr,body=json.dumps({'message':'Service temporarily unavailable'}))
    body=self.data(crew)
   else:body=self.data(crew)[dict(crew_app_state='state',v3_company_state='company',v3_finance_state='finance',v3_notifications='notifications')[name]]
  else:raise AssertionError(path)
  r.fulfill(status=200,headers=hdr,body=json.dumps(body))
def context(browser,f):
 c=browser.new_context(viewport={'width':390,'height':844},accept_downloads=True)
 c.route('**/*',f.route)
 s=json.dumps(session(f.uid))
 c.add_init_script("if (!localStorage.getItem('sdelshchik-test-v3:abcdefghijklmno12345:auth')) localStorage.setItem('sdelshchik-test-v3:abcdefghijklmno12345:auth',"+json.dumps(s)+");")
 p=c.new_page();p.set_default_timeout(40000);return c,p
def nav(p,title):p.locator('nav.crew-bottom').get_by_role('button',name=title,exact=True).click()
def contents(p,t):expect(p.locator('.crew-content')).to_contain_text(t)
def get_export(p):
 with p.expect_download() as d:p.get_by_role('button',name='Экспорт компании JSON',exact=True).click()
 return json.loads(Path(d.value.path()).read_text())
with sync_playwright() as pw:
 with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as b:
  f=Fixture();c,p=context(b,f);p.goto(BASE+'/team.html?open=records')
  if os.getenv('CHECK_BASELINE'):
   expect(p.locator('#history-panel')).to_be_visible();expect(p.locator('#history-list')).to_contain_text('Пока нет записей');print('REPRO BASELINE corporate link opens empty personal history',flush=True);c.close()
   f=Fixture(LEAD);c,p=context(b,f);p.goto(BASE+'/team.html?open=lead');contents(p,'Управление компанией');nav(p,'Финансы')
   baseline=get_export(p);assert baseline['reports'][0]['items'][0]['quantity']==5
   f.qty=7;f.version=2
   stale=get_export(p);assert stale['reports'][0]['items'][0]['quantity']==5 and stale['reports'][0]['version']==1
   print('REPRO BASELINE immediate export after server update remains 5, version 1',flush=True);c.close();raise SystemExit(0)
  contents(p,'Корпоративный журнал');contents(p,'QA Компания 1');contents(p,'Дверь — 5');contents(p,re.compile(r'5\s*000'))
  assert p.locator('#history-panel').is_hidden();assert '/rest/v1/work_entries' not in f.calls
  p.reload();contents(p,'Корпоративный журнал');contents(p,'Дверь — 5')
  assert 'null' not in p.locator('.crew-content').inner_text();print('PASS corporate journal direct link and reload; correct work and earnings, no personal history request',flush=True);c.close()
  f=Fixture(multi=True);c,p=context(b,f);p.goto(BASE+'/team.html?open=records')
  expect(p.locator('#my-crews')).to_be_visible();expect(p.locator('#status')).to_contain_text('Выбери компанию')
  p.locator('#my-crews').select_option(SECOND);p.locator('#open-dashboard').click();contents(p,'QA Компания 2');contents(p,'ЖК Море');contents(p,'Дверь — 2')
  assert 'ЖК Клевер' not in p.locator('.crew-content').inner_text();print('PASS several companies choose correct scope and no cross-company content',flush=True);c.close()
  f=Fixture(LEAD);c,p=context(b,f);p.goto(BASE+'/team.html?open=lead');contents(p,'Управление компанией');nav(p,'Финансы')
  contents(p,re.compile(r'5\s*000'));f.qty=7;f.version=2
  raw=get_export(p);assert raw['reports'][0]['items'][0]['quantity']==7 and raw['reports'][0]['version']==2 and raw['accruals'][0]['amount_kopecks']==700000 and raw['synchronizedAt']
  contents(p,re.compile(r'7\s*000'));f.extra=True
  raw=get_export(p);assert len(raw['reports'])==2 and sum(x['amount_kopecks'] for x in raw['accruals'])==1000000
  print('PASS all company exports force fresh atomic snapshot; 7 doors version 2, 7000 RUB; new 3-door report included',flush=True)
  nav(p,'Объекты');raw=get_export(p);assert len(raw['reports'])==2
  p.get_by_role('button',name='ЖК Клевер',exact=True).click();contents(p,'10 из 10')
  f.qty=8;f.version=3;f.bell=True;contents(p,'11 из 10');contents(p,'Превышение: 1');expect(p.get_by_role('button',name='Уведомления: 1')).to_be_visible()
  nav(p,'Финансы');contents(p,re.compile(r'11\s*000'))
  f.qty=9;f.version=4;contents(p,re.compile(r'12\s*000'))
  print('PASS background poll refreshes object progress, notifications and finance without manual update',flush=True)
  f.fail=True;downloads=[];p.on('download',lambda d:downloads.append(d))
  p.get_by_role('button',name='Экспорт компании JSON',exact=True).click();expect(p.locator('.crew-notice')).to_contain_text('Экспорт отменён');expect(p.get_by_test_id('crew-sync-status')).to_contain_text('актуальность не подтверждена')
  assert not downloads
  f.fail=False;raw=get_export(p);assert raw['reports'][0]['version']==4;print('PASS failed server read cancels export, shows stale warning, subsequent fresh export succeeds',flush=True)
  # Typed form values cannot be discarded by a background poll.
  p.get_by_text('Записать произведённую выплату',exact=True).click()
  p.get_by_label('Получатель выплаты').select_option(MASTER)
  p.get_by_label('Сумма выплаты, ₽').fill('500')
  f.qty=10;f.version=5;expect(p.get_by_test_id('crew-sync-status')).to_contain_text('На сервере есть изменения')
  expect(p.get_by_label('Сумма выплаты, ₽')).to_have_value('500')
  nav(p,'Главная');contents(p,'Управление компанией');contents(p,re.compile(r'13\s*000'))
  print('PASS polling does not erase an unsaved payment form; navigation refreshes latest values',flush=True);c.close()
  f=Fixture();c,p=context(b,f);p.goto(BASE+'/team.html?open=records');contents(p,'Корпоративный журнал')
  f.qty=7;f.version=2
  with p.expect_download() as d:p.get_by_role('button',name='Экспорт JSON',exact=True).click()
  raw=json.loads(Path(d.value.path()).read_text());assert raw['scope']=='master' and raw['reports'][0]['version']==2 and raw['reports'][0]['my_amount_kopecks']==700000
  assert all(x['user_id']==MASTER for x in raw['accruals'])
  print('PASS master history export also forces current snapshot and own finance only',flush=True);c.close()
