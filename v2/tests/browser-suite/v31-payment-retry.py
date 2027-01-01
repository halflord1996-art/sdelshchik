"""Actual Chromium persistent browser storage + real local PGlite RPCs.
All network requests intercepted at synthetic https origin. No auth bypass of
anything live: identities created locally with fixture roles; no Supabase requests.
"""
import importlib.util,json,os,tempfile
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('acceptance',Path(__file__).with_name('v3-acceptance.py'))
qa=importlib.util.module_from_spec(spec);spec.loader.exec_module(qa)
ROOT=Path(__file__).resolve().parents[2]/'web'
ORIGIN='https://payment-fixture.test'
HTML='<!doctype html><html lang="ru"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><main><div id="panel"></div></main><script type="module" src="/fixture.js"></script></html>'
expect.set_options(timeout=25000)

def run():
 db=qa.DB()
 try:
  lead=db.user('leader@example.invalid','Leader QA');worker=db.user(None,'Worker QA')
  crew=db.rpc(lead,'v3_create_company',p_name='Payment QA')
  token=db.rpc(lead,'v3_issue_invite',p_crew=crew,p_name='Worker QA')
  assert db.rpc(worker,'v3_claim_invite',p_token=token)['status']=='joined'
  fixture=r"""
import {setupCrewDashboard} from '/crew-dashboard.js';
const ids=__IDS__;
async function rpc(name,args,user){
 const r=await fetch('/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name,args,user})});
 const j=await r.json();if(j.error)throw Object.assign(Error(j.error.message),j.error);return j.data;
}
const dashboard=setupCrewDashboard({mount:document.getElementById('panel'),rpc,back(){},manage(){},namespace:'synthetic-payment-fixture',callback:location.href,v3:true,offlineV31:true,pollMs:600000});
dashboard.enter({id:ids.crew,user:ids.lead,role:'lead',name:'Payment QA',expiresAt:Math.floor(Date.now()/1000)+3600});
window.dashboard=dashboard;
""".replace('__IDS__',json.dumps({'lead':lead,'crew':crew}))
  calls=[];lost=[False];failReads=[False]
  def route(r):
   u=urlsplit(r.request.url)
   if f'{u.scheme}://{u.netloc}'!=ORIGIN:return r.abort()
   if u.path=='/':return r.fulfill(body=HTML,content_type='text/html')
   if u.path=='/fixture.js':return r.fulfill(body=fixture,content_type='application/javascript')
   if u.path=='/rpc':
    req=r.request.post_data_json
    if failReads[0] and req['name']=='v3_finance_state':return r.abort('failed')
    try:result=db.rpc(req['user'],req['name'],**req['args'])
    except qa.DatabaseError as e:return r.fulfill(json={'error':{'code':e.code,'message':e.message}})
    if req['name']=='v3_register_payment':
     calls.append((req['args']['p_key'],result))
     if not lost[0]:lost[0]=True;return r.abort('failed')
    return r.fulfill(json={'data':result})
   p=(ROOT/u.path.lstrip('/')).resolve()
   if not p.is_relative_to(ROOT.resolve()) or not p.is_file():return r.fulfill(status=404,body='missing')
   return r.fulfill(path=p,content_type={'.js':'application/javascript','.css':'text/css'}.get(p.suffix,'text/plain'))
  def open_page(p,amount='40000'):
   p.goto(ORIGIN+'/');expect(p.locator('.crew-content')).to_contain_text('Управление компанией')
   p.locator('nav.crew-bottom').get_by_role('button',name='Финансы',exact=True).click()
   expect(p.locator('.crew-content')).to_contain_text('Финансы компании')
   p.get_by_role('button',name='Добавить выплату',exact=True).click()
   box=p.locator('.v3-payment-form')
   box.get_by_label('Получатель выплаты').select_option(worker)
   box.get_by_label('Сумма выплаты, ₽').fill(amount)
   box.get_by_label('Дата выплаты').fill('2026-12-31')
   box.get_by_label('Комментарий (необязательно)').fill('Synthetic private memo')
   return box.get_by_role('button',name='Записать выплату',exact=True)
  def payments():
   return db.rpc(lead,'v3_finance_state',p_crew=crew)['payments']
  with sync_playwright() as pw,tempfile.TemporaryDirectory() as ud:
   args={'executable_path':os.environ.get('CHROMIUM_BIN'),'headless':True,'args':['--no-sandbox']}
   c=pw.chromium.launch_persistent_context(ud,**args);c.route('**/*',route)
   p=c.pages[0];send=open_page(p);send.click()
   expect(p.locator('.crew-notice')).to_contain_text('Ответ о выплате не подтверждён')
   assert len(calls)==1 and len(payments())==1
   # Native IndexedDB bytes contain only random operation UUID and scope.
   raw=p.evaluate("""async()=>{const db=await new Promise((res,rej)=>{const q=indexedDB.open('sdel-v31-payment-retry',1);q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error);});return new Promise((res,rej)=>{const tx=db.transaction('pending'),s=tx.objectStore('pending'),k=s.getAllKeys(),v=s.getAll();tx.oncomplete=()=>{db.close();res([k.result,v.result]);};tx.onabort=rej;});}""")
   assert raw==[[json.dumps(['synthetic-payment-fixture',lead,crew],separators=(',',':'))],[{'value':calls[0][0],'submitted':True}]]
   assert '40000' not in json.dumps(raw) and 'Synthetic private memo' not in json.dumps(raw)
   print('PASS 1 real browser + DB commit before lost response: only UUID/scope and submitted flag persisted',flush=True)
   c.close()
   # Full browser restart, not just same-tab reload.
   c=pw.chromium.launch_persistent_context(ud,**args);c.route('**/*',route);p=c.pages[0]
   send=open_page(p);p.once('dialog',lambda d:d.dismiss());send.click()
   expect(p.locator('.crew-notice')).to_contain_text('Незавершённая выплата')
   assert len(calls)==1 and len(payments())==1
   p.once('dialog',lambda d:d.accept());send.click()
   expect(p.locator('.crew-notice')).to_contain_text('Выплата записана')
   assert len(calls)==2 and calls[0]==calls[1] and len(payments())==1
   print('PASS 2 full Chromium restart: explicit decline sends nothing, retry same UUID/payment only once',flush=True)
   send=open_page(p);p.once('dialog',lambda d:d.accept());send.click()
   expect(p.locator('.crew-notice')).to_contain_text('Выплата записана')
   assert len(calls)==3 and calls[2][0]!=calls[1][0] and len(payments())==2
   print('PASS 3 deliberately identical next payment uses new key after acknowledged success',flush=True)
   # Another lost reply, then a different amount in a DIFFERENT tab of the
   # same persistent profile: old key is shared and the real SQL conflict
   # prevents a second payment. The operator declines reconciliation.
   lost[0]=False;send=open_page(p);p.once('dialog',lambda d:d.accept());send.click()
   expect(p.locator('.crew-notice')).to_contain_text('Ответ о выплате не подтверждён')
   pending=calls[-1];assert len(payments())==3
   p2=c.new_page();send2=open_page(p2)
   p2.locator('.v3-payment-form').get_by_label('Сумма выплаты, ₽').fill('41000')
   replies=[True,False]
   def reply(d):
    if replies.pop(0):d.accept()
    else:d.dismiss()
   p2.on('dialog',reply)
   send2.click();expect(p2.locator('.crew-notice')).to_contain_text('Прежняя выплата уже записана')
   assert replies==[] and len(payments())==3
   p2.remove_listener('dialog',reply)
   p2.locator('.v3-payment-form').get_by_label('Сумма выплаты, ₽').fill('40000')
   p2.once('dialog',lambda d:d.accept());send2.click()
   expect(p2.locator('.crew-notice')).to_contain_text('Выплата записана')
   assert calls[-1]==pending and len(payments())==3
   print('PASS 4 separate tabs share pending key; real SQL rejects changed amount, exact retry reconciles',flush=True)
   # Native overlapping read-write transactions, two document contexts.
   scope='native-concurrency-synthetic'
   p.evaluate("(s)=>{window.pendingA=import('/payment-retry.js').then(m=>m.paymentRetryStore().reserve(s));}",scope)
   second=p2.evaluate("(s)=>import('/payment-retry.js').then(m=>m.paymentRetryStore().reserve(s))",scope)
   first=p.evaluate("()=>window.pendingA")
   assert first['value']==second['value'] and sorted([first['retry'],second['retry']])==[False,True]
   print('PASS 5 native IndexedDB reservation in two tabs returns one opaque operation UUID',flush=True)
   send2=open_page(p2)
   p2.evaluate("()=>Object.defineProperty(window,'indexedDB',{value:undefined,configurable:true})")
   before=len(calls);send2.click()
   expect(p2.locator('.crew-notice')).to_contain_text('Выплата не отправлена')
   assert len(calls)==before and len(payments())==3
   print('PASS 6 unavailable IndexedDB blocks payment before network',flush=True)
   p2.close();p2=c.new_page()
   # Independent Work P1: both forms were filled before first succeeded.
   lost[0]=True;before=len(payments());sent_before=len(calls)
   first=open_page(p,'37151');stale=open_page(p2,'37151')
   first.click();expect(p.locator('.crew-notice')).to_contain_text('Выплата записана')
   dialogs=[]
   p2.once('dialog',lambda d:(dialogs.append(d.message),d.dismiss()))
   stale.click();expect(p2.locator('.crew-notice')).to_contain_text('Похожая выплата')
   assert len(dialogs)==1 and 'ЕЩЁ ОДНУ' in dialogs[0]
   assert len(payments())==before+1 and len(calls)==sent_before+1
   p2.once('dialog',lambda d:d.accept());stale.click()
   expect(p2.locator('.crew-notice')).to_contain_text('Выплата записана')
   assert len(payments())==before+2 and len(calls)==sent_before+2 and calls[-1][0]!=calls[-2][0]
   print('PASS 7 stale prefilled 37151 RUB form warns; decline sends nothing; deliberate second confirmed',flush=True)
   # A fresh server read must succeed; stale view alone cannot authorize a
   # new payout even when no similar payout exists.
   stale=open_page(p2,'39001');failReads[0]=True;sent_before=len(calls);before=len(payments())
   stale.click();expect(p2.locator('.crew-notice')).to_contain_text('Не удалось сверить историю')
   failReads[0]=False;assert len(calls)==sent_before and len(payments())==before
   print('PASS 8 failed fresh financial snapshot blocks new payout mutation',flush=True)
   # Independent Work P1: lost response then source switches to V3-compatible
   # offlineV31=false, while retaining the same production-shaped scope.
   lost[0]=False;send=open_page(p,'38251');send.click()
   expect(p.locator('.crew-notice')).to_contain_text('Ответ о выплате не подтверждён')
   pending=calls[-1];before=len(payments());c.close()
   fixture=fixture.replace('offlineV31:true','offlineV31:false')
   c=pw.chromium.launch_persistent_context(ud,**args);c.route('**/*',route);p=c.pages[0]
   send=open_page(p,'38251');p.once('dialog',lambda d:d.accept());send.click()
   expect(p.locator('.crew-notice')).to_contain_text('Выплата записана')
   assert calls[-1]==pending and len(payments())==before
   print('PASS 9 full restart into V3-compatible client: same payout UUID and exact single record',flush=True)
   c.close()
 finally:db.close()
if __name__=='__main__':run()
