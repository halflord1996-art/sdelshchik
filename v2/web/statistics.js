// Read-only statistics over the current journal and authorized company accruals.
// This module never writes work records or payments and stores no financial snapshots.
import {financePeriod} from './v3-leader.js';
import {quotedShare} from './report-quote.js';
import {publicKind} from './ledger.js';

const arr=x=>Array.isArray(x)?x:[];
const labelText=(x,fallback)=>typeof x==='string'&&x.trim()?x.trim():fallback;
const numeric=x=>typeof x==='number'&&Number.isFinite(x)?x:0;
const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const validGoal=x=>Number.isFinite(x)&&x>=0&&x<=1e9;
const safeKopecks=x=>x!==null&&x!==''&&Number.isSafeInteger(Number(x))&&Number(x)>=0?Number(x):null;
const workLabel=(name,unit)=>labelText(name,'Работа')+(typeof unit==='string'&&unit.trim()?' · '+unit.trim():'');

// The existing local journal's `sum` function is the sole source of personal totals,
// including equal split of work and treatment of unknown rates. Never use saved payouts here.
export function personalStatisticsRows(records,recordAmount){
 return arr(records).filter(r=>day(r?.date)).map(r=>({
  date:r.date,object:labelText(r.site,'Без объекта'),amount:numeric(recordAmount(arr(r.rows))),
  unknown:arr(r.rows).filter(i=>i?.p===null&&i.q>0).length,
  items:arr(r.rows).map(i=>({label:workLabel(i?.n,i?.u),amount:numeric(recordAmount([i]))})),
 }));
}

// The server defines a person's exact total share per report, not per line.
// For presentation only, distribute THAT share over the report's priced lines in
// proportion to their server-equivalent gross weights; largest-remainder cent
// allocation means the displayed line breakdown always sums to the server share.
// Never recalculate/pay a person's earned amount from catalog prices.
export function allocateReportItems(items,share){
 const value=safeKopecks(share);
 if(value===null)return [];
 const rows=arr(items).map((i,index)=>{
  const weight=safeKopecks(quotedShare([i],'statistic-only',[],'rate_kopecks').total)??0;
  return {label:workLabel(publicKind(i.kind),i.unit),weight:BigInt(weight),index,amount:0n,remainder:0n};
 });
 const sum=rows.reduce((s,i)=>s+i.weight,0n);
 if(sum===0n)return value===0?rows.map(i=>({label:i.label,amount:0})):[{label:'Без распределения по работам',amount:value}];
 let allocated=0n;
 for(const row of rows){const numerator=BigInt(value)*row.weight;row.amount=numerator/sum;row.remainder=numerator%sum;allocated+=row.amount;}
 let remainder=BigInt(value)-allocated;
 const order=rows.slice().sort((a,b)=>a.remainder===b.remainder?a.index-b.index:a.remainder>b.remainder?-1:1);
 for(const row of order){if(!remainder)break;row.amount++;remainder--;}
 return rows.map(i=>({label:i.label,amount:Number(i.amount)}));
}

export function companyStatisticsRows(finance,actor,objectName){
 if(typeof actor!=='string'||!actor)return [];
 const seen=new Set();
 return arr(finance?.accruals).filter(a=>a?.user_id===actor&&day(a.work_date)&&safeKopecks(a.amount_kopecks)!==null).filter(a=>{
  if(!a.report_id||seen.has(a.report_id))return false;seen.add(a.report_id);return true;
 }).map(a=>({
  date:a.work_date,object:labelText(objectName?.(a.object_id),labelText(a.object_name,'Без объекта')),
  amount:safeKopecks(a.amount_kopecks),unknown:safeKopecks(a.unknown_count)??0,
  items:allocateReportItems(a.items,a.amount_kopecks),
 }));
}
export function statistics(rows,{start='',end=''}={}){
 if(start&&!day(start)||end&&!day(end)||start&&end&&start>end)throw Error('Проверь даты периода.');
 const dates=new Map(),types=new Map(),objects=new Map();let total=0,unknown=0;
 const add=(m,key,value)=>m.set(key,(m.get(key)??0)+numeric(value));
 for(const row of arr(rows)){
  if(!day(row?.date)||start&&row.date<start||end&&row.date>end)continue;
  total+=numeric(row.amount);unknown+=numeric(row.unknown);
  add(dates,row.date,row.amount);add(objects,row.object,row.amount);
  for(const item of arr(row.items))add(types,item.label,item.amount);
 }
 const ranked=m=>[...m.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'ru'));
 return {total,unknown,days:dates.size,average:dates.size?total/dates.size:0,best:ranked(dates)[0]??null,
  daily:[...dates.entries()].sort((a,b)=>a[0].localeCompare(b[0])),byKind:ranked(types),byObject:ranked(objects)};
}

