import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';

test('label migration enriches scoped read response without changing old rows',async t=>{
 const db=new PGlite(),[lead,master,other]=[randomUUID(),randomUUID(),randomUUID()];
 const admin=async()=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub','',false)");};
 const actor=async id=>{await admin();await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id??'']);await db.exec(id?'set role authenticated':'set role anon');};
 const rpc=async(fn,...args)=>(await db.query('select public.'+fn+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v;
 const folder=new URL('../supabase/migrations/',import.meta.url),name='202612230009_v3_object_labels.sql';
 const read=async()=> (await db.query("select (select jsonb_agg(to_jsonb(x) order by id) from public.work_objects x) objects,(select jsonb_agg(to_jsonb(x) order by id) from public.profiles x) profiles,(select jsonb_agg(to_jsonb(x) order by id) from sdel_private.v3_company_audit x) audit,(select jsonb_agg(to_jsonb(x) order by id) from sdel_private.crew_reports x) reports")).rows[0];
 try{
  await db.exec(`create role anon;create role authenticated;create schema auth;
  create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,is_anonymous boolean not null);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema auth to authenticated;`);
  for(const file of (await readdir(folder)).filter(x=>x.endsWith('.sql')&&x<name).sort())await db.exec(await readFile(new URL(file,folder),'utf8'));
  for(const id of [lead,master,other])await db.query('insert into auth.users values($1,$2,$3,$4)',[id,id===master?null:id+'@example.test',id===master?null:new Date().toISOString(),id===master]);
  await db.query("insert into public.profiles(id,name) values($1,'Артём')",[lead]);
  await actor(lead);const crew=await rpc('v3_create_company','Одна компания'),first=await rpc('v3_create_object',crew,'ЖК Море'),token=await rpc('v3_issue_invite',crew,'Денис');
  await actor(master);await rpc('v3_claim_invite',token);
  const second=await rpc('v3_create_object',crew,'ЖК Море');
  const before=await rpc('crew_app_state',crew);
  assert.equal(before.objects.filter(o=>o.name==='ЖК Море').length,2);assert.equal(before.objects[0].created_at,undefined);
  await admin();const old=await read();await db.exec(await readFile(new URL(name,folder),'utf8'));assert.deepEqual(await read(),old);
  await t.test('master sees both objects with creator and date but no private audit',async()=>{
   await actor(master);const s=await rpc('crew_app_state',crew);
   assert.equal(s.objects.find(o=>o.id===first).created_by_name,'Артём');assert.equal(s.objects.find(o=>o.id===second).created_by_name,'Денис');
   assert.match(s.objects.find(o=>o.id===first).created_at,/^\d{4}-\d{2}-\d{2}/);
   assert.equal((await rpc('v3_company_state',crew)).object_audit.length,0);
   await assert.rejects(db.query('select * from sdel_private.v3_company_audit'),{code:'42501'});
  });
  await t.test('other-company leader and unauthenticated caller denied',async()=>{
   await actor(other);await rpc('v3_create_company','Другая компания');await assert.rejects(rpc('crew_app_state',crew),{code:'42501'});
   await assert.rejects(db.query('select sdel_private.crew_app_state_before_labels($1)',[crew]),{code:'42501'});
   await actor(null);await assert.rejects(rpc('crew_app_state',crew),{code:'42501'});
  });
 }finally{await db.close();}
});
