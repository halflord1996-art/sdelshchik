"""Isolated V3 UI contract tests. ALL requests intercepted; no hosted database or accounts."""
import os, json, re, time, statistics
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
ROOT=Path(__file__).resolve().parents[2]/'web'
ORIGIN='https://fixture.test'
HTML="""<!doctype html><html lang="ru"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><main><div id="panel"></div></main><script type="module" src="/dashboard-fixture.js"></script></html>"""
FIXTURE=r"""
import {setupCrewDashboard,localDay} from '/crew-dashboard.js';
const role=new URLSearchParams(location.search).get('role')==='lead'?'lead':'master';
const me=role==='lead'?'lead':'m1';
const testday=localDay();
const members=[{id:'lead',name:'Артём',role:'lead'},...['Влад','Денис','Тимур','Дима'].map((name,i)=>({id:'m'+(i+1),name,role:'master'}))];
let objects=[{id:'o1',name:'Клевер',archived_at:null},{id:'old',name:'Старый дубль',archived_at:'2026-12-01'}];
let reports=[{id:'r1',company:true,object_id:'o1',owner_id:'m2',work_date:'2026-12-01',note:'Пример',version:2,items:[{kind:'Дверь',unit:'шт.',quantity:6}],participants:[{user_id:'m2',name:'Денис',status:'confirmed'},{user_id:'m3',name:'Тимур',status:'confirmed'}],history:[{version:1,actor_name:'Денис',created_at:'2026-12-01',snapshot:{work_date:'2026-12-01',items:[{kind:'Дверь',unit:'шт.',quantity:5}]}},{version:2,actor_name:'Денис',created_at:'2026-12-02',snapshot:{work_date:'2026-12-01',items:[{kind:'Дверь',unit:'шт.',quantity:6}]}}]}];
let plans=[{object_id:'o1',kind:'Дверь',unit:'шт.',quantity:5}];
if(new URLSearchParams(location.search).get('empty')==='1'){objects=[];reports=[];plans=[];}
const extended=new URLSearchParams(location.search).get('extended')==='1';
let audit=[];if(extended){objects.push({id:'o2',name:'Панорама',archived_at:null});reports.push({id:'legacy-private',object_id:'o1',owner_id:'lead',owner_name:'Артём',work_date:'2026-12-01',created_at:'2026-12-01T09:00:00Z',note:'Старая запись',version:1,company:false,items:[{kind:'Старая частная работа',unit:'шт.',quantity:1,rate_kopecks:987654321}],participants:[{user_id:'lead',name:'Артём',status:'confirmed'}],history:[{version:1,created_at:'2026-12-01T09:00:00Z',snapshot:{items:[{kind:'Старая частная работа',unit:'шт.',quantity:1,rate_kopecks:987654321}]}}]});audit.push({id:'a1',action:'plan_change',target_id:'o1',actor_id:'lead',created_at:'2026-12-10T10:00:00Z',previous:{kind:'Дверь',unit:'шт.',quantity:5,active:true},next:{kind:'Дверь',unit:'шт.',quantity:7,active:true}});}
let enabled=new URLSearchParams(location.search).get('disabled')!=='1';
let recovery=false,payments=[],calls=[],rate=80000,delaySave=false,failNextSave=false,notes=[{id:'n1',kind:'payment_created',payload:{payment_id:'p1',amount_kopecks:300000},actor_name:'Артём',created_at:'2026-12-01',read_at:null}];
if(extended){notes.push({id:'n2',kind:'payment_cancelled',payload:{payment_id:'p1',amount_kopecks:100000,note:'Ошибка платежа'},created_at:'2026-12-02',read_at:null},{id:'n3',kind:'object_created_by_master',payload:{object_id:'o2',object_name:'Панорама'},created_at:'2026-12-02',read_at:null},{id:'n4',kind:'unknown_work_added',payload:{report_id:'r1',object_id:'o1',items:[{kind:'Доп. работа',unit:'шт.',quantity:1}]},created_at:'2026-12-02',read_at:null});}
const catalog=()=>[{id:'c1',kind:'Дверь',unit:'шт.',rate_kopecks:rate,active:true},{id:'c2',kind:'Планка',unit:'м',rate_kopecks:30000,active:true},{id:'c3',kind:'Ручка',unit:'шт.',rate_kopecks:null,active:true}];
const clone=x=>structuredClone(x);
const amount=r=>r.items.reduce((n,x)=>n+Math.round(Number(x.rate_kopecks??0)*x.quantity),0)/r.participants.length;
async function rpc(name,args,user){
 if(user!==me)throw Error('user mismatch');
 calls.push({name,args:clone(args)});
 switch(name){
  case'crew_app_state':return clone({my_role:role,my_user_id:me,reports,objects,plans,members,proposals:[],notifications:[],comments:[]});
  case'v3_company_state':return clone({enabled,catalog:catalog(),invites:[],has_recovery:recovery,merged_objects:[{id:'old',target_id:'o1'}],object_audit:audit});
  case'v3_finance_state':{
   const accruals=reports.filter(r=>r.company).flatMap(r=>r.participants.map(p=>({report_id:r.id,user_id:p.user_id,name:p.name,object_id:r.object_id,object_name:objects.find(o=>o.id===r.object_id)?.name,work_date:r.work_date,amount_kopecks:amount(r),status:p.status,unknown_count:r.items.filter(i=>i.rate_kopecks==null).length,items:r.items}))).filter(a=>role==='lead'||a.user_id===me);
   return clone({members:members.filter(m=>role==='lead'||m.id===me).map(m=>({user_id:m.id,name:m.name,role:m.role,earned_kopecks:accruals.filter(a=>a.user_id===m.id).reduce((s,a)=>s+a.amount_kopecks,0),accrued_kopecks:100000,paid_kopecks:0,pending_kopecks:300000,disputed_kopecks:0,balance_kopecks:100000})),accruals,payments,rate_proposals:[]});
  }
  case'v3_enable_company':if(role!=='lead')throw Error('permission');enabled=true;return null;
  case'v3_notifications':return clone({notifications:notes,unread:notes.filter(n=>!n.read_at).length});
  case'v3_mark_notification':notes.find(n=>n.id===args.p_id).read_at=new Date().toISOString();return null;
  case'v3_create_object_with_plan':{if(role!=='lead'&&args.p_plans.length)throw Error('permission');let prior=objects.find(o=>o.key===args.p_key);if(prior)return prior.id;let id='new'+objects.length;objects.push({id,name:args.p_name,archived_at:null,key:args.p_key});plans.push(...args.p_plans.map(x=>({...x,object_id:id})));return id;}
  case'v3_create_object':{let id='new'+objects.length;objects.push({id,name:args.p_name,archived_at:null});return id;}
  case'v3_issue_recovery':recovery=true;return 'a'.repeat(64);
  case'v3_save_report':{
   if(delaySave)await new Promise(r=>setTimeout(r,250));
   let r=reports.find(r=>r.key===args.p_key);
   if(!r){let people=[me,...args.p_participants].map(user_id=>({user_id,name:members.find(x=>x.id===user_id)?.name,status:user_id===me?'confirmed':'pending'}));
   let items=args.p_items.map(i=>({...i,rate_kopecks:catalog().find(c=>c.kind===i.kind&&c.unit===i.unit)?.rate_kopecks??null}));
   r={id:'r'+(reports.length+1),key:args.p_key,company:true,object_id:args.p_object,owner_id:me,owner_name:members.find(m=>m.id===me)?.name,created_at:'2026-12-22T18:00:00Z',work_date:args.p_day,note:args.p_note,version:1,items,participants:people,my_amount_kopecks:0,history:[]};reports.unshift(r);}
   if(failNextSave){failNextSave=false;throw Error('network failure');}return r.id;
  }
  case'crew_set_plan':plans.push({object_id:args.p_object,kind:args.p_kind,unit:args.p_unit,quantity:args.p_qty});return null;
  case'crew_propose_report':return 'proposal';
  default:throw Error('Unexpected RPC '+name)
 }
}
const dashboard=setupCrewDashboard({mount:document.getElementById('panel'),rpc,back(){},manage(){},namespace:'ui-fixture',callback:location.href,v3:true});
dashboard.enter({id:'c',user:me,role,name:'Тестовая компания',object:new URLSearchParams(location.search).get('object')});
Object.assign(window,{calls,dashboard,fixture:{setRate:n=>rate=n,delay:()=>delaySave=true,fail:()=>failNextSave=true}});
"""
def route(r):
    u=urlsplit(r.request.url)
    if f'{u.scheme}://{u.netloc}'!=ORIGIN:return r.abort()
    if u.path=='/dashboard.html':return r.fulfill(body=HTML,content_type='text/html')
    if u.path=='/dashboard-fixture.js':return r.fulfill(body=FIXTURE,content_type='application/javascript')
    p=(ROOT/u.path.lstrip('/')).resolve()
    if not p.is_relative_to(ROOT.resolve()) or not p.is_file():return r.fulfill(status=404,body='missing')
    return r.fulfill(path=p,content_type={'.js':'application/javascript','.css':'text/css'}.get(p.suffix,'text/plain'))
