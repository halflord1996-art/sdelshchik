import {rpcWithFixtureQuote} from './fixture-quote.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {reportChangeLines} from '../web/crew-dashboard.js';

test('Company report edit notices are private, exact and retry-safe',async t=>{
 const db=new PGlite(),[lead,owner,partner,unrelated,outsider]=Array.from({length:5},randomUUID);
 const as=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id??'']);await db.exec(id?'set role authenticated':'set role anon');};
 const rpc=rpcWithFixtureQuote(async(name,...args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v);
 const door=(quantity,rate_kopecks=9999999)=>({kind:'Двери',unit:'шт',quantity,rate_kopecks});
 const item=(q,price=9999999)=>JSON.stringify([door(q,price)]);
 const denied={code:'42501'},stale={code:'40001'},day='2026-12-21',day2='2026-12-22';
 let company,object,privateReport,r,leadPartReport,leadProposal,partnerProposal;
 const state=()=>rpc('crew_app_state',company);
 const alerts=()=>rpc('v3_notifications',company);
 const edits=async id=>(await alerts()).notifications.filter(n=>n.kind==='report_edited'&&n.payload.report_id===id);
 const save=(q,people=[],note='')=>rpc('v3_save_report',company,object,day,item(q),people,note,randomUUID());
 const update=(id,v,q,note='',d=day,price=9999999)=>rpc('crew_update_report',id,v,item(q,price),note,d);
 const propose=(id,v,q,key=randomUUID())=>rpc('crew_propose_report',id,v,item(q),'Уточнение',key);
 const decision=(id,accept)=>rpc('crew_resolve_proposal',id,accept);
 const proposals=(s,id)=>s.proposals.find(p=>p.id===id);
 const noRates=n=>assert.doesNotMatch(JSON.stringify(n.payload),/rate_kopecks|amount_kopecks|9999999/);
 try{
  await db.exec(`create role anon;create role authenticated;create schema auth;
  create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema auth to authenticated;`);
  for(const file of (await readdir(new URL('../supabase/migrations/',import.meta.url))).filter(x=>x.endsWith('.sql')).sort()){
   await db.exec(await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'));
  }
  for(const [id,name] of [[lead,'Артём'],[owner,'Влад'],[partner,'Денис'],[unrelated,'Тимур'],[outsider,'Другой руководитель']]){
   const verified=id===lead||id===outsider;
   await db.query('insert into auth.users values($1,$2,case when $2::text is not null then now() else null end)',[id,verified?id+'@example.test':null]);
   await db.query('insert into public.profiles values($1,$2)',[id,name]);
  }
  await t.test('Prepare V2 history, independent company and V3 company with shared records',async()=>{
   await as(lead);company=await rpc('create_crew','Компания');object=await rpc('v3_create_object',company,'Клевер');
   for(const [id,name] of [[owner,'Влад'],[partner,'Денис'],[unrelated,'Тимур']]){
    await as(lead);const code=await rpc('rotate_crew_device_code',company,'master');
    await as(id);assert.equal((await rpc('join_crew_device_code',code,name)).status,'joined');
   }
   await as(owner);privateReport=await rpc('crew_save_report',company,object,day,item(1),[],'старый',randomUUID());
   await as(lead);await rpc('v3_enable_company',company);await rpc('v3_catalog_upsert',company,'Двери','шт',80000,true);
   await as(owner);r=await save(6,[partner],'начало');leadPartReport=await save(3,[lead]);
   await as(outsider);await rpc('v3_create_company','Другая компания');
   await as(partner);await rpc('crew_review_report',r,1);
   await as(lead);await rpc('crew_review_report',leadPartReport,1);
  });
  await t.test('Material owner update creates one immutable lead before/after notice; members reconfirm, actor/date bound',async()=>{
   await as(owner);assert.equal(await update(r,1,5,'поправил',day2),2);
   await as(lead);const list=await edits(r);assert.equal(list.length,1);const n=list[0];
   assert.equal(n.actor_id,owner);assert.equal(n.actor_name,'Влад');assert.ok(n.created_at);assert.equal(n.payload.object_id,object);
   assert.equal(n.payload.base_version,1);assert.equal(n.payload.version,2);noRates(n);
   assert.deepEqual(n.payload.before,{items:[{kind:'Двери',unit:'шт',quantity:6}],work_date:day,note:'начало'});
   assert.deepEqual(n.payload.after,{items:[{kind:'Двери',unit:'шт',quantity:5}],work_date:day2,note:'поправил'});
   const view=(await state()).reports.find(x=>x.id===r);
   assert.equal(view.participants.find(x=>x.user_id===partner).status,'pending');
   assert.equal(view.history.length,2);
   await as(partner);assert.ok((await state()).notifications.some(x=>x.report_id===r&&x.kind==='report_changed'));
   await rpc('crew_review_report',r,2);
  });
  await t.test('Exact no-op and stale retry do not add a bell; note-only edit has its own notice without reconfirmation',async()=>{
   await as(owner);
   assert.equal(await update(r,2,5,'поправил',day2,333),2);
   await assert.rejects(update(r,1,5,'поправил',day2),stale);
   assert.equal(await update(r,2,5,'только комментарий',day2),3);
   await as(lead);const list=await edits(r);assert.equal(list.length,2);
   const v2=list.find(x=>x.payload.version===2),v3=list.find(x=>x.payload.version===3);
   assert.equal(v2.payload.after.note,'поправил');assert.equal(v3.payload.before.note,'поправил');
   assert.equal(v3.payload.after.note,'только комментарий');noRates(v3);
   assert.equal((await state()).reports.find(x=>x.id===r).participants.find(x=>x.user_id===partner).status,'confirmed');
  });
  await t.test('A lead who participated gets exactly one edit notice and remains pending for physical change',async()=>{
   await as(owner);assert.equal(await update(leadPartReport,1,4),2);
   await as(lead);assert.equal((await edits(leadPartReport)).length,1);const s=await state();
   assert.equal(s.notifications.filter(n=>n.report_id===leadPartReport&&n.kind==='report_changed').length,0);
   assert.equal(s.reports.find(x=>x.id===leadPartReport).participants.find(x=>x.user_id===lead).status,'pending');
   await rpc('crew_review_report',leadPartReport,2);
  });
  await t.test('Reordering equivalent physical lines is not an edit or reconfirmation',async()=>{
   const multi=[door(3),{kind:'Пена',unit:'л',quantity:1,rate_kopecks:9999999}];
   await as(owner);const id=await rpc('v3_save_report',company,object,day,JSON.stringify(multi),[partner],'',randomUUID());
   await as(partner);await rpc('crew_review_report',id,1);
   await as(owner);assert.equal(await rpc('crew_update_report',id,1,JSON.stringify([...multi].reverse()),'',day),1);
   await as(lead);assert.equal((await edits(id)).length,0);
   assert.equal((await state()).reports.find(x=>x.id===id).participants.find(x=>x.user_id===partner).status,'confirmed');
  });
  await t.test('No one except the author can rewrite the record; no new visibility of legacy or other companies',async()=>{
   await as(lead);await assert.rejects(update(r,3,7),denied);
   await as(partner);await assert.rejects(update(r,3,7),denied);
   await as(unrelated);assert.equal((await edits(r)).length,0);await assert.rejects(update(r,3,7),denied);
   await as(outsider);await assert.rejects(alerts(),denied);await assert.rejects(state(),denied);await assert.rejects(update(r,3,7),denied);
   await as(owner);assert.equal(await update(privateReport,1,2,'старый'),2);
   await as(lead);assert.equal((await edits(privateReport)).length,0);
  });
  await t.test('Lead proposal shows the owner exact proposed and previous quantities; only owner can accept or reject',async()=>{
   await as(lead);const key=randomUUID();leadProposal=await propose(r,3,4,key);assert.equal(await propose(r,3,4,key),leadProposal);
   assert.equal((await alerts()).notifications.filter(x=>x.kind==='proposal_created'&&x.payload.proposal_id===leadProposal).length,0);
   await assert.rejects(decision(leadProposal,true),denied);
   await as(owner);const s=await state(),p=proposals(s,leadProposal),report=s.reports.find(x=>x.id===r);
   assert.equal(s.notifications.filter(x=>x.kind==='proposal_created'&&x.proposal_id===leadProposal).length,1);
   assert.equal(p.items[0].quantity,4);assert.equal(report.history.find(x=>x.version===3).snapshot.items[0].quantity,5);
   await as(partner);await assert.rejects(decision(leadProposal,true),denied);
   await as(owner);await decision(leadProposal,false);await decision(leadProposal,false);
   await as(lead);const outcome=(await alerts()).notifications.filter(x=>x.kind==='proposal_rejected'&&x.payload.proposal_id===leadProposal);
   assert.equal(outcome.length,1);assert.equal(outcome[0].payload.before.items[0].quantity,5);assert.equal(outcome[0].payload.after.items[0].quantity,4);noRates(outcome[0]);
   assert.equal((await state()).reports.find(x=>x.id===r).version,3);
  });
  await t.test('Accepted participant proposal informs a nonparticipating lead with exact before/after; retries stay singular',async()=>{
   await as(partner);const key=randomUUID();partnerProposal=await propose(r,3,3,key);assert.equal(await propose(r,3,3,key),partnerProposal);
   await as(lead);const created=(await alerts()).notifications.filter(x=>x.kind==='proposal_created'&&x.payload.proposal_id===partnerProposal);
   assert.equal(created.length,1);assert.equal(created[0].payload.before.items[0].quantity,5);assert.equal(created[0].payload.after.items[0].quantity,3);noRates(created[0]);
   await as(owner);await decision(partnerProposal,true);await decision(partnerProposal,true);
   await as(lead);const accepted=(await alerts()).notifications.filter(x=>x.kind==='proposal_accepted'&&x.payload.proposal_id===partnerProposal);
   assert.equal(accepted.length,1);assert.equal(accepted[0].payload.before.items[0].quantity,5);assert.equal(accepted[0].payload.after.items[0].quantity,3);noRates(accepted[0]);
   assert.equal((await state()).reports.find(x=>x.id===r).items[0].quantity,3);
  });
  await t.test('Private helper/trigger cannot be invoked by the browser role',async()=>{
   await as(owner);await assert.rejects(db.query("select sdel_private.v3_notice_report_snapshot('[]'::jsonb,null,'')"),denied);
   await as(null);await assert.rejects(update(r,4,1),denied);
  });
 }finally{await db.close()}
});

test('Notice comparisons show changed physical items, date/comment, omit prices and distinguish declined proposal',()=>{
 const b={items:[{kind:'Двери',unit:'шт',quantity:6,rate_kopecks:80000},{kind:'Ручки',unit:'шт',quantity:3}],work_date:'2026-12-20',note:'старый'};
 const a={items:[{kind:'Двери',unit:'шт',quantity:5,rate_kopecks:10000},{kind:'Ручки',unit:'шт',quantity:3},{kind:'Пена',unit:'л',quantity:2}],work_date:'2026-12-22',note:'новый'};
 assert.deepEqual(reportChangeLines(b,a),['Было: Двери — 6 шт · Пена — 0 л','Стало: Двери — 5 шт · Пена — 2 л','Дата: 20.12.2026 → 22.12.2026','Комментарий: старый → новый']);
 assert.deepEqual(reportChangeLines(b,{...b,note:'изменён'}),['Комментарий: старый → изменён']);
 assert.deepEqual(reportChangeLines(b,{...b,items:[{...b.items[0],quantity:5},b.items[1]]},'Предлагалось'),['Было: Двери — 6 шт','Предлагалось: Двери — 5 шт']);
 assert.deepEqual(reportChangeLines(b,b),[]);
});