const h=(tag,attrs={},...children)=>{
 const el=document.createElement(tag);
 for(const [key,val] of Object.entries(attrs)){
  if(val==null)continue;
  if(key==='class')el.className=val;else if(key.startsWith('on'))el[key]=val;
  else if(key==='value')el.value=val;else el.setAttribute(key,val);
 }
 el.append(...children.flat().filter(x=>x!=null));return el;
};
const money=new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:0,maximumFractionDigits:2});
const format=(n,scale)=>Number.isFinite(n)?money.format(n/scale):'—';
const dateText=x=>x.split('-').reverse().join('.');
const percentFormat=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2});
export function goalProgress(monthly,goal){
 const amount=validGoal(goal)?goal:0,earned=Math.max(0,numeric(monthly));
 return {amount,percent:amount?earned/amount*100:0,remaining:Math.max(0,Math.round((amount-earned)*100)/100),value:Math.min(earned,amount)};
}
const localPeriod=period=>financePeriod(period);
export const newStatisticsFilter=()=>({period:'month',start:'',end:''});
export function mountStatistics({rows=[],scope,goal=0,setGoal,scale=1,filter=newStatisticsFilter(),back,unavailable=false}){
 const title=h('h2',{tabindex:'-1'},'Статистика');
 const root=h('section',{class:'sdel-statistics','data-testid':'statistics-view'},title,
  h('p',{class:'stat-muted'},scope==='company'?'Мой заработок в этой компании':'Личный заработок · только записи на этом устройстве'));
 if(back)root.append(h('button',{type:'button',onclick:back},'Назад'));
 if(unavailable){root.append(h('p',{},'Не удалось загрузить данные. Статистика недоступна.'));return root;}
 const periods=[['week','Неделя'],['month','Месяц'],['year','Год'],['custom','Период']];
 const start=h('input',{type:'date','aria-label':'Начало периода',value:filter.start??''}),end=h('input',{type:'date','aria-label':'Конец периода',value:filter.end??''});
 const buttons=h('div',{class:'stat-periods','aria-label':'Период статистики'});
 const dates=h('div',{class:'stat-period-dates'},h('label',{},'С даты',start),h('label',{},'По дату',end));
 const result=h('div',{'aria-live':'polite'}); let mode=filter.period??'month';
 const byList=(heading,items,kind)=>{
  const details=h('details',{class:'stat-breakdown',...(kind==='daily'?{open:''}:{})},h('summary',{},heading));
  if(!items.length){details.append(h('p',{class:'stat-muted'},'Нет данных за период.'));return details;}
  const maximum=items.reduce((max,[,v])=>Math.max(max,v),0);
  const list=h('ul',{class:'stat-list'});
  for(const [name,value] of items){
   const pct=maximum>0?Math.max(0,Math.min(100,value/maximum*100)):0;
   const line=h('li',{},h('div',{class:'stat-list-row'},h('span',{},kind==='daily'?dateText(name):name),h('strong',{},format(value,scale))));
   const bar=h('span',{class:'stat-bar','aria-hidden':'true'}),fill=h('span',{});fill.style.width=pct+'%';bar.append(fill);line.append(bar);list.append(line);
  }
  details.append(list);return details;
 };
 const draw=()=>{
  if(mode!=='custom'){const p=localPeriod(mode);start.value=p.start;end.value=p.end;}
  dates.hidden=mode!=='custom';filter.period=mode;filter.start=start.value;filter.end=end.value;
  [...buttons.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(periods[i][0]===mode)));
  result.replaceChildren();
  if(mode==='custom'&&(!start.value||!end.value)){result.append(h('p',{role:'status'},'Укажи обе даты.'));return;}
  let s;try{s=statistics(rows,{start:start.value,end:end.value});}catch(e){result.append(h('p',{role:'alert'},e.message));return;}
  const tile=(caption,value,testid)=>h('div',{class:'stat-tile','data-testid':testid},h('span',{},caption),h('strong',{},value));
  result.append(h('p',{class:'stat-muted'},dateText(start.value)+' — '+dateText(end.value)),
    h('div',{class:'stat-total'},h('span',{},'Заработано за период'),h('strong',{'data-testid':'stat-total'},format(s.total,scale))),
    h('div',{class:'stat-grid'},tile('Рабочих дней',String(s.days),'stat-days'),tile('В среднем за рабочий день',format(s.average,scale),'stat-average'),
     tile('Лучший день',s.best?dateText(s.best[0])+' · '+format(s.best[1],scale):'—','stat-best')),
    h('p',{class:'stat-muted'},'Выплаты и задолженность в статистике не учитываются.'+(scope==='company'?' В сумму входят работы, ожидающие подтверждения.':'')));
  if(s.unknown)result.append(h('p',{class:'stat-muted'},'Позиций без расценки: '+s.unknown+'. Они не входят в заработок.'));
  result.append(byList('Динамика заработка по дням',s.daily,'daily'),byList('Заработок по видам работ',s.byKind,'work'),byList('Заработок по объектам',s.byObject,'object'));
  if(scope==='company')result.append(h('p',{class:'stat-muted'},'Доля по видам работ распределена пропорционально сохранённым расценкам. Общая сумма точно соответствует серверному начислению.'));
 };
 for(const [id,title] of periods)buttons.append(h('button',{type:'button',onclick:()=>{mode=id;draw();}},title));
 start.onchange=end.onchange=draw;root.append(buttons,dates,result);
 const goalBox=h('div',{class:'stat-goal'});root.append(goalBox);
 const refreshGoal=()=>{
  goalBox.replaceChildren(h('h3',{},'Моя цель на месяц'));
  const monthly=statistics(rows,localPeriod('month')).total/scale;
  const {amount,percent,remaining,value}=goalProgress(monthly,goal);
  if(amount){goalBox.append(h('p',{'data-testid':'stat-goal-progress'},money.format(monthly)+' из '+money.format(amount)+' · '+percentFormat.format(percent)+'%'),h('progress',{value,max:amount,'aria-label':'Прогресс месячной цели'}),h('p',{'data-testid':'stat-goal-remaining'},'Осталось '+money.format(remaining)));}
  else goalBox.append(h('p',{class:'stat-muted'},'Цель пока не задана.'));
  if(setGoal){
   const input=h('input',{type:'number',inputmode:'decimal',min:'0',max:'1000000000',step:'0.01',value:amount||'',placeholder:'Например, 100000','aria-label':'Цель на месяц, ₽'});
   const status=h('p',{role:'status',class:'stat-muted'});
   goalBox.append(h('label',{},'Цель на месяц, ₽',input),h('button',{type:'button',onclick:async()=>{
    const next=input.value===''?0:Number(input.value);
    if(!validGoal(next)||!input.checkValidity()){status.textContent='Укажи корректную сумму.';return;}
    if(await setGoal(next)!==false){goal=next;refreshGoal();}else status.textContent='Не удалось сохранить цель.';
   }},'Сохранить цель'),status);
  }
 };
 draw();refreshGoal();return root;
}
