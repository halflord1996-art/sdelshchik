import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {professionCatalog,regionalStarterExamples,newPersonalRates,personalTemplates,starterExamplesForTitle,crewDirections} from '../web/profession-catalog.js';
import {kindKey} from '../web/directions.js';
import {estimateEarnings,quantityMilli,personalEstimatePrices,companyEstimatePrices} from '../web/earnings-estimate.js';
import {quotedShare} from '../web/report-quote.js';
test('21 professions, new keys unique, previous personal labels/units/patterns exactly preserved',()=>{
 const d=Object.values(professionCatalog),keys=Object.entries(crewDirections()).flatMap(([id,x])=>x.kinds.map(k=>kindKey(id,k)));
 assert.equal(d.length,21);assert.equal(new Set(keys).size,keys.length);
 const legacy=Object.fromEntries(Object.entries(professionCatalog).filter(([id])=>id!=='stretch-ceiling').map(([id,x])=>[id,x.personalWorks.filter(w=>!w.addedIn32)]));
 assert.equal(Object.values(legacy).flat().length,125);
 assert.equal(createHash('sha256').update(JSON.stringify(legacy)).digest('hex'),'f0773fd5c08e3cb70456ed83600178248f0d87df1d060fa9d88bcc8b49f0c9bc');
 for(const x of d){assert.equal(new Set(x.personalWorks.map(w=>w.name.toLowerCase().replaceAll('ё','е')+'|'+w.unit)).size,x.personalWorks.length);assert.ok(x.personalWorks.every(w=>w.name.length<=100&&w.unit.length<=20));}
 assert.ok(newPersonalRates('stretch-ceiling').some(r=>r[4]===true));assert.ok(newPersonalRates('stretch-ceiling').some(r=>r[4]===false));
});
test('regional samples are explicit and match work/unit; no default prices or cross-regional median',()=>{
 assert.deepEqual(regionalStarterExamples.map(x=>[x.region,x.rate]),[['Сочи',450],['Краснодар',850]]);
 for(const e of regionalStarterExamples)assert.ok(professionCatalog[e.profession].personalWorks.some(w=>w.name===e.name&&w.unit===e.unit));
 assert.equal(starterExamplesForTitle('Монтаж дверей').length,0);
 assert.equal(starterExamplesForTitle('Малярные работы').length,1);
 assert.ok(!regionalStarterExamples.some(x=>x.region==='Калининград'||x.id==='kaliningrad-plaster'));
 assert.ok(Object.keys(professionCatalog).flatMap(newPersonalRates).every(r=>r[1]===null));
});
const html=readFileSync(new URL('../web/index.html',import.meta.url),'utf8');
const script=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
function journal(seed,mode='test'){
 const key=mode==='test'?'sdelshchik-test-v31-personal':'sdelshchik-preview-v2';
 const stored=new Map(seed?[[key,JSON.stringify(seed)]]:[]),elements=new Map();
 const element=()=>({value:'',dataset:{},hidden:false,textContent:'',innerHTML:'',focus(){},scrollIntoView(){},setAttribute(){},addEventListener(){},replaceChildren(){},append(){},cloneNode(){return element()},querySelectorAll:()=>[],classList:{toggle(){}}});
 const ctx=vm.createContext({document:{getElementById(id){if(!elements.has(id))elements.set(id,element());return elements.get(id)},querySelector:element,querySelectorAll:()=>[],createElement:element},window:{scrollTo(){}},location:{pathname:mode==='test'?'/test-v31/':'/preview/'},structuredClone,alert(){},confirm:()=>true,localStorage:{getItem:k=>stored.get(k)??null,setItem:(k,v)=>stored.set(k,v),get length(){return stored.size},key:i=>[...stored.keys()][i]}});
 vm.runInContext(script,ctx);return {run:v=>vm.runInContext(v,ctx),saved:()=>JSON.parse(stored.get(key))};
}
test('regional starter applied only to chosen exact work after explicit fresh opt-in; other rates blank',()=>{
 const f=journal();f.run("$('firstName').value='QA';openJob('Малярные работы','sochi-machine-plaster')");
 const rows=f.saved().jobs['Малярные работы'];assert.deepEqual(rows.slice(0,1).map(r=>[r[0],r[1],r[3],r[4]]),[['Машинная штукатурка на станции',450,'м²',true]]);
 assert.ok(rows.slice(1).every(r=>r[1]===null));
 const unknown=journal();unknown.run("$('firstName').value='QA';openJob('Малярные работы')");assert.ok(unknown.saved().jobs['Малярные работы'].every(r=>r[1]===null));
 const wrong=journal();wrong.run("$('firstName').value='QA';openJob('Окна','kaliningrad-plaster')");assert.ok(Object.values(wrong.saved().jobs).flat().every(r=>r[1]===null));
 const rejected=journal();rejected.run("$('firstName').value='QA';openJob('Малярные работы','kaliningrad-plaster')");assert.ok(rejected.saved().jobs['Малярные работы'].every(r=>r[1]===null));
});
test('existing profile: 800, zero, null, history, payout unchanged; no application of selected starter ID even if manually invoked',()=>{
 const rows=[['Машинная штукатурка на станции',800,'машинная','м²',false],['Старая нулевая',0,'ноль','шт.',true],['Покраска стен',null,'покраска','м²',true]];
 const doorRates=[['Обычная дверь',800,'двер','шт.',true]];
 const records=[{id:1,date:'2026-12-01',job:'Малярные работы',rows:[{n:'Машинная штукатурка на станции',p:200,q:4,c:1,u:'м²'}]}],payments=[{id:2,date:'2026-12-01',amount:500}];
 const f=journal({name:'QA',rates:doorRates,jobs:{'Монтаж дверей':doorRates,'Малярные работы':rows},activeJob:'Малярные работы',records,payments,catalogVersion:4});
 f.run("openJob('Малярные работы','sochi-machine-plaster')");
 assert.deepEqual(f.saved().jobs['Малярные работы'],rows);assert.deepEqual(f.saved().rates,doorRates);assert.deepEqual(f.saved().records,records);assert.deepEqual(f.saved().payments,payments);
 f.run("openJob('Электромонтаж','kaliningrad-plaster')");
 assert.ok(f.saved().jobs['Электромонтаж'].every(r=>r[1]===null));
});
test('old production catalog migration adds only OLD placeholders, never 3.2 works or regional rates',()=>{
 const doorRates=[['Обычная дверь',800,'двер','шт.',false]];
 const rows=[['Покраска стен',null,'покраска','м²',false]];
 const f=journal({name:'QA',rates:doorRates,jobs:{'Монтаж дверей':doorRates,'Малярные работы':rows},activeJob:'Малярные работы',records:[],payments:[],catalogVersion:3},'production');
 f.run('persist()');const saved=f.saved();
 assert.equal(saved.jobs['Малярные работы'].length,12);assert.ok(saved.jobs['Малярные работы'].every(r=>r[1]===null));assert.equal(saved.catalogVersion,4);assert.equal(saved.rates[0][1],800);
});
test('estimate pure calculation: exact total and shares 1-4, per-row cent rounding',()=>{
 const rows=[{rate:80000,quantity:'6'},{rate:10000,quantity:'6'},{rate:15000,quantity:'6'},{rate:20000,quantity:'6'}];
 const snapshot=structuredClone(rows);
 for(let n=1;n<=4;n++){
   const r=estimateEarnings(rows,n);assert.equal(r.total,750000);assert.equal(r.shares.reduce((a,b)=>a+b,0),750000);assert.equal(r.shares.length,n);
 }
 assert.deepEqual(estimateEarnings([{rate:80000,quantity:'1'}],3).shares,[26667,26667,26666]);
 assert.equal(estimateEarnings([{rate:10050,quantity:'1,25'}],1).total,12563);
 assert.equal(estimateEarnings([{rate:500,quantity:'0,001'}],1).total,1);
 assert.deepEqual(rows,snapshot);
});
test('estimate unknown distinct from zero and out-of-range, invalid quantity fails closed',()=>{
 const r=estimateEarnings([{rate:null,quantity:'1'},{rate:0,quantity:'2'},{rate:NaN,quantity:'1'}],2);
 assert.deepEqual(r,{total:0,shares:[0,0],unknown:1,invalid:1,complete:false});
 for(const q of ['','0','-1','1e3','NaN','Infinity','0.0001','100000.001','1,2.3'])assert.throws(()=>quantityMilli(q));
 assert.equal(quantityMilli('100000'),100000000);assert.equal(quantityMilli('0,001'),1);
 assert.throws(()=>estimateEarnings([],5));assert.throws(()=>estimateEarnings(Array.from({length:51},()=>({rate:1,quantity:'1'})),1));
});
test('deterministic 500 samples agree with existing quotedShare for 1-4 participant slots',()=>{
 let seed=2947;const next=n=>(seed=(seed*1664525+1013904223)>>>0)%n;
 for(let i=0;i<500;i++){
   const rows=Array.from({length:1+next(10)},()=>({rate:next(1000000),quantity:(1+next(100000))/1000+''}));
   const people=Array.from({length:1+next(4)},(_,i)=>String(i+1));
   const estimate=estimateEarnings(rows,people.length);
   const quote=rows.map(({rate,quantity})=>({quoteRate:rate,quantity:Number(quantity)}));
   for(const [i,actor] of people.entries())assert.deepEqual(quotedShare(quote,actor,people.filter(x=>x!==actor)),{total:estimate.total,share:estimate.shares[i]});
 }
});
test('snapshot only active prices, duplicate names remain separate, decimal rate and explicit 0 correct',()=>{
 const jobs={A:[['Same',800.25,'x','m'],['Unknown',null,'x','m']],B:[['Same',0,'x','шт.'],['Fractions',1.001,'x','m']]};
 const copy=structuredClone(jobs);const x=personalEstimatePrices(jobs);
 assert.deepEqual(x.map(r=>[r.name,r.category,r.rate]),[['Same','A',80025],['Unknown','A',null],['Same','B',0],['Fractions','B',NaN]]);
 x[0].rate=1;assert.deepEqual(jobs,copy);
 const y=companyEstimatePrices([{kind:'a',unit:'шт.',rate_kopecks:'80000',active:true},{kind:'b',unit:'м',rate_kopecks:null},{kind:'c',unit:'шт.',rate_kopecks:5,active:false}]);
 assert.deepEqual(y.map(r=>r.rate),[80000,null]);
});
