import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

test('V3 company, invitations, objects and device recovery (real Postgres semantics in PGlite)',async t=>{
 const db=new PGlite();
 const ids=Array.from({length:12},(_,i)=>'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0'));
 const [lead,master,otherLead,other,second,recovered,recoveredAgain,cancelled,expired,outsider,limitActor,spare]=ids;
 let crew,otherCrew,obj,obj2,obj3,otherObject,invite,catalogId,report,legacy,proposal,oldItems,oldHistory,oldDate;
 const as=async uid=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid??'']);await db.exec(uid?'set role authenticated':'set role anon')};
 const admin=async()=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub','',false)")};
 const rpc=async (name,...a)=>(await db.query('select public.'+name+'('+a.map((_,i)=>'$'+(i+1)).join(',')+') as v',a)).rows[0].v;
 const deny=async p=>assert.rejects(p,{code:'42501'});
 const raw=async(sql,args=[])=>{await admin();return (await db.query(sql,args)).rows};
 const state=async uid=>{await as(uid);return rpc('v3_company_state',crew)};
 const item=(quantity,rate_kopecks)=>JSON.stringify([{kind:'Монтаж дверей',unit:'шт',quantity,rate_kopecks}]);
 const key=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
 try{
  await db.exec(`create role anon;create role authenticated;create schema auth;
   create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
   create function auth.uid() returns uuid language sql stable as $$
   select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
   grant usage on schema auth to authenticated;`);
  for(const f of ['202612080001_stage1.sql','202612080002_device_invites.sql','202612090001_crew_workflow.sql','202612220001_v3_company.sql'])
   await db.exec(await readFile(new URL('../supabase/migrations/'+f,import.meta.url),'utf8'));
  for(const id of ids)await db.query('insert into auth.users values($1,$2,$3)',[id,[lead,otherLead].includes(id)?id+'@example.test':null,[lead,otherLead].includes(id)?new Date().toISOString():null]);
  await t.test('verified leader creates company; unaffiliated anon cannot',async()=>{
   await as(lead);crew=await rpc('create_crew','Hammer');
   await as(otherLead);otherCrew=await rpc('create_crew','Other company');
   await as(outsider);await deny(rpc('create_crew','Unauthorized'));
   await deny(rpc('v3_company_state',crew));
  });
  await t.test('leader personal invitation is random, stored as hash, prepared display name',async()=>{
   await as(lead);invite=await rpc('v3_issue_invite',crew,'Влад');assert.match(invite,/^[0-9a-f]{64}$/);
   const s=await rpc('v3_company_state',crew);assert.equal(s.invites.length,1);assert.equal(s.invites[0].name,'Влад');
   assert.equal('token_hash' in s.invites[0],false);assert.equal(JSON.stringify(s).includes(invite),false);
   await deny(db.query('select * from sdel_private.v3_personal_invites'));
   assert.equal((await raw('select token_hash=sha256(convert_to($1,\'UTF8\')) ok from sdel_private.v3_personal_invites',[invite]))[0].ok,true);
  });
  await t.test('anonymous master claims prepared link only once; exact retry idempotent',async()=>{
   await as(master);assert.deepEqual(await rpc('v3_claim_invite',invite),{status:'joined',crew_id:crew,name:'Влад'});
   assert.equal((await rpc('v3_claim_invite',invite)).status,'already_member');
   assert.equal((await db.query('select name from public.profiles where id=$1',[master])).rows[0].name,'Влад');
   assert.equal((await db.query('select role from public.crew_members where crew_id=$1 and user_id=$2',[crew,master])).rows[0].role,'master');
   await as(other);assert.equal((await rpc('v3_claim_invite',invite)).status,'invalid');
   await as(lead);await deny(rpc('v3_claim_invite',invite));
  });
  await t.test('master cannot issue/cancel invite or view invitation list, outsider cannot read company',async()=>{
   await as(master);await deny(rpc('v3_issue_invite',crew,'Forbidden'));
   const s=await rpc('v3_company_state',crew);assert.deepEqual(s.invites,[]);assert.deepEqual(s.object_audit,[]);
   await as(otherLead);await deny(rpc('v3_company_state',crew));await deny(rpc('v3_issue_invite',crew,'Forbidden'));
   await as(lead);const i=(await rpc('v3_company_state',crew)).invites[0].id;
   await as(master);await deny(rpc('v3_cancel_invite',i));
  });
  await t.test('invites cancelled or expired rejected',async()=>{
   await as(lead);const cancelledToken=await rpc('v3_issue_invite',crew,'Отменён');let s=await rpc('v3_company_state',crew);await rpc('v3_cancel_invite',s.invites.find(x=>x.name==='Отменён').id);
   const expiredToken=await rpc('v3_issue_invite',crew,'Просрочен');
   await raw("update sdel_private.v3_personal_invites set expires_at=now()-interval '1 second' where token_hash=sha256(convert_to($1,'UTF8'))",[expiredToken]);
   await as(cancelled);assert.equal((await rpc('v3_claim_invite',cancelledToken)).status,'invalid');
   await as(expired);assert.equal((await rpc('v3_claim_invite',expiredToken)).status,'invalid');
  });
  await t.test('fresh random invite links coexist; second master joins; invalid attempts rate limited',async()=>{
   await as(lead);const link1=await rpc('v3_issue_invite',crew,'Денис');const link2=await rpc('v3_issue_invite',crew,'Тимур');assert.notEqual(link1,link2);
   await as(second);assert.equal((await rpc('v3_claim_invite',link1)).status,'joined');
   await as(limitActor);for(let i=0;i<8;i++)assert.equal((await rpc('v3_claim_invite','a'.repeat(64))).status,'invalid');
   assert.equal((await rpc('v3_claim_invite',link2)).status,'limited');
  });
  await t.test('leader catalog write/read; master gets current work names, units and rates; unknown allowed',async()=>{
   await as(lead);catalogId=await rpc('v3_catalog_upsert',crew,'Монтаж дверей','шт',80000,true);
   await rpc('v3_catalog_upsert',crew,'Доп. работы','час',null,true);
   let s=await state(master);const row=s.catalog.find(x=>x.id===catalogId);assert.equal(row.rate_kopecks,80000);assert.equal(row.unit,'шт');assert.equal(s.catalog.find(x=>x.kind==='Доп. работы').rate_kopecks,null);
   await deny(rpc('v3_catalog_upsert',crew,'Монтаж дверей','шт',100,true));
   await deny(db.query('update sdel_private.v3_catalog set rate_kopecks=1'));
   await as(otherLead);await deny(rpc('v3_catalog_upsert',crew,'Монтаж дверей','шт',100,true));
  });
  await t.test('master creates a missing object; leader controls rename/archive/merge only',async()=>{
   await as(master);obj=await rpc('v3_create_object',crew,'Море');obj2=await rpc('v3_create_object',crew,'ЖК Море');obj3=await rpc('v3_create_object',crew,'ЖК Море - дубль');
   await deny(rpc('v3_rename_object',obj,'Forbidden'));await deny(rpc('set_object_archive',obj,true));await deny(rpc('v3_merge_objects',obj,obj2));
   await as(otherLead);otherObject=await rpc('v3_create_object',otherCrew,'Other object');await deny(rpc('v3_merge_objects',otherObject,obj));await deny(rpc('v3_create_object',crew,'No'));
  });
  await t.test('report, partner and legacy work kept intact; old agreed amount unaffected by catalog change',async()=>{
   await as(master);report=await rpc('crew_save_report',crew,obj,'2026-12-21',item(6,80000),`{${second}}`,'До переименования',key(1));
   legacy=await rpc('add_work_entry',obj,'Распаковка',3,'Старая запись','2026-12-20');
   await db.query("insert into public.personal_finance(owner_id,item_key,amount_kopecks) values($1,'private',4321)",[master]);
   await as(lead);assert.equal(await rpc('v3_catalog_upsert',crew,'Монтаж дверей','шт',90000,true),catalogId);
   await deny(rpc('crew_update_report',report,1,item(7,100),null,'2026-12-21'));
   const row=await raw('select items,work_date::text as day from sdel_private.crew_reports where id=$1',[report]);oldItems=row[0].items;oldDate=row[0].day;
   assert.equal(oldItems[0].rate_kopecks,80000);assert.equal(oldItems[0].quantity,6);
   oldHistory=(await raw('select snapshot,actor_id from sdel_private.crew_report_history where report_id=$1',[report]))[0];
  });
  await t.test('leader rename preserves report ID, physical quantity, price, date and audit',async()=>{
   await as(lead);await rpc('v3_rename_object',obj,'ЖК Море официально');const s=await rpc('v3_company_state',crew);
   assert.equal(s.object_audit.find(x=>x.action==='object_rename').previous.name,'Море');
   assert.equal(s.object_audit.find(x=>x.action==='object_rename').next.name,'ЖК Море официально');
   const rows=await raw('select id,items,work_date::text as day from sdel_private.crew_reports where id=$1',[report]);assert.deepEqual(rows[0],{id:report,items:oldItems,day:oldDate});
  });
  await t.test('merge sums plan, deduplicates physical volume, retains IDs, dates, prices and author history',async()=>{
   await as(lead);await rpc('crew_set_plan',obj,'Монтаж дверей',100,'шт');await rpc('crew_set_plan',obj2,'Монтаж дверей',20,'шт');
   await rpc('v3_merge_objects',obj,obj2);let s=await rpc('v3_company_state',crew);assert.deepEqual(s.merged_objects,[{id:obj,target_id:obj2}]);
   const cs=await rpc('crew_app_state',crew);assert.equal(cs.plans.find(x=>x.object_id===obj2).quantity,120);
   assert.equal(cs.reports.find(x=>x.id===report).object_id,obj2);assert.equal(cs.reports.find(x=>x.id===legacy).object_id,obj2);
   assert.equal(cs.reports.filter(x=>x.id===report).length,1);assert.equal(cs.reports.find(x=>x.id===report).participants.length,2);
   const row=(await raw('select object_id,items,work_date::text as day from sdel_private.crew_reports where id=$1',[report]))[0];
   assert.deepEqual(row,{object_id:obj2,items:oldItems,day:oldDate});
   assert.deepEqual((await raw('select snapshot,actor_id from sdel_private.crew_report_history where report_id=$1',[report]))[0],oldHistory);
   await as(lead);await rpc('v3_merge_objects',obj,obj2);assert.equal((await rpc('crew_app_state',crew)).plans.find(x=>x.object_id===obj2).quantity,120);
   await assert.rejects(rpc('set_object_archive',obj,false),{code:'22023'});
   await as(master);await deny(rpc('crew_save_report',crew,obj,'2026-12-22',item(1,80000),'{}','',key(2)));
  });
  await t.test('subsequent merge flattens aliases; source/target retain all history',async()=>{
   await as(lead);await rpc('v3_merge_objects',obj2,obj3);const s=await rpc('v3_company_state',crew);assert.equal(s.merged_objects.length,2);assert.ok(s.merged_objects.every(x=>x.target_id===obj3));
   assert.equal((await rpc('crew_app_state',crew)).reports.find(x=>x.id===report).object_id,obj3);
  });
  await t.test('recovery token rotation invalidates old secret; leader cannot mint master secret',async()=>{
   await as(lead);await deny(rpc('v3_issue_recovery',crew));
   await as(master);const old=await rpc('v3_issue_recovery',crew);const current=await rpc('v3_issue_recovery',crew);
   assert.notEqual(old,current);assert.match(current,/^[0-9a-f]{64}$/);assert.equal((await rpc('v3_company_state',crew)).has_recovery,true);
   await as(recovered);assert.equal((await rpc('v3_recover',old)).status,'invalid');
   // Existing member cannot adopt an identity.
   await as(second);assert.equal((await rpc('v3_recover',current)).status,'already_member');
  });
  await t.test('valid recovery transfers exclusive company access, reports, pending proposal and personal legacy ownership; private finance stays private',async()=>{
   await as(second);proposal=await rpc('crew_propose_report',report,1,JSON.stringify([{kind:'Монтаж дверей',unit:'шт',quantity:5}]),'Исправление',key(3));
   await as(master);const token=await rpc('v3_issue_recovery',crew);
   await as(recovered);assert.deepEqual(await rpc('v3_recover',token),{status:'recovered',crew_id:crew});
   assert.deepEqual(await rpc('v3_recover',token),{status:'recovered',crew_id:crew});
   const cs=await rpc('crew_app_state',crew),r=cs.reports.find(x=>x.id===report);assert.equal(r.owner_id,recovered);assert.equal(r.items[0].rate_kopecks,80000);
   assert.equal(r.participants.find(x=>x.user_id===recovered).status,'confirmed');assert.equal(cs.proposals.find(x=>x.id===proposal).status,'pending');assert.equal(cs.notifications.find(x=>x.proposal_id===proposal).kind,'proposal_created');
   assert.equal(cs.reports.find(x=>x.id===legacy).owner_id,recovered);
   assert.equal((await db.query('select count(*) n from public.personal_finance')).rows[0].n,0);
   assert.deepEqual((await raw('select snapshot,actor_id from sdel_private.crew_report_history where report_id=$1',[report]))[0],oldHistory);
   await as(master);await deny(rpc('crew_app_state',crew));await deny(rpc('v3_company_state',crew));await deny(rpc('v3_create_object',crew,'old'));
   assert.equal((await db.query('select count(*) n from public.work_entries where id=$1',[legacy])).rows[0].n,0);
   await as(outsider);assert.equal((await rpc('v3_recover',token)).status,'invalid');
  });
  await t.test('old device cannot reactivate via legacy or new invite; new device can accept pending correction',async()=>{
   await as(lead);const code=await rpc('rotate_crew_device_code',crew,'master');const link=await rpc('v3_issue_invite',crew,'Old identity');
   await as(master);await deny(rpc('join_crew_device_code',code,'Влад'));assert.equal((await rpc('v3_claim_invite',link)).status,'invalid');
   await as(recovered);await rpc('crew_resolve_proposal',proposal,true);const cs=await rpc('crew_app_state',crew);const r=cs.reports.find(x=>x.id===report);
   assert.equal(r.items[0].quantity,5);assert.equal(r.items[0].rate_kopecks,80000);assert.equal(r.version,2);
  });
  await t.test('recovery can be repeated on replacement device with rotated secret; audit old actor stays',async()=>{
   await as(recovered);const token=await rpc('v3_issue_recovery',crew);
   await as(recoveredAgain);assert.equal((await rpc('v3_recover',token)).status,'recovered');
   const cs=await rpc('crew_app_state',crew);assert.equal(cs.reports.find(x=>x.id===report).owner_id,recoveredAgain);
   assert.equal(cs.reports.find(x=>x.id===report).items[0].quantity,5);
   assert.equal((await raw('select count(*) n from sdel_private.v3_recovery_transfers where crew_id=$1',[crew]))[0].n,2);
   await as(recovered);await deny(rpc('crew_app_state',crew));
  });
  await t.test('private tables and helpers not callable by anonymous or authenticated outsider',async()=>{
   await as(null);await deny(rpc('v3_claim_invite','a'.repeat(64)));
   await as(outsider);await deny(db.query('select * from sdel_private.v3_recovery_keys'));await deny(db.query('select sdel_private.v3_secret_allowed($1)',[outsider]));
  });
 }finally{await db.close();}
});
