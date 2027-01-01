// Leader/company views. All permission-sensitive reads and writes use V3 RPCs;
// the backend remains the authority. No HTML injection or local financial ledger.
import {professionCatalog,starterExamplesForTitle} from './profession-catalog.js';
import {priceText,publicKind} from './ledger.js';
import {actorLabel,objectLabel} from './company-labels.js';
import {paymentScope,submitProtectedPayment,matchingPaymentCount} from './payment-retry.js';

const arr=x=>Array.isArray(x)?x:[];
export const displayValue=(x,fallback='—')=>{
 if(typeof x==='number')return Number.isFinite(x)?String(x):fallback;
 if(typeof x!=='string')return fallback;
 const trimmed=x.trim();
 return !trimmed||/^(?:null|undefined|NaN|\[object Object\])$/i.test(trimmed)?fallback:x;
};
const integer=x=>(typeof x==='number'||typeof x==='string'&&/^-?\d+$/.test(x))&&Number.isSafeInteger(Number(x))?Number(x):null;
const n=x=>integer(x)??0;
const amount=x=>integer(x)!=null?priceText(integer(x)):'—';
const dateText=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}/.test(d)?d.slice(0,10).split('-').reverse().join('.'):'—';
const kindText=x=>displayValue(publicKind(displayValue(x,'Работа')),'Работа');
const auditDate=d=>d&&!Number.isNaN(Date.parse(d))?new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short'}).format(new Date(d)):'—';
const localISO=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const today=()=>localISO(new Date());
export function financePeriod(period,now=new Date()){
 const start=new Date(now);
 if(period==='all')return {start:'',end:''};
 if(period==='week')start.setDate(start.getDate()-((start.getDay()+6)%7));
 else if(period==='month')start.setDate(1);
 else if(period==='year')start.setMonth(0,1);
 else if(period!=='day')return {start:'',end:''};
 return {start:localISO(start),end:localISO(now)};
}
const rubInput=x=>x==null?'':String(n(x)/100).replace('.',',');
const moneyFields={type:'text',inputmode:'decimal',maxlength:'18',placeholder:'0,00'};
const payStatuses={pending:'Ожидает подтверждения',confirmed:'Подтверждена',accepted:'Подтверждена',disputed:'Оспорена',rejected:'Оспорена',cancelled:'Отменена'};
const proposalStatuses={pending:'Ожидает согласования',accepted:'Согласована',confirmed:'Согласована',rejected:'Отклонена',disputed:'Оспорена',superseded:'Устарела'};
const nameOf=m=>displayValue(m?.name,m?.role==='lead'?'Руководитель':'Мастер');
const debtText=value=>n(value)>0?'долг '+amount(n(value)):n(value)<0?'аванс / переплата '+amount(-n(value)):'задолженности нет';
const memberRows=(company,state)=>Array.isArray(company?.members)?company.members:arr(state?.members);
const validDate=date=>typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&!Number.isNaN(Date.parse(date));
const matches=(date,start,end)=>validDate(date)&&(!start||date>=start)&&(!end||date<=end);
const paidDate=x=>x.paid_on??x.payment_date;
const accrued=x=>['confirmed','accrued'].includes(x.status);
const paid=x=>['confirmed','accepted'].includes(x.status);
// Compute from the current authorized, complete server ledger. Use work_date
// and paid_on as effective dates. Pending/disputed amounts never reduce debt.
// Each worker's debt and advance stay separate; never net one worker's advance
// against another worker. Payments cannot be assigned to an object.
export function financePeriodTotals(finance,{member='',start='',end=''}={}){
 if(start&&!validDate(start)||end&&!validDate(end)||start&&end&&start>end)throw Error('Проверь даты периода.');
 const rows=new Map();
 const get=id=>{
  if(!rows.has(id))rows.set(id,{opening:0,closing:0,earned:0,accrued:0,paid:0,pending:0,disputed:0});
  return rows.get(id);
 };
 const selected=x=>!member||x.user_id===member;
 for(const a of arr(finance.accruals).filter(selected)){
  if(!validDate(a.work_date))continue;
  const t=get(a.user_id),value=n(a.amount_kopecks);
  if(start&&a.work_date<start&&accrued(a))t.opening+=value;
  if(matches(a.work_date,start,end)){t.earned+=value;if(accrued(a))t.accrued+=value;}
 }
 for(const p of arr(finance.payments).filter(selected)){
  const date=paidDate(p);if(!validDate(date))continue;
  const t=get(p.user_id),value=n(p.amount_kopecks);
  if(start&&date<start&&paid(p))t.opening-=value;
  if(matches(date,start,end)){
   if(paid(p))t.paid+=value;
   else if(p.status==='pending')t.pending+=value;
   else if(['disputed','rejected'].includes(p.status))t.disputed+=value;
  }
 }
 const totals={opening_debt:0,opening_advance:0,earned:0,accrued:0,paid:0,pending:0,disputed:0,closing_debt:0,closing_advance:0};
 for(const t of rows.values()){
  t.closing=t.opening+t.accrued-t.paid;
  for(const k of ['earned','accrued','paid','pending','disputed'])totals[k]+=t[k];
  totals.opening_debt+=Math.max(0,t.opening);totals.opening_advance+=Math.max(0,-t.opening);
  totals.closing_debt+=Math.max(0,t.closing);totals.closing_advance+=Math.max(0,-t.closing);
 }
 return totals;
}

export function companyMoney(value,{nullable=false,max=1_000_000_000,min=0}={}){
 const s=String(value??'').trim().replace(',','.');
 if(!s&&nullable)return null;
 if(!/^\d{1,12}(?:\.\d{1,2})?$/.test(s))throw Error('Укажи сумму в рублях, не более двух знаков после запятой.');
 const [rub,kopecks='']=s.split('.');
 const cents=Number(rub)*100+Number(kopecks.padEnd(2,'0'));
 if(!Number.isSafeInteger(cents)||cents<min||cents>max)throw Error('Сумма вне допустимого диапазона.');
 return cents;
}
export function financeTotals(members){
 return arr(members).reduce((r,m)=>{
  for(const key of ['earned_kopecks','accrued_kopecks','paid_kopecks','pending_kopecks','disputed_kopecks'])r[key]+=n(m[key]);
  r.balance_kopecks+=Math.max(0,n(m.balance_kopecks));
  r.advance_kopecks+=Math.max(0,-n(m.balance_kopecks));
  return r;
 },{earned_kopecks:0,accrued_kopecks:0,paid_kopecks:0,pending_kopecks:0,disputed_kopecks:0,balance_kopecks:0,advance_kopecks:0});
}
export function filteredFinanceRows({accruals,payments},{member='',start='',end='',object=''}) {
 const selected=x=>(!member||x.user_id===member);
 return {accruals:arr(accruals).filter(x=>selected(x)&&matches(x.work_date,start,end)&&(!object||x.object_id===object)),
  // Payments are not allocated to individual objects. Keep dates/member filters,
  // but never pretend that a payment is assigned to the selected object.
  payments:arr(payments).filter(x=>selected(x)&&matches(x.paid_on??x.payment_date,start,end))};
}
export function workerInviteHref(token,href=location.href){
 if(!/^[a-f0-9]{64}$/i.test(token??''))throw Error('Сервер не вернул корректную ссылку. Обнови список приглашений.');
 const result=new URL('team.html',href);result.searchParams.set('open','join');
 result.hash='invite='+encodeURIComponent(token);return result.href;
}
const issuedLinks=new Map();
const financeFilters=new Map();
const retryKeys=new Map();
const scope=c=>String(c.user)+':'+String(c.id);