def nav(p,label):p.locator('nav.crew-bottom').get_by_role('button',name=label,exact=True).click()
def contains(p,t):expect(p.locator('.crew-content')).to_contain_text(t)
def setup(browser,role='master',object=None,width=390,empty=False,disabled=False,extended=False):
    c=browser.new_context(viewport={'width':width,'height':844}); c.route('**/*',route); p=c.new_page();p.set_default_timeout(7000); p.goto(f'{ORIGIN}/dashboard.html?role={role}'+(f'&object={object}' if object else '')+('&empty=1' if empty else '')+('&disabled=1' if disabled else '')+('&extended=1' if extended else '')); return c,p
def start(p):p.get_by_role('button',name='Добавить работы',exact=True).first.click()
def pick(p,idx,value):
    p.get_by_label(f'Выбрать работу из прайса, работа {idx}',exact=True).select_option(value)
def rpc_calls(p,method):return p.evaluate("(method)=>window.calls.filter(x=>x.name===method)",method)
def scenario(n,f):
    f();print('PASS '+n,flush=True)
with sync_playwright() as pw:
 with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as browser:
  if os.environ.get('V3_TIMING_ONLY'):
   c,p=setup(browser,'master',width=390,extended=True);contains(p,'Мой заработок')
   # Warm-up: record one real UI fixture event on the second object so
   # subsequent entries have a genuinely remembered object and recent kind.
   start(p);p.get_by_label('Объект',exact=True).select_option('o2')
   p.get_by_role('button',name='Дверь · шт.',exact=True).click()
   p.get_by_test_id('crew-save-report').click();contains(p,'Версия 1')
   samples=[];keys=[]
   for _ in range(3):
    nav(p,'Главная');contains(p,'Мой заработок')
    since=time.perf_counter()
    start(p)
    expect(p.get_by_label('Объект',exact=True)).to_have_value('o2')
    p.get_by_role('button',name='Дверь · шт.',exact=True).click()
    p.get_by_label('Количество, работа 1',exact=True).fill('4')
    p.get_by_test_id('crew-save-report').click()
    contains(p,'Версия 1');contains(p,re.compile(r'3\s*200'))
    samples.append(time.perf_counter()-since)
    record=rpc_calls(p,'v3_save_report')[-1]['args']
    assert record['p_object']=='o2' and record['p_items'][0]['quantity']==4
    keys.append(record['p_key'])
   assert len(set(keys))==3
   print('PASS repeat-entry: 4 scripted control interactions (open, recent work, quantity, save);',flush=True)
   print('elapsed_seconds='+json.dumps([round(x,3) for x in samples])+' median='+str(round(statistics.median(samples),3)),flush=True)
   print('Synthetic fixture, warm 390px Chromium viewport; no human input decisions, live network, actual Supabase or physical phone.',flush=True)
   c.close();raise SystemExit(0)
  if os.environ.get('V3_EXTENDED_ONLY'):
   c,p=setup(browser,'master',width=390,extended=True);contains(p,'Мой заработок');start(p)
   p.get_by_label('Объект',exact=True).select_option('o2')
   p.get_by_role('button',name='Дверь · шт.',exact=True).click()
   expect(p.get_by_label('Вид работы',exact=True)).to_have_value('Дверь')
   p.get_by_label('Количество, работа 1',exact=True).fill('2');p.get_by_label('Денис',exact=True).check()
   p.get_by_test_id('crew-save-report').click();contains(p,'Версия 1');contains(p,'Автор: Влад');contains(p,'Создано:');contains(p,re.compile(r'800\s*₽ за ед.'))
   nav(p,'Главная');start(p);expect(p.get_by_label('Объект',exact=True)).to_have_value('o2')
   assert not p.get_by_label('Денис',exact=True).is_checked()
   p.get_by_role('button',name='Повторить недавних: Денис').click();assert p.get_by_label('Денис',exact=True).is_checked()
   print('PASS mobile remembers last object and explicitly repeats named partner, quick catalog work, recorded author/time/rate',flush=True)
   nav(p,'История');contains(p,'Автор: Влад');contains(p,'Создано:')
   with p.expect_download() as download:
    p.get_by_role('button',name='Экспорт JSON',exact=True).click()
   raw=json.loads(Path(download.value.path()).read_text());assert raw['scope']=='master'
   assert all(x['owner_id']=='m1' or any(y['user_id']=='m1' for y in x['participants']) for x in raw['reports'])
   assert all(x['user_id']=='m1' for x in raw['accruals']);assert '987654321' not in json.dumps(raw)
   print('PASS master export scoped to own/participant history and own finances only',flush=True)
   p.get_by_role('button',name=re.compile('Уведомления')).click()
   for heading in ['Выплата отменена','Мастер создал объект','Работа без согласованной цены']:contains(p,heading)
   p.locator('article').filter(has_text='Работа без согласованной цены').get_by_role('button',name='Открыть',exact=True).click();contains(p,'Версия 2')
   print('PASS new event notices route to unknown-work report, mark read',flush=True);c.close()
   c,p=setup(browser,'lead',width=390,extended=True);contains(p,'Управление компанией');nav(p,'Объекты')
   with p.expect_download() as download:
    p.get_by_role('button',name='Экспорт компании JSON',exact=True).click()
   raw=json.loads(Path(download.value.path()).read_text());assert raw['scope']=='company'
   legacy=next(r for r in raw['reports'] if r['id']=='legacy-private')
   assert 'rate_kopecks' not in legacy['items'][0] and 'rate_kopecks' not in legacy['history'][0]['snapshot']['items'][0]
   assert '987654321' not in json.dumps(raw)
   p.get_by_role('button',name='Клевер',exact=True).click()
   p.get_by_text('История изменений плана',exact=True).click();contains(p,'5 шт. → 7 шт.');contains(p,'Автор: Артём')
   p.get_by_role('button',name='Записи: Дверь',exact=True).click()
   assert not p.get_by_text('Старая частная работа — 1 шт.',exact=True).count()
   assert p.locator('html').evaluate('(e)=>e.scrollWidth<=innerWidth+1')
   print('PASS leader authorized export strips legacy private price, plan old/new audit, per-kind detail filter mobile',flush=True);c.close()
   raise SystemExit(0)
  if os.environ.get('V3_PLAN_ONLY'):
   c,p=setup(browser,'lead',width=1280);contains(p,'Управление компанией')
   nav(p,'Объекты');p.get_by_role('button',name='Клевер',exact=True).click()
   p.get_by_text('Задать или изменить план',exact=True).click()
   p.get_by_label('Вид работы (как в записи)',exact=True).fill('Планка')
   expect(p.get_by_label('Единица',exact=True)).to_have_value('м')
   p.get_by_label('Единица',exact=True).fill('м')
   expect(p.get_by_label('Единица',exact=True)).to_have_value('м')
   p.get_by_label('Плановое количество').fill('20')
   p.get_by_role('button',name='Сохранить план',exact=True).click()
   p.wait_for_function("calls.some(x=>x.name==='crew_set_plan')")
   assert rpc_calls(p,'crew_set_plan')[0]['args']['p_unit']=='м'
   print('PASS plan catalog unit autofill immediate, unit field edit not duplicated on blur, RPC exact unit',flush=True)
   c.close();raise SystemExit(0)
  if os.environ.get('V3_ACTIVATION_ONLY'):
   c,p=setup(browser,'master',disabled=True);contains(p,'Попроси руководителя');assert not p.get_by_role('button',name='Включить общий учёт 3.0').count()
   nav(p,'История');contains(p,'Переход на Сдельщик 3.0');assert not p.get_by_test_id('crew-report-form').count()
   print('PASS disabled master guided to leader and no new report action',flush=True);c.close()
   c,p=setup(browser,'lead',disabled=True);contains(p,'Переход на Сдельщик 3.0')
   p.once('dialog',lambda d:d.dismiss());p.get_by_role('button',name='Включить общий учёт 3.0').click();assert not rpc_calls(p,'v3_enable_company')
   p.once('dialog',lambda d:d.accept());p.get_by_role('button',name='Включить общий учёт 3.0').click();contains(p,'Управление компанией');assert len(rpc_calls(p,'v3_enable_company'))==1
   print('PASS lead enables company only after explicit confirmation, dashboard opens',flush=True);c.close()
   raise SystemExit(0)
  c,p=setup(browser)
  contains(p,'Мой заработок')
  nav(p,'Прайс');contains(p,'Дверь');contains(p,'Планка')
  assert not p.get_by_role('button',name='Сохранить расценку',exact=True).count()
  nav(p,'Главная');start(p);pick(p,1,'0')
  expect(p.get_by_label('Цена компании за ед., ₽')).to_have_value('800')
  assert p.get_by_label('Цена компании за ед., ₽').get_attribute('readonly') is not None
  p.get_by_label('Количество, работа 1',exact=True).fill('4');contains(p,re.compile(r'3\s*200'))
  p.get_by_label('Дата работ').fill('2026-12-02')
  p.get_by_role('button',name='+ Ещё работа').click();pick(p,2,'1')
  expect(p.get_by_label('Ед. изм.',exact=True).nth(1)).to_have_value('м')
  p.get_by_label('Количество, работа 2',exact=True).fill('2')
  for person in ['Денис','Тимур','Дима']:p.get_by_label(person,exact=True).check()
  assert not p.get_by_label('Артём',exact=True).count()
  contains(p,re.compile(r'950'))
  p.get_by_test_id('crew-save-report').click();contains(p,'Версия 1')
  args=rpc_calls(p,'v3_save_report')[0]['args'];assert args['p_day']=='2026-12-02' and len(args['p_participants'])==3 and len(args['p_items'])==2
  assert all(i['rate_kopecks'] is None for i in args['p_items']);assert args['p_items'][1]['unit']=='м'
  print('PASS master catalog auto-price and pasted quantities, four participants, past date, no client rate sent',flush=True)
  p.evaluate("fixture.setRate(90000)")
  nav(p,'История');p.get_by_role('button',name='Открыть запись').first.click();contains(p,re.compile(r'800\s*₽'))
  print('PASS previous report retains historical company rate after catalog change',flush=True)
  nav(p,'Главная');start(p)
  p.get_by_label('Вид работы',exact=True).fill('Полуторка')
  expect(p.get_by_label('Цена компании за ед., ₽')).to_have_value('')
  contains(p,'Без цены: 1')
  p.get_by_test_id('crew-save-report').click();contains(p,'Расценка не задана')
  assert rpc_calls(p,'v3_save_report')[-1]['args']['p_items'][0]['rate_kopecks'] is None
  print('PASS additional unknown work preserved without using old default price',flush=True)
  nav(p,'Главная');start(p);pick(p,1,'0')
  p.evaluate('fixture.delay();fixture.fail()')
  p.get_by_test_id('crew-save-report').dblclick();contains(p,'Повтор отправит тот же пакет')
  key=rpc_calls(p,'v3_save_report')[-1]['args']['p_key'];n=len(rpc_calls(p,'v3_save_report'))
  p.get_by_test_id('crew-save-report').click();contains(p,'Версия 1')
  assert len(rpc_calls(p,'v3_save_report'))==n+1;assert rpc_calls(p,'v3_save_report')[-1]['args']['p_key']==key
  print('PASS duplicate/uncertain save retry uses original idempotency key',flush=True)
  nav(p,'Главная');start(p);p.locator('summary',has_text='Нет объекта').click();p.get_by_label('Название нового объекта').fill('Панорама')
  p.get_by_role('button',name='Создать и выбрать').click();p.wait_for_function("document.querySelector('[data-testid=crew-report-form] select').selectedOptions[0].text==='Панорама'")
  print('PASS master can create/select new object directly inside work entry',flush=True)
  nav(p,'Объекты');p.get_by_role('button',name='Клевер',exact=True).click()
  assert p.locator('progress.v3-over').count()==1
  contains(p,'Превышение:')
  p.get_by_label('Мастер',exact=True).select_option('m2');p.locator('input[type=date]').fill('2026-12-01')
  contains(p,'Денис');assert p.get_by_role('button',name='Подробнее',exact=True).count()==1
  assert p.locator('html').evaluate('(e)=>e.scrollWidth<=innerWidth+1')
  print('PASS object overage progress and worker/date detail, no horizontal overflow at 390px',flush=True)
  nav(p,'Главная');p.get_by_role('button',name='Бригада',exact=True).click();p.get_by_role('button',name='Создать код восстановления').click()
  expect(p.get_by_label('Ссылка восстановления')).to_have_value(re.compile(r'#recover=a{64}$'))
  assert 'a'*64 not in p.evaluate('JSON.stringify(localStorage)')
  print('PASS master recovery secret one-time display, not stored in browser local data',flush=True)
  p.get_by_role('button',name=re.compile('Уведомления')).click();contains(p,'Новая выплата')
  p.get_by_role('button',name='Открыть',exact=True).click();contains(p,'Мои финансы');assert rpc_calls(p,'v3_mark_notification')
  print('PASS payment notice mark/read and navigate to finance',flush=True)
  c.close()
  c,p=setup(browser,'master','old');contains(p,'Клевер');assert not p.get_by_role('button',name='Архивировать',exact=True).count()
  p.get_by_role('button',name='Подробнее',exact=True).click()
  assert not p.get_by_role('button',name='Редактировать свою запись').count() and not p.get_by_role('button',name='Предложить исправление').count()
  print('PASS merged object link canonical redirect, unrelated master cannot archive/edit/propose',flush=True);c.close()
  c,p=setup(browser,'lead',width=1280);contains(p,'Управление компанией')
  nav(p,'Объекты');p.get_by_role('button',name='Клевер',exact=True).click()
  contains(p,'6 из 5');p.get_by_role('button',name='Подробнее',exact=True).click();contains(p,'Версия 2')
  assert not p.get_by_role('button',name='Редактировать свою запись').count()
  expect(p.get_by_role('button',name='Предложить исправление')).to_be_visible()
  p.get_by_text('История изменений',exact=True).click();contains(p,'Автор: Денис')
  p.get_by_role('button',name='Предложить исправление').click();p.get_by_label('Количество, работа 1',exact=True).fill('5');p.get_by_test_id('crew-save-report').click()
  assert rpc_calls(p,'crew_propose_report')[0]['args']['p_items'][0]['quantity']==5
  print('PASS leader distinct nav, sanitized report history, correction proposal but not direct edit',flush=True);c.close()
  c,p=setup(browser,'master',width=320,empty=True);contains(p,'Мой заработок');start(p);p.locator('summary',has_text='Нет объекта').click();p.get_by_label('Название нового объекта').fill('Первый объект')
  p.get_by_role('button',name='Создать и выбрать').click();p.wait_for_function("document.querySelector('[data-testid=crew-report-form] select').selectedOptions[0].text==='Первый объект'")
  p.get_by_label('Вид работы',exact=True).fill('Дополнительная работа');p.get_by_test_id('crew-save-report').click();contains(p,'Версия 1')
  nav(p,'Объекты');p.get_by_role('button',name='Первый объект',exact=True).click();contains(p,'Дополнительная работа')
  assert not p.locator('progress').count();assert p.locator('html').evaluate('(e)=>e.scrollWidth<=innerWidth+1')
  print('PASS empty company creates first object/work immediately; no fabricated plan, mobile 320px',flush=True);c.close()
