"""Exact source dashboard, real Chromium + isolated PGlite. No live requests."""
import importlib.util,json,os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('acceptance',Path(__file__).with_name('v3-acceptance.py'));qa=importlib.util.module_from_spec(spec);spec.loader.exec_module(qa)
ROOT=Path(__file__).resolve().parents[2]/'web';ORIGIN='https://finance-qa.invalid'
db=qa.DB()
try:
 lead=db.user('lead@example.invalid','QA Lead');master=db.user(None,'QA Master');crew=db.rpc(lead,'v3_create_company',p_name='Finance QA')
 obj=db.rpc(lead,'v3_create_object',p_crew=crew,p_name='Object');db.rpc(lead,'v3_catalog_upsert',p_crew=crew,p_kind='Дверь',p_unit='шт',p_rate_kopecks=80000,p_active=True)
 token=db.rpc(lead,'v3_issue_invite',p_crew=crew,p_name='QA Master');assert db.rpc(master,'v3_claim_invite',p_token=token)['status']=='joined'
 rid=db.rpc(master,'v3_save_report',p_crew=crew,p_object=obj,p_day='2026-12-31',p_items=[{'kind':'Дверь','unit':'шт','quantity':10,'expected_rate_kopecks':80000}],p_participants=[],p_note='',p_key=qa.uid())
 fixture=r"""import {setupCrewDashboard} from '/crew-dashboard.js';
 const ids=__IDS__;async function rpc(name,args,user){
 const r=await fetch('/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name,args,user})});const j=await r.json();if(j.error)throw Object.assign(Error(j.error.message),j.error);return j.data;}
 const d=setupCrewDashboard({mount:document.querySelector('#panel'),rpc,snapshot:(id,user)=>rpc('v3_dashboard_state',{p_crew:id},user),back(){},manage(){},namespace:'synthetic-stale',callback:location.href,v3:true,offlineV31:true,pollMs:1000});d.enter({id:ids.crew,user:ids.user,role:ids.role,name:'Finance QA',expiresAt:Math.floor(Date.now()/1000)+3600});"""
 def route(r):
  u=urlsplit(r.request.url)
  if f'{u.scheme}://{u.netloc}'!=ORIGIN:return r.abort()
  if u.path in ('/lead','/master'):
   return r.fulfill(body=f'<html><main><div id="panel"></div></main><script type="module" src="/fixture.js?role={u.path[1:]}"></script></html>',content_type='text/html')
  if u.path=='/fixture.js':
   role=u.query.split('=')[1];return r.fulfill(body=fixture.replace('__IDS__',json.dumps({'crew':crew,'user':lead if role=='lead' else master,'role':role})),content_type='application/javascript')
  if u.path=='/rpc':
   req=r.request.post_data_json
   try:return r.fulfill(json={'data':db.rpc(req['user'],req['name'],**req['args'])})
   except qa.DatabaseError as e:return r.fulfill(json={'error':{'code':e.code,'message':e.message}})
  p=(ROOT/u.path.lstrip('/')).resolve()
  if not p.is_relative_to(ROOT) or not p.is_file():return r.fulfill(status=404,body='missing')
  return r.fulfill(path=p,content_type={'.js':'application/javascript','.css':'text/css'}.get(p.suffix,'text/plain'))
 with sync_playwright() as pw,pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox']) as b:
  contexts=[];pages=[]
  for role in ['lead','master']:
   c=b.new_context();c.route('**/*',route);p=c.new_page();p.goto(ORIGIN+'/'+role)
   expect(p.locator('nav.crew-bottom')).to_be_visible(timeout=15000)
   p.locator('nav.crew-bottom').get_by_role('button',name='Финансы',exact=True).click()
   expect(p.locator('.crew-content')).to_contain_text('8',timeout=15000)
   expect(p.locator('[data-testid=crew-sync-status]')).to_contain_text('Последняя успешная синхронизация')
   contexts.append(c);pages.append(p)
  for c,p in zip(contexts,pages):
   c.set_offline(True);expect(p.locator('[data-testid=crew-sync-status]')).to_contain_text('Нет интернета');expect(p.locator('[data-testid=crew-sync-status]')).to_contain_text('ранее загруженные данные')
  db.rpc(master,'crew_update_report',p_report=rid,p_version=1,p_items=[{'kind':'Дверь','unit':'шт','quantity':8}],p_note='',p_day='2026-12-31')
  for c,p in zip(contexts,pages):
   expect(p.locator('[data-testid=crew-sync-status]')).to_contain_text('Серверные операции недоступны')
   old=p.locator('.crew-content').inner_text().replace(' ','').replace('\u00a0','').replace('\u202f','');assert '8000' in old,old
   c.set_offline(False)
   expect(p.locator('[data-testid=crew-sync-status]')).not_to_contain_text('Нет интернета',timeout=15000)
   # Reconnect triggers fresh coherent server snapshot in both roles.
   p.wait_for_function("""()=>document.querySelector('.crew-content').innerText.replace(/[\\s\\u00a0\\u202f]/g,'').includes('6400')""",timeout=15000)
  print('PASS both roles last sync/stale/offline warning; old 8000 remains explicitly stale; reconnect auto-updates 6400',flush=True)
  for c in contexts:c.close()
finally:db.close()
