import {directions} from './directions.js';
import {defaultRate,parseRate,priceText,publicKind} from './ledger.js';

const h=(tag,attrs={},...children)=>{
 const el=document.createElement(tag);
 for(const [key,val] of Object.entries(attrs)){
  if(val==null)continue;
  if(key.startsWith('on')) el[key]=val;
  else if(key==='class') el.className=val;
  else if(key==='checked'||key==='disabled'||key==='required') el[key]=val;
  else el.setAttribute(key,val);
 }
 el.append(...children.flat().filter(x=>x!=null));return el;
};
const button=(caption,fn,cls='',attrs={})=>h('button',{type:'button',class:cls,onclick:fn,...attrs},caption);
const p=(text,cls='crew-muted')=>h('p',{class:cls},text);
const label=(title,field)=>h('label',{},title,field);
const caption=x=>h('h2',{tabindex:'-1'},x);
const fmt=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:3});
export function localDay(d=new Date()){return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');}
const dayText=d=>d?.split('-').reverse().join('.')??'';
const keyFor=(kind,unit)=>JSON.stringify([publicKind(kind).trim().toLocaleLowerCase('ru'),unit.trim().toLocaleLowerCase('ru').replace(/\.$/,'')]);
const labelItem=i=>publicKind(i.kind)+' — '+fmt.format(+i.quantity)+' '+i.unit;
const knownAmount=v=>v!=null&&v!==''&&Number.isSafeInteger(Number(v))?Number(v):null;
const amountText=v=>priceText(knownAmount(v)??0);
const asArray=v=>Array.isArray(v)?v:[];
export function totals(reports,day){
 const map=new Map(),seen=new Set();
 for(const r of reports){
  if(day&&r.work_date!==day||seen.has(r.id))continue;
  seen.add(r.id);
  for(const item of asArray(r.items)){
   const k=keyFor(item.kind,item.unit),prev=map.get(k);
   map.set(k,{...item,quantity:(prev?.quantity??0)+Number(item.quantity)});
  }
 }
 return map;
}
export function earnSummary(reports,day){
 let today=0,month=0,unknown=0;
 for(const r of reports){
  if(!r.work_date?.startsWith(day.slice(0,7)))continue;
  const amount=knownAmount(r.my_amount_kopecks)??0;
  month+=amount;if(r.work_date===day)today+=amount;
  unknown+=Number(r.my_unknown_count||0);
 }
 return {today,month,unknown};
}
const statusText={pending:'Ожидает подтверждения',confirmed:'Подтверждено',accepted:'Принято',rejected:'Отклонено',stale:'Устарело',superseded:'Устарело'};
const noteText={report_created:'добавил(а) совместную работу',report_changed:'изменил(а) совместную работу',report_confirmed:'подтвердил(а) работу',proposal_created:'предложил(а) исправление',proposal_accepted:'принял(а) исправление',proposal_rejected:'отклонил(а) исправление'};
function read(key){try{return JSON.parse(localStorage.getItem(key))??null;}catch{return null;}}
function write(key,value){try{if(value==null)localStorage.removeItem(key);else localStorage.setItem(key,JSON.stringify(value));return true;}catch{return false;}}
function errorText(e){
 const s=String(e?.message||'');
 if(/fetch|network|request failed|load failed|offline/i.test(s))return 'Нет связи. Проверь интернет и повтори отправку.';
 if(/version|conflict|stale|изменил|устарел/i.test(s))return 'Запись уже изменилась. Обнови данные и открой её снова.';
 if(/permission|denied|not allowed|forbidden|member|доступ/i.test(s))return 'У твоего аккаунта нет доступа к этому действию.';
 if(/find the function|not configured|not implemented|schema cache/i.test(s))return 'База приложения ещё не обновлена. Данные не отправлены.';
 if(/^[А-Яа-яЁё]/.test(s))return s;
 return 'Не удалось выполнить действие. Проверь данные и подключение.';
}
export function setupCrewDashboard({mount,rpc,back,manage,namespace,callback}){
 let ctx=null,state=null,view='home',activeObject=null,editor=null,refreshId=0,foregroundRefreshes=0,draft=null,linkedObject=null,historyDay=null;
 const nav=h('nav',{class:'crew-bottom', 'aria-label':'Разделы бригады'});
 const content=h('div',{class:'crew-content'}), message=h('p',{class:'crew-notice',role:'status','aria-live':'polite'});
 const head=h('div',{class:'crew-head'});
 mount.append(head,message,content,nav);
 const say=(text='')=>{message.textContent=text;};
 const pickObject=id=>asArray(state?.objects).find(o=>o.id===id);
 const pickReport=id=>asArray(state?.reports).find(r=>r.id===id);
 const member=id=>asArray(state?.members).find(m=>m.id===id);
 const myId=()=>state?.my_user_id??ctx?.user;
 const isLead=()=> (state?.my_role??ctx?.role)==='lead';
 const storage=type=>namespace+':crew:'+ctx.user+':'+ctx.id+':'+type;
 const actorReports=()=>asArray(state?.reports).filter(r=>r.owner_id===myId()||asArray(r.participants).some(x=>x.user_id===myId())).sort((a,b)=>b.work_date.localeCompare(a.work_date));
 const unread=()=>asArray(state?.notifications).filter(n=>!n.read_at).length;
 const focus=()=>content.querySelector('h2')?.focus({preventScroll:true});
 const switchView=(next,object=null)=>{
  if(view==='editor'&&editor?.mode==='create')persistDraft();
  view=next;activeObject=object;editor=null;say();paint();window.scrollTo(0,0);focus();
 };
 function refreshChrome(){
  const bell=button('🔔'+(unread()?' '+unread():''),()=>switchView('notifications'),'crew-bell',{'aria-label':'Уведомления'+(unread()?': '+unread():'')});
  head.replaceChildren(h('div',{},h('strong',{},ctx?.name??'Бригада'),p(isLead()?'Руководитель':'Мастер')),bell,button('Профиль',back,'quiet'));
  const sections=[['home','Главная'],['objects','Объекты'],['history','История'],['crew','Бригада']];
  nav.replaceChildren(...sections.map(([key,title])=>button(title,()=>switchView(key),'',{'aria-current':(view===key||(key==='objects'&&view==='object'))?'page':'false'})));
 }
 async function refresh({quiet=false}={}){
  // A background poll must not supersede the refresh after a saved change.
  if(!ctx||(quiet&&foregroundRefreshes>0))return;
  if(!quiet)foregroundRefreshes++;
  const ticket=++refreshId,id=ctx.id,user=ctx.user;
  try{
   const next=await rpc('crew_app_state',{p_crew:id},user);
   if(ticket!==refreshId||!ctx||ctx.id!==id||ctx.user!==user)return;
   state=next;
   if(linkedObject){if(pickObject(linkedObject)){view='object';activeObject=linkedObject;}else say('Этот объект недоступен для текущего аккаунта.');linkedObject=null;}
   if(view!=='editor'&&(!quiet||['home','notifications'].includes(view)||(view==='history'&&!content.contains(document.activeElement))))paint();
   else refreshChrome();
  }catch(e){if(ticket===refreshId&&!quiet){say(errorText(e));if(!state)paint();}}
  finally{if(!quiet)foregroundRefreshes--;}
 }
 function enter(next){
  const first=!ctx||ctx.id!==next.id||ctx.user!==next.user;
  ctx=next;
  if(!first){refresh({quiet:true});return;}
  if(first){state=null;linkedObject=next.object??null;view='home';activeObject=null;editor=null;historyDay=null;draft=read(storage('draft'));say();}
  paint();void refresh();
 }
 function leave(){++refreshId;ctx=null;state=null;draft=null;editor=null;linkedObject=null;say();head.replaceChildren();content.replaceChildren();nav.replaceChildren();}
 function paint(){
  refreshChrome();
  if(!state){content.replaceChildren(h('section',{},caption('Бригада'),p('Если данные не появились, попробуй обновить.'),button('Обновить',()=>refresh())));return;}
  const routes={home:homeView,objects:objectsView,object:objectView,history:historyView,crew:crewView,notifications:notificationView,editor:editorView,report:reportView};
  content.replaceChildren(routes[view]());
 }
 const act=(el,fn,success)=>async event=>{
  event?.preventDefault();if(!ctx||el.disabled)return;
  const here=ctx;
  el.disabled=true;say();
  try{await fn();if(ctx?.id!==here.id||ctx?.user!==here.user)return;await refresh();if(ctx?.id===here.id&&ctx?.user===here.user&&success)say(success);}
  catch(e){if(ctx?.id===here.id&&ctx?.user===here.user)say(errorText(e));}
  finally{el.disabled=false;}
 };
 function action(title,name,args,success){
  const b=button(title,null);
  b.onclick=act(b,()=>rpc(name,args,ctx.user),success);return b;
 }
 function homeView(){
  const reports=actorReports(),s=earnSummary(reports,localDay());
  return h('section',{class:'crew-home'},caption('Мой заработок'),
   h('div',{class:'crew-earn'},h('div',{},p('Сегодня'),h('strong',{class:'crew-today'},amountText(s.today))),h('div',{},p('За месяц'),h('strong',{},amountText(s.month)))),
   s.unknown?p('За месяц без расценки: '+s.unknown+'. Эти работы не входят в сумму.'):null,
   button(draft?'Продолжить черновик':'Добавить работы',()=>startEditor('create'),'primary crew-wide'),
   h('div',{class:'crew-shortcuts'},button('Объекты',()=>switchView('objects')),button('Бригада',()=>switchView('crew'))),
   h('h3',{},'Последние записи'),...reports.slice(0,4).map(r=>reportCard(r,true)),
   reports.length?button('Вся история',()=>switchView('history')):p('Пока нет записей. Сохрани первую работу.'));
 }
 function reportCard(r,privateView=false){
  const own=r.owner_id===myId(),list=asArray(r.participants);
  const title=pickObject(r.object_id)?.name??'Объект';
  return h('article',{class:'crew-card'},h('div',{class:'crew-card-title'},h('strong',{},title),h('small',{},dayText(r.work_date))),
   p(asArray(r.items).map(labelItem).join(' · '),'crew-lines'),
   p(list.map(x=>x.name??member(x.user_id)?.name??'Мастер').join(', ')||member(r.owner_id)?.name||''),
   privateView?p('Моя доля: '+(knownAmount(r.my_amount_kopecks)==null?'—':amountText(r.my_amount_kopecks))+(r.my_unknown_count?' · Без расценки: '+r.my_unknown_count:'')):null,
   list.length>1?p(list.some(x=>x.status==='pending')?'Ожидает подтверждения':'Подтверждено','crew-tag'):null,
   button(own?'Открыть запись':'Подробнее',()=>switchView('report',r.id)));
 }
 function historyView(){
  const reports=actorReports();
  const date=h('input',{type:'date',required:true,max:localDay(),value:historyDay??localDay()});
  const list=h('div');
  function draw(){
   const filtered=reports.filter(r=>!historyDay||r.work_date===historyDay);
   list.replaceChildren(h('h3',{},historyDay?'Работы за '+dayText(historyDay):'Все работы'),
    ...filtered.map(r=>reportCard(r,true)),!filtered.length?p('Записей пока нет.'):null);
  }
  draw();
  date.onchange=()=>{historyDay=date.value||null;say();draw();};
  const form=h('form',{},label('Дата работ',date),
   h('div',{class:'field-row'},h('button',{class:'primary'},'Добавить работы за этот день'),
    button('Все даты',()=>{historyDay=null;date.value=localDay();say();draw();})));
  form.onsubmit=event=>{event.preventDefault();if(date.value&&date.value<=localDay())startEditor('create',null,null,date.value);};
  return h('section',{},caption('История'),p('Твои записи и совместные работы. Чужие расценки не показываются.'),form,list,
   reports.length?button('Экспорт JSON',()=>{
    const blob=new Blob([JSON.stringify({schema:'sdelshchik-v2-crew-history',exportedAt:new Date().toISOString(),reports},null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob), a=h('a',{href:url,download:'sdelshchik-v2-crew-history.json'});
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
   }):null);
 }
 function objectManagement(){
  const name=h('input',{required:true,maxlength:'100'});
  const form=h('form',{},label('Название объекта',name));
  const b=h('button',{class:'primary'},'Создать объект');form.append(b);
  form.onsubmit=act(b,async()=>{if(!name.value.trim())throw Error('Укажи название объекта.');await rpc('create_work_object',{p_crew:ctx.id,p_name:name.value.trim()},ctx.user);},'Объект создан.');
  return form;
 }
 function objectsView(){
  const rows=asArray(state.objects),objects=archived=>rows.filter(o=>!!o.archived_at===archived).map(o=>button(o.name,()=>switchView('object',o.id),'crew-object-button'));
  const old=objects(true);
  return h('section',{},caption('Объекты'),...objects(false),!rows.length?p(isLead()?'Создай первый объект.':'Руководитель ещё не добавил объекты.'):null,
   old.length?h('details',{},h('summary',{},'Архив ('+old.length+')'),...old):null,
   isLead()?h('details',{},h('summary',{},'Новый объект'),objectManagement()):null);
 }
 function planForm(object){
  const kind=h('input',{required:true,maxlength:'100'}),unit=h('input',{required:true,maxlength:'20',value:'шт.'}),qty=h('input',{type:'number',inputmode:'decimal',min:'.001',max:'1000000000',step:'.001',required:true});
  const form=h('form',{},label('Вид работы (как в записи)',kind),h('div',{class:'field-row'},label('Единица',unit),label('Плановое количество',qty)));
  const save=h('button',{class:'primary'},'Сохранить план');form.append(save);
  form.onsubmit=act(save,()=>rpc('crew_set_plan',{p_object:object.id,p_kind:kind.value.trim(),p_qty:qty.valueAsNumber,p_unit:unit.value.trim()},ctx.user),'План сохранён.');return form;
 }
 function objectView(){
  const object=pickObject(activeObject);
  if(!object)return h('section',{},caption('Объект не найден'),button('К объектам',()=>switchView('objects')));
  const reports=asArray(state.reports).filter(r=>r.object_id===object.id).sort((a,b)=>b.work_date.localeCompare(a.work_date));
  const all=totals(reports),today=totals(reports,localDay()), planRows=asArray(state.plans).filter(x=>x.object_id===object.id);
  const entries=new Map(all);for(const q of planRows){const k=keyFor(q.kind,q.unit);if(!entries.has(k))entries.set(k,{...q,quantity:0});}
  const planMap=new Map(planRows.map(x=>[keyFor(x.kind,x.unit),x]));
  const lines=[...entries].map(([key,row])=>{
   const planned=planMap.get(key), unit=row.unit, done=fmt.format(row.quantity)+' '+unit;
   return h('li',{},h('strong',{},publicKind(row.kind)),
    p('Сегодня '+fmt.format(today.get(key)?.quantity??0)+' '+unit+' · Всего '+done),
    planned?p('План '+fmt.format(+planned.quantity)+' '+unit+' · Осталось '+fmt.format(Math.max(0,+planned.quantity-row.quantity))+' '+unit):null,
    planned&&isLead()?action('Убрать план','crew_set_plan',{p_object:object.id,p_kind:planned.kind,p_qty:null,p_unit:planned.unit},'План убран.'):null);
  });
  const body=h('textarea',{maxlength:'500',required:true,rows:'2'});
  const form=h('form',{},label('Комментарий к объекту',body));
  const send=h('button',{},'Отправить');form.append(send);
  form.onsubmit=act(send,()=>rpc('crew_add_comment',{p_object:object.id,p_body:body.value.trim()},ctx.user),'Комментарий отправлен.');
  const comments=asArray(state.comments).filter(c=>c.object_id===object.id);
  const share=button('Ссылка на объект',async()=>{
   const address=new URL('team.html',callback);address.searchParams.set('crew',ctx.id);address.searchParams.set('object',object.id);
   try{await navigator.clipboard.writeText(address.href);say('Скопировано. Ссылка не даёт доступ тем, кто не в бригаде.');}
   catch{window.prompt('Скопируй ссылку. Доступ только у участников бригады.',address.href);}
  },'quiet');
  return h('section',{},caption(object.name),button('Все объекты',()=>switchView('objects'),'quiet'),share,
   object.archived_at?p('В архиве'):button('Добавить работы',()=>startEditor('create',null,object.id),'primary crew-wide'),
   isLead()?action(object.archived_at?'Вернуть из архива':'Архивировать','set_object_archive',{p_object:object.id,p_archive:!object.archived_at},object.archived_at?'Объект возвращён.':'Объект перенесён в архив. Работы сохранены.'):null,
   h('h3',{},'Выполнено'),lines.length?h('ul',{class:'crew-list'},...lines):p('Работ пока нет.'),
   isLead()&&!object.archived_at?h('details',{},h('summary',{},'Задать или изменить план'),planForm(object)):null,
   h('h3',{},'Кто работал'),...reports.map(r=>reportCard(r)),
   h('h3',{},'Комментарии'),...comments.map(c=>h('article',{class:'crew-card'},h('strong',{},c.author_name??member(c.author_id)?.name??'Участник'),p(c.body,'crew-lines'))),
   object.archived_at?null:form);
 }
 function crewView(){
  return h('section',{},caption('Бригада'),h('h3',{},ctx.name),
   ...asArray(state.members).map(m=>h('div',{class:'crew-member'},h('strong',{},m.name??'Участник'),h('small',{},m.role==='lead'?'Руководитель':'Мастер'))),
   isLead()?button('Приглашения и настройки',manage):button('Настройки бригады',manage));
 }
 function notificationView(){
  const notices=asArray(state.notifications);
  return h('section',{},caption('Уведомления'),button('Обновить',()=>refresh(),'quiet'),
   notices.length?null:p('Новых событий пока нет.'),
   ...notices.map(n=>{
    const report=pickReport(n.report_id), proposal=asArray(state.proposals).find(x=>x.id===n.proposal_id);
    const open=button('Открыть запись',async()=>{if(!n.read_at)try{await rpc('crew_mark_notification',{p_id:n.id},ctx.user);n.read_at=new Date().toISOString();}catch(e){say(errorText(e));return;}if(report)switchView('report',report.id);else paint();});
    return h('article',{class:'crew-card'+(!n.read_at?' crew-new':'')},
     h('strong',{},(n.actor_name??'Участник')+' '+(noteText[n.kind]??'обновил(а) запись')),
     report?p((pickObject(report.object_id)?.name??'Объект')+' · '+asArray(report.items).map(labelItem).join(' · ')):null,
     proposal?p('Предложение: '+asArray(proposal.items).map(labelItem).join(' · ')):null,
     h('small',{},dayText(n.created_at?.slice(0,10))),
     report?open:(!n.read_at?action('Прочитано','crew_mark_notification',{p_id:n.id}):null));
   }));
 }
 function reportView(){
  const r=pickReport(activeObject);
  if(!r)return h('section',{},caption('Запись недоступна'),button('К истории',()=>switchView('history')));
  const own=r.owner_id===myId(), rows=asArray(r.participants), mine=rows.find(x=>x.user_id===myId());
  const proposals=asArray(state.proposals).filter(x=>x.report_id===r.id);
  const pending=proposals.filter(x=>x.status==='pending'&&x.base_version===r.version);
  return h('section',{},caption(pickObject(r.object_id)?.name??'Запись'),p(dayText(r.work_date)+' · Версия '+r.version),
   r.note?p(r.note,'crew-lines'):null,h('ul',{class:'crew-list'},...asArray(r.items).map(i=>h('li',{},labelItem(i),own?p(i.rate_kopecks==null?'Расценка не задана':amountText(i.rate_kopecks)+' за ед.'):null))),
   own||mine?p('Моя доля: '+(knownAmount(r.my_amount_kopecks)==null?'—':amountText(r.my_amount_kopecks))):null,
   h('h3',{},'Участники'),...rows.map(x=>p((x.name??member(x.user_id)?.name??'Мастер')+' · '+(x.user_id===r.owner_id?'Автор':statusText[x.status]??x.status),'crew-lines')),
   own&&!r.legacy?button('Редактировать свою запись',()=>startEditor('update',r.id),'primary'):null,
   mine&&!own&&!r.legacy&&mine.status!=='confirmed'?action('Подтвердить','crew_review_report',{p_report:r.id,p_version:r.version},'Работа подтверждена.'):null,
   mine&&!own&&!r.legacy?button('Предложить исправление',()=>startEditor('proposal',r.id)):null,
   proposals.length?h('h3',{},'Предложения исправлений'):null,
   ...proposals.map(q=>h('article',{class:'crew-card'},
    h('strong',{},(q.proposer_name??'Участник')+' · '+(statusText[q.status]??q.status)),
    (q.base_items||q.base_version===r.version)?p('Было: '+asArray(q.base_items??r.items).map(labelItem).join(' · ')):null,
    p('Предлагается: '+asArray(q.items).map(labelItem).join(' · ')),q.note?p(q.note,'crew-lines'):null,
    own&&pending.includes(q)?action('Принять','crew_resolve_proposal',{p_proposal:q.id,p_accept:true},'Исправление принято.'):null,
    own&&pending.includes(q)?action('Отклонить','crew_resolve_proposal',{p_proposal:q.id,p_accept:false},'Исправление отклонено.'):null)),
   own&&asArray(r.history).length>1?h('details',{},h('summary',{},'История изменений'),...asArray(r.history).slice().reverse().map(v=>h('article',{class:'crew-card'},h('strong',{},'Версия '+v.version+' · '+dayText(v.created_at?.slice(0,10))),
    p(dayText(v.snapshot?.work_date)),p(asArray(v.snapshot?.items).map(labelItem).join(' · ')),
    v.snapshot?.note?p(v.snapshot.note,'crew-lines'):null))):null,
   button('К истории',()=>switchView('history'),'quiet'));
 }
 function suggestions(){return [...new Set(Object.values(directions).flatMap(d=>d.kinds.map(publicKind)))];}
 function favorites(){
  const past=actorReports().slice(0,20).flatMap(r=>asArray(r.items).map(i=>publicKind(i.kind)));
  return [...new Set([...past,...directions.doors.kinds.map(publicKind)])].slice(0,6);
 }
 function startEditor(mode,id=null,object=null,day=null){
  const report=id?pickReport(id):null;
  let draftOnAnotherObject=false;
  if(mode==='create'){
   if(day&&draft?.day!==day&&draft){
    say('Сначала заверши черновик во вкладке «Главная» → «Добавить работы». Его дата и содержимое не изменились.');
    return;
   }
   const remembered=read(storage('last-object'));
   const fallback=asArray(state.objects).find(o=>!o.archived_at)?.id;
   draftOnAnotherObject=!!(object&&draft?.object&&object!==draft.object);
   const obj=draft?.object??object??remembered??fallback;
   if(!obj||!pickObject(obj)||(!draft?.sending&&pickObject(obj).archived_at)){
    if(fallback&&!draft?.sending){draft={...draft,object:fallback};return startEditor(mode,id,object,day);}
    switchView('objects');say('Сначала нужен действующий объект.');return;
   }
   editor={mode,object:obj,day:localDay(),items:[{kind:'',quantity:1,unit:'шт.',rate:''}],people:[],note:'',key:crypto.randomUUID(),...draft,object:obj,...(day?{day,fromHistory:true}:{})};
  }else if(report){
   editor={mode,id,version:report.version,object:report.object_id,day:report.work_date,note:mode==='proposal'?'':report.note??'',people:[],
    items:asArray(report.items).map(i=>({kind:i.kind,quantity:i.quantity,unit:i.unit,rate:i.rate_kopecks==null?'':String(i.rate_kopecks/100)})),key:crypto.randomUUID()};
  }else return;
  view='editor';say(draftOnAnotherObject?'Открыт черновик с другого объекта. Проверь объект перед отправкой.':'');paint();window.scrollTo(0,0);focus();
 }
 function persistDraft(){
  if(!ctx||editor?.mode!=='create')return;
  draft=JSON.parse(JSON.stringify(editor));
  write(storage('draft'),draft);
 }
 function normalize(e){
  if(e.items.length<1||e.items.length>50)throw Error('Добавь от одной до 50 работ.');
  const used=new Set();
  return e.items.map(i=>{
   const kind=i.kind.trim(),unit=i.unit.trim(),quantity=Number(i.quantity),rate=parseRate(i.rate);
   if(!kind||!unit||!(quantity>0&&quantity<=100000)||!/^(?:\d+|\d*\.\d{1,3})$/.test(String(i.quantity)))throw Error('Проверь вид, единицу и количество у каждой работы.');
   if(Number.isNaN(rate)||rate>1000000000)throw Error('Укажи рубли и до двух знаков после запятой или оставь цену пустой.');
   const k=keyFor(kind,unit);if(used.has(k))throw Error('Объедини одинаковые работы с одной единицей измерения.');used.add(k);
   return {kind,unit,quantity,...(e.mode!=='proposal'?{rate_kopecks:rate}:{})};
  });
 }
 function editorView(){
  const e=editor;
  const create=e.mode==='create',proposal=e.mode==='proposal';
  const date=h('input',{type:'date',required:true,value:e.day,oninput:ev=>{e.day=ev.target.value;persistDraft();}});
  const form=h('form',{'data-testid':'crew-report-form'});
  if(create){
   const select=h('select',{required:true,onchange:ev=>{e.object=ev.target.value;persistDraft();}},...asArray(state.objects).filter(o=>!o.archived_at||(e.sending&&o.id===e.object)).map(o=>h('option',{value:o.id},o.name)));
   select.value=e.object;form.append(label('Объект',select));
  }else form.append(p(pickObject(e.object)?.name??'Объект'));
  if(!proposal)form.append(label('Дата работ',date));
  const list=h('div',{class:'crew-edit-items'}),estimate=p('','crew-tally');
  const rates=()=>read(storage('rates'))??{};
  function updateEstimate(){
   if(proposal)return;
   let all=0,unknown=0;
   for(const i of e.items){
    const amount=parseRate(i.rate),qty=Number(i.quantity);
    if(amount==null||Number.isNaN(amount))unknown++;
    else if(qty>0&&qty<=100000)all+=Math.round(amount*qty);
   }
   const count=create?1+e.people.length:asArray(pickReport(e.id)?.participants).length||1;
   estimate.textContent='Моя доля: '+amountText(Math.floor(all/count))+(unknown?' · Без цены: '+unknown:'')+(count>1?' · Делится поровну':'');
  }
  function drawItems(){
   list.replaceChildren(...e.items.map((row,index)=>{
    const kind=h('input',{list:'crew-kinds',required:true,maxlength:'100',value:row.kind,placeholder:'Выбрать или вписать',oninput:ev=>{row.kind=ev.target.value;persistDraft();}});
    const unit=h('input',{required:true,maxlength:'20',value:row.unit,oninput:ev=>{row.unit=ev.target.value;persistDraft();}});
    const qty=h('input',{type:'number',inputmode:'decimal',required:true,step:'.001',min:'.001',max:'100000',value:row.quantity,'aria-label':'Количество, работа '+(index+1)});
    const rate=h('input',{inputmode:'decimal',value:row.rate,placeholder:'Если известна'});
    qty.oninput=()=>{row.quantity=qty.value;persistDraft();updateEstimate();};
    rate.oninput=()=>{row.rate=rate.value;persistDraft();updateEstimate();};
    kind.onchange=()=>{if(create&&!row.rate){const found=rates()[keyFor(row.kind,row.unit)]??(row.unit==='шт.'?defaultRate('doors',row.kind):null);if(knownAmount(found)!=null)rate.value=row.rate=String(found/100);}persistDraft();updateEstimate();};
    const step=delta=>{qty.value=Math.max(.001,Math.min(100000,(Number(qty.value)||0)+delta));qty.oninput();};
    const stepper=h('span',{class:'quantity-stepper'},button('−',()=>step(-1),'',{'aria-label':'Уменьшить количество, работа '+(index+1)}),qty,button('+',()=>step(1),'',{'aria-label':'Увеличить количество, работа '+(index+1)}));
    return h('fieldset',{class:'crew-item'},h('legend',{},'Работа '+(index+1)),label('Вид работы',kind),h('div',{class:'field-row'},label('Количество',stepper),label('Ед. изм.',unit),proposal?null:label('Цена за единицу, ₽',rate)),
     e.items.length>1?button('Убрать позицию',()=>{e.items.splice(index,1);persistDraft();drawItems();},'quiet'):null);
   }));
   updateEstimate();
  }
  drawItems();
  if(create)form.append(h('details',{class:'crew-favorites'},h('summary',{},'Частые работы'),
   ...favorites().map(value=>button(value,()=>{
    const row=e.items.find(i=>!i.kind.trim())??(e.items.length<50?{kind:'',quantity:1,unit:'шт.',rate:''}:null);
    if(!row)return;
    const created=!e.items.includes(row);if(created)e.items.push(row);
    row.kind=value;const suggested=rates()[keyFor(row.kind,row.unit)]??(row.unit==='шт.'?defaultRate('doors',row.kind):null);
    if(suggested!=null)row.rate=String(suggested/100);persistDraft();drawItems();
    list.children[e.items.indexOf(row)]?.querySelector('input[type=number]')?.focus();
   },'quiet'))));
  form.append(h('datalist',{id:'crew-kinds'},...suggestions().map(v=>h('option',{value:v}))),list,button('+ Ещё работа',()=>{
   if(e.items.length>=50)return;
   e.items.push({kind:'',quantity:1,unit:'шт.',rate:''});persistDraft();drawItems();list.lastElementChild?.querySelector('input')?.focus();
  }));
  if(create){
   const recentPeople=new Set(asArray(read(storage('people'))));
   const people=asArray(state.members).filter(m=>m.id!==myId()).sort((a,b)=>Number(recentPeople.has(b.id))-Number(recentPeople.has(a.id))).map(m=>{
    const box=h('input',{type:'checkbox',value:m.id,checked:e.people.includes(m.id)});
    box.onchange=()=>{
     if(box.checked&&e.people.length>=3){say('В одной записи могут быть не более четырёх работников, включая тебя.');box.checked=false;return;}
     say();e.people=box.checked?[...new Set([...e.people,m.id])]:e.people.filter(id=>id!==m.id);persistDraft();updateEstimate();
    };
    return h('label',{class:'crew-check'},box,m.name??'Участник');
   });
   if(people.length)form.append(h('fieldset',{class:'crew-item crew-people'},h('legend',{},'Напарники (необязательно)'),p('Ты уже в записи. Всего от 1 до 4 работников.'),...people));
  }
  const note=h('textarea',{maxlength:'280',rows:'2',oninput:ev=>{e.note=ev.target.value;persistDraft();}});
  note.value=e.note;
  const save=h('button',{class:'primary crew-wide','data-testid':'crew-save-report'},proposal?'Отправить предложение':create?'Сохранить работы':'Сохранить изменения');
  if(!proposal)form.append(estimate);
  form.append(label(proposal?'Причина исправления (необязательно)':'Комментарий (необязательно)',note),save);
  const lockForm=(locked,uncertain=true)=>{
   for(const control of form.querySelectorAll('input,select,textarea,button')){
    if(control!==save)control.disabled=locked;
   }
   if(locked){save.textContent=uncertain?'Повторить отправку':'Сохраняю…';if(uncertain&&!form.querySelector('.crew-send-help'))form.append(p('Ответ сервера не подтверждён. Повтор отправит тот же пакет без дублирования.','crew-muted crew-send-help'));}
   else{save.textContent='Сохранить работы';form.querySelector('.crew-send-help')?.remove();}
  };
  if(create&&e.sending)lockForm(true);
  form.onsubmit=act(save,async()=>{
   const requestCtx=ctx;
   const items=normalize(e);
   if(!proposal&&!e.day)throw Error('Укажи дату работ.');
   let reportId=e.id;
   if(create){
    e.sending=true;persistDraft();lockForm(true,false);
    try{
     reportId=await rpc('crew_save_report',{p_crew:ctx.id,p_object:e.object,p_day:e.day,p_items:items,p_participants:e.people,p_note:e.note.trim(),p_key:e.key},ctx.user);
    }catch(err){
     if(err?.code&&err.code!=='57014'&&!String(err.code).startsWith('08')){e.sending=false;persistDraft();lockForm(false);}
     else lockForm(true);
     throw err;
    }
    if(ctx?.id!==requestCtx.id||ctx?.user!==requestCtx.user)return;
    const remembered=rates();
    for(const i of items)if(i.rate_kopecks!=null)remembered[keyFor(i.kind,i.unit)]=i.rate_kopecks;
    write(storage('rates'),remembered);if(e.people.length)write(storage('people'),e.people);write(storage('last-object'),e.object);write(storage('draft'),null);draft=null;
   }else if(proposal){
    await rpc('crew_propose_report',{p_report:e.id,p_version:e.version,p_items:items,p_note:e.note.trim(),p_key:e.key},ctx.user);
   }else await rpc('crew_update_report',{p_report:e.id,p_version:e.version,p_items:items,p_note:e.note.trim(),p_day:e.day},ctx.user);
   if(ctx?.id!==requestCtx.id||ctx?.user!==requestCtx.user)return;
   if(create&&e.fromHistory){historyDay=e.day;view='history';activeObject=null;}
   else{view=reportId?'report':'history';activeObject=reportId??null;}
   editor=null;
  },proposal?'Предложение отправлено.':create?'Работы сохранены.':'Изменения сохранены.');
  return h('section',{},caption(proposal?'Предложить исправление':create?'Добавить работы':'Редактировать запись'),form,
   button(create?'Назад, сохранить черновик':'Отмена',()=>switchView(create?(e.fromHistory?'history':'home'):'report',e.id),'quiet'),
   create&&draft&&!e.sending?button('Очистить черновик',()=>{
    if(!window.confirm('Очистить черновик? Уже сохранённые работы не изменятся.'))return;
    draft=null;write(storage('draft'),null);editor=null;switchView('home');
   },'quiet'):null);
 }
 const onFocus=()=>{if(ctx&&mount.closest('[hidden]')===null)refresh({quiet:true});};
 window.addEventListener('focus',onFocus);
 const timer=setInterval(onFocus,20000);
 return {enter,leave,disconnected:()=>{clearInterval(timer);window.removeEventListener('focus',onFocus);}};
}
