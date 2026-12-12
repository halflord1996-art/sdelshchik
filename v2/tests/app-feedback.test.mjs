import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const {PGlite}=require(process.env.FEEDBACK_PGLITE || '@electric-sql/pglite');

test('feedback persistence, private screenshots and exact moderator/bot privileges',async t=>{
 const db=new PGlite();
 const [author,other,admin,bot,storageQuota]=Array.from({length:5},randomUUID);
 const bad={code:'22023'}, denied={code:'42501'};
 const bucket='app-feedback-screenshots';
 const file=(actor,ext='png')=>actor+'/'+randomUUID()+'.'+ext;
 const as=async actor=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor??'']);await db.exec(actor?'set role authenticated':'set role anon');};
 const rpc=async(name,...args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v;
 const send=(category,message='Тест',version='2.0',shot=null)=>rpc('submit_app_feedback',category,message,version,shot);
 const list=(...args)=>rpc('list_app_feedback',...args);
 const change=(id,status)=>rpc('update_app_feedback_status',id,status);
 const allowedMetadata={size:420,mimetype:'image/png'};
 const upload=(path,owner,metadata=allowedMetadata,b=bucket)=>db.query('insert into storage.objects(bucket_id,name,owner_id,metadata) values($1,$2,$3,$4)',[b,path,owner,JSON.stringify(metadata)]);
 const visible=async()=> (await db.query('select name from storage.objects where bucket_id=$1 order by name',[bucket])).rows.map(r=>r.name);
 let bug,recommendation,shot,unattached;
 try{
  await db.exec(`create role anon; create role authenticated;
  create schema auth; create table auth.users(id uuid primary key,is_anonymous boolean not null default false);
  create function auth.uid() returns uuid language sql stable as $$
   select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema auth to authenticated,anon;
  create schema storage; grant usage on schema storage to authenticated,anon;
  create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
  create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets,
     name text,owner_id text,metadata jsonb,created_at timestamptz not null default now(),unique(bucket_id,name));
  grant select,insert,update,delete on storage.objects to authenticated,anon;
  alter table storage.objects enable row level security;
  -- Intentionally broad fictional neighboring app policies stress the scoped guards.
  create policy other_app_legacy_policies on storage.objects for all to authenticated,anon using(true) with check(true);
  insert into storage.buckets values('other-app','other-app',true,null,null);`);
  await db.exec(await readFile(new URL('../supabase/migrations/202612120001_app_feedback.sql',import.meta.url),'utf8'));
  for(const [id,anonymous] of [[author,true],[other,false],[admin,false],[bot,false],[storageQuota,true]]){
   await db.query('insert into auth.users values($1,$2)',[id,anonymous]);
  }
  await db.query('insert into sdel_feedback_private.admins values($1)',[admin]);
  await db.query('insert into sdel_feedback_private.bot_readers values($1)',[bot]);
  await t.test('bucket is private and fixed to PNG, JPEG, WebP at 5 MiB',async()=>{
   const r=(await db.query('select * from storage.buckets where id=$1',[bucket])).rows[0];
   assert.equal(r.public,false);assert.equal(Number(r.file_size_limit),5242880);
   assert.deepEqual(r.allowed_mime_types,['image/png','image/jpeg','image/webp']);
  });
  await t.test('authenticated anonymous session can submit; entirely logged-out client cannot',async()=>{
   await as(null);await assert.rejects(send('bug'),denied);
   await as(author);bug=await send('bug','  Видна ошибка  ');
   assert.match(bug,/^[0-9a-f-]{36}$/);
   assert.equal(await send('bug','Видна ошибка'),bug);
  });
  await t.test('invalid category, whitespace, oversized message and invalid version rejected',async()=>{
   await as(author);
   await assert.rejects(send('other'),bad);
   await assert.rejects(send('bug','  \n\t  '),bad);
   await assert.rejects(send('bug','Д'.repeat(2001)),bad);
   await assert.rejects(send('bug','ok','A'.repeat(65)),bad);
  });
  await t.test('valid owner-prefixed image attaches atomically; same request retries safely',async()=>{
   await as(author);shot=file(author);await upload(shot,author);
   recommendation=await send('improvement','Кнопка «Добавить»','2.1',shot);
   assert.equal(await send('improvement','Кнопка «Добавить»','2.1',shot),recommendation);
   await assert.rejects(send('review','Другое сообщение','2.1',shot),{code:'23505'});
  });
  await t.test('upload guard denies cross-account paths, wrong owner, logged-out and disallowed path',async()=>{
   await as(other);
   await assert.rejects(upload(file(author),other),denied);
   await assert.rejects(upload(file(other),author),denied);
   await assert.rejects(upload(file(other,'svg'),other),denied);
   await assert.rejects(send('review','Текст','1',shot),denied);
   await as(null);await assert.rejects(upload(file(other),other),denied);
  });
  await t.test('missing, empty, oversized and metadata/type-mismatched attachment are not linked',async()=>{
   await as(other);
   await assert.rejects(send('review','Текст','1',file(other)),bad);
   for(const metadata of [{size:0,mimetype:'image/png'},{size:5242881,mimetype:'image/png'},{size:100,mimetype:'text/html'}]){
    const p=file(other);await upload(p,other,metadata);
    await assert.rejects(send('review','Текст','1',p),bad);
   }
  });
  await t.test('clients including author cannot read, delete or overwrite screenshots',async()=>{
   await as(author);unattached=file(author);await upload(unattached,author);
   assert.deepEqual(await visible(),[]);
   assert.equal((await db.query('update storage.objects set metadata=null where name=$1',[shot])).affectedRows,0);
   assert.equal((await db.query('delete from storage.objects where name=$1',[shot])).affectedRows,0);
   await as(other);assert.deepEqual(await visible(),[]);
   await as(null);assert.deepEqual(await visible(),[]);
  });
  await t.test('normal account and anonymous submitter do not have moderation or table access',async()=>{
   for (const actor of [author,other]){
    await as(actor);
    assert.equal(await rpc('app_feedback_is_admin'),false);
    await assert.rejects(list(),denied);
    await assert.rejects(change(bug,'fixed'),denied);
    await assert.rejects(db.exec('select * from sdel_feedback_private.feedback'),denied);
    await assert.rejects(db.exec('insert into sdel_feedback_private.admins select auth.uid()'),denied);
   }
  });
  await t.test('moderator can only download linked images and set an approved status',async()=>{
   await as(admin);assert.equal(await rpc('app_feedback_is_admin'),true);
   assert.deepEqual(await visible(),[shot]);
   const rows=await list('new',2,0);
   assert.equal(rows.length,2);
   assert.equal(rows.find(r=>r.id===bug).message,'Видна ошибка');
   await assert.rejects(change(bug,'deleted'),bad);
   await change(bug,'fixed');
   await change(bug,'fixed');
   assert.equal((await list('fixed',1,0))[0].id,bug);
   assert.deepEqual(await list('fixed',1,1),[]);
   await assert.rejects(list(null,101,0),bad);
   await db.exec('reset role');
   assert.equal((await db.query('select * from sdel_feedback_private.status_history')).rows.length,1);
  });
  await t.test('dedicated bot sees only redacted metadata and message; no records/attachments to normal users',async()=>{
   await as(bot);
   const rows=await rpc('list_app_feedback_for_bot');
   assert.equal(rows.length,1);assert.equal(rows[0].id,recommendation);
   for(const key of ['user_id','screenshot_path']) assert.equal(key in rows[0],false);
   assert.deepEqual(await visible(),[]);await assert.rejects(change(recommendation,'fixed'),denied);
   await as(other);await assert.rejects(rpc('list_app_feedback_for_bot'),denied);
  });
  await t.test('submission and storage abuse budgets reject further writes; neighboring bucket unchanged',async()=>{
   await as(other);
   for(let i=0;i<5;i++) await send('review','Message '+i);
   await assert.rejects(send('review','Message 5'),{code:'PT429'});
   await as(storageQuota);
   for(let i=0;i<8;i++) await upload(file(storageQuota),storageQuota);
   await assert.rejects(upload(file(storageQuota),storageQuota),denied);
   await upload('neighboring.html',storageQuota,{size:100,mimetype:'text/html'},'other-app');
   assert.equal((await db.query("select count(*) n from storage.objects where bucket_id='other-app'")).rows[0].n,1);
  });
 }finally {await db.close();}
});

