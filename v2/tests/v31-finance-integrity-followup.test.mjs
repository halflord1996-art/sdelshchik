import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID as uid} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
test('Exact staged financial invariants and downstream SQL failures (synthetic local only)',async t=>{
 const db=new PGlite(),lead=uid(),worker=uid();
 const as=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id??'']);await db.exec(id?'set role authenticated':'set role anon');};
 const rpc=async(name,...args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v;
 const item=(quantity,kind='Door',rate=80000)=>({kind,unit:'unit',quantity,expected_rate_kopecks:rate});
 const day='2026-12-31',fail={code:'P0001'},stale={code:'40001'},unique={code:'23505'};
 try{
  await db.exec(`create role anon;create role authenticated;create schema auth;
  create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  grant usage on schema auth to authenticated;`);
  const dir=new URL('../supabase/migrations/',import.meta.url);
  for(const f of (await readdir(dir)).filter(x=>x.endsWith('.sql')).sort())await db.exec(await readFile(new URL(f,dir),'utf8'));
  await db.query('insert into auth.users values($1,$2,now()),($3,null,null)',[lead,'qa@example.invalid',worker]);
  await db.query("insert into public.profiles values($1,'Lead'),($2,'Worker')",[lead,worker]);
  await as(lead);const crew=await rpc('v3_create_company','QA integrity'),obj=await rpc('v3_create_object',crew,'Synthetic object');
  await rpc('v3_catalog_upsert',crew,'Door','unit',80000,true);const token=await rpc('v3_issue_invite',crew,'Worker');await as(worker);assert.equal((await rpc('v3_claim_invite',token)).status,'joined');
  const save=items=>rpc('v3_save_report',crew,obj,day,JSON.stringify(items),[],'',uid());
  const pay=(amount,key=uid())=>rpc('v3_register_payment',crew,worker,amount,day,'Transfer','',key);
  const finance=()=>rpc('v3_finance_state',crew),state=()=>rpc('v3_dashboard_state',crew);
  const summary=async()=>{let s=(await finance()).members.find(m=>m.user_id===worker);return [s.accrued_kopecks,s.paid_kopecks,s.balance_kopecks];};
  const snapshot=async()=>{await db.exec('reset role');const tables=['crew_reports','crew_report_people','crew_report_history','v3_report_rates','v3_report_payees','v3_accrual_history','v3_payments','v3_payment_history','v3_notices','crew_notifications','crew_proposals','v3_rate_proposals'];const out={};for(const n of tables)out[n]=(await db.query("select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]') as rows from sdel_private."+n+' t')).rows[0].rows;return out;};
  const inject=async table=>{await db.exec('reset role');await db.exec(`create or replace function sdel_private.qa_fail_atomic() returns trigger language plpgsql as $$begin raise exception 'QA downstream forced failure';end;$$;create trigger zz_qa_fail_atomic after insert on sdel_private.${table} for each row execute function sdel_private.qa_fail_atomic();`);};
  const release=async table=>{await db.exec('reset role');await db.exec('drop trigger zz_qa_fail_atomic on sdel_private.'+table);};
  await as(worker);const report=await save([item(10)]);let payment;
  await t.test('8000→6400 after confirmed 8000 gives −1600; both roles and exact histories',async()=>{
   assert.deepEqual(await summary(),[800000,0,800000]);await as(lead);payment=await pay(800000);assert.deepEqual(await summary(),[800000,0,800000]);
   await as(worker);await rpc('v3_resolve_payment',payment,true,'');assert.deepEqual(await summary(),[800000,800000,0]);
   assert.equal(await rpc('crew_update_report',report,1,JSON.stringify([item(8)]),'',day),2);
   await assert.rejects(rpc('crew_update_report',report,1,JSON.stringify([item(8)]),'',day),stale);await rpc('v3_resolve_payment',payment,true,'');
   for(const actor of [worker,lead]){await as(actor);assert.deepEqual(await summary(),[640000,800000,-160000]);const s=await state();assert.equal(s.state.reports.find(r=>r.id===report).version,2);assert.equal(s.finance.payments.find(p=>p.id===payment).history.length,2);assert.deepEqual(s.finance.accrual_history.filter(a=>a.report_id===report).map(a=>a.amount_kopecks),[800000,640000]);assert.equal(s.finance.totals.overpaid_kopecks,160000);}
  });
  await t.test('forced error after accrual history insert rolls back entire edit',async()=>{
   const prior=await snapshot();await inject('v3_accrual_history');await as(worker);await assert.rejects(rpc('crew_update_report',report,2,JSON.stringify([item(7)]),'',day),fail);
   assert.deepEqual(await snapshot(),prior);await release('v3_accrual_history');
  });
  await t.test('forced error after payment history insert rolls back registration and confirmation',async()=>{
   const prior=await snapshot();await inject('v3_payment_history');await as(lead);await assert.rejects(pay(10000),fail);
   assert.deepEqual(await snapshot(),prior);await release('v3_payment_history');await as(lead);const p=await pay(10000);const pending=await snapshot();
   await inject('v3_payment_history');await as(worker);await assert.rejects(rpc('v3_resolve_payment',p,true,''),fail);assert.deepEqual(await snapshot(),pending);await release('v3_payment_history');
   await as(lead);await rpc('v3_cancel_payment',p,'QA cancellation');await rpc('v3_cancel_payment',p,'QA cancellation');assert.equal((await finance()).payments.find(x=>x.id===p).history.length,2);assert.deepEqual(await summary(),[640000,800000,-160000]);
  });
  await t.test('correction acceptance failure rolls back status/value/history',async()=>{
   await as(lead);const q=await rpc('crew_propose_report',report,2,JSON.stringify([item(7)]),'QA',uid());const prior=await snapshot();
   await inject('v3_accrual_history');await as(worker);await assert.rejects(rpc('crew_resolve_proposal',q,true),fail);assert.deepEqual(await snapshot(),prior);await release('v3_accrual_history');
   await as(worker);await rpc('crew_resolve_proposal',q,false);assert.deepEqual(await summary(),[640000,800000,-160000]);
  });
  await t.test('rate acceptance failure rolls back price/version/history; exact replay creates no second accrual',async()=>{
   await as(worker);const r=await save([item(5,'Extra',null)]);await as(lead);const q=await rpc('v3_propose_rate',r,'Extra','unit',30000,'QA',uid());const prior=await snapshot();
   await inject('v3_accrual_history');await as(worker);await assert.rejects(rpc('v3_resolve_rate',q,true),fail);assert.deepEqual(await snapshot(),prior);await release('v3_accrual_history');await as(worker);await rpc('v3_resolve_rate',q,true);
   const once=await snapshot();await as(worker);await rpc('v3_resolve_rate',q,true);assert.deepEqual(await snapshot(),once);await as(worker);assert.equal((await finance()).accruals.find(x=>x.report_id===r).amount_kopecks,150000);
  });
  await t.test('correction same key exact replay and new key duplicate blocked, conflicting same key silently returns original (known P2; no money changes)',async()=>{
   await as(lead);const key=uid(),payload=JSON.stringify([item(6)]);const q=await rpc('crew_propose_report',report,2,payload,'QA duplicate',key);const prior=await snapshot();
   await as(lead);assert.equal(await rpc('crew_propose_report',report,2,payload,'QA duplicate',key),q);
   await assert.rejects(rpc('crew_propose_report',report,2,payload,'QA duplicate',uid()),unique);
   assert.equal(await rpc('crew_propose_report',report,2,JSON.stringify([item(5)]),'different',key),q);
   assert.deepEqual(await snapshot(),prior);console.log('P2 reproduced: changed payload same UUID returns earlier correction; no mutation; no additional proposal');
   await as(worker);await rpc('crew_resolve_proposal',q,true);await rpc('crew_resolve_proposal',q,true);assert.equal((await state()).state.reports.find(r=>r.id===report).version,3);assert.equal((await state()).state.reports.find(r=>r.id===report).items[0].quantity,6);
  });
  await t.test('unknown-rate same key exact replay; new-key duplicate 23505; changed-key payload rejected, approval single',async()=>{
   await as(worker);const r=await save([item(5,'Other extra',null)]);await as(lead);const key=uid(),q=await rpc('v3_propose_rate',r,'Other extra','unit',30000,'QA',key),prior=await snapshot();
   await as(lead);assert.equal(await rpc('v3_propose_rate',r,'Other extra','unit',30000,'QA',key),q);
   await assert.rejects(rpc('v3_propose_rate',r,'Other extra','unit',30000,'QA',uid()),unique);
   await assert.rejects(rpc('v3_propose_rate',r,'Other extra','unit',31000,'QA',key),{code:'22023'});
   assert.deepEqual(await snapshot(),prior);await as(worker);await rpc('v3_resolve_rate',q,true);await rpc('v3_resolve_rate',q,true);assert.equal((await finance()).accruals.find(x=>x.report_id===r).amount_kopecks,150000);
  });
 }finally{await db.close();}
});
