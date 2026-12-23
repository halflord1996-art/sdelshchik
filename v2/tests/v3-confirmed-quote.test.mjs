import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {captureQuote,quotedShare,priceConflict} from '../web/report-quote.js';
test('displayed quote is frozen; exact kopeck split and validated conflict',()=>{
 let rate=80000;const row={kind:'Дверь',unit:'шт',quantity:5};
 assert.equal(captureQuote(row,()=>rate),80000);rate=100000;
 assert.equal(captureQuote(row,()=>rate),80000);
 assert.equal(quotedShare([row],'a',[]).share,400000);
 row.kind='Ручка';assert.equal(captureQuote(row,()=>rate),100000);
 const xs=[{kind:'Дверь',unit:'шт',quantity:1,quoteRate:80000}];
 assert.deepEqual(['a','b','c'].map(a=>quotedShare(xs,a,['a','b','c']).share),[26667,26667,26666]);
 const old=[{kind:'Дверь',unit:'шт',quantity:5,expected_rate_kopecks:80000}],newRows=[{...old[0],rate_kopecks:100000}];
 assert.deepEqual(priceConflict({code:'P0001',message:'Company prices changed',details:JSON.stringify(newRows)},old),newRows);
 assert.equal(priceConflict({code:'P0001',message:'Company prices changed',details:'bad'},old),null);
});
test('QA2 checked quote rejects stale rates, retains ledger and returns exact replay',async t=>{
 const db=new PGlite();const dir=new URL('../supabase/migrations/',import.meta.url),files=(await readdir(dir)).filter(x=>x.endsWith('.sql')).sort();
 const ids=Array.from({length:6},randomUUID),[lead,a,b,c,d,outsider]=ids;
 const as=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id??'']);if(id)await db.exec('set role authenticated');};
 const rpc=async(name,...args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v;
 const item=(kind,quantity,price)=>({kind,unit:'шт',quantity,expected_rate_kopecks:price,rate_kopecks:1});
 try{
  await db.exec("create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;grant usage on schema auth to authenticated,anon;");
  for(const f of files.filter(x=>x<'202612230012'))await db.exec(await readFile(new URL(f,dir),'utf8'));
  for(const id of ids){await db.query('insert into auth.users values($1,$2,$3)',[id,[lead,outsider].includes(id)?id+'@example.invalid':null,[lead,outsider].includes(id)?new Date():null]);await db.query('insert into public.profiles values($1,$2)',[id,'QA '+id.slice(0,5)]);}
  await as(lead);const crew=await rpc('v3_create_company','QA quote'),obj=await rpc('v3_create_object',crew,'Объект');
  const tariff=async(kind,value,active=true)=>{await as(lead);await rpc('v3_catalog_upsert',crew,kind,'шт',value,active);};
  for(const id of [a,b,c,d]){await as(lead);const tok=await rpc('v3_issue_invite',crew,'QA');await as(id);await rpc('v3_claim_invite',tok);}
  const save=async(items,key=randomUUID(),people=[])=>{await as(a);return rpc('v3_save_report',crew,obj,'2026-12-23',JSON.stringify(items),people,'',key);};
  const state=async()=>{await as(lead);return rpc('v3_dashboard_state',crew);};
  const accrual=async r=>(await state()).finance.accruals.filter(x=>x.report_id===r);
  const count=async()=>(await state()).state.reports.length;
  await tariff('Дверь',100000);
  let baseline;
  await t.test('Before migration reproduces 4000 quoted vs 5000 accrued',async()=>{baseline=await save([item('Дверь',5,80000)]);assert.equal((await accrual(baseline))[0].amount_kopecks,500000);});
  await as(null);await db.exec(await readFile(new URL(files.find(x=>x.startsWith('202612230012')),dir),'utf8'));
  assert.equal((await accrual(baseline))[0].amount_kopecks,500000);
  const changed=async(items,key=randomUUID(),people=[])=>{
   const before=await count();
   await assert.rejects(save(items,key,people),e=>e.code==='P0001'&&e.message==='Company prices changed'&&Array.isArray(JSON.parse(e.detail)));
   assert.equal(await count(),before);
  };
  await t.test('800 to 1000: no silent accrual, same key accepted explicitly',async()=>{const key=randomUUID();await changed([item('Дверь',5,80000)],key);const r=await save([item('Дверь',5,100000)],key);assert.equal((await accrual(r))[0].amount_kopecks,500000);});
  await t.test('1000 to 800 and withdrawn tariff both reject',async()=>{await tariff('Дверь',80000);await changed([item('Дверь',5,100000)]);await tariff('Дверь',80000,false);await changed([item('Дверь',5,80000)]);const r=await save([item('Дверь',5,null)]);assert.equal((await accrual(r))[0].amount_kopecks,0);});
  await t.test('Multiple changed items, four participants and exact loss/retry after catalog change',async()=>{
   await tariff('Дверь',80000);await tariff('Ручка',15000);const key=randomUUID(),people=[b,c,d],old=[item('Дверь',6,100000),item('Ручка',6,10000)];
   await changed(old,key,people);const quoted=[item('Дверь',6,80000),item('Ручка',6,15000)],id=await save(quoted,key,people);
   const shares=await accrual(id);assert.equal(shares.length,4);assert.equal(shares.reduce((s,x)=>s+x.amount_kopecks,0),570000);
   await tariff('Дверь',100000);await tariff('Ручка',25000);const n=await count();assert.equal(await save(quoted,key,people),id);assert.equal(await count(),n);assert.deepEqual(await accrual(id),shares);
  });
  await t.test('Old cached client without quote cannot create new financial report',async()=>{const n=await count();await assert.rejects(save([{kind:'Дверь',unit:'шт',quantity:1}]),e=>e.code==='22023'&&e.message.includes('Confirm current'));assert.equal(await count(),n);});
  await t.test('Wrong company cannot read price conflict detail',async()=>{await as(outsider);await assert.rejects(rpc('v3_save_report',crew,obj,'2026-12-23',JSON.stringify([item('Дверь',2,1)]),[],'',randomUUID()),{code:'42501'});});
 }finally{await db.close();}
});
