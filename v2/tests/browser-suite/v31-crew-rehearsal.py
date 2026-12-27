"""Rehearsal against real SQL in local PGlite; synthetic Auth and intercepted HTTP only.
Source bundles unchanged; no production or test project requests."""
import importlib.util,sys,re,json,time,os
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
root=Path(__file__).resolve().parents[2]
path=Path(__file__).with_name('v3-acceptance.py')
spec=importlib.util.spec_from_file_location('qa',path);qa=importlib.util.module_from_spec(spec);spec.loader.exec_module(qa)
qa.UP='https://mfrlvfcizyzdasvlifde.supabase.co'
v30=Path(os.environ['SDEL_V30_DIST']).resolve();v31=Path(os.environ.get('SDEL_V31_DIST',root/'web/dist')).resolve()
assert all(x.is_dir() for x in (v30,v31))
db=qa.DB();api=qa.BrowserAPI(db);expect.set_options(timeout=15000)
def rpc(w,fn,**k):return db.rpc(w,fn,**k)
lead=api.ensure_user('qa-local@example.invalid','QA Артём');ids=[api.ensure_user(name=n) for n in ('QA Влад','QA Денис','QA Тимур','QA Дима')]
a,b,c,d=ids
try:
 crew=rpc(lead,'v3_create_company',p_name='QA Локальный переход')
 obj=rpc(lead,'v3_create_object',p_crew=crew,p_name='Клевер')
 rpc(lead,'v3_catalog_upsert',p_crew=crew,p_kind='Дверь',p_unit='шт.',p_rate_kopecks=80000)
 rpc(lead,'crew_set_plan',p_object=obj,p_kind='Дверь',p_qty=100,p_unit='шт.')
 for id,n in zip(ids,('QA Влад','QA Денис','QA Тимур','QA Дима')):
  token=rpc(lead,'v3_issue_invite',p_crew=crew,p_name=n)
  assert rpc(id,'v3_claim_invite',p_token=token)['status']=='joined'
 def save(w,q,partners=(),price=80000,key=None):return rpc(w,'v3_save_report',p_crew=crew,p_object=obj,p_day=qa.TODAY,p_items=[dict(kind='Дверь',unit='шт.',quantity=q,expected_rate_kopecks=price)],p_participants=list(partners),p_note='QA synthetic',p_key=key or qa.uid())
 rows=[save(w,q) for w,q in zip(ids,(2,3,4,5))]
 key=qa.uid();joint=save(a,4,[b,c,d],key=key)
 assert save(a,4,[b,c,d],key=key)==joint
 for w in (b,c,d):rpc(w,'crew_review_report',p_report=joint,p_version=1)
 prop=rpc(lead,'crew_propose_report',p_report=rows[1],p_version=1,p_items=[dict(kind='Дверь',unit='шт.',quantity=2)],p_note='QA',p_key=qa.uid())
 rpc(b,'crew_resolve_proposal',p_proposal=prop,p_accept=True)
 for w,amount,status in [(a,100000,True),(b,50000,None),(c,30000,False)]:
  payment=rpc(lead,'v3_register_payment',p_crew=crew,p_user=w,p_amount_kopecks=amount,p_paid_on=qa.TODAY,p_method='cash',p_note='QA',p_key=qa.uid())
  if status is not None:rpc(w,'v3_resolve_payment',p_payment=payment,p_accept=status,p_note='QA')
 def snap():return rpc(lead,'v3_dashboard_state',p_crew=crew)
 def finance(s):return {x['user_id']:(x['earned_kopecks'],x['balance_kopecks']) for x in s['finance']['members'] if x['user_id'] in ids}
 def verify(s,total,amounts):
  assert sum(float(r['items'][0]['quantity']) for r in s['state']['reports'])==total
  assert [finance(s)[w][0] for w in ids]==amounts
  assert sum(x[1] for x in finance(s).values())==sum(amounts)-100000
  assert len(s['finance']['payments'])==3
  for w in ids:
   own=rpc(w,'v3_finance_state',p_crew=crew)
   assert [x['user_id'] for x in own['members']]==[w]
   assert (own['members'][0]['earned_kopecks'],own['members'][0]['balance_kopecks'])==finance(s)[w]
 before=snap();verify(before,17,[240000,240000,400000,480000]);assert len(before['state']['reports'])==5
 print('PASS initial 3.0 fixture: 17 doors, 13600 earned, 12600 debt; confirmed/pending/disputed payment, correction and joint retry',flush=True)
 with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ['CHROMIUM_BIN'],args=['--no-sandbox']) as browser:
  sessions=[]
  for w in [lead]+ids:
   ctx=browser.new_context(viewport={'width':390,'height':844},service_workers='block',accept_downloads=True)
   ctx.route('**/*',api.route)
   session=api.session(w);session['expires_at']=int(time.time())+3600
   # Deliberately seed fixture identities in both test-only namespaces, not a test of auth migration.
   ctx.add_init_script('''(() => {const session=JSON.parse(%s);for(const n of ['test-v3','test-v31']) {const key='sdelshchik-'+n+':mfrlvfcizyzdasvlifde:auth';if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(session));}})()''' % json.dumps(json.dumps(session)))
   p=ctx.new_page();sessions.append((w,ctx,p))
  def view(dist,amounts):
   qa.DIST=dist
   for w,ctx,p in sessions:
    p.goto(qa.BASE+'/team.html?open=records')
    dash=p.locator('#dashboard-panel');picker=p.locator('#open-dashboard');expect(dash.or_(picker).filter(visible=True).first).to_be_visible(timeout=20000)
    if not dash.is_visible():p.locator('#my-crews').select_option(crew);picker.click()
    expect(dash).to_be_visible()
    qa.nav(p,'Главная')
    if w!=lead:
     value=amounts[ids.index(w)]//100
     expect(dash.locator('.crew-today')).to_contain_text(re.compile(r'\b'+str(value//1000)+r'\s*'+str(value%1000).zfill(3)+r'\b'))
    else:qa.nav(p,'Финансы');expect(dash).to_contain_text('QA Влад')
  view(v30,[240000,240000,400000,480000])
  print('PASS old 3.0 bundle all five dashboards on local SQL',flush=True)
  view(v31,[240000,240000,400000,480000])
  print('PASS candidate 3.1 bundle all five dashboards, same financial figures',flush=True)
  after=snap();verify(after,17,[240000,240000,400000,480000])
  for k in ('reports','objects','plans','members','proposals'):assert before['state'][k]==after['state'][k],k
  assert before['finance']==after['finance']
  rpc(lead,'v3_catalog_upsert',p_crew=crew,p_kind='Дверь',p_unit='шт.',p_rate_kopecks=100000)
  p=sessions[1][2];p.reload();expect(p.locator('#dashboard-panel')).to_be_visible();qa.nav(p,'Главная');qa.btn(p,'Добавить работы',p.locator('#dashboard-panel')).click()
  phrase='QA isolated local vault passphrase'
  p.get_by_label('Пароль локальных черновиков',exact=True).fill(phrase);p.get_by_label('Повтори пароль локальных черновиков',exact=True).fill(phrase);qa.btn(p,'Создать защищённое хранилище').click()
  form=p.get_by_test_id('crew-report-form');expect(form).to_be_visible();form.get_by_label('Объект',exact=True).select_option(obj)
  form.get_by_role('combobox',name='Выбрать работу из прайса, работа 1').select_option('0');form.get_by_role('spinbutton',name='Количество, работа 1').fill('1')
  expect(form.locator('.crew-tally')).to_contain_text(re.compile(r'1\s*000'))
  form.get_by_test_id('crew-save-report').click();expect(form).to_be_hidden()
  plus=snap();verify(plus,18,[340000,240000,400000,480000]);assert len(plus['state']['reports'])==6
  old={r['id']:r for r in before['state']['reports']}
  for r in plus['state']['reports']:
   if r['id'] in old:
    for k in ('items','history','version','owner_id','work_date'):assert r[k]==old[r['id']][k],k
  print('PASS saved new 3.1 report via browser; 18 doors, 14600 earned, 13600 debt; older prices/history preserved',flush=True)
  view(v30,[340000,240000,400000,480000]);last=snap();verify(last,18,[340000,240000,400000,480000]);assert plus['state']['reports']==last['state']['reports'];assert plus['finance']==last['finance']
  print('PASS old 3.0 bundle after rollback sees new data, financial figures and history; no server changes or duplicate reports',flush=True)
finally:db.close()
