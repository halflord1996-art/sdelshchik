import {rpcWithFixtureQuote} from './fixture-quote.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';

test('V3 extension: audited membership, category, plans, object notifications',async t=>{
 const db=new PGlite();
 const [lead,master,partner,otherLead,outsider,replacement,legacyWorker]=Array.from({length:7},(_,i)=>'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0'));
 let crew,otherCrew,object,secondObject,report,payment,recovery,category,oldHistory,oldItems;
 const as=async uid=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid??'']);await db.exec(uid?'set role authenticated':'set role anon')};
 const admin=async()=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub','',false)")};
 const rpc=rpcWithFixtureQuote(async (name,...a)=>(await db.query('select public.'+name+'('+a.map((_,i)=>'$'+(i+1)).join(',')+') as v',a)).rows[0].v);
 const deny=async p=>assert.rejects(p,{code:'42501'});
 const raw=async(sql,args=[])=>{await admin();return (await db.query(sql,args)).rows};
 const company=()=>rpc('v3_company_state',crew);
 const notices=async uid=>{await as(uid);return (await rpc('v3_notifications',crew)).notifications};
 const catalogItem=async()=> (await company()).catalog.find(x=>x.id===category);
 const planAudit=async()=> (await company()).object_audit.filter(x=>x.action==='plan_change');
 const reports=async()=> (await rpc('crew_app_state',crew)).reports;
 const item=(quantity)=>JSON.stringify([{kind:'Дверь',unit:'шт',quantity,rate_kopecks:1}]);
 const key=()=>randomUUID();
 try{
  await db.exec(`create role anon;create role authenticated;create schema auth;
   create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,is_anonymous boolean not null);
   create function auth.uid() returns uuid language sql stable as $$
   select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
   grant usage on schema auth to authenticated;`);
  for(const f of ['202612080001_stage1.sql','202612080002_device_invites.sql','202612090001_crew_workflow.sql','202612220001_v3_company.sql','202612220002_v3_finance.sql'])
   await db.exec(await readFile(new URL('../supabase/migrations/'+f,import.meta.url),'utf8'));
  for(const id of [lead,master,partner,otherLead,outsider,replacement,legacyWorker]) {
   const verified=[lead,otherLead].includes(id);
   await db.query('insert into auth.users values($1,$2,$3,$4)',[id,verified?id+'@example.test':null,verified?new Date().toISOString():null,!verified]);
  }
  // Establish a pre-migration inactive account; its legacy block must backfill.
  await as(lead);crew=await rpc('v3_create_company','Hammer');object=await rpc('v3_create_object',crew,'Клевер');
  for(const [id,name] of [[master,'Влад'],[partner,'Денис'],[legacyWorker,'Старый']]) {
   await as(lead);const token=await rpc('v3_issue_invite',crew,name);await as(id);assert.equal((await rpc('v3_claim_invite',token)).status,'joined');
  }
  await as(lead);await rpc('revoke_crew_member',crew,legacyWorker);
  await as(otherLead);otherCrew=await rpc('v3_create_company','Чужая компания');
  await admin();await db.exec(await readFile(new URL('../supabase/migrations/202612220003_v3_company_extensions.sql',import.meta.url),'utf8'));

  await t.test('legacy disconnected member backfilled and visible to leader only',async()=>{
   await as(lead);const s=await company(),m=s.members.find(x=>x.id===legacyWorker);
   assert.equal(m.active,false);assert.equal(m.disconnect_source,'legacy');assert.ok(m.disconnected_at);
   assert.equal(s.enabled,true);
   await as(master);assert.deepEqual((await company()).members,[]);
   await as(legacyWorker);assert.deepEqual(await rpc('v3_former_companies'),[{crew_id:crew,company_name:'Hammer',disconnected_at:m.disconnected_at}]);
   await deny(company());
  });
  await t.test('optional catalog category works with old callers, category clears explicitly and does not change catalog ID',async()=>{
   await as(lead);category=await rpc('v3_catalog_upsert',crew,'Дверь','шт',80000,true,' Монтаж ');
   assert.equal((await catalogItem()).category,'Монтаж');
   assert.equal(await rpc('v3_catalog_upsert',crew,'Дверь','шт',81000,true),category);
   assert.equal((await catalogItem()).category,'Монтаж');
   assert.equal(await rpc('v3_catalog_upsert',crew,'Дверь','шт',80000,true,''),category);
   assert.equal((await catalogItem()).category,null);
   assert.equal(await rpc('v3_catalog_upsert',crew,'Дверь','шт',80000,true,'Монтаж'),category);
   await assert.rejects(rpc('v3_catalog_upsert',crew,'Дверь','шт',80000,true,'x'.repeat(81)),{code:'22023'});
   await as(master);assert.equal((await catalogItem()).category,'Монтаж');await deny(rpc('v3_catalog_upsert',crew,'Дверь','шт',1,true,'Forbidden'));
  });
  await t.test('category-only update notifies master, idempotent no-op does not duplicate notice',async()=>{
   const n0=(await notices(master)).filter(x=>x.kind==='catalog_changed').length;
   await as(lead);await rpc('v3_catalog_upsert',crew,'Дверь','шт',80000,true,'Монтаж дверей');
   await rpc('v3_catalog_upsert',crew,'Дверь','шт',80000,true,'Монтаж дверей');
   const ns=(await notices(master)).filter(x=>x.kind==='catalog_changed');assert.equal(ns.length,n0+1);
   assert.ok(ns.find(x=>x.payload.category==='Монтаж дверей'));
  });
  await t.test('master-created object generates leader notification only, not other masters',async()=>{
   await as(master);secondObject=await rpc('v3_create_object',crew,'Мастер добавил объект');
   const leadNotice=(await notices(lead)).find(x=>x.kind==='object_created'&&x.payload.object_id===secondObject);
   assert.ok(leadNotice);assert.equal(leadNotice.payload.object_name,'Мастер добавил объект');assert.equal(leadNotice.payload.user_id,master);
   assert.ok(!(await notices(partner)).some(x=>x.kind==='object_created'));
  });
  await t.test('plan audit captures prior/new quantity, kind, unit, actor and no-op does not duplicate',async()=>{
   await as(lead);await rpc('crew_set_plan',object,'Дверь',100,'шт');
   await rpc('crew_set_plan',object,'Дверь',102,'шт');
   await rpc('crew_set_plan',object,'Дверь',102,'шт');
   let history=await planAudit();assert.equal(history.length,2);
   const initial=history.find(x=>x.next.quantity===100),change=history.find(x=>x.next.quantity===102);
   assert.deepEqual(initial.previous,{kind:'Дверь',unit:'шт',quantity:null,active:false});
   assert.deepEqual(change.previous,{kind:'Дверь',unit:'шт',quantity:100,active:true});
   assert.equal(change.actor_id,lead);assert.equal(change.target_id,object);assert.ok(change.created_at);
   await rpc('crew_set_plan',object,'Дверь',null,'шт');
   assert.ok((await planAudit()).find(x=>x.next.active===false&&x.previous.quantity===102));
   await as(master);await deny(rpc('crew_set_plan',object,'Дверь',200,'шт'));assert.deepEqual((await company()).object_audit,[]);
  });
  await t.test('merge produces audited source-plan deactivation and target sum',async()=>{
   await as(lead);await rpc('crew_set_plan',object,'Дверь',100,'шт');await rpc('crew_set_plan',secondObject,'Дверь',20,'шт');
   await rpc('v3_merge_objects',secondObject,object);
   const a=await planAudit();
   assert.ok(a.find(x=>x.target_id===object&&x.previous.quantity===100&&x.next.quantity===120));
   assert.ok(a.find(x=>x.target_id===secondObject&&x.previous.active&&x.next.active===false));
   assert.ok((await company()).object_audit.some(x=>x.action==='object_merge'));
  });
  await t.test('company report and pending payment exist before disconnection',async()=>{
   await as(master);report=await rpc('v3_save_report',crew,object,'2026-12-20',item(6),'{}','',key());recovery=await rpc('v3_issue_recovery',crew);
   let r=(await reports()).find(x=>x.id===report);oldItems=r.items;oldHistory=r.history;
   await as(lead);payment=await rpc('v3_register_payment',crew,master,10000,'2026-12-21','Перевод','Частичная',key());
   const f=await rpc('v3_finance_state',crew);assert.equal(f.members.find(m=>m.user_id===master).earned_kopecks,480000);
   assert.equal(f.payments.find(p=>p.id===payment).status,'pending');
  });
  await t.test('disconnect only leader of same company, never self/other leader; pending payout stays intact',async()=>{
   await as(master);await deny(rpc('v3_disconnect_member',crew,partner));await deny(rpc('v3_reactivate_member',crew,legacyWorker));
   await as(otherLead);await deny(rpc('v3_disconnect_member',crew,master));
   await as(lead);await deny(rpc('v3_disconnect_member',crew,lead));await deny(rpc('v3_disconnect_member',crew,otherLead));
   await rpc('v3_disconnect_member',crew,master);await rpc('v3_disconnect_member',crew,master);
   const s=await company(),m=s.members.find(x=>x.id===master);
   assert.equal(m.active,false);assert.equal(m.disconnect_source,'leader');
   assert.equal(s.object_audit.filter(x=>x.action==='member_disconnect'&&x.target_id===master).length,1);
   const f=await rpc('v3_finance_state',crew);assert.equal(f.members.find(m=>m.user_id===master).earned_kopecks,480000);
   assert.equal(f.payments.find(p=>p.id===payment).status,'pending');
   assert.equal((await reports()).filter(x=>x.id===report).length,1);
  });
  await t.test('disabled master cannot inspect team, write work, create object, recover or rejoin through legacy/new invitation',async()=>{
   await as(lead);const code=await rpc('rotate_crew_device_code',crew,'master'),link=await rpc('v3_issue_invite',crew,'Новый');
   await as(master);await deny(company());await deny(rpc('crew_app_state',crew));await deny(rpc('v3_create_object',crew,'No'));
   await deny(rpc('v3_save_report',crew,object,'2026-12-21',item(1),'{}','No',key()));
   await deny(rpc('crew_update_report',report,1,item(1),'No','2026-12-21'));
   await deny(rpc('v3_issue_recovery',crew));await deny(rpc('join_crew_device_code',code,'No'));
   assert.equal((await rpc('v3_claim_invite',link)).status,'invalid');
   assert.equal((await rpc('v3_former_companies')).length,1);
   assert.deepEqual((await db.query('select id from public.work_objects')).rows,[]);
   assert.deepEqual((await db.query('select user_id from public.crew_members')).rows,[]);
   await as(replacement);assert.equal((await rpc('v3_recover',recovery)).status,'invalid');
   await as(outsider);assert.deepEqual(await rpc('v3_former_companies'),[]);
  });
  await t.test('leader explicitly reactivates same identity, keeps report/finances and old recovery stays expired',async()=>{
   await as(lead);await rpc('v3_reactivate_member',crew,master);await rpc('v3_reactivate_member',crew,master);
   const s=await company();assert.equal(s.members.find(x=>x.id===master).active,true);
   assert.equal(s.object_audit.filter(x=>x.action==='member_reactivate'&&x.target_id===master).length,1);
   await as(master);const r=(await reports()).find(x=>x.id===report);assert.deepEqual(r.items,oldItems);assert.deepEqual(r.history,oldHistory);
   assert.deepEqual(await rpc('v3_former_companies'),[]);assert.equal((await company()).has_recovery,false);
   await as(replacement);assert.equal((await rpc('v3_recover',recovery)).status,'invalid');
   await as(master);assert.match(await rpc('v3_issue_recovery',crew),/^[a-f0-9]{64}$/);
   await as(lead);const f=await rpc('v3_finance_state',crew);
   assert.equal(f.payments.find(p=>p.id===payment).status,'pending');
  });
  await t.test('legacy revoke RPC is now audited and blocks new activation; former discovery own only',async()=>{
   await as(lead);await rpc('revoke_crew_member',crew,partner);
   const s=await company();assert.equal(s.members.find(x=>x.id===partner).active,false);
   assert.ok(s.object_audit.find(x=>x.action==='member_disconnect'&&x.target_id===partner));
   await as(partner);assert.deepEqual((await rpc('v3_former_companies')).map(x=>x.crew_id),[crew]);
   await as(master);assert.deepEqual(await rpc('v3_former_companies'),[]);await deny(db.query('select * from sdel_private.v3_member_blocks'));
  });
  await t.test('legacy inactive account can be restored explicitly by leader; unrelated company cannot reactivate',async()=>{
   await as(otherLead);await deny(rpc('v3_reactivate_member',crew,legacyWorker));
   await as(lead);await rpc('v3_reactivate_member',crew,legacyWorker);
   await as(legacyWorker);assert.equal((await company()).company_name,'Hammer');assert.deepEqual(await rpc('v3_former_companies'),[]);
  });
 }finally{await db.close();}
});
