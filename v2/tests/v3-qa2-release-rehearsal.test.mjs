import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {PGlite} from '@electric-sql/pglite';
// Synthetic clone of the working schema 001–008, NOT a copy of real users or production data.
test('QA2 isolated 008→012 rehearsal preserves original columns and permissions',async()=>{
 const db=new PGlite(),dir=new URL('../supabase/migrations/',import.meta.url);
 const files=(await readdir(dir)).filter(x=>x.endsWith('.sql')).sort();
 const [lead,master,out]=Array.from({length:3},randomUUID);
 const as=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id??'']);if(id)await db.exec('set role authenticated');};
 const rpc=async(name,...args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v;
 try{
  await db.exec("create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;grant usage on schema auth to authenticated,anon;");
  for(const f of files.filter(x=>x<'202612230009'))await db.exec(await readFile(new URL(f,dir),'utf8'));
  for(const id of [lead,master,out]){await db.query('insert into auth.users values($1,$2,$3)',[id,id===master?null:id+'@example.invalid',id===master?null:new Date()]);await db.query('insert into public.profiles values($1,$2)',[id,'QA '+id.slice(0,5)]);}
  await as(lead);const legacy=await rpc('create_crew','QA prior unactivated'),crew=await rpc('v3_create_company','QA active 3.0'),obj=await rpc('v3_create_object',crew,'QA object');
  await rpc('v3_catalog_upsert',crew,'Дверь','шт',80000,true);
  const token=await rpc('v3_issue_invite',crew,'Мастер QA');await as(master);await rpc('v3_claim_invite',token);
  const key=randomUUID(),items=[{kind:'Дверь',unit:'шт',quantity:5}];
  const report=await rpc('v3_save_report',crew,obj,'2026-12-20',JSON.stringify(items),[],'',key);
  await as(lead);const payment=await rpc('v3_register_payment',crew,master,100000,'2026-12-21','Перевод','',randomUUID());
  await as(master);await rpc('v3_resolve_payment',payment,true,'');await as(null);
  const columns=(await db.query("select table_schema,table_name,column_name from information_schema.columns where table_schema in ('public','sdel_private','auth') order by table_schema,table_name,ordinal_position")).rows;
  const tableKeys=[...new Set(columns.map(c=>c.table_schema+'.'+c.table_name))];
  const snapshot=async()=>{
   const out={};
   for(const key of tableKeys){const names=columns.filter(c=>c.table_schema+'.'+c.table_name===key).map(c=>'"'+c.column_name+'"').join(',');
    out[key]=(await db.query("select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) rows from (select "+names+" from "+key+") t")).rows[0].rows;}
   return out;
  };
  const before=await snapshot();
  const prepared=execFileSync(process.execPath,[fileURLToPath(new URL('../ops/prepare-qa2-release.mjs',import.meta.url))],{encoding:'utf8'});
  await db.exec(prepared);assert.deepEqual(await snapshot(),before,'guarded release script');
  await as(lead);const s=await rpc('v3_dashboard_state',crew);assert.equal(s.state.reports[0].id,report);assert.equal(s.finance.members.find(x=>x.user_id===master).balance_kopecks,300000);assert.equal((await rpc('v3_company_state',legacy)).enabled,false);
  await as(master);assert.equal(await rpc('v3_save_report',crew,obj,'2026-12-20',JSON.stringify(items),[],'',key),report);
  await as(out);await assert.rejects(rpc('v3_dashboard_state',crew),{code:'42501'});
  await as(null);assert.deepEqual(await snapshot(),before);
 }finally{await db.close();}
});
