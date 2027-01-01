import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {professionCatalog,newPersonalRates,personalTemplates,crewDirections} from '../web/profession-catalog.js';

const legacyIds=['doors','electric','painting','tile','plumbing','drywall','masonry','demolition','roof','welding','furniture','windows','ventilation','concrete','facade','loading','auto','earth','cleaning','floor'];
const html=readFileSync(new URL('../web/index.html',import.meta.url),'utf8');
const script=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
const key='sdelshchik-test-v31-personal';
function fixture(seed){
 const stored=new Map(seed?[[key,JSON.stringify(seed)]]:[]),elements=new Map();
 const element=()=>({value:'',dataset:{},hidden:false,textContent:'',innerHTML:'',focus(){},scrollIntoView(){},setAttribute(){},addEventListener(){},replaceChildren(){},append(){},cloneNode(){return element()},querySelectorAll:()=>[],classList:{toggle(){}}});
 const ctx=vm.createContext({document:{getElementById(id){if(!elements.has(id))elements.set(id,element());return elements.get(id)},querySelector:element,querySelectorAll:()=>[],createElement:element},window:{scrollTo(){}},location:{pathname:'/test-v31/'},structuredClone,alert(){},confirm:()=>true,localStorage:{getItem:k=>stored.get(k)??null,setItem:(k,v)=>stored.set(k,v),get length(){return stored.size},key:i=>[...stored.keys()][i]}});
 vm.runInContext(script,ctx);
 return {run:source=>vm.runInContext(source,ctx),saved:()=>JSON.parse(stored.get(key))};
}

test('all 20 legacy professions and exact crew labels remain stable',()=>{
 const crew=crewDirections();
 assert.ok(legacyIds.every(x=>Object.hasOwn(professionCatalog,x)));
 // The old names are sold/accounted work identifiers. Changing any of them needs a deliberate migration.
 const counts=[11,14,13,11,13,6,5,4,5,4,5,5,4,4,4,3,4,3,3,5];
 const legacy=Object.fromEntries(legacyIds.map((id,i)=>[id,{...crew[id],kinds:crew[id].kinds.slice(0,counts[i])}]));
 assert.equal(createHash('sha256').update(JSON.stringify(legacy)).digest('hex'),'9a33d72df34caa0b85eead283b393bc4e2f3a4b74d868f09071e0b22b7792ca4');
 for(const id of ['doors','electric','plumbing','painting','tile']) assert.ok(professionCatalog[id].personalWorks.length>5);
});
test('new personal templates are independent editable copies, never prefilled prices',()=>{
 for(const id of legacyIds){
  const a=newPersonalRates(id),b=newPersonalRates(id);assert.ok(a.length);
  assert.ok(a.every(r=>r[1]===null&&typeof r[3]==='string'&&r[3].length>0));
  a[0][0]='Личная работа';a[0][1]=12345;
  assert.notDeepEqual(a,b);assert.equal(newPersonalRates(id)[0][1],null);
 }
 assert.deepEqual(newPersonalRates('constructor'),[]);
 assert.equal(personalTemplates()['Электромонтаж'][0][0],'Розетка');
});
test('generated inline catalog is exactly synchronized with the shared source',()=>{
 execFileSync(process.execPath,[new URL('../scripts/update-profession-catalog.mjs',import.meta.url).pathname,'--check']);
});
test('fresh personal door and electric profession both start with unknown price',()=>{
 const f=fixture();f.run("$('firstName').value='QA';openJob('Монтаж дверей')");
 assert.ok(f.saved().rates.every(r=>r[1]===null));
 f.run("jobRates()[0][1]=876;persist();openJob('Электромонтаж')");
 assert.ok(f.saved().jobs['Электромонтаж'].every(r=>r[1]===null));
 assert.equal(f.saved().rates[0][1],876);
});
test('existing saved price, favorite, custom and old work rows survive; restore missing template is explicit',()=>{
 const doorRates=[['Обычная дверь',1025,'двер','шт.',false],['Моя особая работа',30,'работа','м²',true]];
 const electricRates=[['Розетка',333,'розетка','шт.',false]];
 const record={id:1,date:'2026-12-01',job:'Монтаж дверей',rows:[{n:'Обычная дверь',p:800,q:4,c:1,u:'шт.'}]};
 const f=fixture({name:'QA',rates:doorRates,jobs:{'Монтаж дверей':doorRates,'Электромонтаж':electricRates},activeJob:'Электромонтаж',records:[record],payments:[],catalogVersion:3});
 f.run('persist()');let saved=f.saved();
 assert.deepEqual(saved.rates,doorRates);assert.deepEqual(saved.jobs['Электромонтаж'],electricRates);assert.deepEqual(saved.records,[record]);
 f.run("tab('rates');$('templateRateSelect').value='0';addTemplateRate()");
 saved=f.saved();assert.deepEqual(saved.jobs['Электромонтаж'],[...electricRates,['Выключатель',null,'выключатель','шт.',true]]);
 assert.deepEqual(saved.rates,doorRates);assert.deepEqual(saved.records,[record]);
});
