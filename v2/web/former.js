import {createClient} from '@supabase/supabase-js';
import {releaseConfig} from './release-config.js';
import {authFetch} from './auth-network.js';
import {priceText} from './ledger.js';
import {displayValue,financePeriod,financePeriodTotals} from './v3-leader.js';
const $=id=>document.getElementById(id);
const say=t=>$('former-status').textContent=t;
const money=v=>(typeof v==='number'||typeof v==='string'&&/^-?\d+$/.test(v))&&Number.isSafeInteger(Number(v))?priceText(Number(v)):'—';
const h=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e};
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}/.test(v)?v.slice(0,10).split('-').reverse().join('.'):'—';
const statuses={pending:'Ожидает подтверждения',confirmed:'Подтверждена',disputed:'Оспорена',cancelled:'Отменена',canceled:'Отменена'};
const panel=$('former-finance'), select=$('former-company');
async function setup(){
 const config=releaseConfig(__SDEL_RUNTIME_CONFIG__,location.href);
 if(!config.v3||!config.url||!config.key)throw Error('Раздел пока недоступен.');
 const client=createClient(config.url,config.key,{global:{fetch:authFetch(config.url,{deadlineMs:config.v3?30000:15000})},auth:{flowType:'pkce',autoRefreshToken:true,storageKey:config.authStorageKey}});
 const initial=await client.auth.getSession();
 const user=initial.data.session?.user;
 if(initial.error||!user){say('Открой эту страницу на устройстве, где ты входил в прежнюю компанию.');return;}
 let generation=0;const savedPeriods=new Map();
 const rpc=async(name,args={})=>{const result=await client.rpc(name,args);if(result.error)throw Error('Не удалось выполнить действие. Проверь интернет и доступ.');return result.data;};
 const companies=await rpc('v3_former_companies');
 if(!Array.isArray(companies)||!companies.length){say('Нет завершённых членств в компаниях для этого аккаунта.');return;}
 select.replaceChildren(...companies.map(x=>new Option(displayValue(x.company_name,'Компания'),x.crew_id)));
 $('former-pick').hidden=false;
 async function render(){
  const ticket=++generation,crew=select.value;
  say('Загружаем расчёты…');
  try{
   const result=await rpc('v3_finance_state',{p_crew:crew});
   if(ticket!==generation)return;
   const own=(result.members??[]).find(m=>m.user_id===user.id);
   if(!own){panel.replaceChildren();say('Нет финансовых данных этого аккаунта.');return;}
   const overview=h('section');overview.append(h('h2','Осталось получить'),h('strong',money(Math.max(0,Number(own.balance_kopecks))),'crew-today'),
    h('p','Заработано: '+money(own.earned_kopecks)+' · Согласовано: '+money(own.accrued_kopecks)),
    h('p','Получено: '+money(own.paid_kopecks)+' · Ожидает: '+money(own.pending_kopecks)+' · Оспорено: '+money(own.disputed_kopecks)));
   if(Number(own.balance_kopecks)<0)overview.append(h('p','Аванс / переплата: '+money(-Number(own.balance_kopecks))));
   overview.append(h('p','Доступ только к собственным итогам прежней компании. Новые работы вносить нельзя.','form-help'));
   const periodSection=h('section'), periodSummary=h('div'), selectPeriod=h('select');
   for(const [key,label] of [['all','Всё время'],['day','День'],['week','Неделя'],['month','Месяц'],['year','Год']])selectPeriod.append(new Option(label,key));
   selectPeriod.value=savedPeriods.get(crew)||'all';
   const drawPeriod=()=>{
    savedPeriods.set(crew,selectPeriod.value);
    const t=financePeriodTotals(result,{...financePeriod(selectPeriod.value),member:user.id});
    const lines=[['Задолженность на начало периода',t.opening_debt],['Аванс на начало периода',t.opening_advance],['Заработано за период',t.earned],
     ['Начислено к оплате',t.accrued],['Подтверждённые выплаты',t.paid],['Ожидают подтверждения',t.pending],['Оспоренные выплаты',t.disputed],
     ['Задолженность на конец периода',t.closing_debt],['Аванс на конец периода',t.closing_advance]];
    periodSummary.replaceChildren(...lines.map(([label,value])=>h('p',label+': '+money(value))));
   };
   const periodLabel=h('label','Период расчёта');periodLabel.append(selectPeriod);
   periodSection.append(h('h2','Расчёт за выбранный период'),periodLabel,h('p','По датам работ и выплат с учётом их текущего статуса. История ниже показана за всё время.'),periodSummary);
   selectPeriod.onchange=drawPeriod;drawPeriod();
   const payments=h('section');payments.append(h('h2','Выплаты'));
   for(const entry of result.payments??[]){
    if(entry.user_id!==user.id)continue;
    const card=h('article',null,'crew-card');
    card.append(h('h3','−'+money(entry.amount_kopecks)),h('p',date(entry.paid_on)+' · '+(statuses[entry.status]??'Статус не указан')),h('p',displayValue(entry.note,'')));
    if(['pending','disputed'].includes(entry.status)){
     const note=h('textarea');note.placeholder='Комментарий (необязательно)';note.maxLength=280;
     const accept=h('button','Деньги получил','primary'),dispute=h('button','Оспорить выплату');
     for(const [button,value] of [[accept,true],[dispute,false]]){
      button.type='button';button.onclick=async()=>{accept.disabled=dispute.disabled=true;try{
       await rpc('v3_resolve_payment',{p_payment:entry.id,p_accept:value,p_note:note.value.trim()});await render();
      }catch(e){say(e.message);accept.disabled=dispute.disabled=false;}};
     }
     card.append(note,accept,dispute);
    }
    payments.append(card);
   }
   if(!payments.querySelector('article'))payments.append(h('p','Выплат пока нет.'));
   const history=h('section');history.append(h('h2','Начисления'));
   for(const entry of result.accruals??[]){
    if(entry.user_id!==user.id)continue;
    const card=h('article',null,'crew-card');card.append(h('h3','+'+money(entry.amount_kopecks)),h('p',date(entry.work_date)+' · '+displayValue(entry.object_name,'Работа')),h('p',entry.status==='confirmed'?'Согласовано':'Ожидает согласования'));
    for(const item of entry.items??[])card.append(h('p',displayValue(item.kind,'Работа')+' — '+displayValue(item.quantity)+' '+displayValue(item.unit,'')+(item.rate_kopecks==null?' · Стоимость не согласована':' · '+money(item.rate_kopecks)+'/ед.')));
    history.append(card);
   }
   if(!history.querySelector('article'))history.append(h('p','Начислений пока нет.'));
   panel.replaceChildren(overview,periodSection,payments,history);say('');
  }catch(e){if(ticket===generation){panel.replaceChildren();say(e.message);}}
 }
 select.onchange=render;$('former-refresh').onclick=render;
 client.auth.onAuthStateChange((_,session)=>{if(session?.user?.id!==user.id){generation++;panel.replaceChildren();$('former-pick').hidden=true;say('Сессия изменена. Открой страницу заново.');}});
 await render();
}
setup().catch(e=>say(e.message));
