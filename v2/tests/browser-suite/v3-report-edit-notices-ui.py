"""Actual Chromium rendering and button interactions with isolated RPC fixtures."""
import os,re
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2]/'web'
ORIGIN='https://report-notice.test'
HTML="""<!doctype html><html lang="ru"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><main><div id="panel"></div></main><script type="module" src="/notice-fixture.js"></script></html>"""
FIXTURE=r"""
import {setupCrewDashboard} from '/crew-dashboard.js';
const role=new URLSearchParams(location.search).get('role')==='lead'?'lead':'master',me=role==='lead'?'lead':'m';
const day='2026-12-22',stamp='2026-12-22T13:42:00Z',memberList=[{id:'lead',name:'Артём',role:'lead'},{id:'m',name:'Влад',role:'master'}];
const snapshot=(quantity,work_date=day,note='новый')=>({items:[{kind:'Двери',unit:'шт',quantity}],work_date,note});
const before=snapshot(6,'2026-12-21','старый'),after=snapshot(5),proposed=snapshot(4);
const history=[{version:1,actor_name:'Влад',created_at:stamp,snapshot:before},{version:2,actor_name:'Влад',created_at:stamp,snapshot:after}];
if(role==='lead')history.push({version:3,actor_name:'Влад',created_at:stamp,snapshot:proposed});
let version=role==='lead'?3:2,proposalStatus=role==='lead'?'accepted':'pending';
const calls=[],objects=[{id:'obj',name:'Клевер',archived_at:null}];
let notices=role==='lead'?[
 {id:'n1',kind:'report_edited',actor_id:'m',actor_name:'Влад',created_at:stamp,read_at:null,payload:{object_id:'obj',report_id:'report',before,after,base_version:1,version:2}},
 {id:'n2',kind:'proposal_accepted',actor_id:'m',actor_name:'Влад',created_at:stamp,read_at:null,payload:{object_id:'obj',report_id:'report',proposal_id:'prop',before:after,after:proposed}}
]:[];
const baseNotice={id:'legacy',kind:'proposal_created',report_id:'report',proposal_id:'prop',actor_name:'Артём',created_at:stamp,read_at:null};
const clone=x=>structuredClone(x);
async function rpc(name,args,user){
 if(user!==me)throw Error('wrong user');
 calls.push({name,args:clone(args)});
 const s=version===2?after:proposed;
 switch(name){
 case'crew_app_state':return clone({my_role:role,my_user_id:me,objects,members:memberList,plans:[],comments:[],notifications:role==='lead'?[]:[baseNotice],
 reports:[{id:'report',company:true,owner_id:'m',owner_name:'Влад',object_id:'obj',work_date:s.work_date,note:s.note,version,items:s.items,participants:[{user_id:'m',name:'Влад',status:'confirmed'}],history}],
 proposals:[{id:'prop',report_id:'report',proposer_id:'lead',proposer_name:'Артём',base_version:2,items:proposed.items,note:'Проверил',created_at:stamp,status:proposalStatus}]});
 case'v3_company_state':return {enabled:true,catalog:[],invites:[],object_audit:[]};
 case'v3_finance_state':return {members:[],accruals:[],payments:[]};
 case'v3_notifications':return clone({notifications:notices,unread:notices.filter(n=>!n.read_at).length});
 case'v3_mark_notification':notices.find(n=>n.id===args.p_id).read_at=stamp;return null;
 case'crew_mark_notification':baseNotice.read_at=stamp;return null;
 case'crew_resolve_proposal':
   if(me!=='m'||args.p_proposal!=='prop')throw Error('forbidden');
   proposalStatus=args.p_accept?'accepted':'rejected';
   if(args.p_accept){version=3;history.push({version:3,actor_name:'Влад',created_at:stamp,snapshot:proposed});}
   return null;
 default:throw Error('Unexpected '+name);
 }
}
const dashboard=setupCrewDashboard({mount:document.getElementById('panel'),rpc,back(){},manage(){},namespace:'notice-test',callback:location.href,v3:true});
dashboard.enter({id:'c',user:me,role,name:'Тестовая компания'});window.calls=calls;
"""
def route(r):
 u=urlsplit(r.request.url)
 if f'{u.scheme}://{u.netloc}'!=ORIGIN:return r.abort()
 if u.path=='/index.html':return r.fulfill(body=HTML,content_type='text/html')
 if u.path=='/notice-fixture.js':return r.fulfill(body=FIXTURE,content_type='application/javascript')
 p=(ROOT/u.path.lstrip('/')).resolve()
 if not p.is_relative_to(ROOT.resolve()) or not p.is_file():return r.fulfill(status=404,body='missing')
 return r.fulfill(path=p,content_type={'.js':'application/javascript','.css':'text/css'}.get(p.suffix,'text/plain'))
