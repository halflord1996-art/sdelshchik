import {quotedShare} from './report-quote.js';
import {parseRate,priceText} from './ledger.js';

/** Snapshot in cents, never writable. No storage/RPC API is accepted. */
export function personalEstimatePrices(jobs){
  return Object.entries(jobs??{}).flatMap(([category,rows])=>Array.isArray(rows)?rows.map(r=>{
    const cents=r[1]===null?null:parseRate(r[1]);
    return {name:String(r[0]),unit:String(r[3]||'шт.'),category,rate:cents===null?null:cents};
  }):[]);
}
export function companyEstimatePrices(catalog){
  return (Array.isArray(catalog)?catalog:[]).filter(r=>r.active!==false).map(r=>({
    name:String(r.kind),unit:String(r.unit),category:String(r.category??''),
    rate:r.rate_kopecks===null?null:(typeof r.rate_kopecks==='number'||typeof r.rate_kopecks==='string'&&/^\d+$/.test(r.rate_kopecks)?Number(r.rate_kopecks):NaN)
  }));
}
export function quantityMilli(value){
  const s=String(value??'').trim().replace(',','.');
  if(!/^\d{1,6}(?:\.\d{1,3})?$/.test(s))throw Error('Количество: число от 0,001 до 100 000, не более трёх знаков после запятой.');
  const [whole,fraction='']=s.split('.');
  const milli=Number(whole)*1000+Number(fraction.padEnd(3,'0'));
  if(milli<1||milli>100_000_000)throw Error('Количество: от 0,001 до 100 000.');
  return milli;
}
function validRate(rate){return Number.isSafeInteger(rate)&&rate>=0&&rate<=1_000_000_000;}
/** Exact, per-position rounding as report-quote; synthetic participant IDs are
 * only slot labels, never actual people or account identifiers. */
