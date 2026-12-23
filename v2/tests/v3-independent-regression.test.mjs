import {rpcWithFixtureQuote} from './fixture-quote.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile,readdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

const dir=new URL('../supabase/migrations/', import.meta.url);
const files=(await readdir(dir)).filter(x=>x.endsWith('.sql')).sort();
const boot=async()=>{const db=new PGlite();
 await db.exec(`create role anon; create role authenticated; create schema auth;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to authenticated;`);
 const as=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id??'']);await db.exec(id?'set role authenticated':'set role anon')};
 const admin=async()=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub','',false)")};
 const rpc=rpcWithFixtureQuote(async(name,...args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v);
 const apply=async subset=>{for(const f of subset)await db.exec(await readFile(new URL(f,dir),'utf8'))};
 const user=async(name,verified=false)=>{const id=randomUUID();await db.query('insert into auth.users values($1,$2,case when $2::text is null then null else now() end)',[id,verified?id+'@example.test':null]);await db.query('insert into public.profiles values($1,$2)',[id,name]);return id};
 return {db,as,admin,rpc,apply,user};};
const denied={code:'42501'},stale={code:'40001'};
const day='2026-12-10',prior='2026-11-29';
const line=(kind,quantity,rate_kopecks=1)=>({kind,quantity,unit:'шт',rate_kopecks});
const door=(quantity,rate=80000)=>line('Дверь',quantity,rate);
const sum=(xs,field)=>xs.reduce((n,x)=>n+Number(x[field]),0);
test('Independent acceptance controls: exact user examples, isolation and retries',async t=>{
 const {db,as,admin,rpc,apply,user}=await boot();
 try{
 await apply(files.filter(f=>f<'202612230010'));
 const lead=await user('Артём',true), a=await user('Влад'),b=await user('Денис'),c=await user('Тимур'),d=await user('Дима'),
 foreignLead=await user('Руководитель другой',true),foreign=await user('Чужой мастер'),replacement=await user('Восстановленный'),visitor=await user('Посторонний');
 await as(lead);
 const crew=await rpc('v3_create_company','Independent QA A'),objects={};
 for(const name of ['Обычная','Совместная','Округление','Тариф','Превышение','Море','ЖК Море','Море Зеленоградск','Неизвестная','Исправление','Расчёт','До обновления'])objects[name]=await rpc('v3_create_object',crew,name);
 for(const [kind,rate] of [['Дверь',80000],['Пена',10000],['Ручка',15000],['Планка',20000],['Расчёт',100000]])await rpc('v3_catalog_upsert',crew,kind,'шт',rate,true);
 for(const [id,name] of [[a,'Влад'],[b,'Денис'],[c,'Тимур'],[d,'Дима']]){
  await as(lead);const token=await rpc('v3_issue_invite',crew,name);await as(id);assert.equal((await rpc('v3_claim_invite',token)).status,'joined');}
 await as(foreignLead);const foreignCrew=await rpc('v3_create_company','Independent QA B');const foreignObject=await rpc('v3_create_object',foreignCrew,'Чужой объект');const foreignToken=await rpc('v3_issue_invite',foreignCrew,'Чужой мастер');
 await as(foreign);assert.equal((await rpc('v3_claim_invite',foreignToken)).status,'joined');
 const s=()=>rpc('crew_app_state',crew),f=()=>rpc('v3_finance_state',crew),n=()=>rpc('v3_notifications',crew);
 const save=(object,items,partners=[],key=randomUUID(),date=day)=>rpc('v3_save_report',crew,objects[object]??object,date,JSON.stringify(items),partners,'',key);
 const report=async id=>(await s()).reports.find(x=>x.id===id);
 const accruals=async id=>(await f()).accruals.filter(x=>x.report_id===id);
 const member=async id=>(await f()).members.find(x=>x.user_id===id);
 const pay=(id,amount,date=day,key=randomUUID())=>rpc('v3_register_payment',crew,id,amount,date,'Перевод','',key);
 const objTotals=async object=>(await s()).reports.filter(x=>x.object_id===objects[object]).flatMap(r=>r.items).reduce((n,i)=>n+Number(i.quantity),0);
 let basic,soloRate,correction;
 await t.test('Existing V3 report snapshot survives migration 010; historical original retry safe',async()=>{
  await as(a);const key=randomUUID();const id=await save('До обновления',[door(6)],[b],key);
  // Baseline reproduces the silent success for different quantities.
  assert.equal(await save('До обновления',[door(7)],[b],key),id);
  assert.equal((await report(id)).items[0].quantity,6);
  await rpc('crew_update_report',id,1,JSON.stringify([door(5)]),'',day);
  await admin();await apply(files.filter(f=>f>='202612230010'));
  await as(a);assert.equal(await save('До обновления',[door(6)],[b],key),id);
  await assert.rejects(save('До обновления',[door(7)],[b],key),{code:'22023'});
  const r=await report(id);assert.equal(r.version,2);assert.equal(r.items[0].quantity,5);assert.equal(r.history.length,2);
 });
 await t.test('8.1 Four kinds in one report: expected 7,500 rubles, 24 physical operations',async()=>{
  await as(a);basic=await save('Обычная',[door(6),line('Пена',6),line('Ручка',6),line('Планка',6)]);
  assert.equal((await report(basic)).items.length,4);
  assert.equal((await report(basic)).my_amount_kopecks,750000);
  assert.equal(await objTotals('Обычная'),24);
 });
 await t.test('8.2 6/2, 9/3, 12/4: 2,400 rubles each; 27 doors once',async()=>{
  for(const partners of [[b],[b,c],[b,c,d]]){
   await as(a);const id=await save('Совместная',[door(3*(1+partners.length))],partners);
   for(const p of partners){await as(p);await rpc('crew_review_report',id,1);}
   await as(lead);const rows=await accruals(id);assert.equal(rows.length,1+partners.length);
   assert.ok(rows.every(p=>p.amount_kopecks===240000&&p.status==='confirmed'));
  }
  assert.equal(await objTotals('Совместная'),27);
 });
 await t.test('8.3 800 / 3: exact sorted shares 266.66,266.67,266.67; sum 800',async()=>{
  await as(a);const id=await save('Округление',[door(1)],[b,c]);await as(lead);
  const shares=(await accruals(id)).map(x=>x.amount_kopecks).sort((x,y)=>x-y);
  assert.deepEqual(shares,[26666,26667,26667]);assert.equal(shares.reduce((x,y)=>x+y),80000);
 });
 await t.test('8.4 repricing leaves old rate 800, new rate 1000',async()=>{
  await as(a);soloRate=await save('Тариф',[door(1)]);
  await as(lead);await rpc('v3_catalog_upsert',crew,'Дверь','шт',100000,true);
  await as(a);const newId=await save('Тариф',[door(1)]);
  await as(lead);assert.equal(sum(await accruals(soloRate),'amount_kopecks'),80000);assert.equal(sum(await accruals(newId),'amount_kopecks'),100000);
  await rpc('v3_catalog_upsert',crew,'Дверь','шт',80000,true);
 });
 await t.test('8.5 Exact balance 105k → 65k, disputed 20k not deducted; advance before work',async()=>{
  const empty=await (async()=>{await admin();return user('QA расчёт')})();
  await as(lead);const inv=await rpc('v3_issue_invite',crew,'QA расчёт');await as(empty);await rpc('v3_claim_invite',inv);
  // Separate unworked employee proves a prior-period advance is a credit.
  await admin();const advanceWorker=await user('QA аванс');await as(lead);
  const advanceLink=await rpc('v3_issue_invite',crew,'QA аванс');await as(advanceWorker);await rpc('v3_claim_invite',advanceLink);
  await as(lead);const adv=await pay(advanceWorker,1000000,prior);
  await as(advanceWorker);await rpc('v3_resolve_payment',adv,true,'');
  assert.equal((await member(advanceWorker)).earned_kopecks,0);assert.equal((await member(advanceWorker)).balance_kopecks,-1000000);
  await as(empty);await save('Расчёт',[line('Расчёт',105)]);
  assert.equal((await member(empty)).earned_kopecks,10500000);assert.equal((await member(empty)).balance_kopecks,10500000);
  await as(lead);const pending=await pay(empty,4000000);assert.equal((await member(empty)).balance_kopecks,10500000);
  await as(empty);await rpc('v3_resolve_payment',pending,true,'');await rpc('v3_resolve_payment',pending,true,'');
  assert.equal((await member(empty)).balance_kopecks,6500000);
  await as(lead);await assert.rejects(rpc('v3_cancel_payment',pending,'Запрещено'),stale);
  const disputed=await pay(empty,2000000);await as(empty);await rpc('v3_resolve_payment',disputed,false,'Не получил');
  assert.equal((await member(empty)).balance_kopecks,6500000);assert.equal((await member(empty)).disputed_kopecks,2000000);
 });
 await t.test('8.6 Plan 100: 50,90,100,102; notify excess 2; revised plan 120 gives 85% and remainder 18',async()=>{
  await as(lead);await rpc('crew_set_plan',objects['Превышение'],'Дверь',100,'шт');
  for(const [qty,expected] of [[50,50],[40,90],[10,100],[2,102]]){await as(a);await save('Превышение',[door(qty)]);assert.equal(await objTotals('Превышение'),expected);}
  await as(lead);const ex=(await n()).notifications.find(x=>x.kind==='plan_exceeded'&&x.payload.object_id===objects['Превышение']&&x.payload.actual===102);
  assert.ok(ex);assert.equal(ex.payload.excess,2);
  await rpc('crew_set_plan',objects['Превышение'],'Дверь',120,'шт');
  const p=(await s()).plans.find(x=>x.object_id===objects['Превышение']&&x.kind==='Дверь');
  assert.equal(p.quantity,120);assert.equal(await objTotals('Превышение'),102);assert.equal(120-102,18);assert.equal(102/120*100,85);
 });
 await t.test('8.7 merge 19+12+8=39 preserves all financial snapshots and history',async()=>{
  const ids=[];for(const [id,obj,q] of [[a,'Море',19],[b,'ЖК Море',12],[c,'Море Зеленоградск',8]]){await as(id);ids.push(await save(obj,[door(q)],[],randomUUID(),prior));}
  await as(lead);const snapshots=await Promise.all(ids.map(report));const amounts=await Promise.all(ids.map(accruals));
  await rpc('v3_merge_objects',objects['Море'],objects['ЖК Море']);await rpc('v3_merge_objects',objects['Море Зеленоградск'],objects['ЖК Море']);
  await rpc('v3_merge_objects',objects['Море'],objects['ЖК Море']);
  assert.equal(await objTotals('ЖК Море'),39);
  for(let i=0;i<ids.length;i++){const after=await report(ids[i]);for(const key of ['id','owner_id','work_date','items','history','version'])assert.deepEqual(after[key],snapshots[i][key],key);assert.deepEqual((await accruals(ids[i])).map(x=>x.amount_kopecks),amounts[i].map(x=>x.amount_kopecks));}
 });
 await t.test('8.8 Unknown work qty 5 earns 0; approved 300 rubles earns 1500',async()=>{
  await as(a);const id=await save('Неизвестная',[line('Дополнительная',5)]);
  assert.equal((await report(id)).items[0].quantity,5);assert.equal(sum(await accruals(id),'amount_kopecks'),0);
  await as(lead);const prop=await rpc('v3_propose_rate',id,'Дополнительная','шт',30000,'',randomUUID());
  await as(a);await rpc('v3_resolve_rate',prop,true);assert.equal(sum(await accruals(id),'amount_kopecks'),150000);
 });
 await t.test('8.9 correction initially 19, rejection keeps 19, acceptance 17; 1600 difference and 2 versions',async()=>{
  await as(a);correction=await save('Исправление',[door(19)]);
  await as(lead);const rejected=await rpc('crew_propose_report',correction,1,JSON.stringify([door(17)]),'',randomUUID());
  await as(a);await rpc('crew_resolve_proposal',rejected,false);assert.equal((await report(correction)).items[0].quantity,19);
  await as(lead);const accepted=await rpc('crew_propose_report',correction,1,JSON.stringify([door(17)]),'',randomUUID());
  await as(a);await rpc('crew_resolve_proposal',accepted,true);
  assert.equal((await report(correction)).items[0].quantity,17);assert.equal(19*80000-sum(await accruals(correction),'amount_kopecks'),160000);assert.equal((await report(correction)).history.length,2);
 });
 await t.test('5. Lost reply retry with same key, conflicting quantity version and joint reconfirmation',async()=>{
  await as(a);const key=randomUUID();const id=await save('Исправление',[door(6)],[b],key);
  assert.equal(await save('Исправление',[door(6)],[b],key),id);
  await assert.rejects(save('Исправление',[door(7)],[b],key),{code:'22023'});
  await as(b);await rpc('crew_review_report',id,1);
  await as(a);await rpc('crew_update_report',id,1,JSON.stringify([door(5)]),'',day);
  await assert.rejects(rpc('crew_update_report',id,1,JSON.stringify([door(4)]),'',day),stale);
  await as(b);assert.equal((await accruals(id))[0].status,'pending');await rpc('crew_review_report',id,2);
  assert.equal((await accruals(id))[0].status,'confirmed');assert.equal((await report(id)).version,2);
 });
 await t.test('4. Explicit master, foreign company, unauthenticated role deny matrix',async()=>{
  await as(a);
  for(const [name,args] of [
   ['create_crew',['No']],['v3_enable_company',[foreignCrew]],['v3_catalog_upsert',[crew,'Дверь','шт',1,true]],['crew_set_plan',[objects['Обычная'],'Дверь',1,'шт']],
   ['v3_merge_objects',[objects['Обычная'],objects['Тариф']]],['v3_issue_invite',[crew,'No']],['v3_register_payment',[crew,b,1,day,'Перевод','',randomUUID()]],['v3_finance_state',[foreignCrew]]
  ])await assert.rejects(rpc(name,...args),denied,name);
  for(const id of [foreign,foreignLead,visitor,null]){
   await as(id);for(const name of ['v3_company_state','crew_app_state','v3_finance_state','v3_notifications'])await assert.rejects(rpc(name,crew),denied,name);
  }
  await as(b);await assert.rejects(rpc('crew_update_report',basic,1,JSON.stringify([door(1)]),'',day),denied);
  await as(lead);await assert.rejects(rpc('crew_update_report',basic,1,JSON.stringify([door(1)]),'',day),denied);
  await assert.rejects(rpc('v3_merge_objects',objects['Обычная'],foreignObject),denied);
  await assert.rejects(db.query('delete from sdel_private.v3_payments'),denied);
  await as(a);
  await assert.rejects(db.query("update public.crew_members set role='lead' where crew_id=$1 and user_id=$2",[crew,a]),denied);
  await assert.rejects(db.query("select submission_payload from sdel_private.v3_company_reports"),denied);
  await assert.rejects(db.query("select sdel_private.v3_assert_report_retry($1,'{}'::jsonb)",[basic]),denied);
  await db.query('insert into public.personal_finance values($1,$2,$3)',[a,'private-secret-rate',12345678]);
  await as(lead);assert.equal((await db.query('select * from public.personal_finance')).rows.length,0);
  await as(b);assert.deepEqual((await f()).members.map(x=>x.user_id),[b]);assert.ok((await f()).accruals.every(x=>x.user_id===b));
 });
 await t.test('4. Disconnect preserves self settlement; recovery invalidates old access',async()=>{
  await as(lead);const before=await member(c);await rpc('v3_disconnect_member',crew,c);
  await as(c);await assert.rejects(s(),denied);assert.equal((await member(c)).balance_kopecks,before.balance_kopecks);
  await as(lead);await rpc('v3_reactivate_member',crew,c);
  await as(c);const token=await rpc('v3_issue_recovery',crew);
  await as(replacement);assert.equal((await rpc('v3_recover',token)).status,'recovered');
  assert.equal((await member(replacement)).balance_kopecks,before.balance_kopecks);
  assert.equal((await db.query('select name from public.profiles where id=$1',[replacement])).rows[0].name,'Тимур');
  await as(c);await assert.rejects(s(),denied);await assert.rejects(f(),denied);
  await as(visitor);assert.equal((await rpc('v3_recover',token)).status,'invalid');
 });
 }finally{await db.close()}
});

