import {rpcWithFixtureQuote} from './fixture-quote.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile,readdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

test('V3 isolated company finance, correction, plans and recovery with real SQL roles',async t=>{
 const db=new PGlite();
 // Deterministic UUID ordering makes cent-allocation/recovery assertions reproducible.
 const [lead,owner,partner,third,fourth,outsider,replacement,visitor]=Array.from({length:8},(_,i)=>'00000000-0000-4000-8000-00000000000'+(i+1));
 const denied={code:'42501'},bad={code:'22023'},stale={code:'40001'};
 const rpc=rpcWithFixtureQuote(async(name,...args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v);
 const as=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id??'']);await db.exec(id?'set role authenticated':'set role anon');};
 const today='2026-12-09',previous='2026-11-30';
 const doors=(quantity=6,rate_kopecks=1)=>({kind:'Монтаж дверей',quantity,unit:'шт',rate_kopecks});
 const extra=(kind='Нестандартная работа')=>({kind,quantity:1,unit:'шт',rate_kopecks:999999});
 const odd={kind:'Нечётная расценка',quantity:1,unit:'шт',rate_kopecks:1};
 let crew,obj,otherObj,otherCrew,foreignObject,report,second,oddReport,legacy,legacyKey,accepted,declined,rateProposal,rateDeclined,paid,pending,disputed,advance,masterRecovery;
 const state=()=>rpc('crew_app_state',crew);
 const finance=()=>rpc('v3_finance_state',crew);
 const notice=()=>rpc('v3_notifications',crew);
 const m=async id=>(await finance()).members.find(x=>x.user_id===id);
 const accrual=async(id,r=report)=>(await finance()).accruals.find(x=>x.user_id===id&&x.report_id===r);
 const saved=async(id=report)=>(await state()).reports.find(x=>x.id===id);
 const save=async(items,people=[],key=randomUUID(),day=today,object=obj)=>rpc('v3_save_report',crew,object,day,JSON.stringify(items),people,'',key);
 const propose=async(items,version=1,key=randomUUID())=>rpc('crew_propose_report',report,version,JSON.stringify(items),'Уточнение',key);
 const payment=async(id,amount,date=today,key=randomUUID())=>rpc('v3_register_payment',crew,id,amount,date,'Перевод','Комментарий',key);
 const planNotices=async()=>(await notice()).notifications.filter(x=>x.kind==='plan_exceeded');
 try{
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated;`);
  for(const file of (await readdir(new URL('../supabase/migrations/',import.meta.url))).filter(x=>x.endsWith('.sql')).sort()){
   await db.exec(await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'));
  }
  for(const [id,name] of [[lead,'Артём'],[owner,'Влад'],[partner,'Денис'],[third,'Тимур'],[fourth,'Дима'],[outsider,'Другой'],[replacement,''],[visitor,'']]){
   const verified=id===lead||id===outsider;
   await db.query('insert into auth.users values($1,$2,case when $2::text is not null then now() else null end)',[id,verified?id+'@example.test':null]);
   if(name)await db.query('insert into public.profiles values($1,$2)',[id,name]);
  }
  await t.test('1. Leader creates company and independent masters join by individual code',async()=>{
   await as(lead);crew=await rpc('create_crew','Тестовая компания V3');obj=await rpc('v3_create_object',crew,'Клевер');
   otherObj=await rpc('v3_create_object',crew,'Клевер дубликат');
   for(const [id,name] of [[owner,'Влад'],[partner,'Денис'],[third,'Тимур'],[fourth,'Дима']]){
    await as(lead);const code=await rpc('rotate_crew_device_code',crew,'master');
    await as(id);assert.equal((await rpc('join_crew_device_code',code,name)).status,'joined');
   }
   await as(outsider);otherCrew=await rpc('create_crew','Другая компания');foreignObject=await rpc('v3_create_object',otherCrew,'Чужой объект');
   await as(lead);assert.equal((await state()).members.length,5);
  });
  await t.test('2. Anonymous and outsider are denied all company finance/notification data',async()=>{
   for (const id of [null,outsider,visitor]){
    await as(id);await assert.rejects(finance(),denied);await assert.rejects(notice(),denied);
   }
  });
  await t.test('3. Direct financial reads and changes denied even for leader',async()=>{
   await as(lead);
   for(const table of ['v3_companies','v3_company_reports','v3_report_rates','v3_report_payees','v3_payments','v3_accrual_history','v3_payment_history','v3_notices','v3_rate_proposals']){
    await assert.rejects(db.exec('select * from sdel_private.'+table),denied);
    await assert.rejects(db.exec('delete from sdel_private.'+table),denied);
   }
   await assert.rejects(db.exec("select sdel_private.v3_notify('"+crew+"','"+owner+"','fake','{}')"),denied);
  });
  await t.test('4. Catalog created and masters receive own rate-change notifications',async()=>{
   await as(lead);await rpc('v3_catalog_upsert',crew,'Монтаж дверей','шт',80000,true);
   await rpc('v3_catalog_upsert',crew,'Нечётная расценка','шт',101,true);
   await as(owner);assert.equal((await notice()).notifications.filter(x=>x.kind==='catalog_changed').length,2);
   await as(outsider);await assert.rejects(notice(),denied);
  });
  await t.test('5. Prior/private reports and personal prices remain excluded from company finance',async()=>{
   await as(owner);legacyKey=randomUUID();legacy=await rpc('crew_save_report',crew,obj,previous,JSON.stringify([doors(2,123456)]),[],'',legacyKey);
   await db.query('insert into public.personal_finance values($1,$2,$3)',[owner,'private-rate',999999]);
   assert.equal((await saved(legacy)).my_amount_kopecks,246912);
   assert.equal((await finance()).accruals.length,0);
   await as(lead);assert.equal((await finance()).accruals.length,0);
   assert.equal('rate_kopecks' in (await saved(legacy)).items[0],false);
   const history=(await saved(legacy)).history;
   assert.ok(history?.length);assert.equal('rate_kopecks' in history[0].snapshot.items[0],false);
   assert.equal((await db.query('select * from public.personal_finance')).rows.length,0);
  });
  await t.test('5a. Existing company requires explicit leader opt-in; legacy clients work only before enable',async()=>{
   await as(lead);assert.equal((await rpc('v3_company_state',crew)).enabled,false);
   await assert.rejects(payment(owner,10000),denied);
   await as(owner);await assert.rejects(rpc('v3_enable_company',crew),denied);
   await assert.rejects(save([doors(1)]),denied);
   assert.equal((await rpc('v3_company_state',crew)).enabled,false);
   const oldEntry=await rpc('add_work_entry',obj,'Legacy before upgrade',1,'',today);assert.ok(oldEntry);
   await as(lead);await rpc('v3_enable_company',crew);await rpc('v3_enable_company',crew);
   assert.equal((await rpc('v3_company_state',crew)).enabled,true);
   assert.ok((await state()).reports.some(x=>x.id===oldEntry&&x.legacy));
  });
  await t.test('6. Snapshot uses company rate, ignores attacker-supplied prices, saves one physical report',async()=>{
   await as(owner);report=await save([doors(6,1000000000),extra()],[partner,third,fourth]);
   const r=await saved();
   assert.equal(r.company,true);assert.equal(r.items[0].rate_kopecks,80000);assert.equal(r.items[0].quantity,6);
   assert.equal(r.participants.length,4);assert.equal(r.my_amount_kopecks,120000);
   assert.equal((await state()).reports.filter(x=>x.id===report).length,1);
   await as(lead);assert.equal((await finance()).accruals.filter(x=>x.report_id===report).length,4);
   assert.equal((await finance()).accruals.filter(x=>x.report_id===report).reduce((n,x)=>n+Number(x.amount_kopecks),0),480000);
   assert.equal('rate_kopecks' in (await saved()).items[0],false);assert.equal((await saved()).my_amount_kopecks,null);
  });
  await t.test('7. Unknown quantity persists but does not earn money until agreement',async()=>{
   await as(owner);const a=await accrual(owner);
   assert.equal(a.unknown_count,1);assert.equal(a.items[1].quantity,1);assert.equal(a.items[1].rate_kopecks,null);
   assert.equal(a.amount_kopecks,120000);
  });
  await t.test('8. Earned includes pending shares; accrued includes confirmed shares only',async()=>{
   await as(lead);
   assert.equal((await m(owner)).earned_kopecks,120000);assert.equal((await m(owner)).accrued_kopecks,120000);
   for(const id of [partner,third,fourth]){
    assert.equal((await m(id)).earned_kopecks,120000);assert.equal((await m(id)).accrued_kopecks,0);
   }
  });
  await t.test('9. Each master sees only own company finances and not other payees/history',async()=>{
   await as(partner);const f=await finance();
   assert.deepEqual(f.members.map(x=>x.user_id),[partner]);
   assert.ok(f.accruals.every(x=>x.user_id===partner));
   assert.ok(f.accrual_history.every(x=>x.user_id===partner));
   assert.equal((await saved()).my_amount_kopecks,120000);
   assert.equal('rate_kopecks' in (await saved()).items[0],false);
  });
  await t.test('10. Invalid participant, cross-company object, duplicate line, legacy key cannot create company earnings',async()=>{
   await as(owner);
   await assert.rejects(save([doors()],[outsider]),denied);
   await assert.rejects(save([doors()],[],randomUUID(),today,foreignObject),denied);
   await assert.rejects(save([doors(),doors()]),bad);
   await assert.rejects(save([doors()],[],legacyKey),bad);
   assert.equal((await finance()).accruals.length,1);
  });
  await t.test('11. Catalog repricing never changes previously agreed rate',async()=>{
   await as(lead);await rpc('v3_catalog_upsert',crew,'Монтаж дверей','шт',100000,true);
   assert.equal((await accrual(owner)).items[0].rate_kopecks,80000);
   assert.equal((await accrual(owner)).amount_kopecks,120000);
  });
  await t.test('12. New report takes updated catalog price and idempotent submit cannot duplicate',async()=>{
   await as(owner);let key=randomUUID();second=await save([doors(1)],[],key);
   assert.equal(await save([doors(1)],[],key),second);
   assert.equal((await accrual(owner,second)).amount_kopecks,100000);
   assert.equal((await finance()).accruals.filter(x=>x.report_id===second).length,1);
  });
  await t.test('13. Equal allocation conserves odd kopecks across three participants',async()=>{
   await as(owner);oddReport=await save([odd],[partner,third]);
   await as(lead);const a=(await finance()).accruals.filter(x=>x.report_id===oddReport).map(x=>x.amount_kopecks);
   assert.deepEqual(a.sort((a,b)=>a-b),[33,34,34]);
   assert.equal(a.reduce((n,x)=>n+x,0),101);
   assert.equal((await saved(oddReport)).items[0].quantity,1);
  });
  await t.test('14. Fourth worker confirms individually and duplicate confirmation does not create duplicate accrual history',async()=>{
   await as(partner);await rpc('crew_review_report',report,1);
   const before=(await finance()).accrual_history.length;await rpc('crew_review_report',report,1);
   assert.equal((await finance()).accrual_history.length,before);
   assert.equal((await accrual(partner)).status,'confirmed');
   await as(third);await rpc('crew_review_report',report,1);
   await as(fourth);await rpc('crew_review_report',report,1);
   await as(lead);assert.ok((await finance()).accruals.filter(x=>x.report_id===report).every(x=>x.status==='confirmed'));
  });
  await t.test('15. Leader cannot silently change quantity; other master cannot edit owner report',async()=>{
   for(const id of [lead,partner]){
    await as(id);await assert.rejects(rpc('crew_update_report',report,1,JSON.stringify([doors(5),extra()]),'',today),denied);
   }
  });
  await t.test('16. Leader proposes correction and only owner can accept; own amount and audit update',async()=>{
   await as(lead);accepted=await propose([doors(5),extra()]);
   await assert.rejects(rpc('crew_resolve_proposal',accepted,true),denied);
   await as(owner);assert.ok((await state()).notifications.some(n=>n.proposal_id===accepted&&n.kind==='proposal_created'));
   await rpc('crew_resolve_proposal',accepted,true);await rpc('crew_resolve_proposal',accepted,true);
   assert.equal((await saved()).version,2);assert.equal((await accrual(owner)).amount_kopecks,100000);
   assert.equal((await accrual(owner)).items[0].rate_kopecks,80000);
   await as(lead);
   assert.equal((await saved()).history.length,2);assert.equal((await saved()).history[1].actor_id,owner);
   assert.ok((await notice()).notifications.some(n=>n.kind==='proposal_accepted'&&n.payload.proposal_id===accepted));
   assert.ok((await finance()).accruals.filter(x=>x.report_id===report&&x.user_id!==owner).every(x=>x.status==='pending'));
  });
  await t.test('17. Rejected correction keeps quantity, version and original rate',async()=>{
   await as(lead);declined=await propose([doors(4),extra()],2);
   await as(owner);await rpc('crew_resolve_proposal',declined,false);await rpc('crew_resolve_proposal',declined,false);
   assert.equal((await saved()).version,2);assert.equal((await saved()).items[0].quantity,5);
   await as(lead);assert.ok((await notice()).notifications.some(n=>n.kind==='proposal_rejected'&&n.payload.proposal_id===declined));
  });
  await t.test('18. Client cannot reprice an agreed company report through direct edit',async()=>{
   await as(owner);assert.equal(await rpc('crew_update_report',report,2,JSON.stringify([doors(5,90000000),extra()]),'',today),2);
   assert.equal((await accrual(owner)).amount_kopecks,100000);
   await assert.rejects(rpc('crew_update_report',report,1,JSON.stringify([doors(5),extra()]),'',today),stale);
  });
  await t.test('19. Only leader can propose unknown company rate; rate remains excluded until owner accepts',async()=>{
   await as(partner);await assert.rejects(rpc('v3_propose_rate',report,'Нестандартная работа','шт',4000,'',randomUUID()),denied);
   await as(lead);let key=randomUUID();rateProposal=await rpc('v3_propose_rate',report,'Нестандартная работа','шт',4000,'Согласуем',key);
   assert.equal(await rpc('v3_propose_rate',report,'Нестандартная работа','шт',4000,'Согласуем',key),rateProposal);
   await assert.rejects(rpc('v3_propose_rate',report,'Монтаж дверей','шт',1,'',randomUUID()),bad);
   assert.equal((await accrual(owner)).unknown_count,1);
   assert.equal((await finance()).rate_proposals.find(x=>x.id===rateProposal).status,'pending');
   await as(partner);await assert.rejects(rpc('v3_resolve_rate',rateProposal,true),denied);
   await as(lead);await assert.rejects(rpc('v3_resolve_rate',rateProposal,true),denied);
  });
  await t.test('20. Owner accepts price proposal; audited exact allocation increases and history is preserved',async()=>{
   await as(owner);assert.ok((await notice()).notifications.some(n=>n.kind==='rate_proposal_created'&&n.payload.proposal_id===rateProposal));
   await rpc('v3_resolve_rate',rateProposal,true);await rpc('v3_resolve_rate',rateProposal,true);
   const a=await accrual(owner);assert.equal(a.amount_kopecks,101000);assert.equal(a.unknown_count,0);
   assert.equal((await saved()).version,3);
   const h=(await finance()).accrual_history.filter(x=>x.report_id===report);assert.ok(h.some(x=>x.amount_kopecks===120000));
   assert.ok(h.some(x=>x.amount_kopecks===101000));assert.equal((await finance()).rate_proposals.find(x=>x.id===rateProposal).status,'accepted');
   await as(lead);assert.ok((await notice()).notifications.some(n=>n.kind==='rate_proposal_accepted'&&n.payload.proposal_id===rateProposal));
  });
  await t.test('21. New correction item stays unpriced even if now in catalog; owner can reject its proposed price',async()=>{
   await as(lead);await rpc('v3_catalog_upsert',crew,'Поздний вид','шт',5000,true);
   await as(owner);assert.equal(await rpc('crew_update_report',report,3,JSON.stringify([doors(5),extra(),extra('Поздний вид')]),'',today),4);
   assert.equal((await accrual(owner)).items.find(x=>x.kind==='Поздний вид').rate_kopecks,null);
   await as(lead);rateDeclined=await rpc('v3_propose_rate',report,'Поздний вид','шт',5000,'',randomUUID());
   await as(owner);await rpc('v3_resolve_rate',rateDeclined,false);assert.equal((await accrual(owner)).unknown_count,1);
   assert.equal((await finance()).rate_proposals.find(x=>x.id===rateDeclined).status,'rejected');
  });
  await t.test('22. Master cannot pay, leader cannot register payment to unrelated user or self',async()=>{
   await as(owner);await assert.rejects(payment(partner,10000),denied);
   await as(lead);await assert.rejects(payment(outsider,10000),denied);await assert.rejects(payment(lead,10000),denied);
  });
  await t.test('23. Invalid amount or impossible date cannot create payment',async()=>{
   await as(lead);await assert.rejects(payment(owner,0),bad);await assert.rejects(payment(owner,-1),bad);
   await assert.rejects(payment(owner,10000,'9999-01-01'),bad);
   assert.equal((await finance()).payments.length,0);
  });
  await t.test('24. Payment registration is idempotent, pending amount does not reduce balance',async()=>{
   await as(lead);const before=await m(owner);const key=randomUUID();paid=await payment(owner,30000,previous,key);
   assert.equal(await payment(owner,30000,previous,key),paid);
   await assert.rejects(payment(owner,30001,previous,key),bad);
   const after=await m(owner);assert.equal(after.balance_kopecks,before.balance_kopecks);
   assert.equal(after.earned_kopecks,before.earned_kopecks);assert.equal(after.pending_kopecks,30000);
   assert.equal((await finance()).payments.length,1);
  });
  await t.test('25. Payment notification and record private; other member cannot mark read or resolve',async()=>{
   await as(owner);const n=(await notice()).notifications.find(x=>x.kind==='payment_created'&&x.payload.payment_id===paid);
   assert.ok(n);await rpc('v3_mark_notification',n.id);assert.ok((await notice()).notifications.find(x=>x.id===n.id).read_at);
   await as(partner);assert.equal((await finance()).payments.length,0);assert.ok(!(await notice()).notifications.some(x=>x.payload.payment_id===paid));
   await assert.rejects(rpc('v3_resolve_payment',paid,true,''),denied);await assert.rejects(rpc('v3_mark_notification',n.id),denied);
   await as(lead);await assert.rejects(rpc('v3_resolve_payment',paid,true,''),denied);
  });
  await t.test('26. Owner confirmation deducts debt once, records history and alerts leader',async()=>{
   await as(owner);const before=await m(owner);
   await rpc('v3_resolve_payment',paid,true,'Получено');await rpc('v3_resolve_payment',paid,true,'Получено');
   const after=await m(owner);assert.equal(after.balance_kopecks,before.balance_kopecks-30000);assert.equal(after.earned_kopecks,before.earned_kopecks);
   assert.equal(after.paid_kopecks,30000);assert.equal(after.pending_kopecks,0);
   assert.deepEqual((await finance()).payments.find(x=>x.id===paid).history.map(x=>x.status),['pending','confirmed']);
   await assert.rejects(rpc('v3_resolve_payment',paid,false,'Отмена'),stale);
   await as(lead);assert.equal((await notice()).notifications.filter(x=>x.kind==='payment_confirmed'&&x.payload.payment_id===paid).length,1);
  });
  await t.test('27. Disputed payment remains separate, no debt deduction; eventual confirmation audited',async()=>{
   await as(lead);pending=await payment(owner,10000);disputed=await payment(owner,5000);
   await as(owner);const before=await m(owner);await rpc('v3_resolve_payment',disputed,false,'Не получил');await rpc('v3_resolve_payment',disputed,false,'Повтор');
   let a=await m(owner);assert.equal(a.balance_kopecks,before.balance_kopecks);assert.equal(a.pending_kopecks,10000);assert.equal(a.disputed_kopecks,5000);
   assert.deepEqual((await finance()).payments.find(x=>x.id===disputed).history.map(x=>x.status),['pending','disputed']);
   await as(lead);assert.ok((await notice()).notifications.some(x=>x.kind==='payment_disputed'&&x.payload.payment_id===disputed));
   await as(owner);await rpc('v3_resolve_payment',disputed,true,'Теперь получено');
   a=await m(owner);assert.equal(a.balance_kopecks,before.balance_kopecks-5000);assert.equal(a.disputed_kopecks,0);
   assert.deepEqual((await finance()).payments.find(x=>x.id===disputed).history.map(x=>x.status),['pending','disputed','confirmed']);
  });
  await t.test('28. Prior-month payment/earnings retained; advance can produce negative debt/credit',async()=>{
   await as(lead);const before=await m(owner);
   assert.equal((await finance()).payments.find(x=>x.id===paid).paid_on,previous);
   advance=await payment(owner,before.balance_kopecks+10000,today);
   await as(owner);await rpc('v3_resolve_payment',advance,true,'Аванс');
   assert.equal((await m(owner)).balance_kopecks,-10000);
   await as(lead);assert.ok((await finance()).totals.overpaid_kopecks>=10000);
  });
  await t.test('29. Plan excess counts physical work once, allows overrun, emits exact notification',async()=>{
   await as(lead);await rpc('crew_set_plan',obj,'Монтаж дверей',7,'шт.');
   // 2 legacy + 5 on shared report + 1 separately = 8, not 23.
   const n=(await planNotices()).find(x=>x.payload.object_id===obj);
   assert.ok(n);assert.equal(n.payload.actual,8);assert.equal(n.payload.planned,7);assert.equal(n.payload.excess,1);
   await as(owner);await save([doors(1)],[]);
   await as(lead);assert.ok((await planNotices()).some(x=>x.payload.object_id===obj&&x.payload.actual===9&&x.payload.excess===2));
  });
  await t.test('30. Merge objects moves company reports/financial data without re-pricing or duplicate counts',async()=>{
   await as(owner);const sourceReport=await save([doors(2)],[],randomUUID(),today,otherObj);
   const before=(await accrual(owner,sourceReport)).amount_kopecks;
   await as(lead);await rpc('crew_set_plan',otherObj,'Монтаж дверей',2,'шт.');
   await rpc('v3_merge_objects',otherObj,obj);
   const moved=await accrual(owner,sourceReport);assert.equal(moved.object_id,obj);assert.equal(moved.amount_kopecks,before);
   assert.equal((await state()).reports.filter(x=>x.id===sourceReport).length,1);
   assert.equal((await saved(sourceReport)).items[0].quantity,2);
  });
  await t.test('31. Recovery preserves amounts and stable rounding, transfers payouts and private notices; old UID denied',async()=>{
   await as(owner);const own=await m(owner);const ownOdd=await accrual(owner,oddReport);
   masterRecovery=await rpc('v3_issue_recovery',crew);
   await as(replacement);const r=await rpc('v3_recover',masterRecovery);assert.equal(r.status,'recovered');
   const now=await m(replacement);
   for(const key of ['earned_kopecks','accrued_kopecks','paid_kopecks','pending_kopecks','disputed_kopecks','balance_kopecks'])assert.equal(now[key],own[key]);
   assert.equal((await accrual(replacement,oddReport)).amount_kopecks,ownOdd.amount_kopecks);
   assert.ok((await finance()).payments.some(x=>x.id===paid&&x.user_id===replacement));
   assert.ok((await finance()).payments.find(x=>x.id===paid).history.some(h=>h.status==='confirmed'&&h.actor_id===owner));
   await as(owner);await assert.rejects(finance(),denied);await assert.rejects(rpc('v3_resolve_payment',pending,true,''),denied);
   await as(lead);assert.ok(!(await finance()).members.some(x=>x.user_id===owner));await assert.rejects(payment(owner,1),denied);
   await as(replacement);await rpc('v3_resolve_payment',pending,true,'На новом устройстве');assert.equal((await finance()).payments.find(x=>x.id===pending).status,'confirmed');
  });
  await t.test('32. Enabled company blocks both legacy write endpoints and direct private aliases, keeps personal usage',async()=>{
   await as(replacement);
   await assert.rejects(rpc('crew_save_report',crew,obj,today,JSON.stringify([doors()]),[],'',randomUUID()),denied);
   await assert.rejects(rpc('add_work_entry',obj,'Legacy bypass',1,'',today),denied);
   await assert.rejects(db.query('select sdel_private.add_work_entry_v2($1,$2,$3,$4,$5)',[obj,'Bypass',1,'',today]),denied);
   assert.ok(await rpc('add_work_entry',null,'Личная работа',1,'',today));
   assert.ok(await save([doors(1)],[]));
  });
  await t.test('33. Newly created V3 company enabled immediately; unflagged 2.0 company stays compatible',async()=>{
   await as(lead);const c=await rpc('v3_create_company','V3 сразу');
   assert.equal((await rpc('v3_company_state',c)).enabled,true);
   const o=await rpc('v3_create_object',c,'Новая компания');
   await assert.rejects(rpc('crew_save_report',c,o,today,JSON.stringify([doors()]),[],'',randomUUID()),denied);
   await assert.rejects(rpc('add_work_entry',o,'Старая запись',1,'',today),denied);
   await as(outsider);assert.equal((await rpc('v3_company_state',otherCrew)).enabled,false);
   await assert.rejects(rpc('v3_save_report',otherCrew,foreignObject,today,JSON.stringify([doors(1)]),[],'',randomUUID()),denied);
   assert.ok(await rpc('crew_save_report',otherCrew,foreignObject,today,JSON.stringify([doors(1,100)]),[],'',randomUUID()));
   assert.ok(await rpc('add_work_entry',foreignObject,'Legacy',1,'',today));
  });

 }finally{await db.close()}
});
