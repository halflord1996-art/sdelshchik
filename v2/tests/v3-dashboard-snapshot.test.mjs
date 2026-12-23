import {rpcWithFixtureQuote} from './fixture-quote.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';

test('Atomic dashboard snapshot reads only current company and current financial permissions',async t=>{
 const db=new PGlite();
 const [lead,master,other,foreignLead,foreignMaster]=Array.from({length:5},randomUUID);
 const as=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id??'']);await db.exec(id?'set role authenticated':'set role anon');};
 const rpc=rpcWithFixtureQuote(async(name,...args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v);
 const item=q=>JSON.stringify([{kind:'Дверь',unit:'шт.',quantity:q,rate_kopecks:null}]);
 const denied={code:'42501'};
 try{
  await db.exec(`create role anon;create role authenticated;create schema auth;
  create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  grant usage on schema auth to authenticated;`);
  const dir=new URL('../supabase/migrations/',import.meta.url);
  for(const file of (await readdir(dir)).filter(x=>x.endsWith('.sql')).sort())await db.exec(await readFile(new URL(file,dir),'utf8'));
  for(const id of [lead,master,other,foreignLead,foreignMaster]){
   await db.query('insert into auth.users values($1,$2,$3)',[id,[lead,foreignLead].includes(id)?id+'@example.invalid':null,[lead,foreignLead].includes(id)?new Date():null]);
   await db.query('insert into public.profiles values($1,$2)',[id,'QA '+id.slice(0,5)]);
  }
  await as(lead);
  const company=await rpc('v3_create_company','QA snapshot');
  const object=await rpc('v3_create_object',company,'Клевер');
  await rpc('v3_catalog_upsert',company,'Дверь','шт.',100000,true);
  const inv=await rpc('v3_issue_invite',company,'Денис'),inv2=await rpc('v3_issue_invite',company,'Влад');
  await as(master);await rpc('v3_claim_invite',inv);
  const report=await rpc('v3_save_report',company,object,'2026-12-23',item(5),[],'',randomUUID());
  await as(other);await rpc('v3_claim_invite',inv2);await rpc('v3_save_report',company,object,'2026-12-23',item(2),[],'',randomUUID());
  await as(foreignLead);const foreign=await rpc('v3_create_company','QA foreign');const foreignInv=await rpc('v3_issue_invite',foreign,'Другой мастер');
  await as(foreignMaster);await rpc('v3_claim_invite',foreignInv);
  await t.test('Leader receives version 1 quantity 5 and amount 5000; after master edit same snapshot has 7, version 2, 7000 and notification',async()=>{
   await as(lead);let j=await rpc('v3_dashboard_state',company);let row=j.state.reports.find(r=>r.id===report);
   assert.equal(row.items[0].quantity,5);assert.equal(row.version,1);assert.equal(j.finance.accruals.find(x=>x.report_id===report).amount_kopecks,500000);
   await as(master);await rpc('crew_update_report',report,1,item(7),'','2026-12-23');
   await as(lead);j=await rpc('v3_dashboard_state',company);row=j.state.reports.find(r=>r.id===report);
   assert.equal(row.items[0].quantity,7);assert.equal(row.version,2);assert.equal(j.finance.accruals.find(x=>x.report_id===report).amount_kopecks,700000);
   assert.ok(j.notifications.notifications.some(x=>x.kind==='report_edited'&&x.payload.report_id===report));
  });
  await t.test('Master snapshot contains only own monetary data; company physical reports retained',async()=>{
   await as(master);const j=await rpc('v3_dashboard_state',company);
   assert.equal(j.state.my_user_id,master);assert.equal(j.state.reports.length,2);
   assert.ok(j.finance.accruals.length>0);assert.ok(j.finance.accruals.every(r=>r.user_id===master));assert.ok(j.finance.members.every(r=>r.user_id===master));assert.deepEqual(j.company.invites,[]);
   await as(other);const otherJ=await rpc('v3_dashboard_state',company);assert.ok(otherJ.finance.accruals.every(r=>r.user_id===other));
  });
  await t.test('Foreign leader/master, anonymous and revoked member denied; no elevated execute grant',async()=>{
   for(const id of [foreignLead,foreignMaster,null]){await as(id);await assert.rejects(rpc('v3_dashboard_state',company),denied);}
   await as(lead);await assert.rejects(rpc('v3_dashboard_state',foreign),denied);
   await db.exec('reset role');await db.query('update public.crew_members set active=false where crew_id=$1 and user_id=$2',[company,other]);
   await as(other);await assert.rejects(rpc('v3_dashboard_state',company),denied);
   await db.exec('reset role');
   const fn=(await db.query("select prosecdef,provolatile,has_function_privilege('anon',oid,'EXECUTE') as anon_exec from pg_proc where oid='public.v3_dashboard_state(uuid)'::regprocedure")).rows[0];
   assert.deepEqual(fn,{prosecdef:false,provolatile:'s',anon_exec:false});
  });
 }finally{await db.close();}
});
