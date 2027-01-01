// Optional emergency server-side fence rehearsal, local synthetic data ONLY.
// This is not an automatically applied migration. Existing functions/rows
// remain untouched; production role changes require separate approval.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
test('emergency payout EXECUTE fence blocks old and new clients; balances/history preserved, exact grant restored',async()=>{
 const db=new PGlite();
 const sig='public.v3_register_payment(uuid,uuid,bigint,date,text,text,uuid)';
 const lead=randomUUID(),worker=randomUUID(),key=randomUUID();
 const as=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id??'']);await db.exec(id?'set role authenticated':'set role anon');};
 const rpc=async(name,...args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v;
 try{
  await db.exec(`create role anon; create role authenticated; create schema auth;
  create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema auth to authenticated;`);
  for(const file of (await readdir(new URL('../supabase/migrations/',import.meta.url))).filter(x=>x.endsWith('.sql')).sort())await db.exec(await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'));
  await db.query("insert into auth.users values($1,$2,now()),($3,null,null)",[lead,lead+'@example.invalid',worker]);
  await db.query("insert into public.profiles values($1,'QA lead'),($2,'QA worker')",[lead,worker]);
  await as(lead);const crew=await rpc('v3_create_company','Synthetic fence QA');
  const token=await rpc('v3_issue_invite',crew,'QA worker');
  await as(worker);assert.equal((await rpc('v3_claim_invite',token)).status,'joined');
  await as(lead);const send=k=>rpc('v3_register_payment',crew,worker,3715100,'2026-12-31','Перевод','QA fence memo',k);
  const original=await send(key);
  const history=()=>rpc('v3_finance_state',crew);
  assert.equal((await history()).payments.length,1);
  const privileges=async()=>{
   await db.exec('reset role');
   return (await db.query("select has_function_privilege('authenticated',$1,'EXECUTE') as auth,has_function_privilege('anon',$1,'EXECUTE') as anon",[sig])).rows[0];
  };
  assert.deepEqual(await privileges(),{auth:true,anon:false});
  await db.exec('revoke execute on function '+sig+' from public,anon,authenticated');
  assert.deepEqual(await privileges(),{auth:false,anon:false});
  await as(lead);await assert.rejects(send(randomUUID()),{code:'42501'});await assert.rejects(send(key),{code:'42501'});
  const unchanged=await history();assert.equal(unchanged.payments.length,1);assert.equal(unchanged.payments[0].id,original);
  assert.equal(unchanged.payments[0].history.length,1);
  // Separate, existing authorized settlement remains usable.
  await as(worker);await rpc('v3_resolve_payment',original,true,'');
  assert.equal((await history()).members[0].balance_kopecks,-3715100);
  await db.exec('reset role');await db.exec('grant execute on function '+sig+' to authenticated');
  assert.deepEqual(await privileges(),{auth:true,anon:false});
  await as(lead);assert.equal(await send(key),original);
  const after=await history();assert.equal(after.payments.length,1);assert.equal(after.payments[0].history.length,2);
  const deliberate=await send(randomUUID());assert.notEqual(deliberate,original);
  assert.equal((await history()).payments.length,2);
 }finally{await db.close();}
});