// For an uncertain response retain the same key even across a same-tab reload.
// Store only the operation digest/key, not the financial details.
async function requestKey(ctx,operation,payload,{existingOnly=false}={}){
 const raw=JSON.stringify([scope(ctx),operation,payload]);
 let digest=raw;
 try{
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw));
  digest=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
 }catch{}
 const key='sdel-v3-request:'+digest;
 let value=retryKeys.get(key);
 if(!value&&digest!==raw){try{value=sessionStorage.getItem(key)||null;}catch{}}
 if(!value&&!existingOnly){value=crypto.randomUUID();retryKeys.set(key,value);if(digest!==raw)try{sessionStorage.setItem(key,value);}catch{}}
 return {value:value??null,done(){if(retryKeys.get(key)===value)retryKeys.delete(key);if(digest!==raw)try{if(sessionStorage.getItem(key)===value)sessionStorage.removeItem(key);}catch{}}};
}

function fieldForm({h,label,act},fields,submitText,fn,success){
 const form=h('form',{},...fields),submit=h('button',{type:'submit',class:'primary'},submitText);
 form.append(submit);form.onsubmit=act(submit,fn,success);return form;
}
function statsGrid(h,p,m,{leader=false}={}){
 const debt=n(m.balance_kopecks);
 const values=[
  ['Заработано',m.earned_kopecks],['Начислено к оплате',m.accrued_kopecks],
  ['Выплачено · подтверждено',m.paid_kopecks],['Ожидают подтверждения',m.pending_kopecks],
  ['Оспорено',m.disputed_kopecks],
  [leader?'Осталось выплатить':'Осталось получить',Math.max(0,debt)]
 ];
 if(debt<0||n(m.advance_kopecks)>0)values.push(['Аванс / переплата',Math.max(0,-debt,n(m.advance_kopecks))]);
 return h('div',{class:'v3-summary-grid'},...values.map(([title,value])=>h('div',{class:'v3-number'},p(title),h('strong',{},amount(value)))));
}
function overview(o){
 const {h,p,caption,button,ctx,state,finance,switchView}=o;
 const reports=arr(state.reports),active=arr(state.objects).filter(x=>!x.archived_at),masters=arr(state.members).filter(x=>x.role!=='lead');
 const thisDay=reports.filter(x=>x.work_date===today());
 const f=finance?.members?financeTotals(finance.members):null;
 return h('section',{class:'v3-panel'},caption(ctx.name||'Компания'),p('Управление компанией'),
  h('div',{class:'v3-summary-grid'},
   ...[['Объекты в работе',active.length],['Мастера',masters.length],['Записи за сегодня',thisDay.length]].map(([title,count])=>h('div',{class:'v3-number'},p(title),h('strong',{},String(count)))),
   f?h('div',{class:'v3-number'},p('Задолженность компании'),h('strong',{},amount(f.balance_kopecks))):null),
  h('div',{class:'crew-shortcuts'},
   button('Объекты',()=>switchView('objects'),'primary'),
   button('Мастера',()=>switchView('crew')),
   button('Прайс компании',()=>switchView('catalog')),
   button('Финансы',()=>switchView('finance'))),
  o.showEstimate?button('Прикинуть заработок',o.showEstimate,'quiet crew-wide'):null,
  h('h3',{},'Активные объекты'),
  ...active.slice(0,6).map(object=>button(objectLabel(object,state.objects)+' · записей сегодня: '+thisDay.filter(r=>r.object_id===object.id).length,()=>switchView('object',object.id),'crew-object-button')),
  active.length?button('Все объекты',()=>switchView('objects'),'quiet'):p('Создай первый объект.'),
  h('h3',{},'Сегодня'),
  ...thisDay.slice(0,4).map(r=>o.reportCard(r)),thisDay.length?null:p('Сегодня работы ещё не записаны.'));
}
function masters(o){
 const {h,p,caption,button,label,action,ctx,state,company,rpc,say,switchView,manage}=o;
 const leader=ctx.role==='lead';
 const rows=memberRows(company,state);
 const card=m=>{
  const disabled=m.active===false;
  const f=arr(o.finance?.members).find(x=>x.user_id===m.id);
  const consent=h('input',{type:'checkbox',required:true});
  const title=disabled?'Восстановить доступ':'Отключить мастера';
  const change=leader&&m.role!=='lead'?h('details',{class:'v3-membership-change'},
   h('summary',{},title),p(disabled
    ?'Этот же аккаунт снова получит доступ к объектам и прайсу компании. Старая история останется на месте.'
    :'Мастер больше не сможет открывать рабочее пространство компании и добавлять работы. Его прежние записи и расчёты сохранятся. Бывший мастер сохранит доступ к своему финансовому расчёту, личный профиль не удаляется.'),
   !disabled&&(n(f?.pending_kopecks)>0||n(f?.disputed_kopecks)>0)?p('Есть выплаты, ожидающие подтверждения или оспоренные. Они останутся в личном расчёте бывшего мастера; он сможет подтвердить или оспорить выплату.','v3-warning'):null,
   fieldForm(o,[h('label',{class:'crew-check'},consent,disabled?'Подтверждаю восстановление доступа':'Подтверждаю отключение мастера')],title,async()=>{
    if(!consent.checked)throw Error('Подтверди действие.');
    await rpc(disabled?'v3_reactivate_member':'v3_disconnect_member',{p_crew:ctx.id,p_user:m.id},ctx.user);
   },disabled?'Доступ мастера восстановлен.':'Доступ мастера отключён. История сохранена.')):null;
  return h('article',{class:'crew-card'},h('div',{class:'crew-card-title'},h('strong',{},nameOf(m)),
   h('small',{},m.role==='lead'?'Руководитель':disabled?'Отключён':'Мастер')),
   disabled&&m.disconnected_at?p('Отключён '+dateText(m.disconnected_at)):null,
   leader&&m.role!=='lead'?button('Работы и расчёты',()=>{financeFilters.set(scope(ctx),{member:m.id,start:'',end:'',object:''});switchView('finance');},'quiet'):null,change,
   leader?(()=>{const audit=arr(company?.object_audit).filter(x=>x.target_id===m.id&&['member_disconnect','member_reactivate'].includes(x.action));return audit.length?h('details',{},h('summary',{},'История доступа'),...audit.map(x=>p(auditDate(x.created_at)+' · '+(x.action==='member_disconnect'?'Отключён':'Доступ восстановлен')+' · '+actorLabel(x.actor_id,x.actor_name,state,company,'Руководитель')))):null;})():null);
 };
 const activeRows=rows.filter(m=>m.active!==false),inactiveRows=rows.filter(m=>m.active===false);
 const team=h('div',{},...activeRows.map(card),inactiveRows.length?h('details',{},h('summary',{},'Отключённые мастера ('+inactiveRows.length+')'),...inactiveRows.map(card)):null);

 if(!leader)return h('section',{},caption('Бригада'),team,button('Настройки бригады',manage));
 if(!company?.invites)return h('section',{},caption('Мастера'),team,p('Приглашения не загрузились. Обнови данные.'),button('Обновить',()=>o.refresh()));
 const slot=scope(ctx),fresh=issuedLinks.get(slot),invites=arr(company.invites);
 const freshRow=fresh?invites.filter(i=>i.name===fresh.name&&(!i.created_at||i.created_at>=fresh.since)).sort((a,b)=>String(b.expires_at).localeCompare(String(a.expires_at)))[0]:null;
 // The link is never restored from persistent storage. It is shown only just
 // after creation in this account/crew and can be manually copied or forgotten.
 if(fresh&&(freshRow?.cancelled_at||freshRow?.claimed_at||(freshRow?.expires_at&&new Date(freshRow.expires_at)<new Date())||Date.now()-Date.parse(fresh.since)>=86400000))issuedLinks.delete(slot);
 const current=issuedLinks.get(slot),freshSlot=h('div');
 const inviteName=h('input',{required:true,maxlength:'80',placeholder:'Например, Денис',autocomplete:'off'});
 const create=fieldForm(o,[label('Имя мастера',inviteName)],'Создать персональную ссылку',async()=>{
  const name=inviteName.value.trim();if(!name)throw Error('Укажи имя мастера.');
  const since=new Date(Date.now()-3000).toISOString();
  const result=await rpc('v3_issue_invite',{p_crew:ctx.id,p_name:name},ctx.user);
  const token=typeof result==='string'?result:result?.token;
  issuedLinks.set(slot,{href:workerInviteHref(token),name,since});
  // Even if the follow-up company refresh fails, keep the only copy of
  // the new link visible in the form where it was issued.
  inviteName.value='';freshSlot.replaceChildren(resultBox(issuedLinks.get(slot)));
 },'Ссылка создана. Скопируй и отправь мастеру лично.');
 const resultBox=current=>{
  const link=h('input',{readonly:'',value:current.href,type:'url',autocomplete:'off',spellcheck:'false','aria-label':'Персональная ссылка'});
  const copy=button('Скопировать ссылку',async()=>{
   try{await navigator.clipboard.writeText(current.href);say('Ссылка скопирована.');}
   catch{link.focus();link.select();say('Скопируй выделенную ссылку.');}
  },'primary');
  return h('div',{class:'v3-link-result','aria-live':'polite'},h('strong',{},'Приглашение: '+current.name),
   p('Отправь лично этому мастеру. Ссылка создаёт его отдельный профиль и действует один раз. Не открывай её сам и не публикуй в общем чате.'),
   link,copy,button('Скрыть ссылку',e=>{issuedLinks.delete(slot);e.currentTarget.parentElement.remove();},'quiet'));
 };
 if(current)freshSlot.append(resultBox(current));
 const inviteStatus=i=>i.claimed_at?'Использовано':i.cancelled_at?'Отменено':new Date(i.expires_at)<new Date()?'Срок истёк':'Ожидает вступления';
 return h('section',{class:'v3-panel'},caption('Мастера'),button('Обновить',()=>o.refresh(),'quiet'),team,
  h('h3',{},'Подключить нового мастера'),p('Сначала укажи имя. Мастер откроет персональное приглашение на своём телефоне и получит готовый профиль, объекты и прайс. Вход без почты и пароля; личную ссылку восстановления создаёт и хранит только сам мастер.'),
  create,freshSlot,
  h('h3',{},'Персональные приглашения'),invites.length?null:p('Приглашений пока нет.'),
  ...invites.map(i=>h('article',{class:'crew-card'},
   h('strong',{},i.name??'Мастер'),p(inviteStatus(i)),p('Действует до '+dateText(i.expires_at)),
   inviteStatus(i)==='Ожидает вступления'?action('Отменить приглашение','v3_cancel_invite',{p_invite:i.id},'Приглашение отменено.'):null)),
  button('Коды и настройки компании',manage,'quiet'));
}
function catalog(o){
 const {h,p,caption,button,label,action,ctx,company,rpc,refresh}=o;
 if(!company?.catalog)return h('section',{},caption('Прайс компании'),p('Каталог не загрузился.'),button('Обновить',()=>refresh()));
 const catalog=arr(company.catalog),active=catalog.filter(r=>r.active!==false),archived=catalog.filter(r=>r.active===false);
 const leader=ctx.role==='lead',kind=h('input',{required:true,maxlength:'100',placeholder:'Например, Монтаж двери'}),
  unit=h('input',{required:true,maxlength:'20',value:'шт.'}),rate=h('input',{...moneyFields,'aria-describedby':'v3-price-help'}),
  category=h('input',{maxlength:'80',placeholder:'Например, Монтаж'});
 const templateProfession=h('select',{'aria-label':'Профессия для шаблона'},h('option',{value:''},'Выбери профессию'),...Object.entries(professionCatalog).map(([id,d])=>h('option',{value:id},d.title)));
 const templateWork=h('select',{'aria-label':'Работа из шаблона'});
 const templateRegion=h('select',{'aria-label':'Региональный ориентир'});
 const templateNote=p('Справочник работ. Общая и подробная позиции — варианты: не учитывай одну работу дважды. Ничего не сохраняется автоматически.','crew-muted');
 const templateSources=h('div');
 function updateTemplateRegions(){
  const def=professionCatalog[templateProfession.value];
  const row=def?.personalWorks[Number(templateWork.value)];
  const examples=row&&templateWork.value!==''?starterExamplesForTitle(def.title).filter(x=>x.name===row.name&&x.unit===row.unit):[];
  templateRegion.replaceChildren(h('option',{value:''},'Без цены'),...examples.map(x=>h('option',{value:x.id},x.region+' · '+x.rate+' ₽/'+x.unit)));
  templateRegion.disabled=!examples.length;
  templateSources.replaceChildren(...examples.map(x=>h('p',{class:'crew-muted'},x.region+' · '+x.date+' · '+x.note+' ',h('a',{href:x.url,target:'_blank',rel:'noopener noreferrer'},x.source))));
 }
 function updateTemplateWorks(){
  const def=professionCatalog[templateProfession.value];
  templateWork.replaceChildren(h('option',{value:''},'Выбери работу'),...(def?.personalWorks??[]).map((row,i)=>h('option',{value:i},row.name+' · '+row.unit)));
  updateTemplateRegions();
 }
 templateProfession.onchange=updateTemplateWorks;templateWork.onchange=updateTemplateRegions;updateTemplateWorks();
 const useTemplate=button(catalog.length?'Посмотреть ориентир':'Подставить в форму',()=>{
  const def=professionCatalog[templateProfession.value],row=def?.personalWorks[Number(templateWork.value)];
  if(!row||templateWork.value==='')return;
  const example=starterExamplesForTitle(def.title).find(x=>x.id===templateRegion.value&&x.name===row.name&&x.unit===row.unit);
  // Existing templates are references only once any company price exists.
  // A single item is entered through the same explicitly confirmed editor.
  if(catalog.length){templateNote.textContent=row.name+' · '+row.unit+(example?' · '+example.region+' · '+example.rate+' ₽/'+row.unit:' · цена по договорённости')+'. Сверь с текущим прайсом перед добавлением.';return;}
  kind.value=row.name;unit.value=row.unit;rate.value=example?String(example.rate):'';category.value=def.title;
  templateNote.textContent='Заполнены поля новой работы. Проверь и нажми «Добавить работу», если хочешь её сохранить.';
 },'quiet');
 const template=h('details',{},h('summary',{},'Библиотека профессий и ориентиры'),templateNote,label('Профессия',templateProfession),label('Работа',templateWork),label('Региональная справочная цена (не средняя)',templateRegion),templateSources,useTemplate);
 const add=fieldForm(o,[label('Название работы',kind),h('div',{class:'field-row'},label('Единица измерения',unit),label('Расценка, ₽ за единицу',rate)),label('Категория (необязательно)',category),
  h('p',{id:'v3-price-help',class:'crew-muted'},'Оставь цену пустой, если она ещё не согласована. Ноль — согласованная нулевая расценка.')],
  'Добавить работу',async()=>{
   const k=kind.value.trim(),u=unit.value.trim();if(!k||!u)throw Error('Заполни название и единицу измерения.');
   await rpc('v3_catalog_upsert',{p_crew:ctx.id,p_kind:k,p_unit:u,p_rate_kopecks:companyMoney(rate.value,{nullable:true}),p_active:true,p_category:category.value.trim()},ctx.user);
  },'Позиция сохранена.');
 const card=item=>{
  const edit=h('input',{...moneyFields,value:rubInput(item.rate_kopecks)}),cat=h('input',{maxlength:'80',value:item.category??'',placeholder:'Без категории'});
  const args={p_crew:ctx.id,p_kind:item.kind,p_unit:item.unit,p_rate_kopecks:item.rate_kopecks??null,p_active:item.active!==false};
  const editor=fieldForm(o,[label('Новая расценка, ₽ за единицу',edit),label('Категория (необязательно)',cat)],'Сохранить расценку',
    ()=>rpc('v3_catalog_upsert',{...args,p_rate_kopecks:companyMoney(edit.value,{nullable:true}),p_category:cat.value.trim()},ctx.user),'Новая расценка сохранена. Старые начисления не изменены.');
  return h('article',{class:'crew-card'},
   h('div',{class:'crew-card-title'},h('strong',{},publicKind(item.kind)),h('small',{},item.unit)),
   p('Категория: '+(item.category||'Без категории')),
   p(item.rate_kopecks==null?'Цена ещё не согласована':amount(item.rate_kopecks)+' за '+item.unit,'crew-tag'),
   leader?h('details',{},h('summary',{},item.active===false?'Настройки архивной позиции':'Изменить расценку'),editor,
    p('Для изменения названия или единицы создай новую позицию и архивируй прежнюю. История сохранится.'),
    action(item.active===false?'Вернуть в прайс':'Убрать из прайса','v3_catalog_upsert',{...args,p_active:item.active===false},'Каталог сохранён.')):null);
 };
 const categories=[...new Set(catalog.map(x=>x.category).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru'));
 const catFilter=h('select',{'aria-label':'Фильтр по категории'},h('option',{value:''},'Все категории'),h('option',{value:'none'},'Без категории'),...categories.map((x,i)=>h('option',{value:'cat'+i},x)));
 const cards=h('div');
 const draw=()=>{
  const match=item=>catFilter.value===''||catFilter.value==='none'&&!item.category||categories[Number(catFilter.value.slice(3))]===item.category;
  const primary=active.filter(match),old=archived.filter(match);
  cards.replaceChildren(...primary.map(card),...(!primary.length?[p('Активных работ в выбранной категории пока нет.')]:[]),
   ...(old.length&&leader?[h('details',{},h('summary',{},'Архив ('+old.length+')'),...old.map(card))]:[]));
 };
 catFilter.onchange=draw;draw();
 return h('section',{class:'v3-panel'},caption('Прайс компании'),button('Обновить',()=>refresh(),'quiet'),p('Новые расценки действуют только на новые работы. Исторические записи и личные ставки не меняются.'),
  leader?h('details',{},h('summary',{},'Новая работа'),template,add):null,label('Категория',catFilter),cards);
}
function finance(o){
 const {h,p,caption,button,label,act,action,ctx,state,company,finance,rpc,switchView,refresh}=o;
 if(!finance?.members)return h('section',{},caption('Финансы'),p('Не удалось загрузить финансовый учёт компании.'),button('Обновить',()=>refresh()));
 const leader=ctx.role==='lead',members=arr(finance.members);
 const all=financeTotals(members);
 const isActive=m=>m?.active!==false&&memberRows(company,state).find(x=>x.id===m?.user_id)?.active!==false;
 const eligible=m=>m?.role!=='lead'&&m?.user_id!==ctx.user&&(isActive(m)||!!memberRows(company,state).find(x=>x.id===m?.user_id)?.disconnected_at);
 const scopeKey=scope(ctx),filter=financeFilters.get(scopeKey)??{member:'',start:'',end:'',object:''};
 if(!leader)filter.member=ctx.user;
 if(leader&&filter.member&&!members.some(m=>m.user_id===filter.member))filter.member='';
 const memberName=id=>nameOf(members.find(m=>m.user_id===id)??memberRows(company,state).find(m=>m.id===id));
 const objectName=id=>objectLabel(arr(state.objects).find(ob=>ob.id===id),state.objects);
 const memberSelect=h('select',{'aria-label':'Мастер'},h('option',{value:''},'Все мастера'),...members.map(m=>h('option',{value:m.user_id},nameOf(m)+(isActive(m)?'':' · отключён'))));
 const start=h('input',{type:'date','aria-label':'Начало периода',value:filter.start}),end=h('input',{type:'date','aria-label':'Конец периода',value:filter.end});
 const objectSelect=h('select',{'aria-label':'Объект'},h('option',{value:''},'Все объекты'),...arr(state.objects).map(ob=>h('option',{value:ob.id},objectLabel(ob,state.objects))));
 memberSelect.value=filter.member;objectSelect.value=filter.object;
 const filtered=h('div'),personTotals=h('div');
 let payWho=null,paySum=null,payDetail=null,payPreview=null;
 const paymentsForm=()=>{
  if(!leader||!members.some(eligible))return null;
  const who=h('select',{required:true,'aria-label':'Получатель выплаты'},h('option',{value:''},'Выбери мастера'),...members.filter(eligible).map(m=>h('option',{value:m.user_id},nameOf(m)+(isActive(m)?'':' · отключён'))));
  if(filter.member&&members.some(m=>m.user_id===filter.member&&eligible(m)))who.value=filter.member;
  const sum=h('input',{...moneyFields,required:true}),paidOn=h('input',{type:'date',required:true,max:today(),value:today()});
  const method=h('select',{required:true},...['Перевод','Наличные','Другое'].map(m=>h('option',{value:m},m)));
  const note=h('textarea',{maxlength:'280',rows:'2'}),preview=h('div',{class:'v3-payment-preview','aria-live':'polite'});
  payWho=who;paySum=sum;
  payPreview=()=>{
   const member=members.find(m=>m.user_id===who.value);if(!member){preview.replaceChildren();return;}
   const debt=n(member.balance_kopecks);
   let projection=null;try{projection=companyMoney(sum.value,{min:1,max:1_000_000_000_000});}catch{}
   preview.replaceChildren(p('До выплаты: '+debtText(debt)),projection!=null?p('После подтверждения этой выплаты: '+debtText(debt-projection)):h('span'));
  };
  who.onchange=sum.oninput=payPreview;payPreview();
  payDetail=h('details',{class:'v3-payment-form'},h('summary',{},'Записать произведённую выплату'),
   p('Это учёт фактически отправленных денег, а не банковская операция. До подтверждения мастером долг не уменьшается.'),
   fieldForm(o,[label('Мастер',who),label('Сумма выплаты, ₽',sum),h('div',{class:'field-row'},label('Дата выплаты',paidOn),label('Способ',method)),label('Комментарий (необязательно)',note),preview],
    'Записать выплату',async()=>{
     const user=who.value,date=paidOn.value;
     if(!user||!members.some(m=>m.user_id===user&&eligible(m))||!date||date>today())throw Error('Выбери мастера с доступным финансовым расчётом и корректную дату выплаты.');
     const args={p_crew:ctx.id,p_user:user,p_amount_kopecks:companyMoney(sum.value,{min:1,max:1_000_000_000_000}),p_paid_on:date,p_method:method.value,p_note:note.value.trim()};
     // All compatible V3 clients use the same durable payout protocol, not
     // only V3.1's protected offline journal. A rollback-shaped V3 client may
     // have an unresolved V3.1 operation in the shared production namespace.
     const legacy=await requestKey(ctx,'payment',args,{existingOnly:true});
     await submitProtectedPayment({
      scope:paymentScope(o.paymentNamespace,ctx.user,ctx.id),legacyKey:legacy.value,isCurrent:o.paymentCurrent,
      confirmRetry:submitted=>window.confirm(submitted?
       'Предыдущая запись выплаты не получила подтверждённого ответа. Проверь историю. Продолжай только если введённые мастер, сумма, дата, способ и комментарий относятся к той же выплате. Повторить прежнюю отправку?':
       'Другая вкладка или прежняя попытка уже готовила выплату. Продолжить проверку именно этой операции?'),
      loadMatches:async()=>matchingPaymentCount(await rpc('v3_finance_state',{p_crew:ctx.id},ctx.user),args),
      confirmDuplicate:count=>window.confirm('В актуальной истории уже есть совпадающие выплаты (получатель, дата и сумма): '+count+'. Создать ЕЩЁ ОДНУ отдельную выплату? Нажми «OK» только если деньги действительно отправлялись ещё раз.'),
      confirmConflict:()=>window.confirm('Сервер подтверждает, что прежний номер уже принадлежит сохранённой выплате с другими данными. Новая выплата не записана. Если ты уже проверил историю и прежняя операция учтена, отметь её завершённой. Иначе нажми «Отмена» и проверь историю.'),
      send:key=>rpc('v3_register_payment',{...args,p_key:key},ctx.user),onResolved:legacy.done
     });
     sum.value='';note.value='';payPreview();
    },'Выплата записана. Мастер получит уведомление.'));
  return payDetail;
 };
 const paymentCard=x=>{
  const mayResolve=['pending','disputed'].includes(x.status)&&x.user_id===ctx.user&&!leader;
  const date=x.paid_on??x.payment_date;
  const notes=h('textarea',{maxlength:'280',rows:'2',placeholder:'Комментарий (необязательно)'});
  const confirm=h('button',{type:'button',class:'primary'},'Подтвердить получение');
  const dispute=h('button',{type:'button'},'Оспорить выплату');
  confirm.onclick=act(confirm,()=>rpc('v3_resolve_payment',{p_payment:x.id,p_accept:true,p_note:notes.value.trim()},ctx.user),'Получение выплаты подтверждено.');
  dispute.onclick=act(dispute,()=>rpc('v3_resolve_payment',{p_payment:x.id,p_accept:false,p_note:notes.value.trim()},ctx.user),'Выплата оспорена.');
  const before=x.previous_balance_kopecks!=null?x.previous_balance_kopecks:null;
  const projected=x.projected_balance_kopecks!=null?x.projected_balance_kopecks:null;
  const confirmed=['confirmed','accepted'].includes(x.status);
  const cancelable=leader&&['pending','disputed'].includes(x.status);
  const cancelNote=h('textarea',{maxlength:'280',rows:'2',required:true,placeholder:'Причина отмены'});
  const consent=h('input',{type:'checkbox',required:true});
  const cancel=cancelable?h('details',{class:'v3-payment-cancel'},h('summary',{},'Отменить запись выплаты'),
   p('Отмена записи не возвращает деньги. Неподтверждённая или оспоренная выплата не уменьшала долг. Подтверждённая выплата не может быть отменена этим способом.'),
   fieldForm(o,[label('Причина отмены',cancelNote),h('label',{class:'crew-check'},consent,'Подтверждаю отмену этой записи')],'Отменить выплату',async()=>{
    if(!consent.checked||!cancelNote.value.trim())throw Error('Укажи причину и подтверди отмену.');
    await rpc('v3_cancel_payment',{p_payment:x.id,p_note:cancelNote.value.trim()},ctx.user);
   },'Запись выплаты отменена. История сохранена.')):null;
  return h('article',{class:'crew-card'+(x.status==='pending'?' crew-new':'')+(x.status==='cancelled'?' v3-cancelled':'')},
   h('div',{class:'crew-card-title'},h('strong',{class:confirmed?'v3-payment-applied':''},(confirmed?'− ':'')+amount(x.amount_kopecks)),h('small',{},dateText(date))),
   leader?p(memberName(x.user_id)):null,p(payStatuses[x.status]??'Статус не указан','crew-tag'),
   confirmed?p('Учтена в погашении задолженности.'):x.status==='pending'?p('Пока долг не уменьшился. После подтверждения будет учтено − '+amount(x.amount_kopecks)+'.'):p('Не уменьшает задолженность.'),
   before!=null&&projected!=null?p('На момент записи: '+debtText(before)+'; расчётный остаток при подтверждении: '+debtText(projected)):null,
   x.status==='pending'&&(before==null||projected==null)?(()=>{const m=members.find(m=>m.user_id===x.user_id);return m?p('Текущий остаток: '+debtText(m.balance_kopecks)+'; если подтвердить эту выплату: '+debtText(n(m.balance_kopecks)-n(x.amount_kopecks))):null;})():null,
   x.method?p('Способ: '+displayValue(x.method)):null,displayValue(x.note,'')?p(displayValue(x.note),'crew-lines'):null,
   x.response_note||x.resolution_note?p((x.status==='cancelled'?'Причина отмены: ':'Ответ: ')+displayValue(x.response_note??x.resolution_note),'crew-lines'):null,
   arr(x.history).length?h('details',{},h('summary',{},'История выплаты'),...arr(x.history).map(ev=>p(auditDate(ev.created_at)+' · '+actorLabel(ev.actor_id,ev.actor_name,state,company)+' · '+(payStatuses[ev.status]??'Статус не указан')+(displayValue(ev.note,'')?' · '+displayValue(ev.note):''),'crew-lines'))):null,
   mayResolve?h('div',{},x.status==='disputed'?p('Если вопрос решён и деньги получены, подтверди выплату.'):null,label('Комментарий к подтверждению',notes),confirm,x.status==='pending'?dispute:null):null,cancel);
 };
 const rateRequest=(x,item)=>{
  const rate=h('input',{...moneyFields,required:true}),note=h('input',{maxlength:'280',placeholder:'Необязательно'});
  return h('details',{},h('summary',{},'Согласовать расценку: '+kindText(item.kind)),
   p('Изменится только согласованная позиция этой работы после принятия мастером.'),
   fieldForm(o,[label('Ставка, ₽ за '+displayValue(item.unit,'ед.'),rate),label('Комментарий',note)],'Предложить расценку',async()=>{
    const args={p_report:x.report_id,p_kind:item.kind,p_unit:item.unit,p_rate_kopecks:companyMoney(rate.value),p_note:note.value.trim()};
    const key=await requestKey(ctx,'rate',args);await rpc('v3_propose_rate',{...args,p_key:key.value},ctx.user);key.done();rate.value='';note.value='';
   },'Предложение отправлено.'));
 };
 const accrualCard=(x,seenRates)=>{
  const items=arr(x.items);
  const details=items.map(i=>h('li',{},kindText(i.kind)+' · '+displayValue(i.quantity)+' '+displayValue(i.unit,'')+' · '+(i.rate_kopecks==null?'Цена не согласована':amount(i.rate_kopecks)+' за ед.')));
  const requests=[];
  if(leader)for(const i of items){
   const k=[x.report_id,i.kind,i.unit].join('\u0000');
   const pending=arr(finance.rate_proposals).some(q=>q.report_id===x.report_id&&q.kind===i.kind&&q.unit===i.unit&&q.status==='pending');
   if(i.rate_kopecks==null&&!pending&&!seenRates.has(k)){requests.push(rateRequest(x,i));seenRates.add(k);}
  }
  const status={confirmed:'Начислено к оплате',pending:'Ожидает подтверждения',accrued:'Начислено к оплате',unknown:'Не согласована стоимость'};
  const audit=arr(finance.accrual_history).filter(ev=>ev.report_id===x.report_id&&ev.user_id===x.user_id);
  return h('article',{class:'crew-card'},
   h('div',{class:'crew-card-title'},h('strong',{},arr(state.objects).some(ob=>ob.id===x.object_id)?objectName(x.object_id):displayValue(x.object_name,'Объект')),h('small',{},dateText(x.work_date))),
   leader?p(memberName(x.user_id)):null,
   p('Доля: '+(n(x.amount_kopecks)>0?'+ ':'')+amount(x.amount_kopecks),'crew-tag'),x.status?p(status[x.status]??'Статус не указан'):null,
   n(x.unknown_count)>0?p('Позиций без расценки: '+x.unknown_count):null,
   details.length?h('ul',{class:'crew-list'},...details):null,
   audit.length?h('details',{},h('summary',{},'История начисления'),...audit.map(ev=>h('article',{class:'crew-card'},
    h('strong',{},'Версия '+displayValue(ev.version)+' · '+amount(ev.amount_kopecks)),
    p(auditDate(ev.created_at)+' · '+actorLabel(ev.actor_id,ev.actor_name,state,company)),
    p(status[ev.status]??'Изменение'),...arr(ev.items).map(i=>p(kindText(i.kind)+' · '+displayValue(i.quantity)+' '+displayValue(i.unit,'')+' · '+(i.rate_kopecks==null?'Без расценки':amount(i.rate_kopecks)+' за ед.')))))):null,
   ...requests,!finance.former?button('Открыть работу',()=>switchView('report',x.report_id),'quiet'):null);
 };
 const rateCards=()=>{
  const proposals=arr(finance.rate_proposals);
  if(!proposals.length)return null;
  return h('div',{},h('h3',{},'Согласование стоимости'),...proposals.map(x=>
   h('article',{class:'crew-card'+(x.status==='pending'?' crew-new':'')},h('strong',{},kindText(x.kind)+' · '+amount(x.rate_kopecks??x.proposed_rate_kopecks)),
    p(proposalStatuses[x.status]??'Статус не указан','crew-tag'),displayValue(x.note,'')?p(displayValue(x.note),'crew-lines'):null,
    x.report_id&&!finance.former?button('Открыть работу',()=>switchView('report',x.report_id),'quiet'):null,
    !leader&&x.status==='pending'&&(x.can_resolve!==false&&(!x.owner_id||x.owner_id===ctx.user))?action('Принять расценку','v3_resolve_rate',{p_proposal:x.id,p_accept:true},'Расценка принята.'):null,
    !leader&&x.status==='pending'&&(x.can_resolve!==false&&(!x.owner_id||x.owner_id===ctx.user))?action('Отклонить','v3_resolve_rate',{p_proposal:x.id,p_accept:false},'Расценка отклонена.'):null)));
 };
 const quickPeriods=[['day','День'],['week','Неделя'],['month','Месяц'],['year','Год'],['all','Всё время']];
 const quickButtons=quickPeriods.map(([id,title])=>button(title,()=>{
  const period=financePeriod(id);start.value=period.start;end.value=period.end;draw();
 },'quiet',{'aria-pressed':'false'}));
 const draw=()=>{
  filter.member=leader?memberSelect.value:ctx.user;filter.start=start.value;filter.end=end.value;filter.object=objectSelect.value;
  financeFilters.set(scopeKey,{...filter});
  quickPeriods.forEach(([id],i)=>{const range=financePeriod(id);quickButtons[i].setAttribute('aria-pressed',String(start.value===range.start&&end.value===range.end));});
  const m=members.find(x=>x.user_id===filter.member);
  personTotals.replaceChildren(...(m?[h('div',{class:'v3-person-focus'},h('h3',{},nameOf(m)+' · за всё время'+(isActive(m)?'':' · отключён')),
   statsGrid(h,p,m,{leader}),
   leader&&eligible(m)?button('Записать выплату мастеру',()=>{if(payDetail&&payWho){payWho.value=m.user_id;payPreview?.();payDetail.open=true;payDetail.scrollIntoView({block:'start'});paySum?.focus();}},'primary'):null,
   leader&&!isActive(m)?p('История отключённого мастера доступна. Для расчёта с ним не требуется восстанавливать доступ к объектам.'):null)]:[]));
  if(filter.start&&filter.end&&filter.start>filter.end){filtered.replaceChildren(p('Начало периода позже конца. Проверь даты.'));return;}
  const {accruals,payments}=filteredFinanceRows(finance,filter);
  const visible=arr(accruals).sort((a,b)=>String(b.work_date).localeCompare(String(a.work_date)));
  const seen=new Set();
  const period=financePeriodTotals(finance,filter);
  const periodValues=[
   ['Задолженность на начало периода',period.opening_debt],
   ['Аванс / переплата на начало периода',period.opening_advance],
   ['Заработано за период',period.earned],
   ['Начислено к оплате за период',period.accrued],
   ['Подтверждённые выплаты за период',period.paid],
   ['Ожидают подтверждения за период',period.pending],
   ['Оспоренные выплаты за период',period.disputed],
   ['Задолженность на конец периода',period.closing_debt],
   ['Аванс / переплата на конец периода',period.closing_advance]
  ];
  filtered.replaceChildren(...[h('h3',{},'Расчёт за выбранный период'),
   p('По датам работ и выплат с учётом их текущего статуса. Заработано — все работы; к оплате — подтверждённые начисления. Ожидающие и оспоренные выплаты не уменьшают долг.'),
   filter.object?p('Остатки и выплаты рассчитаны по всем объектам выбранного мастера или компании. Фильтр объекта применяется только к списку работ.'):null,
   h('div',{class:'v3-summary-grid','data-testid':'finance-period-summary'},...periodValues.map(([title,value])=>h('div',{class:'v3-number'},p(title),h('strong',{},amount(value))))),
   h('h3',{},'Начисления за выбранный период'),
   p('Заработано по фильтру: '+amount(visible.reduce((sum,x)=>sum+n(x.amount_kopecks),0))+' · '+visible.length+' долей работ.'),
   p('Начислено к оплате: '+amount(visible.filter(x=>['confirmed','accrued'].includes(x.status)).reduce((sum,x)=>sum+n(x.amount_kopecks),0))+' · Ожидает подтверждения: '+amount(visible.filter(x=>x.status==='pending').reduce((sum,x)=>sum+n(x.amount_kopecks),0))),

   ...visible.map(x=>accrualCard(x,seen)),visible.length?null:p('Нет работ по выбранным фильтрам.'),
   h('h3',{},'История выплат'),filter.object?p('Выплаты не привязаны к объектам; показаны по мастеру и датам.'):null,
   p('За период подтверждено выплат: '+amount(payments.filter(x=>['confirmed','accepted'].includes(x.status)).reduce((sum,x)=>sum+n(x.amount_kopecks),0))+
    ' · Ожидают: '+amount(payments.filter(x=>x.status==='pending').reduce((sum,x)=>sum+n(x.amount_kopecks),0))+
    ' · Оспорены: '+amount(payments.filter(x=>x.status==='disputed').reduce((sum,x)=>sum+n(x.amount_kopecks),0))+
    ' · Отменены: '+amount(payments.filter(x=>x.status==='cancelled').reduce((sum,x)=>sum+n(x.amount_kopecks),0))),
   ...arr(payments).sort((a,b)=>String(b.paid_on??b.payment_date).localeCompare(String(a.paid_on??a.payment_date))).map(paymentCard),
   payments.length?null:p('Нет выплат за выбранный период.')].filter(x=>x!=null));
 };
 start.onchange=end.onchange=objectSelect.onchange=draw;
 memberSelect.onchange=()=>{if(payWho){payWho.value=members.some(m=>m.user_id===memberSelect.value&&eligible(m))?memberSelect.value:'';payPreview?.();}draw();};
 if(!leader)memberSelect.value=ctx.user;
 const clear=button('Сбросить фильтры',()=>{memberSelect.value='';start.value=end.value='';objectSelect.value='';if(payWho){payWho.value='';payPreview?.();}draw();},'quiet');
 draw();
 return h('section',{class:'v3-panel'},caption(leader?'Финансы компании':finance.former?'Мои расчёты с бывшей компанией':'Мои финансы'),button('Обновить',()=>refresh(),'quiet'),
  p('Только учёт согласованных работ в этой компании. Личный заработок вне неё скрыт. Суммы и задолженность не обнуляются в новом месяце.'),
  finance.former?p('Доступ к объектам и прайсу компании отключён. Здесь только твои начисления и выплаты.'):null,
  leader&&typeof o.exportCompany==='function'?button('Экспорт компании JSON',o.exportCompany,'quiet'):null,
  h('h3',{},leader?'Итого за всё время':'За всё время'),statsGrid(h,p,all,{leader}),leader&&members.some(eligible)?button('Добавить выплату',()=>{if(payDetail){payDetail.open=true;payDetail.scrollIntoView({block:'start'});payWho?.focus();}},'primary'):null,personTotals,
  leader?h('div',{},h('h3',{},'Мастера'),
   ...members.map(m=>h('article',{class:'crew-card'},h('strong',{},nameOf(m)+(isActive(m)?'':' · отключён')),
    p('Заработано: '+amount(m.earned_kopecks)+' · Начислено: '+amount(m.accrued_kopecks)),
    p('Подтверждённые выплаты: '+amount(m.paid_kopecks)),p('Ожидают: '+amount(m.pending_kopecks)+' · Оспорены: '+amount(m.disputed_kopecks)),
    p('Осталось выплатить: '+amount(Math.max(0,n(m.balance_kopecks)))+(n(m.balance_kopecks)<0?' · Аванс: '+amount(-n(m.balance_kopecks)):'')),
    button('История '+nameOf(m),()=>{memberSelect.value=m.user_id;memberSelect.onchange();personTotals.scrollIntoView({block:'start'});},'quiet')))):null,
  paymentsForm(),rateCards(),
  h('h3',{},'Фильтры истории'),p('Фильтры показывают историю и расчёт за выбранный период. Долг за всё время показан выше.'),
  h('div',{class:'v3-quick-periods',role:'group','aria-label':'Период'},...quickButtons),leader?label('Мастер',memberSelect):null,h('div',{class:'field-row'},label('С даты',start),label('По дату',end)),
  label('Объект',objectSelect),clear,filtered);
}

export function v3LeaderView(o){
 if(o.view==='finance')return finance(o);
 if(o.view==='catalog')return catalog(o);
 if(o.view==='crew')return masters(o);
 return overview(o);
}

export function v3ObjectControls(o){
 const {ctx,state,company,object,h,p,button,label,act,rpc,switchView}=o;
 if(ctx.role!=='lead')return null;
 const alias=arr(company?.merged_objects).find(x=>x.id===object.id);
 if(alias)return h('div',{class:'crew-card'},p('Этот объект объединён с другим. Записи перенесены без изменения количества и начислений.'),
  button('Открыть объединённый объект',()=>switchView('object',alias.target_id)));
 const name=h('input',{required:true,maxlength:'120',value:object.name});
 const rename=fieldForm(o,[label('Новое название',name)],'Переименовать объект',async()=>{
  const next=name.value.trim();if(!next)throw Error('Укажи название объекта.');
  await rpc('v3_rename_object',{p_object:object.id,p_name:next},ctx.user);
 },'Объект переименован. Записи сохранены.');
 const targets=arr(state.objects).filter(x=>x.id!==object.id&&!x.archived_at);
 const target=h('select',{required:true},h('option',{value:''},'Выбери основной объект'),...targets.map(x=>h('option',{value:x.id},objectLabel(x,state.objects))));
 const consent=h('input',{type:'checkbox',required:true});
 const merge=h('form',{},p('Перенести все записи, комментарии и планы в выбранный основной объект. Исходный объект останется в архиве. Количество, даты и начисления не меняются. Одинаковые позиции плана будут суммированы. Если это дубли одного плана, проверь и скорректируй итоговый план после объединения.'),
  label('Объединить с объектом',target),
  h('label',{class:'crew-check'},consent,'Подтверждаю объединение объектов'));
 const go=h('button',{type:'submit',class:'primary'},'Объединить объекты');merge.append(go);
 merge.onsubmit=act(go,async()=>{
  if(!target.value||!consent.checked)throw Error('Выбери основной объект и подтверди объединение.');
  await rpc('v3_merge_objects',{p_source:object.id,p_target:target.value},ctx.user);
  switchView('object',target.value);
 },'Объекты объединены. Все работы сохранены.');
 const audit=arr(company?.object_audit).filter(x=>x.action!=='plan_change'&&[x.object_id,x.source_id,x.target_id,x.source_object_id,x.target_object_id,x.next?.target_id].includes(object.id));
 return h('div',{class:'v3-object-admin'},
  h('details',{},h('summary',{},'Переименовать объект'),rename),
  !object.archived_at&&targets.length?h('details',{},h('summary',{},'Объединить дубликаты'),merge):null,
  audit.length?h('details',{},h('summary',{},'История изменений объекта'),...audit.map(x=>
   h('article',{class:'crew-card'},p(dateText(x.created_at??x.changed_at)+' · '+actorLabel(x.actor_id,x.actor_name,state,company,'Руководитель')),
    h('strong',{},({rename:'Переименование',renamed:'Переименование',merge:'Объединение',merged:'Объединение',create:'Создание',created:'Создание',archive:'Архивирование',restore:'Возврат из архива',object_create:'Создание',object_rename:'Переименование',object_merge:'Объединение',object_archive:'Архивирование'})[x.kind??x.action]??'Изменение объекта'),
    x.previous?.name||x.next?.name?p((x.previous?.name??'')+' → '+(x.next?.name??'')):null,
    x.action==='object_merge'&&x.next?.target_id?p('Основной объект: '+objectLabel(arr(state.objects).find(ob=>ob.id===x.next.target_id),state.objects)):null))):null);
}