export function estimateEarnings(rows,participants){
  if(!Number.isInteger(participants)||participants<1||participants>4)throw Error('Количество участников: от одного до четырёх.');
  if(!Array.isArray(rows)||rows.length>50)throw Error('Не более 50 позиций.');
  const included=[];let unknown=0,invalid=0,exact=0n;
  for(const row of rows){
    const q=quantityMilli(row.quantity);
    if(row.rate===null){unknown++;continue;}
    if(!validRate(row.rate)){invalid++;continue;}
    exact+=(BigInt(row.rate)*BigInt(q)+500n)/1000n;
    included.push({quoteRate:row.rate,quantity:q/1000});
  }
  if(exact>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Сумма слишком велика для точного расчёта.');
  const ids=Array.from({length:participants},(_,i)=>String(i+1));
  const shares=ids.map(actor=>quotedShare(included,actor,ids.filter(x=>x!==actor)).share);
  return {total:Number(exact),shares,unknown,invalid,complete:unknown===0&&invalid===0};
}
const el=(tag,attrs={},...children)=>{
  const node=document.createElement(tag);
  for(const [key,value] of Object.entries(attrs)){
    if(value===undefined||value===null)continue;
    if(key==='class')node.className=value;
    else if(key==='type')node.type=value;
    else node.setAttribute(key,String(value));
  }
  node.append(...children);return node;
};
const button=(name,fn,attrs={})=>{const b=el('button',{type:'button',...attrs},name);b.addEventListener('click',fn);return b;};
const money=rate=>rate===null?'Цена не задана':validRate(rate)?priceText(rate):'Цена вне диапазона точного расчёта';
/** In-memory, ephemeral dialog. The caller supplies only a read-only price
 * snapshot and a closure checking the current authorized context. Closing
 * destroys the DOM and the copied rates immediately, not after a delayed event.
 */
export function openEarningsEstimate(snapshot,{authorized=()=>false,stale=()=>false,source='Действующий прайс'}={}){
  if(!authorized())return null;
  let prices=Array.isArray(snapshot)?snapshot.map(r=>Object.freeze({...r})):[];
  let rows=[],closed=false,timer;
  const previousFocus=document.activeElement;
  const dialog=el('dialog',{class:'sdel-estimate','aria-labelledby':'sdel-estimate-title','data-testid':'earnings-estimate'});
  const header=el('div',{class:'estimate-head'},el('h2',{id:'sdel-estimate-title'},'Прикинуть заработок'));
  const close=()=>{
    if(closed)return;closed=true;clearInterval(timer);
    window.removeEventListener('pagehide',close);
    window.removeEventListener('offline',check);
    window.removeEventListener('online',check);
    document.removeEventListener('visibilitychange',check);
    rows=[];prices=[];dialog.replaceChildren();
    if(dialog.open)dialog.close();dialog.remove();
    if(previousFocus?.isConnected&&authorized())previousFocus.focus({preventScroll:true});
  };
  header.append(button('Закрыть',close));
  const warning=el('p',{class:'estimate-note',role:'status'});
  const intro=el('p',{class:'estimate-note'},source+' на момент открытия. Это предварительная оценка, не начисление. Ничего не сохраняется.');
  const list=el('div',{class:'estimate-rows'});
  const persons=el('select',{'aria-label':'Количество участников'});
  for(let i=1;i<=4;i++)persons.append(el('option',{value:i},String(i)));
  const participantLabel=el('label',{class:'estimate-people'},'Количество участников',persons);
  const total=el('strong',{'data-testid':'estimate-total','aria-live':'polite'},'—');
  const result=el('div',{class:'estimate-total'},el('p',{},'Предварительный итог'),total);
  const status=el('p',{class:'estimate-note',role:'status','data-testid':'estimate-status'});
  const shares=el('ol',{class:'estimate-shares','data-testid':'estimate-shares'});
  const addButton=button('+ Работа',()=>addRow(true));
  const clear=button('Очистить',()=>{rows=[];list.replaceChildren();persons.value='1';if(prices.length)addRow();else draw();});
  function check(){
    if(closed)return false;
    if(!authorized()){close();return false;}
    warning.textContent=stale()?'Прайс мог измениться. Используется ранее загруженный прайс. Для свежей оценки открой калькулятор заново после обновления.':'';
    return true;
  }
  function draw(){
    if(!check())return;
    const entries=rows.filter(r=>r.select.value!=='').map(r=>({rate:prices[Number(r.select.value)].rate,quantity:r.qty.value}));
    shares.replaceChildren();total.textContent='—';status.textContent='';
    addButton.disabled=rows.length>=50||!prices.length;
    if(!entries.length){status.textContent=prices.length?'Выберите работу из прайса.':'В действующем прайсе пока нет работ. Добавьте их в обычном разделе «Прайс».';return;}
    try{
      const calc=estimateEarnings(entries,Number(persons.value));
      total.textContent=priceText(calc.total);
      status.textContent=calc.complete?'':('Неполная сумма. '+(calc.unknown?'Без расценки: '+calc.unknown+'. ':'')+(calc.invalid?'Недопустимая точность или диапазон цены: '+calc.invalid+'.':'' )+' Эти позиции исключены.');
      for(const [i,share] of calc.shares.entries())shares.append(el('li',{},'Мастер '+(i+1)+': '+priceText(share)));
    }catch(e){status.textContent=e.message;}
  }
  function addRow(focus=false){
    if(closed||rows.length>=50||!prices.length)return;
    const picker=el('select',{'aria-label':'Работа из прайса'},el('option',{value:''},'Выберите работу'));
    prices.forEach((r,i)=>picker.append(el('option',{value:i},r.name+' · '+r.unit+(r.category?' · '+r.category:'')+' · '+money(r.rate))));
    const qty=el('input',{type:'text',inputmode:'decimal',maxlength:12,'aria-label':'Количество'});
    qty.value='1';const rate=el('p',{class:'estimate-note'},'Выберите вид работы');
    const line=el('div',{class:'estimate-line'},el('label',{},'Работа',picker),rate,el('label',{},'Количество',qty));
    const entry={select:picker,qty,line,rate};
    const remove=button('Убрать',()=>{rows=rows.filter(r=>r!==entry);line.remove();if(!rows.length)addRow();else draw();});
    line.append(remove);rows.push(entry);list.append(line);
    picker.addEventListener('change',()=>{const item=prices[Number(picker.value)];rate.textContent=picker.value&&item?money(item.rate)+' за '+item.unit:'Выберите вид работы';draw();});
    qty.addEventListener('input',draw);draw();if(focus)picker.focus();
  }
  persons.addEventListener('change',draw);
  result.append(status,shares);
  dialog.append(header,intro,warning,participantLabel,result,list,el('div',{class:'estimate-actions'},addButton,clear));
  dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  dialog.addEventListener('close',close);
  document.body.append(dialog);
  dialog.showModal();
  if(prices.length)addRow();else draw();
  window.addEventListener('pagehide',close);
  window.addEventListener('offline',check);
  window.addEventListener('online',check);
  document.addEventListener('visibilitychange',check);
  timer=setInterval(check,250);return {close,check};
}