def setup(browser,role):
 ctx=browser.new_context(viewport={'width':390,'height':844});ctx.route('**/*',route);page=ctx.new_page()
 page.set_default_timeout(7000);page.goto(f'{ORIGIN}/index.html?role={role}')
 expect(page.get_by_role('button',name=re.compile('Уведомления:'))).to_be_visible()
 page.get_by_role('button',name=re.compile('Уведомления:')).click()
 return ctx,page
with sync_playwright() as pw:
 with pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as b:
  c,p=setup(b,'lead')
  card=p.locator('.crew-card').filter(has_text='Мастер изменил запись')
  expect(card).to_contain_text('Было: Двери — 6 шт')
  expect(card).to_contain_text('Стало: Двери — 5 шт')
  expect(card).to_contain_text('Дата: 21.12.2026 → 22.12.2026')
  expect(card).to_contain_text('Комментарий: старый → новый')
  expect(card).to_contain_text('Влад')
  expect(card.locator('small')).to_have_text(re.compile(r'\d{2}:42'))
  expect(p.locator('.crew-card').filter(has_text='Исправление принято')).to_contain_text('Стало: Двери — 4 шт')
  card.get_by_role('button',name='Открыть',exact=True).click()
  expect(p.locator('.crew-content')).to_contain_text('Версия 3')
  expect(p.locator('.crew-content')).to_contain_text('Клевер')
  expect(p.get_by_role('button',name='Редактировать свою запись')).to_have_count(0)
  expect(p.get_by_role('button',name='Предложить исправление')).to_be_visible()
  assert p.evaluate("window.calls.some(x=>x.name==='v3_mark_notification'&&x.args.p_id==='n1')")
  c.close();print('PASS leader sees exact historical before/after, author, time and opens report without edit',flush=True)
  for accept in [True,False]:
   c,p=setup(b,'master')
   card=p.locator('.crew-card').filter(has_text='предложил(а) исправление')
   expect(card).to_contain_text('Артём')
   expect(card).to_contain_text('Было: Двери — 5 шт')
   expect(card).to_contain_text('Предлагается: Двери — 4 шт')
   card.get_by_role('button',name='Открыть запись',exact=True).click()
   expect(p.locator('.crew-content')).to_contain_text('Было: Двери — 5 шт')
   expect(p.locator('.crew-content')).to_contain_text('Предлагается: Двери — 4 шт')
   p.get_by_role('button',name='Принять' if accept else 'Отклонить',exact=True).click()
   expect(p.locator('.crew-content')).to_contain_text('Стало: Двери — 4 шт' if accept else 'Предлагалось: Двери — 4 шт')
   expect(p.get_by_role('button',name='Принять',exact=True)).to_have_count(0)
   assert p.evaluate("window.calls.filter(x=>x.name==='crew_resolve_proposal').at(-1).args.p_accept")==accept
   c.close();print('PASS owner '+('accepts' if accept else 'rejects')+' and exact historical difference stays visible',flush=True)