test('V2 -> V3 preexisting company: all legacy tables preserved, no retroactive double finance; activation idempotent',async()=>{
 const {db,as,admin,rpc,apply,user}=await boot();
 try{
 await apply(files.slice(0,3));const lead=await user('QA Лидер',true),a=await user('QA А'),b=await user('QA Б');
 await as(lead);const crew=await rpc('create_crew','QA V2');const obj=await rpc('create_work_object',crew,'Старый объект');
 for(const [id,name] of [[a,'QA А'],[b,'QA Б']]){await as(lead);const code=await rpc('rotate_crew_device_code',crew,'master');await as(id);assert.equal((await rpc('join_crew_device_code',code,name)).status,'joined');}
 await rpc('crew_save_report',crew,obj,prior,JSON.stringify([door(5,87500)]),[a],'Старый отчёт',randomUUID());
 await as(a);const report=await rpc('crew_save_report',crew,obj,prior,JSON.stringify([door(6,71200)]),[],'Старая цена',randomUUID());
 await rpc('crew_update_report',report,1,JSON.stringify([door(7,71200)]),'Исправлен',prior);
 await rpc('add_work_entry',obj,'Legacy',2,'До миграции',prior);
 await db.query('insert into public.personal_finance values($1,$2,$3)',[a,'personal-rate',91234]);
 await as(lead);await rpc('crew_set_plan',obj,'Дверь',100,'шт');await rpc('crew_add_comment',obj,'Старый комментарий');
 await admin();
 const tables=(await db.query("select schemaname,tablename from pg_tables where schemaname in ('public','sdel_private','auth') order by 1,2")).rows;
 // Preserve the original column values exactly; additive columns are expected.
 const cols=(await db.query("select table_schema,table_name,column_name from information_schema.columns where table_schema in ('public','sdel_private','auth') order by ordinal_position")).rows;
 const snapshot=async()=>Object.fromEntries(await Promise.all(tables.map(async({schemaname,tablename})=>{
  const key=schemaname+'.'+tablename;
  const names=cols.filter(c=>c.table_schema===schemaname&&c.table_name===tablename).map(c=>'"'+c.column_name+'"');
  return [key,(await db.query('select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),\'[]\'::jsonb) as rows from (select '+names.join(',')+' from '+key+') t')).rows[0].rows];
 })));
 const before=await snapshot();
 for(const file of files.slice(3)){await apply([file]);assert.deepEqual(await snapshot(),before,'additive migration '+file);}
 await as(lead);assert.equal((await rpc('v3_company_state',crew)).enabled,false);
 await as(a);await assert.rejects(rpc('v3_enable_company',crew),denied);
 await as(lead);await rpc('v3_enable_company',crew);await rpc('v3_enable_company',crew);
 assert.equal((await rpc('v3_company_state',crew)).enabled,true);assert.equal((await rpc('v3_finance_state',crew)).accruals.length,0);
 await admin();assert.deepEqual(await snapshot(),before,'activation modified legacy rows');
 assert.equal((await db.query('select count(*)::int n from sdel_private.v3_companies where crew_id=$1',[crew])).rows[0].n,1);
 await as(a);await assert.rejects(rpc('crew_save_report',crew,obj,day,JSON.stringify([door(1)]),[],'',randomUUID()),denied);
 const saved=(await rpc('crew_app_state',crew)).reports.find(x=>x.id===report);assert.equal(saved.items[0].quantity,7);assert.equal(saved.items[0].rate_kopecks,71200);assert.equal(saved.history.length,2);
 }finally{await db.close()}
});
