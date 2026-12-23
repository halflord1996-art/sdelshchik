import {rpcWithFixtureQuote} from './fixture-quote.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';

test('V3 correction notices and safe lead proposal history',async t=>{
 const db=new PGlite();
 const [lead,owner,partner,otherMaster,outsider]=Array.from({length:5},randomUUID);
 const as=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id??'']);await db.exec(id?'set role authenticated':'set role anon');};
 const rpc=rpcWithFixtureQuote(async(name,...args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v);
 const denied={code:'42501'},door=(quantity,rate_kopecks=1234567)=>({kind:'Двери',unit:'шт',quantity,rate_kopecks});
 const day='2026-12-09';
 let company,object,otherCompany,report,proposal,leadProposal,legacy,privateProposal;
 const state=()=>rpc('crew_app_state',company);
 const alerts=()=>rpc('v3_notifications',company);
 const save=(items,people=[],key=randomUUID())=>rpc('v3_save_report',company,object,day,JSON.stringify(items),people,'',key);
 const propose=(id,version,items,key=randomUUID())=>rpc('crew_propose_report',id,version,JSON.stringify(items),'Уточнение',key);
 try{
  await db.exec(`create role anon;create role authenticated;create schema auth;
  create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema auth to authenticated;`);
  for(const file of (await readdir(new URL('../supabase/migrations/',import.meta.url))).filter(x=>x.endsWith('.sql')).sort()){
   await db.exec(await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'));
  }
  for(const [id,name] of [[lead,'Артём'],[owner,'Влад'],[partner,'Денис'],[otherMaster,'Тимур'],[outsider,'Посторонний']]){
   const verified=id===lead||id===outsider;
   await db.query('insert into auth.users values($1,$2,case when $2::text is not null then now() else null end)',[id,verified?id+'@example.test':null]);
   await db.query('insert into public.profiles values($1,$2)',[id,name]);
  }
  await t.test('1. Separate companies, prior legacy report, V3 enabled company report',async()=>{
   await as(lead);company=await rpc('create_crew','Компания');object=await rpc('v3_create_object',company,'Клевер');
   for(const [id,name] of [[owner,'Влад'],[partner,'Денис'],[otherMaster,'Тимур']]){
    await as(lead);const code=await rpc('rotate_crew_device_code',company,'master');
    await as(id);assert.equal((await rpc('join_crew_device_code',code,name)).status,'joined');
   }
   await as(owner);legacy=await rpc('crew_save_report',company,object,day,JSON.stringify([door(1)]),[partner],'',randomUUID());
   await as(lead);await rpc('v3_enable_company',company);await rpc('v3_catalog_upsert',company,'Двери','шт',80000,true);
   await as(owner);report=await save([door(6)],[partner]);
   await as(outsider);otherCompany=await rpc('v3_create_company','Другая компания');assert.ok(otherCompany);
  });
  await t.test('2. Participant proposal notifies owner and leader, leader sees sanitized proposed physical work',async()=>{
   await as(partner);const key=randomUUID();proposal=await propose(report,1,[door(5)],key);
   assert.equal(await propose(report,1,[door(5,9999999)],key),proposal);
   await as(owner);const normal=(await state()).notifications.filter(x=>x.kind==='proposal_created'&&x.proposal_id===proposal);
   assert.equal(normal.length,1);
   await as(lead);const v3=(await alerts()).notifications.filter(x=>x.kind==='proposal_created'&&x.payload.proposal_id===proposal);
   assert.equal(v3.length,1);assert.equal(v3[0].actor_id,partner);assert.equal(v3[0].actor_name,'Денис');
   assert.equal(v3[0].payload.report_id,report);assert.equal(v3[0].payload.object_id,object);
   assert.equal(v3[0].payload.items[0].quantity,5);assert.equal('rate_kopecks' in v3[0].payload.items[0],false);
   const p=(await state()).proposals.find(x=>x.id===proposal);
   assert.equal(p.proposer_id,partner);assert.equal(p.items[0].quantity,5);assert.equal('rate_kopecks' in p.items[0],false);
   assert.equal(p.status,'pending');assert.equal(p.base_version,1);
  });
  await t.test('3. Other member, outsider and leader cannot resolve; unrelated company and member cannot inspect proposal',async()=>{
   await as(lead);await assert.rejects(rpc('crew_resolve_proposal',proposal,true),denied);
   await as(otherMaster);assert.ok(!(await state()).proposals.some(x=>x.id===proposal));
   assert.ok(!(await alerts()).notifications.some(x=>x.payload.proposal_id===proposal));
   await assert.rejects(rpc('crew_resolve_proposal',proposal,true),denied);
   await as(outsider);await assert.rejects(state(),denied);await assert.rejects(alerts(),denied);
   assert.ok(!(await rpc('crew_app_state',otherCompany)).proposals.some(x=>x.id===proposal));
  });
  await t.test('4. Owner accepts; leader read-only proposal history retains status and resolution time, shared amount correct',async()=>{
   await as(owner);await rpc('crew_resolve_proposal',proposal,true);
   await as(lead);const p=(await state()).proposals.find(x=>x.id===proposal);
   assert.equal(p.status,'accepted');assert.ok(p.resolved_at);assert.equal(p.items[0].quantity,5);
   const r=(await state()).reports.find(x=>x.id===report);assert.equal(r.items[0].quantity,5);
   assert.equal((await rpc('v3_finance_state',company)).accruals.filter(x=>x.report_id===report).reduce((a,x)=>a+x.amount_kopecks,0),400000);
  });
  await t.test('5. Leader-originated proposal creates no self-notice; only owner decides',async()=>{
   await as(lead);leadProposal=await propose(report,2,[door(4)]);
   assert.ok(!(await alerts()).notifications.some(x=>x.kind==='proposal_created'&&x.payload.proposal_id===leadProposal));
   assert.equal((await state()).proposals.find(x=>x.id===leadProposal).status,'pending');
   await as(owner);await rpc('crew_resolve_proposal',leadProposal,false);
   await as(lead);assert.equal((await state()).proposals.find(x=>x.id===leadProposal).status,'rejected');
   assert.ok((await alerts()).notifications.some(x=>x.kind==='proposal_rejected'&&x.payload.proposal_id===leadProposal));
  });
  await t.test('6. Added visibility does not broaden historical private report proposals',async()=>{
   await as(partner);privateProposal=await propose(legacy,1,[door(2)]);
   await as(lead);assert.ok(!(await state()).proposals.some(x=>x.id===privateProposal));assert.ok(!(await alerts()).notifications.some(x=>x.payload.proposal_id===privateProposal));
   await as(owner);assert.ok((await state()).proposals.some(x=>x.id===privateProposal));
  });
 }finally{await db.close()}
});
