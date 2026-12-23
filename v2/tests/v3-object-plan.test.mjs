import {rpcWithFixtureQuote} from './fixture-quote.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';

test('3.0 atomic create object + optional plan and replay',async t=>{
 const db=new PGlite(),[lead,master,otherLead]=[randomUUID(),randomUUID(),randomUUID()];
 const actor=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id??'']);await db.exec(id?'set role authenticated':'set role anon');};
 const admin=async()=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub','',false)");};
 const rpc=rpcWithFixtureQuote(async(name,...args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v);
 const create=(c,name,plans,key=randomUUID())=>rpc('v3_create_object_with_plan',c,name,JSON.stringify(plans),key);
 const sample=[{kind:'  Монтаж ',unit:' штук ',quantity:100},{kind:'Кабель',unit:'м',quantity:1.125}];
 let crew,otherCrew,old,object,workerObject,reqKey=randomUUID(),oldState,oldAudit;
 try{
  await db.exec(`create role anon;create role authenticated;create schema auth;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,is_anonymous boolean not null);
    create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated;`);
  const root=new URL('../supabase/migrations/',import.meta.url);
  for(const name of (await readdir(root)).filter(n=>n.endsWith('.sql')&&n!=='202612230007_v3_object_plan.sql').sort())await db.exec(await readFile(new URL(name,root),'utf8'));
  for(const id of [lead,master,otherLead]){
   const verified=id!==master;await db.query('insert into auth.users values($1,$2,$3,$4)',[id,verified?id+'@example.test':null,verified?new Date().toISOString():null,!verified]);
  }
  await actor(lead);crew=await rpc('v3_create_company','Hammer');old=await rpc('v3_create_object',crew,'Существующий объект');await rpc('crew_set_plan',old,'Дверь',200,'шт.');
  const token=await rpc('v3_issue_invite',crew,'Влад');await actor(master);assert.equal((await rpc('v3_claim_invite',token)).status,'joined');
  await rpc('v3_save_report',crew,old,'2026-12-20',JSON.stringify([{kind:'Дверь',unit:'шт.',quantity:2,rate_kopecks:null}]),'{}','',randomUUID());
  await actor(otherLead);otherCrew=await rpc('v3_create_company','Другая компания');
  await actor(lead);oldState=await rpc('crew_app_state',crew);oldAudit=(await rpc('v3_company_state',crew)).object_audit;
  await admin();await db.exec(await readFile(new URL('202612230007_v3_object_plan.sql',root),'utf8'));

  await t.test('migration retains preexisting object, plans, records and audit',async()=>{
   await actor(lead);assert.deepEqual(await rpc('crew_app_state',crew),oldState);assert.deepEqual((await rpc('v3_company_state',crew)).object_audit,oldAudit);
  });
  await t.test('leader creates object + two plan rows; audit included; master can read plan',async()=>{
   await actor(lead);object=await create(crew,' Клевер ',sample,reqKey);
   const audit=(await rpc('v3_company_state',crew)).object_audit.filter(x=>x.target_id===object);
   assert.equal(audit.filter(x=>x.action==='object_create').length,1);assert.equal(audit.filter(x=>x.action==='plan_change').length,2);
   await actor(master);const state=await rpc('crew_app_state',crew);assert.equal(state.objects.find(x=>x.id===object).name,'Клевер');
   assert.deepEqual(state.plans.filter(x=>x.object_id===object).map(({kind,unit,quantity})=>({kind,unit,quantity})).sort((a,b)=>a.kind.localeCompare(b.kind,'ru')), [{kind:'Кабель',unit:'м',quantity:1.125},{kind:'Монтаж',unit:'штук',quantity:100}]);
  });
  await t.test('replay after lost response returns exact id, no duplicate object/audit; reordered plan accepted',async()=>{
   await actor(lead);
   assert.equal(await create(crew,'Клевер',sample.slice().reverse(),reqKey),object);
   const state=await rpc('crew_app_state',crew);assert.equal(state.objects.filter(x=>x.name==='Клевер').length,1);
   const audit=(await rpc('v3_company_state',crew)).object_audit.filter(x=>x.target_id===object);
   assert.equal(audit.filter(x=>x.action==='object_create').length,1);assert.equal(audit.filter(x=>x.action==='plan_change').length,2);
   await assert.rejects(create(crew,'Клевер',[{kind:'Монтаж',unit:'штук',quantity:101}],reqKey),{code:'40001'});
  });
  await t.test('invalid or duplicate plan rolls back every object/plan row and request reservation',async()=>{
   await actor(lead);
   for(const plans of [
    [...sample,{kind:' ',unit:'шт.',quantity:1}],
    [...sample,{kind:'Монтаж',unit:'штук',quantity:2}],
    [...sample,{kind:'Работа',unit:'шт.',quantity:0}],
    [...sample,{kind:'Работа',unit:'шт.',quantity:1.0001}],
    [...sample,{kind:'Работа',unit:'шт.',quantity:1000000001}],
    [...sample,{kind:'Работа',unit:'шт.',quantity:'1'}],
   ])await assert.rejects(create(crew,'Некорректный',plans),{code:'22023'});
   assert.equal((await rpc('crew_app_state',crew)).objects.filter(x=>x.name==='Некорректный').length,0);
   await admin();assert.equal((await db.query('select count(*)::int as n from sdel_private.v3_object_create_requests')).rows[0].n,1);
  });
  await t.test('master can add missing object without plan, retry notifies leader exactly once',async()=>{
   await actor(master);const key=randomUUID();
   await assert.rejects(create(crew,'Запрещённый план',sample,key),{code:'42501'});
   workerObject=await create(crew,'Новый объект мастера',[],key);assert.equal(await create(crew,'Новый объект мастера',[],key),workerObject);
   await assert.rejects(create(crew,'Новый объект мастера',sample,key),{code:'42501'});
   await assert.rejects(rpc('crew_set_plan',workerObject,'Вид',100,'шт'),{code:'42501'});
   await assert.rejects(rpc('v3_rename_object',workerObject,'Нет'),{code:'42501'});
   await assert.rejects(rpc('set_object_archive',workerObject,true),{code:'42501'});
   await assert.rejects(rpc('v3_merge_objects',workerObject,object),{code:'42501'});
   await actor(lead);const notes=(await rpc('v3_notifications',crew)).notifications.filter(x=>x.kind==='object_created'&&x.payload.object_id===workerObject);assert.equal(notes.length,1);
  });
  await t.test('leader without plan, cross-company/anon denial and no direct table grants',async()=>{
   await actor(lead);assert.ok(await create(crew,'Объект без плана',[]));
   await actor(otherLead);await assert.rejects(create(crew,'Чужой объект',[]),{code:'42501'});
   await actor(master);await assert.rejects(db.query('select * from sdel_private.v3_object_create_requests'),{code:'42501'});
   await actor(null);await assert.rejects(create(crew,'Без входа',[]),{code:'42501'});
  });
  await t.test('later rename or plan edit is not reverted by replay of original creation',async()=>{
   await actor(lead);await rpc('v3_rename_object',object,'Новое название');await rpc('crew_set_plan',object,'Монтаж',120,'штук');
   assert.equal(await create(crew,'Клевер',sample,reqKey),object);
   const state=await rpc('crew_app_state',crew);assert.equal(state.objects.find(x=>x.id===object).name,'Новое название');assert.equal(state.plans.find(x=>x.object_id===object&&x.kind==='Монтаж').quantity,120);
  });
 }finally{await db.close();}
});
