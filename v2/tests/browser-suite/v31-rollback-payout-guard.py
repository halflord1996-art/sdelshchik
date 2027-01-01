"""Historical production 3.0 bundle + generated rollback protection, Chromium,
synthetic auth/storage and real local PGlite only. All external requests
intercepted/denied. No CAPTCHA solution, real credentials or production requests.
OLD_DIST=... ROLLBACK_DIST=... CHROMIUM_BIN=... python this-file.py
"""
import importlib.util,json,os,time,uuid
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('acceptance',Path(__file__).with_name('v3-acceptance.py'))
qa=importlib.util.module_from_spec(spec);spec.loader.exec_module(qa)
qa.BASE='https://sdelshchik.ru';qa.UP='https://qewjvqdjuqjwrxiemjie.supabase.co'
SITE=qa.BASE;UP=qa.UP;OLD=Path(os.environ['OLD_DIST']).resolve();ROLL=Path(os.environ['ROLLBACK_DIST']).resolve()
TYPES={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png'}
AUTH='sdelshchik-production-v2:qewjvqdjuqjwrxiemjie:auth'
SCOPE='sdelshchik-production-v2:qewjvqdjuqjwrxiemjie'
RPC='/rest/v1/rpc/v3_register_payment'
expect.set_options(timeout=25000)

def run():
 db=qa.DB()
 try:
  api=qa.BrowserAPI(db)
  def exercise(browser,guarded):
   lead=api.ensure_user('leader-'+str(uuid.uuid4())+'@example.invalid','Synthetic lead')
   master=api.ensure_user(None,'Synthetic master')
   crew=db.rpc(lead,'v3_create_company',p_name='Rollback QA')
   token=db.rpc(lead,'v3_issue_invite',p_crew=crew,p_name='Synthetic master')
   assert db.rpc(master,'v3_claim_invite',p_token=token)['status']=='joined'
   key=str(uuid.uuid4());amount=3715100;day='2026-12-31';method='Перевод';note='Synthetic rollback memo'
   prior=db.rpc(lead,'v3_register_payment',p_crew=crew,p_user=master,p_amount_kopecks=amount,p_paid_on=day,p_method=method,p_note=note,p_key=key)
   assert len(db.rpc(lead,'v3_finance_state',p_crew=crew)['payments'])==1
   actual_calls=[]
   dist=ROLL if guarded else OLD
   def route(r):
    u=urlsplit(r.request.url);origin=f'{u.scheme}://{u.netloc}'
    if origin==SITE:
     if u.path=='/preview/qa-payment-scope.html':return r.fulfill(body='<html><body>synthetic scope</body></html>',content_type='text/html')
     if not u.path.startswith('/preview/'):return r.abort()
     f=(dist/(u.path.removeprefix('/preview/') or 'index.html')).resolve()
     if not f.is_relative_to(dist) or not f.is_file():return r.fulfill(status=404,body='missing')
     return r.fulfill(path=f,content_type=TYPES.get(f.suffix,'application/octet-stream'))
    if origin==UP:
     if u.path==RPC and r.request.method=='POST':actual_calls.append(r.request.post_data_json)
     return api.route(r)
    # Production analytics/CAPTCHA vendors are NEVER contacted; no token is
    # generated. Auth for this test is a preseeded synthetic local session.
    return r.abort()
   c=browser.new_context(service_workers='block',viewport={'width':800,'height':844})
   session=api.session(lead);session['expires_at']=int(time.time())+3600
   c.add_init_script("if(location.origin==="+json.dumps(SITE)+")localStorage.setItem("+json.dumps(AUTH)+","+json.dumps(json.dumps(session))+");")
   c.route('**/*',route);p=c.new_page()
   p.goto(SITE+'/preview/qa-payment-scope.html')
   p.evaluate("""async ([scope,key])=>{const db=await new Promise((res,rej)=>{const q=indexedDB.open('sdel-v31-payment-retry',1);q.onupgradeneeded=()=>q.result.createObjectStore('pending');q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error);});await new Promise((res,rej)=>{const tx=db.transaction('pending','readwrite');tx.objectStore('pending').put({value:key,submitted:true},scope);tx.oncomplete=res;tx.onabort=rej;});db.close();}""",[json.dumps([SCOPE,lead,crew],separators=(',',':')),key])
   def fill():
    # Normal corporate UI, not direct fixture submit; synthetic authorized
    # session is loaded by the real Supabase bundle from its own storage.
    dash=p.locator('#dashboard-panel')
    picker=p.locator('#open-dashboard')
    expect(dash.or_(picker).filter(visible=True).first).to_be_visible()
    if not dash.is_visible() and picker.is_visible():
     p.locator('#my-crews').select_option(crew);picker.click()
    expect(dash).to_be_visible()
    dash.locator('nav').get_by_role('button',name='Финансы',exact=True).click()
    expect(dash).to_contain_text('Финансы компании')
    dash.get_by_role('button',name='Добавить выплату',exact=True).click()
    box=dash.locator('.v3-payment-form')
    box.get_by_label('Получатель выплаты').select_option(master)
    box.get_by_label('Сумма выплаты, ₽').fill('37151')
    box.get_by_label('Дата выплаты').fill(day)
    box.get_by_label('Комментарий (необязательно)').fill(note)
    return box.get_by_role('button',name='Записать выплату',exact=True)
   p.goto(SITE+'/preview/team.html?open=lead')
   send=fill()
   send.click()
   if not guarded:
    expect(p.locator('.crew-notice')).to_contain_text('Выплата записана')
    assert len(actual_calls)==1 and actual_calls[0]['p_key']!=key
    assert len(db.rpc(lead,'v3_finance_state',p_crew=crew)['payments'])==2
    print('BEFORE FAIL historical 3.0 exact bundle ignores pending UUID, creates second payout',flush=True)
   else:
    expect(p.locator('.crew-notice')).to_contain_text('В режиме отката запись новой выплаты отключена')
    assert actual_calls==[] and len(db.rpc(lead,'v3_finance_state',p_crew=crew)['payments'])==1
    assert p.evaluate("Object.keys(sessionStorage).filter(k=>k.startsWith('sdel-v3-request:'))")==[]
    # Direct fetch bypasses the form event, but still cannot reach the local
    # SQL relay or any external network. No credentials needed for this test.
    test_guard=p.evaluate("""async url=>{const r=await fetch(url,{method:'POST',body:'{}'});return [r.status,(await r.json()).code];}""",UP+RPC)
    assert test_guard==[409,'P0001'] and actual_calls==[]

    print('PASS historical 3.0 rollback guard blocks actual old payout form BEFORE network; reads still work',flush=True)
    p.get_by_role('link',name='Сверить выплаты в защищённой версии',exact=True).click()
    expect(p.locator('meta[name="sdel-release"]')).to_have_attribute('content','production-v31')
    send=fill();p.once('dialog',lambda d:d.accept());send.click()
    expect(p.locator('.crew-notice')).to_contain_text('Выплата записана')
    assert len(actual_calls)==1 and actual_calls[0]['p_key']==key
    payments=db.rpc(lead,'v3_finance_state',p_crew=crew)['payments']
    assert len(payments)==1 and payments[0]['id']==prior
    print('PASS recovery 3.1 reuses pending UUID from same origin/scope after actual old client block; one payout',flush=True)
   c.close()
  with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN'),args=['--no-sandbox']) as browser:
   exercise(browser,False);exercise(browser,True)
 finally:db.close()
if __name__=='__main__':run()
