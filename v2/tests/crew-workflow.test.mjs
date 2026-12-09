import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

test('crew migration, real persisted records, role boundaries and individual approval lifecycle',async t=>{
 const db=new PGlite();
 const [lead,owner,partner,third,fourth,outsider]=Array.from({length:6},randomUUID);
 const rpc=async(name,...args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v;
 const as=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id??'']);await db.exec(id?'set role authenticated':'set role anon');};
 const denied={code:'42501'}, bad={code:'22023'}, stale={code:'40001'};
 const day='2026-12-09';
 const doors=(quantity=6,rate_kopecks=80000)=>({kind:'Монтаж дверей',quantity,unit:'шт',rate_kopecks});
 const extra={kind:'Неизвестная работа',quantity:1,unit:'шт',rate_kopecks:null};
 let crew,obj,objectElse,report,pAccepted,pDeclined,competitionNotice;
 const state=()=>rpc('crew_app_state',crew);
 const saved=async()=> (await state()).reports.find(r=>r.id===report);
 const save=async(items,people=[],key=randomUUID())=>rpc('crew_save_report',crew,obj,day,JSON.stringify(items),people,'',key);
 const propose=async(items,key=randomUUID(),version=1)=>rpc('crew_propose_report',report,version,JSON.stringify(items),'Уточнение',key);
 try{
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated;`);
  for(const name of ['202612080001_stage1.sql','202612080002_device_invites.sql','202612090001_crew_workflow.sql']){
    await db.exec(await readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8'));
  }
  for(const [id,n] of [[lead,'Артём'],[owner,'Влад'],[partner,'Денис'],[third,'Тимур'],[fourth,'Дима'],[outsider,'Другой']]){
   const verified=id===lead||id===outsider;
   await db.query("insert into auth.users values($1,$2,case when $2::text is not null then now() else null end)",[id,verified?id+'@example.test':null]);
   await db.query('insert into public.profiles values($1,$2)',[id,n]);
  }
  await t.test('organizer creates only its own objects and invites four separate accounts',async()=>{
   await as(lead);crew=await rpc('create_crew','Тестовая бригада');obj=await rpc('create_work_object',crew,'Клевер');
   for(const [id,n] of [[owner,'Влад'],[partner,'Денис'],[third,'Тимур'],[fourth,'Дима']]){
    await as(lead);const invite=await rpc('rotate_crew_device_code',crew,'master');
    await as(id);assert.equal((await rpc('join_crew_device_code',invite,n)).status,'joined');
   }
   await as(outsider);objectElse=await rpc('create_work_object',await rpc('create_crew','Другая бригада'),'Не наш объект');
  });
  await t.test('visitor and unrelated authenticated account cannot read crew data by UUID',async()=>{
   await as(null);await assert.rejects(state(),denied);await as(outsider);await assert.rejects(state(),denied);
  });
  await t.test('master cannot issue invites, create objects or plan work',async()=>{
   await as(owner);
   await assert.rejects(rpc('rotate_crew_device_code',crew,'master'),denied);
   await assert.rejects(rpc('create_work_object',crew,'Запрещено'),denied);
   await assert.rejects(rpc('crew_set_plan',obj,'Монтаж дверей',100,'шт'),denied);
  });
  await t.test('save one report with multiple items, four named participants and unknown price',async()=>{
   await as(owner);
   const idempotency=randomUUID();
   report=await save([doors(),extra],[partner,third,fourth],idempotency);
   const retry=await save([doors(),extra],[partner,third,fourth],idempotency);
   assert.equal(retry,report);
   const r=await saved();assert.equal((await state()).reports.length,1);
   assert.equal(r.items.length,2);assert.equal(r.participants.length,4);
   assert.equal(r.my_amount_kopecks,120000);assert.equal(r.my_unknown_count,1);
   assert.equal(r.items[0].rate_kopecks,80000);assert.equal(r.history.length,1);
  });
  await t.test('invalid quantity, outsider participant and unrelated object do not persist',async()=>{
   await as(owner);
   await assert.rejects(save([doors(0)],[partner]),bad);
   await assert.rejects(save([doors(1.0011)],[partner]),bad);
   await assert.rejects(save([doors()],[outsider]),denied);
   await assert.rejects(rpc('crew_save_report',crew,objectElse,day,JSON.stringify([doors()]),[],'',randomUUID()),denied);
   assert.equal((await state()).reports.length,1);
  });
  await t.test('participant sees own share and one notification but never the rate or financial history',async()=>{
   await as(partner);const s=await state();const r=await saved();
   assert.equal(r.my_amount_kopecks,120000);assert.equal(r.history,null);
   assert.equal('rate_kopecks' in r.items[0],false);
   assert.equal(s.notifications[0].kind,'report_created');assert.equal(s.notifications.length,1);
   const {id}=s.notifications[0];await rpc('crew_mark_notification',id);assert.ok((await state()).notifications[0].read_at);
   await as(third);await assert.rejects(rpc('crew_mark_notification',id),denied);
  });
  await t.test('organizer sees physical counts once, no rates or private pay; cannot edit or directly read records',async()=>{
   await as(lead);const r=await saved();assert.equal(r.items[0].quantity,6);
   assert.equal(r.my_amount_kopecks,null);assert.equal(r.my_unknown_count,null);
   assert.equal('rate_kopecks' in r.items[0],false);
   await assert.rejects(rpc('crew_update_report',report,1,JSON.stringify([doors(5)]),'',day),denied);
   await assert.rejects(db.exec('select * from sdel_private.crew_reports'),denied);
   await assert.rejects(db.exec('delete from sdel_private.crew_report_history'),denied);
  });
  await t.test('four participants confirm individually; repeated tap does not emit another notice',async()=>{
   for (const id of [partner,third,fourth]){await as(id);await rpc('crew_review_report',report,1);}
   await rpc('crew_review_report',report,1);await as(owner);
   assert.equal((await saved()).participants.filter(p=>p.status==='confirmed').length,4);
   assert.equal((await state()).notifications.filter(n=>n.kind==='report_confirmed').length,3);
  });
  await t.test('confirmed participant proposes correction; approval conflict is isolated and rates are not writable',async()=>{
   await as(partner); const key=randomUUID();
   pAccepted=await propose([doors(5,1),extra],key);
   assert.equal(await propose([doors(5,777),extra],key),pAccepted);
   await assert.rejects(rpc('crew_resolve_proposal',pAccepted,true),denied);
   await as(third);competitionNotice=await propose([doors(4),extra]);
   await as(owner);assert.ok((await state()).notifications.some(n=>n.kind==='proposal_created'&&n.proposal_id===pAccepted));
   await rpc('crew_resolve_proposal',pAccepted,true);await rpc('crew_resolve_proposal',pAccepted,true);
   await assert.rejects(rpc('crew_resolve_proposal',competitionNotice,true),stale);
   const r=await saved();assert.equal(r.items[0].quantity,5);assert.equal(r.items[0].rate_kopecks,80000);
   assert.equal(r.my_amount_kopecks,100000);assert.equal(r.history.length,2);
   assert.equal(r.participants.find(p=>p.user_id===partner).status,'confirmed');
   assert.equal(r.participants.find(p=>p.user_id===third).status,'pending');
   assert.equal(r.participants.find(p=>p.user_id===fourth).status,'pending');
   await as(partner); assert.equal((await saved()).my_amount_kopecks,100000);
   assert.ok((await state()).notifications.some(n=>n.kind==='proposal_accepted'));
  });
  await t.test('rejection preserves work and remains visible to the proposer',async()=>{
   await as(partner);pDeclined=await propose([doors(4),extra],randomUUID(),2);
   await as(owner);await rpc('crew_resolve_proposal',pDeclined,false);await rpc('crew_resolve_proposal',pDeclined,false);
   const r=await saved();assert.equal(r.version,2);assert.equal(r.items[0].quantity,5);
   await as(partner);assert.ok((await state()).proposals.some(p=>p.id===pDeclined&&p.status==='rejected'));
   assert.ok((await state()).notifications.some(n=>n.kind==='proposal_rejected'));
  });
  await t.test('owner adds missing rate, changes date, and stale correction cannot overwrite history',async()=>{
   const revised=[doors(5),{...extra,rate_kopecks:80000}];
   await as(partner);await assert.rejects(rpc('crew_update_report',report,2,JSON.stringify(revised),'',day),denied);
   await as(owner);assert.equal(await rpc('crew_update_report',report,2,JSON.stringify(revised),'','2026-12-08'),3);
   await assert.rejects(rpc('crew_update_report',report,2,JSON.stringify(revised),'',day),stale);
   const r=await saved();assert.equal(r.my_amount_kopecks,120000);assert.equal(r.my_unknown_count,0);
   assert.equal(r.work_date,'2026-12-08');assert.equal(r.history[0].snapshot.items[1].rate_kopecks,null);
   assert.ok(r.participants.filter(p=>p.status==='pending').length===3);
  });
  await t.test('plan is optional, comments carry actor attribution, archival never erases work',async()=>{
   await as(lead);
   assert.deepEqual((await state()).plans,[]);
   await rpc('crew_set_plan',obj,'Монтаж дверей',100,'шт');
   await rpc('crew_add_comment',obj,'Какой этаж?');
   assert.equal((await state()).plans[0].quantity,100);
   await rpc('crew_set_plan',obj,'Монтаж дверей',null,'шт');
   assert.deepEqual((await state()).plans,[]);
   await rpc('set_object_archive',obj,true);
   assert.equal((await state()).reports.length,1);
   assert.equal((await state()).comments[0].author_id,lead);
   await as(owner);await assert.rejects(save([doors()]),denied);
   await as(lead);await rpc('set_object_archive',obj,false);
  });
  await t.test('one, two and three users get equal division separately from physical counts',async()=>{
   await as(owner);
   for(const people of [[],[partner],[partner,third]]){
    const id=await save([doors(3)],people);
    const r=(await state()).reports.find(row=>row.id===id);
    assert.equal(r.items[0].quantity,3);
    assert.equal(r.my_amount_kopecks,240000/(people.length+1));
   }
  });
  await t.test('legacy physical history stays visible without inventing earnings; a rounding remainder is conserved',async()=>{
   await as(owner);
   const historical=await rpc('add_work_entry',obj,'Старая работа',9,'',day);
   const legacy=(await state()).reports.find(r=>r.id===historical);
   assert.equal(legacy.legacy,true);assert.equal(legacy.items[0].quantity,9);
   assert.equal(legacy.my_amount_kopecks,null);
   const odd=await save([doors(1,100)],[partner,third]);
   const shares=[];
   for (const id of [owner,partner,third]){
    await as(id);shares.push((await state()).reports.find(r=>r.id===odd).my_amount_kopecks);
   }
   assert.deepEqual(shares.sort((a,b)=>a-b),[33,33,34]);
   await as(lead);assert.equal((await state()).reports.find(r=>r.id===historical).my_amount_kopecks,null);
  });
  await t.test('revoked user loses object and notification feed access',async()=>{
   await as(lead);await rpc('revoke_crew_member',crew,third);
   await as(third);await assert.rejects(state(),denied);
   await assert.rejects(rpc('crew_review_report',report,3),denied);
  });
 }finally{await db.close();}
});

