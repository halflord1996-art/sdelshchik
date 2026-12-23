import {rpcWithFixtureQuote} from './fixture-quote.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile,readdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

test('V3 additive finance upgrade: cancellation audit, notices, disconnected settlement',async t=>{
 const db=new PGlite();
 const [lead,owner,partner,outsider,replacement]=Array.from({length:5},randomUUID);
 const denied={code:'42501'},bad={code:'22023'},stale={code:'40001'};
 const rpc=rpcWithFixtureQuote(async(name,...args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v);
 const as=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id??'']);await db.exec(id?'set role authenticated':'set role anon');};
 const day='2026-12-09';
 const door=(quantity=6)=>({kind:'Монтаж',unit:'шт',quantity,rate_kopecks:1});
 const extra=(kind,quantity=1)=>({kind,unit:'шт',quantity,rate_kopecks:9999999});
 let crew,object,otherCrew,originalReport,oldPayment,pending,disputed,confirmed,report,newUnknown,oldCatalogNotice,formerPayment,formerCancel,formerPendingJoint;
 const f=()=>rpc('v3_finance_state',crew);
 const s=()=>rpc('crew_app_state',crew);
 const n=()=>rpc('v3_notifications',crew);
 const member=async id=>(await f()).members.find(x=>x.user_id===id);
 const row=async p=>(await f()).payments.find(x=>x.id===p);
 const save=async(items,people=[],key=randomUUID())=>rpc('v3_save_report',crew,object,day,JSON.stringify(items),people,'',key);
 const pay=async(id,amount,key=randomUUID())=>rpc('v3_register_payment',crew,id,amount,day,'Перевод','Комментарий',key);
 const unknownNotices=async()=> (await n()).notifications.filter(x=>x.kind==='unknown_work_added');
 const migration=async file=>db.exec(await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'));
 try{
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated;`);
  const files=(await readdir(new URL('../supabase/migrations/',import.meta.url))).filter(x=>x.endsWith('.sql')).sort();
  for(const file of files.filter(x=>x<'202612220003'))await migration(file);
  for(const [id,name] of [[lead,'Артём'],[owner,'Влад'],[partner,'Денис'],[outsider,'Другой'],[replacement,'']]){
   const verified=id===lead||id===outsider;
   await db.query('insert into auth.users values($1,$2,case when $2::text is not null then now() else null end)',[id,verified?id+'@example.test':null]);
   if(name)await db.query('insert into public.profiles values($1,$2)',[id,name]);
  }
  await t.test('1. Create real old V3 records before migration; no fixture is changed by upgrade',async()=>{
   await as(lead);crew=await rpc('v3_create_company','Компания');object=await rpc('v3_create_object',crew,'Клевер');
   for(const [id,name] of [[owner,'Влад'],[partner,'Денис']]){
    await as(lead);const code=await rpc('rotate_crew_device_code',crew,'master');
    await as(id);assert.equal((await rpc('join_crew_device_code',code,name)).status,'joined');
   }
   await as(lead);await rpc('v3_catalog_upsert',crew,'Монтаж','шт',10000,true);
   await as(owner);originalReport=await save([door(),extra('Старая неизвестная')],[]);
   await as(lead);oldPayment=await pay(owner,10000);assert.equal((await member(owner)).balance_kopecks,60000);
   await as(outsider);otherCrew=await rpc('v3_create_company','Другая компания');
   await db.exec('reset role');
   await db.query("select set_config('request.jwt.claim.sub','',false)");
   for(const file of files.filter(x=>x>='202612220003'))await migration(file);
   await as(lead);assert.equal((await member(owner)).balance_kopecks,60000);
   assert.equal((await row(oldPayment)).status,'pending');
   assert.equal((await row(oldPayment)).previous_balance_kopecks,null);
   assert.equal((await row(oldPayment)).projected_balance_kopecks,null);
   assert.equal((await unknownNotices()).length,0);
  });
  await t.test('2. Payment creation records prior and projected balance and sends useful private notice',async()=>{
   await as(lead);const key=randomUUID();pending=await pay(owner,12000,key);assert.equal(await pay(owner,12000,key),pending);
   const p=await row(pending);
   assert.equal(p.previous_balance_kopecks,60000);assert.equal(p.projected_balance_kopecks,48000);
   assert.equal((await member(owner)).balance_kopecks,60000);
   await as(owner);const notice=(await n()).notifications.find(x=>x.kind==='payment_created'&&x.payload.payment_id===pending);
   assert.equal(notice.payload.previous_balance_kopecks,60000);assert.equal(notice.payload.projected_balance_kopecks,48000);
   assert.equal(notice.payload.method,'Перевод');assert.equal(notice.payload.note,'Комментарий');
   await as(partner);assert.equal((await n()).notifications.some(x=>x.payload.payment_id===pending),false);
   assert.equal((await f()).payments.some(x=>x.id===pending),false);
  });
  await t.test('3. Cancellation is leader-only in same company; nonempty reason required',async()=>{
   for(const id of [owner,partner,outsider,null]){
    await as(id);await assert.rejects(rpc('v3_cancel_payment',pending,'Подмена'),denied);
   }
   await as(lead);await assert.rejects(rpc('v3_cancel_payment',pending,'  '),bad);
   await assert.rejects(rpc('v3_cancel_payment',pending,'я'.repeat(281)),bad);
   assert.equal((await row(pending)).status,'pending');
  });
  await t.test('4. Pending cancellation is final, duplicate retry idempotent; debt is not reduced',async()=>{
   await as(lead);const before=await member(owner);
   await rpc('v3_cancel_payment',pending,'Ошибка суммы');await rpc('v3_cancel_payment',pending,'Ошибка суммы');
   const p=await row(pending),after=await member(owner);
   assert.equal(p.status,'cancelled');assert.equal(p.resolution_note,'Ошибка суммы');
   assert.deepEqual(p.history.map(h=>h.status),['pending','cancelled']);
   assert.equal(p.history[1].actor_id,lead);assert.equal(p.history[1].note,'Ошибка суммы');
   assert.equal(after.paid_kopecks,before.paid_kopecks);assert.equal(after.balance_kopecks,before.balance_kopecks);
   assert.equal(after.pending_kopecks,before.pending_kopecks-12000);
   await assert.rejects(rpc('v3_cancel_payment',pending,'Переписать причину'),stale);
  });
  await t.test('5. Cancelled payment notification delivered once; master cannot confirm/dispute cancelled record',async()=>{
   await as(owner);const notices=(await n()).notifications.filter(x=>x.kind==='payment_cancelled'&&x.payload.payment_id===pending);
   assert.equal(notices.length,1);assert.equal(notices[0].payload.note,'Ошибка суммы');
   await rpc('v3_mark_notification',notices[0].id);
   await assert.rejects(rpc('v3_resolve_payment',pending,true,''),stale);
   await assert.rejects(rpc('v3_resolve_payment',pending,false,''),stale);
   assert.equal((await row(pending)).status,'cancelled');
  });
  await t.test('6. Disputed payment can be cancelled by leader with full status history',async()=>{
   await as(lead);disputed=await pay(owner,5000);
   await as(owner);await rpc('v3_resolve_payment',disputed,false,'Не получено');
   await as(lead);const before=await member(owner);await rpc('v3_cancel_payment',disputed,'Исправим платёж');
   const p=await row(disputed);assert.deepEqual(p.history.map(h=>h.status),['pending','disputed','cancelled']);
   assert.equal((await member(owner)).disputed_kopecks,before.disputed_kopecks-5000);
   assert.equal((await member(owner)).balance_kopecks,before.balance_kopecks);
  });
  await t.test('7. Confirmed payout remains immutable; old payment settles after additive migration',async()=>{
   await as(owner);await rpc('v3_resolve_payment',oldPayment,true,'Получено');
   assert.equal((await row(oldPayment)).status,'confirmed');
   assert.equal((await member(owner)).balance_kopecks,50000);
   await as(lead);await assert.rejects(rpc('v3_cancel_payment',oldPayment,'Удалить'),stale);
   confirmed=await pay(owner,3000);
   await as(owner);await rpc('v3_resolve_payment',confirmed,true,'Получено');
   await as(lead);await assert.rejects(rpc('v3_cancel_payment',confirmed,'Отменить'),stale);
   assert.equal((await member(owner)).balance_kopecks,47000);
  });
  await t.test('8. New extra work generates one grouped leader notice; malicious private rate ignored',async()=>{
   await as(owner);const key=randomUUID();report=await save([door(1),extra('Доп A'),extra('Доп B')],[],key);
   assert.equal(await save([door(1),extra('Доп A'),extra('Доп B')],[],key),report);
   await as(lead);const a=(await unknownNotices()).filter(x=>x.payload.report_id===report);
   assert.equal(a.length,1);assert.equal(a[0].payload.unknown_count,2);
   assert.deepEqual(a[0].payload.items.map(x=>x.kind).sort(),['Доп A','Доп B']);
   assert.ok(a[0].payload.items.every(x=>!('rate_kopecks' in x)));
   await as(partner);assert.ok(!(await n()).notifications.some(x=>x.kind==='unknown_work_added'));
  });
  await t.test('9. Quantity change, note edit and retransmission do not emit another unknown notice',async()=>{
   await as(owner);assert.equal(await rpc('crew_update_report',report,1,JSON.stringify([door(1),extra('Доп A',2),extra('Доп B')]),'Уточнил',day),2);
   await as(lead);assert.equal((await unknownNotices()).filter(x=>x.payload.report_id===report).length,1);
  });
  await t.test('10. New unknown line added later generates its own notice only once, re-added line deduped',async()=>{
   await as(owner);assert.equal(await rpc('crew_update_report',report,2,JSON.stringify([door(1),extra('Доп A',2),extra('Доп C')]),'',day),3);
   await as(lead);let notices=(await unknownNotices()).filter(x=>x.payload.report_id===report);
   assert.equal(notices.length,2);assert.ok(notices.some(x=>x.payload.items.length===1&&x.payload.items[0].kind==='Доп C'));
   await as(owner);assert.equal(await rpc('crew_update_report',report,3,JSON.stringify([door(1),extra('Доп A',2),extra('Доп B'),extra('Доп C')]),'',day),4);
   await as(lead);assert.equal((await unknownNotices()).filter(x=>x.payload.report_id===report).length,2);
  });
  await t.test('11. Legacy unknown line already observed during migration does not create backfill spam',async()=>{
   await as(owner);await rpc('crew_update_report',originalReport,1,JSON.stringify([door(),extra('Старая неизвестная',2)]),'',day);
   await as(lead);assert.ok(!(await unknownNotices()).some(x=>x.payload.report_id===originalReport));
  });
  await t.test('12. History metadata includes author and dates without private price disclosure',async()=>{
   await as(lead);const r=(await s()).reports.find(x=>x.id===report);
   assert.equal(r.owner_name,'Влад');assert.ok(r.created_at);
   assert.equal(r.history.length,4);assert.ok(r.history.every(h=>h.actor_id===owner&&h.actor_name==='Влад'&&h.created_at));
   assert.ok(r.history.every(h=>h.snapshot.items.every(i=>!('rate_kopecks' in i))));
  });
  await t.test('13. Disconnection immediately removes all shared company access, preserves own finances and history',async()=>{
   // Pending participant share must not be silently confirmed upon disconnect.
   await as(partner);formerPendingJoint=await save([door(1)],[owner]);
   await as(owner);oldCatalogNotice=(await n()).notifications.find(x=>x.kind==='catalog_changed').id;
   const before=await member(owner);formerPayment=await (async()=>{await as(lead);return pay(owner,5000)})();
   await rpc('v3_disconnect_member',crew,owner);
   await as(owner);await assert.rejects(s(),denied);await assert.rejects(rpc('v3_company_state',crew),denied);
   await assert.rejects(save([door(1)]),denied);
   await assert.rejects(rpc('crew_review_report',formerPendingJoint,1),denied);
   const fstate=await f();assert.equal(fstate.former,true);assert.deepEqual(fstate.members.map(x=>x.user_id),[owner]);
   assert.equal(fstate.members[0].earned_kopecks,before.earned_kopecks);
   assert.equal(fstate.members[0].accrued_kopecks,before.accrued_kopecks);
   const joint=fstate.accruals.find(x=>x.report_id===formerPendingJoint);
   assert.equal(joint.status,'pending');
   assert.ok(fstate.accruals.every(x=>x.user_id===owner));assert.ok(fstate.payments.every(x=>x.user_id===owner));
   assert.ok(fstate.accrual_history.every(x=>x.user_id===owner));
   assert.equal((await rpc('v3_former_companies'))[0].crew_id,crew);
  });
  await t.test('14. Former worker receives and confirms existing outstanding payment only; balance reduces once',async()=>{
   await as(owner);const before=await member(owner);const notices=await n();
   assert.ok(notices.notifications.every(x=>['payment_created','payment_cancelled'].includes(x.kind)));
   const notice=notices.notifications.find(x=>x.payload.payment_id===formerPayment);assert.ok(notice);
   await rpc('v3_mark_notification',notice.id);
   await assert.rejects(rpc('v3_mark_notification',oldCatalogNotice),denied);
   await rpc('v3_resolve_payment',formerPayment,true,'Получено после увольнения');await rpc('v3_resolve_payment',formerPayment,true,'Получено после увольнения');
   assert.equal((await member(owner)).balance_kopecks,before.balance_kopecks-5000);
   await as(lead);assert.equal((await member(owner)).active,false);assert.ok((await n()).notifications.some(x=>x.kind==='payment_confirmed'&&x.payload.payment_id===formerPayment));
  });
  await t.test('15. Former-worker final settlement may register, dispute and cancel new payment without reopening access',async()=>{
   await as(lead);formerCancel=await pay(owner,1000);
   await as(owner);assert.ok((await n()).notifications.some(x=>x.kind==='payment_created'&&x.payload.payment_id===formerCancel));
   await rpc('v3_resolve_payment',formerCancel,false,'Не получил');
   await as(lead);await rpc('v3_cancel_payment',formerCancel,'Отменено');
   await as(owner);assert.equal((await row(formerCancel)).status,'cancelled');
   assert.ok((await n()).notifications.some(x=>x.kind==='payment_cancelled'&&x.payload.payment_id===formerCancel));
   await assert.rejects(rpc('v3_resolve_payment',formerCancel,true,''),stale);
   await assert.rejects(s(),denied);await assert.rejects(rpc('v3_company_state',crew),denied);
  });
  await t.test('16. Reactivation restores work access; recovery is not former-worker access',async()=>{
   await as(lead);await rpc('v3_reactivate_member',crew,owner);
   await as(owner);assert.equal((await f()).former,false);assert.equal((await rpc('v3_former_companies')).length,0);
   await rpc('crew_review_report',formerPendingJoint,1);
   await as(partner);const token=await rpc('v3_issue_recovery',crew);
   await as(replacement);assert.equal((await rpc('v3_recover',token)).status,'recovered');
   await as(partner);await assert.rejects(f(),denied);await assert.rejects(n(),denied);assert.equal((await rpc('v3_former_companies')).length,0);
   await as(lead);await assert.rejects(pay(partner,5),denied);
  });
 }finally{await db.close()}
});
