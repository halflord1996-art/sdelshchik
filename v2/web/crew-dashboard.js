import {companyEstimatePrices,openEarningsEstimate} from './earnings-estimate.js';
import {captureQuote,quotedShare,priceConflict} from './report-quote.js';
import {directions} from './directions.js';
import {defaultRate,parseRate,priceText,publicKind} from './ledger.js';
import {v3LeaderView,v3ObjectControls} from './v3-leader.js';
import {actorLabel,objectLabel,objectMatches} from './company-labels.js';
import {companyStatisticsRows,mountStatistics,newStatisticsFilter} from './statistics.js';
import {makeOfflineVault,readDraftCollection,migratePlaintextCrewDraft,upsertDraft,draftObjectStatus} from './offline-draft.js';

const h=(tag,attrs={},...children)=>{
 const el=document.createElement(tag);
 for(const [key,val] of Object.entries(attrs)){
  if(val==null)continue;
  if(key.startsWith('on')) el[key]=val;
  else if(key==='class') el.className=val;
  else if(key==='checked'||key==='disabled'||key==='required') el[key]=val;
  else el.setAttribute(key,val);
 }
 el.append(...children.flat(Infinity).filter(x=>x!=null&&x!==false));return el;
};
const button=(caption,fn,cls='',attrs={})=>h('button',{type:'button',class:cls,onclick:fn,...attrs},caption);
const p=(text,cls='crew-muted')=>h('p',{class:cls},text);
const label=(title,field)=>h('label',{},title,field);
const caption=x=>h('h2',{tabindex:'-1'},x);
const fmt=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:3});
export function localDay(d=new Date()){return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');}
const dayText=d=>d?.split('-').reverse().join('.')??'';
const recordedAt=d=>{const t=new Date(d);return d&&!Number.isNaN(t.getTime())?new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short'}).format(t):'—';};
const keyFor=(kind,unit)=>JSON.stringify([publicKind(kind).trim().toLocaleLowerCase('ru'),unit.trim().toLocaleLowerCase('ru').replace(/\.$/,'')]);
const labelItem=i=>publicKind(i.kind)+' — '+fmt.format(+i.quantity)+' '+i.unit;
const knownAmount=v=>v!=null&&v!==''&&Number.isSafeInteger(Number(v))?Number(v):null;
const amountText=v=>priceText(knownAmount(v)??0);
const asArray=v=>Array.isArray(v)?v:[];
// Format only physical work and the changed date/comment, never rate fields.
// An immutable event snapshot must not be reconstructed from today's quantity.
export function reportChangeLines(before,after,afterLabel='Стало'){
 if(!after)return [];
 const old=asArray(before?.items),next=asArray(after.items);
 const key=x=>JSON.stringify([x.kind,x.unit]);
 const oldMap=new Map(old.map(x=>[key(x),x])),nextMap=new Map(next.map(x=>[key(x),x]));
 const changes=[...new Set([...oldMap.keys(),...nextMap.keys()])].filter(k=>+oldMap.get(k)?.quantity!==+nextMap.get(k)?.quantity);
 const lines=[];
 if(changes.length){
  const values=map=>changes.map(k=>labelItem(map.get(k)??{...(oldMap.get(k)??nextMap.get(k)),quantity:0})).join(' · ');
  if(before)lines.push('Было: '+values(oldMap));
  lines.push(afterLabel+': '+values(nextMap));
 }
 if(before&&before.work_date!==after.work_date)lines.push('Дата: '+(dayText(before.work_date)||'—')+' → '+(dayText(after.work_date)||'—'));
 if(before&&(before.note??'')!==(after.note??''))lines.push('Комментарий: '+(before.note||'—')+' → '+(after.note||'—'));
 return lines;
}
function proposalSnapshots(report,proposal){
 if(!proposal)return {};
 const base=asArray(report?.history).find(v=>Number(v.version)===Number(proposal.base_version))?.snapshot;
 const before=base??(proposal.base_items?{items:proposal.base_items}:Number(report?.version)===Number(proposal.base_version)?report:null);
 return {before,after:{...(before??{}),items:asArray(proposal.items)}};
}

export function totals(reports,day,exact=false){
 const map=new Map(),seen=new Set();
 for(const r of reports){
  if(day&&r.work_date!==day||seen.has(r.id))continue;
  seen.add(r.id);
  for(const item of asArray(r.items)){
   const k=exact?JSON.stringify([item.kind,item.unit]):keyFor(item.kind,item.unit),prev=map.get(k);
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
 if(/request key already used for different data/i.test(s))return 'Этот номер отправки уже использован для другой записи. Она не изменена. Проверь корпоративную историю. Создавай новую запись только если это действительно другая работа.';
 if(/timeout|abort/i.test(s))return 'Сервер не ответил вовремя. Проверь интернет и повтори.';
 if(/version|conflict|stale|изменил|устарел/i.test(s))return 'Запись уже изменилась. Обнови данные и открой её снова.';
 if(/permission|denied|not allowed|forbidden|member|доступ/i.test(s))return 'У твоего аккаунта нет доступа к этому действию.';
 if(/find the function|not configured|not implemented|schema cache/i.test(s))return 'База приложения ещё не обновлена. Данные не отправлены.';
 if(/^[А-Яа-яЁё]/.test(s))return s;
 return 'Не удалось выполнить действие. Проверь данные и подключение.';
}
export function setupCrewDashboard({mount,rpc,snapshot,back,manage,namespace,callback,v3=false,offlineV31=false,pollMs=10000}){
 let ctx=null,state=null,company=null,finance=null,notifications=null,view='home',activeObject=null,editor=null,refreshId=0,foregroundRefreshes=0,draft=null,linkedObject=null,historyDay=null;
 const nav=h('nav',{class:'crew-bottom', 'aria-label':'Разделы бригады'});
 const content=h('div',{class:'crew-content'}), message=h('p',{class:'crew-notice',role:'status','aria-live':'polite'});
 const head=h('div',{class:'crew-head'}),syncStatus=h('p',{class:'crew-muted','data-testid':'crew-sync-status'});
 let quietRefreshes=0,pendingActions=0,lastSync=null,loading=false,syncProblem='',dirty=false,exporting=false;
 const objectFilters=new Map();
 const statisticsEnabled=()=>['test-v31','test-v32','production-v31'].includes(document.querySelector?.('meta[name="sdel-release"]')?.content);
 let statisticsFilter=newStatisticsFilter();
 let estimate=null;
 const closeEstimate=()=>{estimate?.close();estimate=null;};
 let drafts=[],vault=null,vaultDialog=null,vaultPending=0,vaultProblem='',needsOnlineCheck=false,verifiedContext=false;
 function retireVault(){const prior=vault;drafts=[];vault=null;vaultDialog?.close();vaultDialog=null;vaultPending=0;vaultProblem='';return prior?prior.flush().then(()=>true,()=>false).finally(()=>prior.lock()):Promise.resolve(true);}
 function lockCompanyData(){closeEstimate();retireVault();verifiedContext=false;state=null;company=null;finance=null;notifications=null;editor=null;draft=null;lastSync=null;}
 const offline=()=>offlineV31&&navigator.onLine===false;
 const expired=()=>offlineV31&&(!ctx?.expiresAt||Date.now()>=ctx.expiresAt*1000);
 function localRead(type){return offlineV31?vault?.read(type)??null:read(storage(type));}
 async function localWrite(type,value){
  if(!offlineV31)return write(storage(type),value);
  if(!vault?.unlocked)return false;
  const active=vault;vaultPending++;vaultProblem='';paintSync();
  try{await active.save(type,value);return true;}catch(error){if(active===vault){vaultProblem=error.message;say(vaultProblem);}return false;}
  finally{if(active===vault){vaultPending--;paintSync();}}
 }
 async function ensureVault(){
  if(!offlineV31)return true;
  if(!ctx||!state||!verifiedContext||expired()){say('Сначала подтвердить вход и доступ к компании через интернет.');return false;}
  if(vault?.unlocked)return true;
  if(vaultDialog)return false;
  const here=ctx,active=makeOfflineVault({namespace,user:here.user,crew:here.id,storage:localStorage});
  const existed=active.exists();
  return new Promise(resolve=>{
   const field=h('input',{type:'password',required:true,minlength:12,maxlength:256,autocomplete:existed?'current-password':'new-password','aria-label':'Пароль локальных черновиков'});
   const status=p('','crew-muted');status.setAttribute('role','status');
   const second=existed?null:h('input',{type:'password',required:true,minlength:12,maxlength:256,autocomplete:'new-password','aria-label':'Повтори пароль локальных черновиков'});
   const go=h('button',{class:'primary crew-wide'},existed?'Открыть черновики':'Создать защищённое хранилище');
   const form=h('form',{},caption(existed?'Открыть локальные черновики':'Защити локальные черновики'),p('Отдельный пароль (не пароль аккаунта) — от 12 символов. Он не отправляется на сервер и не сохраняется. Без него восстановить локальный черновик нельзя. Для отправки понадобится интернет. При обновлении сначала закрой другие вкладки «Сдельщика»; предыдущие черновики этого аккаунта будут проверены и перенесены.'),label('Пароль черновиков',field),second?label('Повтори пароль',second):null,status,go,button('Отмена',()=>vaultDialog?.close(),'quiet'));
   const dialog=h('dialog',{'aria-label':'Локальные черновики'},form);let completed=false;vaultDialog=dialog;document.body.append(dialog);
   dialog.addEventListener('close',()=>{if(vaultDialog===dialog)vaultDialog=null;field.value='';if(second)second.value='';dialog.remove();if(!completed)active.lock();resolve(completed);},{once:true});
   form.onsubmit=async ev=>{ev.preventDefault();if(go.disabled)return;if(second&&field.value!==second.value){status.textContent='Пароли не совпадают.';return;}go.disabled=true;status.textContent='Проверяю локальную защиту…';
    const password=field.value;field.value='';if(second)second.value='';
    try{await active.unlock(password);if(vaultDialog!==dialog||!ctx||ctx.id!==here.id||ctx.user!==here.user||!verifiedContext||expired()){active.lock();dialog.close();return;}const stillAuthorized=()=>vaultDialog===dialog&&ctx?.id===here.id&&ctx?.user===here.user&&verifiedContext&&!expired();
     const collection=namespace?.startsWith('sdelshchik-production-v2:')?await migratePlaintextCrewDraft({vault:active,storage:localStorage,namespace,user:here.user,crew:here.id,passphrase:password,stillAuthorized}):await readDraftCollection(active);if(vaultDialog!==dialog||!ctx||ctx.id!==here.id||ctx.user!==here.user||!verifiedContext||expired()){active.lock();dialog.close();return;}vault=active;drafts=collection;draft=drafts[0]??null;completed=true;dialog.close();}
    catch(e){status.textContent=e.message;go.disabled=false;field.focus();}
   };dialog.showModal();field.focus();
  });
 }

 // Do not replace a half-filled form while another worker updates the company.
 // Read-only views, including financial cards and object progress, still repaint.
 const markDirty=event=>{const t=event.target;if(view==='history'||view==='statistics')return;if(t?.matches('input:not([readonly]),select,textarea:not([readonly])')&&t.closest('form,.crew-card'))dirty=true;};
 content.addEventListener('input',markDirty);content.addEventListener('change',markDirty);
 function draftStatus(object){return draftObjectStatus(object,asArray(state?.objects),{...(company?.aliases??{}),...Object.fromEntries(asArray(company?.merged_objects).map(x=>[x.id,x.target_id]))});}
 function rememberObject(e,id){
  const prior=e.object,priorName=e.objectName;
  if(prior&&draftStatus(prior).kind!=='active'&&!e.retargeted){e.originalObject=prior;e.originalObjectName=priorName;e.retargeted=true;}
  e.object=id;
  e.objectName=pickObject(id)?.name??(id?'Объект '+id:'');
  if(id&&!e.retargeted){e.originalObject=id;e.originalObjectName=e.objectName;}
 }
 function ensureDraftObjectIdentity(e){
  if(e.object&&!e.objectName)e.objectName=pickObject(e.object)?.name??'Объект '+e.object;
  if(e.object&&!e.originalObject){e.originalObject=e.object;e.originalObjectName=e.objectName;}
 }
 function objectWarning(e,status){
  const source=e.objectName||status.source?.name||'Исходный объект';
  if(status.kind==='merged')return 'Объект «'+source+'» объединён с «'+status.target.name+'». Выбери объект-преемник явно. Работы и номер черновика сохранены.';
  if(status.kind==='archived')return 'Объект «'+source+'» архивирован. Выбери другой действующий объект явно. Работы и номер черновика сохранены.';
  return e.object?'Объект «'+source+'» недоступен. Выбери другой действующий объект явно. Работы сохранены.':'Выбери действующий объект.';
 }
 async function removeDraft(key){
  if(!offlineV31){if(!await localWrite('draft',null))return false;draft=null;return true;}
  const owner=vault,previous=drafts.find(d=>d.key===key);drafts=drafts.filter(d=>d.key!==key);draft=drafts[0]??null;
  if(await localWrite('drafts',drafts))return true;
  if(vault===owner&&previous&&!drafts.some(d=>d.key===key)){drafts=upsertDraft(drafts,previous);draft=drafts[0]??null;}
  return false;
 }
 function paintSync(){
  if(offlineV31&&editor?.mode==='create'&&!editor.sending){const save=content.querySelector('[data-testid=crew-save-report]');if(save&&!save.disabled)save.textContent=offline()?'Сохранить локальный черновик':'Сохранить работы';}
  const time=lastSync?new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'medium'}).format(lastSync):'ещё нет';
  syncStatus.textContent='Последняя успешная синхронизация: '+time+(syncProblem?' · '+syncProblem:loading?' · Получаю данные…':'')+(offlineV31?(offline()?' · Нет интернета. Серверные операции недоступны.':'')+(vaultProblem?' · '+vaultProblem:vaultPending?' · Шифрую и сохраняю черновик: не закрывай страницу.':draft?' · Локальный черновик (не начисление).':''):'');
 }
 const protectView=()=>dirty||view==='editor'||!!content.querySelector('.v3-recovery-secret textarea,.v3-access-setup button:disabled')||!!(content.contains(document.activeElement)&&document.activeElement?.matches('form input:not([readonly]), form textarea:not([readonly]), form select'));
 mount.append(head,message,syncStatus,content,nav);
 const say=(text='')=>{message.textContent=text;};
 const pickObject=id=>asArray(state?.objects).find(o=>o.id===id);
 const objectTitle=o=>v3?objectLabel(o,state?.objects):o?.name??'Объект';
 const actorTitle=(id,name,fallback)=>v3?actorLabel(id,name,state,company,fallback):(name??member(id)?.name??fallback??'Участник');
 const pickReport=id=>asArray(state?.reports).find(r=>r.id===id);
 const member=id=>asArray(state?.members).find(m=>m.id===id);
 const myId=()=>state?.my_user_id??ctx?.user;
 const isLead=()=> (state?.my_role??ctx?.role)==='lead';
 const canRecover=()=>v3&&!!ctx&&!isLead()&&ctx.anonymous!==false;
 const storage=type=>namespace+':crew:'+ctx.user+':'+ctx.id+':'+type;
 const actorReports=()=>asArray(state?.reports).filter(r=>r.owner_id===myId()||asArray(r.participants).some(x=>x.user_id===myId())).sort((a,b)=>b.work_date.localeCompare(a.work_date));
 const unread=()=>asArray(state?.notifications).filter(n=>!n.read_at).length+(v3?Number(notifications?.unread??asArray(notifications?.notifications).filter(n=>!n.read_at).length):0);
 const catalog=()=>asArray(company?.catalog).filter(i=>i.active!==false);
 function showEstimate(){
  const here=ctx;
  if(!here||!verifiedContext||!state||!company||company.enabled===false||expired())return;
  closeEstimate();
  const authorized=()=>!!ctx&&ctx.id===here.id&&ctx.user===here.user&&ctx.role===here.role&&verifiedContext&&!!state&&!!company&&company.enabled!==false&&!expired()&&mount.closest('[hidden]')===null;
  const sourceCatalog=company.catalog,prices=companyEstimatePrices(catalog()),signature=JSON.stringify(prices);
  estimate=openEarningsEstimate(prices,{authorized,stale:()=>offline()||needsOnlineCheck||!!syncProblem||(company.catalog!==sourceCatalog&&JSON.stringify(companyEstimatePrices(catalog()))!==signature),source:'Прайс текущей компании'});
 }
 const catalogRate=(kind,unit)=>catalog().find(i=>i.kind===kind?.trim()&&i.unit===unit?.trim())?.rate_kopecks??null;
 const ownAccrual=id=>asArray(finance?.accruals).find(a=>a.report_id===id&&a.user_id===myId());
 const companyAccrual=id=>asArray(finance?.accruals).find(a=>a.report_id===id);
 const mergedTarget=id=>asArray(company?.merged_objects).find(o=>o.id===id)?.target_id??company?.aliases?.[id]??null;
 const crewAmount=r=>v3&&ownAccrual(r.id)?ownAccrual(r.id).amount_kopecks:r.my_amount_kopecks;
 const authorName=r=>r.owner_name??r.author_name??member(r.owner_id)?.name??asArray(r.participants).find(p=>p.user_id===r.owner_id)?.name??(v3?null:'Участник');
 const reportMeta=r=>'Автор: '+(v3?actorTitle(r.owner_id,authorName(r)):authorName(r))+' · Создано: '+recordedAt(r.created_at??asArray(r.history).find(x=>x.version===1)?.created_at);
 function visibleRate(r,item,{forCompanyExport=false}={}){
  const accrual=v3?(isLead()?companyAccrual(r.id):ownAccrual(r.id)):null;
  if(accrual)return asArray(accrual.items).find(x=>x.kind===item.kind&&x.unit===item.unit)?.rate_kopecks??null;
  return !forCompanyExport&&r.owner_id===myId()?item.rate_kopecks:undefined;
 }
 function rateLine(r,item){const rate=visibleRate(r,item);return rate===undefined?null:rate==null?'Расценка не задана':amountText(rate)+' за ед. · Сумма позиции: '+amountText(Math.round(Number(rate)*Number(item.quantity)));}
 const focus=()=>content.querySelector('h2')?.focus({preventScroll:true});
 const switchView=async(next,object=null)=>{
  closeEstimate();
  if(view==='editor'&&editor?.mode==='create'){
   if(offlineV31){const current=editor,identity=ctx;
    if(!await persistDraft()){say('Черновик не сохранён. Не закрывай страницу.');return;}
    if(editor!==current||ctx?.id!==identity?.id||ctx?.user!==identity?.user)return;
   }else persistDraft();
  }
  view=next;activeObject=object;editor=null;say();paint();window.scrollTo(0,0);focus();
  if(v3)void refresh({quiet:true});
 };
 function refreshChrome(){
  const bell=button('🔔'+(unread()?' '+unread():''),()=>switchView('notifications'),'crew-bell',{'aria-label':'Уведомления'+(unread()?': '+unread():'')});
  head.replaceChildren(h('div',{},h('strong',{},ctx?.name??'Бригада'),p(isLead()?'Руководитель':'Мастер')),bell,button(offlineV31?'⚙ Настройки':'Профиль',()=>{closeEstimate();back();},'quiet',offlineV31?{'aria-label':'Настройки'}:{}));
  const sections=v3?(isLead()?[[ 'leader-home','Главная'],['objects','Объекты'],['crew','Мастера'],['catalog','Прайс'],['finance','Финансы']]:[['home','Главная'],['objects','Объекты'],['history','История'],['catalog','Прайс'],['finance','Финансы']]):[['home','Главная'],['objects','Объекты'],['history','История'],['crew','Бригада']];
  nav.className='crew-bottom'+(v3?' crew-bottom-v3':'');
  nav.replaceChildren(...sections.map(([key,title])=>button(title,()=>switchView(key),'',{'aria-current':(view===key||(key==='objects'&&view==='object'))?'page':'false'})));
 }
 async function refresh({quiet=false}={}){
  // Foreground reads invalidate an older background request. Only one poll is
  // in flight per dashboard; edits and exports take priority over polling.
  if(!ctx)return false;
  if(offlineV31&&expired()&&offline()){lockCompanyData();syncProblem='Вход истёк. Подтверди его через интернет. Защищённые черновики не удалены.';paint();return false;}
  if(quiet&&(foregroundRefreshes>0||quietRefreshes>0||pendingActions>0||exporting))return false;
  if(offline()){loading=false;needsOnlineCheck=true;syncProblem='Нет интернета. '+(state?'Данные ранее подтверждены сервером, но могли измениться.':'Для доступа к корпоративным данным нужен подтверждённый вход.');if(!state)paint();else paintSync();return false;}
  if(quiet)quietRefreshes++;else foregroundRefreshes++;
  const ticket=++refreshId,id=ctx.id,user=ctx.user;
  if(!state){loading=true;syncProblem='';paintSync();}
  try{
   const args={p_crew:id};
   let next,nextCompany,nextFinance,nextNotifications;
   if(v3&&snapshot){
    const coherent=await snapshot(id,user);
    if(!coherent?.state||!coherent.company||!coherent.finance||!coherent.notifications)throw Error('Сервер не вернул полный снимок компании.');
    ({state:next,company:nextCompany,finance:nextFinance,notifications:nextNotifications}=coherent);
   }else if(v3)[next,nextCompany,nextFinance,nextNotifications]=await Promise.all([rpc('crew_app_state',args,user),rpc('v3_company_state',args,user),rpc('v3_finance_state',args,user),rpc('v3_notifications',args,user)]);
   else next=await rpc('crew_app_state',args,user);
   if(ticket!==refreshId||!ctx||ctx.id!==id||ctx.user!==user)return false;
   if(!next||next.my_user_id!==user)throw Error('Доступ: не удалось подтвердить данные текущего аккаунта.');
   verifiedContext=true;
   const changed=JSON.stringify([state,company,finance,notifications])!==JSON.stringify([next,nextCompany??null,nextFinance??null,nextNotifications??null]);
   if(quiet&&state&&changed&&protectView()){
    loading=false;syncProblem='На сервере есть изменения. Заверши ввод или открой другой раздел для обновления.';paintSync();return false;
   }
   state=next;company=nextCompany??null;finance=nextFinance??null;notifications=nextNotifications??null;
   lastSync=new Date();loading=false;syncProblem='';needsOnlineCheck=false;
   if(next?.my_role&&ctx.role!==next.my_role){closeEstimate();ctx={...ctx,role:next.my_role};}
   if(linkedObject){const linked=pickObject(linkedObject);const id=mergedTarget(linkedObject)??linked?.merged_into??linked?.id;if(id&&pickObject(id)){view='object';activeObject=id;}else say('Этот объект недоступен для текущего аккаунта.');linkedObject=null;}
   if(view!=='editor'&&(!quiet||changed))paint();else if(changed)refreshChrome();
   paintSync();return true;
  }catch(e){
   if(ticket===refreshId&&ctx?.id===id&&ctx.user===user){
    loading=false;
    syncProblem=errorText(e)+' Отображаются ранее загруженные данные; актуальность не подтверждена.';if(offlineV31)needsOnlineCheck=true;
    // A permission loss is distinct from a temporary network interruption.
    // Never leave another person's or revoked company's data on screen.
    if(offlineV31&&expired()||['42501','PGRST301','PGRST303'].includes(e?.code)||/permission|denied|not allowed|forbidden|member|доступ|срок входа/i.test(String(e?.message||''))){if(offlineV31)lockCompanyData();else{state=null;company=null;finance=null;notifications=null;lastSync=null;}syncProblem='Доступ к данным не подтверждён. Войди заново или обратись к руководителю.';paint();}
    else if(!state)paint();
    if(!quiet)say(errorText(e));
    paintSync();
   }
   return false;
  }finally{if(quiet)quietRefreshes--;else foregroundRefreshes--;}
 }
 function enter(next){
  const first=!ctx||ctx.id!==next.id||ctx.user!==next.user;
  ctx=next;
  if(!first){if(next.initialView)switchView(next.initialView);else refresh({quiet:true});return;}
  if(first){closeEstimate();statisticsFilter=newStatisticsFilter();++refreshId;if(offlineV31){retireVault();verifiedContext=false;needsOnlineCheck=false;}state=null;company=null;finance=null;notifications=null;linkedObject=next.object??null;view=next.initialView??(v3&&next.role==='lead'?'leader-home':'home');activeObject=null;editor=null;historyDay=null;objectFilters.clear();lastSync=null;loading=true;syncProblem='';dirty=false;draft=offlineV31?null:read(storage('draft'));say();}
  paint();void refresh();
 }
 function leave(){closeEstimate();statisticsFilter=newStatisticsFilter();++refreshId;let pending=Promise.resolve(true);if(offlineV31){pending=retireVault();verifiedContext=false;needsOnlineCheck=false;}ctx=null;state=null;company=null;finance=null;notifications=null;draft=null;editor=null;linkedObject=null;lastSync=null;loading=false;syncProblem='';dirty=false;objectFilters.clear();say();syncStatus.textContent='';head.replaceChildren();content.replaceChildren();nav.replaceChildren();return pending;}
 function paint(){
  dirty=false;refreshChrome();paintSync();
  if(!state){content.replaceChildren(h('section',{},caption(view==='history'?'Корпоративный журнал':'Бригада'),p(loading?'Загружаю данные компании…':'Данные компании не загружены. Обнови данные, чтобы продолжить.'),loading?null:button('Обновить',()=>refresh())));return;}
  if(v3&&company?.enabled===false){content.replaceChildren(companyActivationView());return;}
  const admin=()=>{const here=ctx;return v3LeaderView({view,ctx,state,company,finance,notifications,h,p,caption,button,label,action,act,rpc,refresh,say,switchView,reportCard,amountText,dayText,manage,exportCompany:()=>exportHistory(true),showEstimate,paymentNamespace:namespace,paymentCurrent:()=>ctx?.id===here.id&&ctx?.user===here.user&&ctx?.role==='lead'&&verifiedContext&&!expired()&&navigator.onLine!==false});};
  const routes={home:homeView,'leader-home':isLead()?admin:homeView,objects:objectsView,object:objectView,history:historyView,crew:v3&&isLead()?admin:crewView,catalog:v3&&isLead()?admin:masterCatalogView,finance:admin,statistics:statisticsView,drafts:draftsView,notifications:notificationView,editor:editorView,report:reportView};
  content.replaceChildren(routes[view]());
 }
 const act=(el,fn,success)=>async event=>{
  event?.preventDefault();if(!ctx||el.disabled)return;
  if(offline()){say('Нет интернета. Действие не отправлено. Локальный черновик не является начислением.');return;}
  const here=ctx;
  el.disabled=true;pendingActions++;say();
  try{await fn();if(ctx?.id!==here.id||ctx?.user!==here.user)return;const synced=await refresh();if(ctx?.id===here.id&&ctx?.user===here.user&&success)say(success+(synced?'':' Не удалось обновить экран; повтори обновление, а не сохранение.'));}
  catch(e){if(ctx?.id===here.id&&ctx?.user===here.user)say(errorText(e));}
  finally{pendingActions--;el.disabled=false;}
 };
 function action(title,name,args,success){
  const b=button(title,null);
  b.onclick=act(b,()=>rpc(name,args,ctx.user),success);return b;
 }
 function companyActivationView(){
  const activate=button('Включить общий учёт 3.0',null,'primary crew-wide');
  if(isLead())activate.onclick=event=>{
   if(!window.confirm('Включить учёт компании 3.0? Старые личные расценки и записи сохранятся, но новые работы по этой бригаде нужно будет вносить через 3.0.'))return;
   return act(activate,()=>rpc('v3_enable_company',{p_crew:ctx.id},ctx.user),'Общий учёт компании включён.')(event);
  };
  return h('section',{},caption('Переход на Сдельщик 3.0'),p('Существующая бригада ещё не подключена к общему учёту компании.'),
   p('Старые записи и личные расценки не удаляются и не становятся общими. Новый общий прайс применяется только к новым работам.'),
   isLead()?h('div',{},p('После включения новые работы в этой компании можно вносить только через 3.0.'),activate):p('Попроси руководителя включить общий учёт 3.0. До этого новые работы в компании не принимаются.'),
   button('Обновить',()=>refresh(),'quiet'));
 }
 function statisticsView(){
  if(!statisticsEnabled()||isLead())return homeView();
  const key=storage('statistics-goal');
  return mountStatistics({scope:'company',scale:100,rows:companyStatisticsRows(finance,myId(),id=>pickObject(id)?objectTitle(pickObject(id)):null),goal:(offlineV31?vault?.read('statistics-goal'):read(key))??0,setGoal:async value=>offlineV31?(await ensureVault()&&await localWrite('statistics-goal',value)):write(key,value),filter:statisticsFilter,back:()=>switchView('home'),unavailable:!finance});
 }
 function homeView(){
  const reports=actorReports(),s=earnSummary(v3?reports.filter(r=>ownAccrual(r.id)).map(r=>({...r,my_amount_kopecks:ownAccrual(r.id).amount_kopecks,my_unknown_count:ownAccrual(r.id).unknown_count})):reports,localDay());
  const own=asArray(finance?.members).find(m=>m.user_id===myId());
  return h('section',{class:'crew-home'},caption('Мой заработок'),v3?h('strong',{class:'crew-tag'},'Корпоративный журнал · '+ctx.name):null,
   h('div',{class:'crew-earn'},h('div',{},p('Сегодня'),h('strong',{class:'crew-today'},amountText(s.today))),h('div',{},p('За месяц'),h('strong',{},amountText(s.month)))),
   s.unknown?p('За месяц без расценки: '+s.unknown+'. Эти работы не входят в сумму.'):null,
   v3&&own?p('Осталось получить: '+amountText(Math.max(0,Number(own.balance_kopecks)))+' · Выплачено: '+amountText(own.paid_kopecks)+' (за всё время)'+(Number(own.balance_kopecks)<0?' · Аванс: '+amountText(-Number(own.balance_kopecks)):'')):null,
   v3?p('Расчёт по прайсу компании. Вкладка «Финансы» показывает отдельно согласованные начисления и выплаты. Личные записи вне компании не входят.'):null,
   button(draft?'Продолжить черновик':'Добавить работы',()=>startEditor('create'),'primary crew-wide'),
   v3?button('Прикинуть заработок',showEstimate,'quiet crew-wide'):null,
   offlineV31?button('Локальные черновики'+(drafts.length?' ('+drafts.length+')':''),()=>openDrafts(),'quiet'):null,
   h('div',{class:'crew-shortcuts'},button('Объекты',()=>switchView('objects')),button('Бригада',()=>switchView('crew'))),
   v3&&statisticsEnabled()&&!isLead()?button('Моя статистика',()=>switchView('statistics')):null,
   canRecover()&&company?.enabled&&!company?.has_recovery?h('div',{class:'crew-card v3-access-setup'},
    h('strong',{},'Сохрани доступ на другой телефон'),p('Вход уже настроен. Создай личную ссылку, чтобы не потерять историю при смене телефона.'),
    button('Настроить восстановление',()=>showRecovery(),'primary')):null,
   h('h3',{},'Последние записи'),...reports.slice(0,4).map(r=>reportCard(r,true)),
   reports.length?button('Вся история',()=>switchView('history')):p('Пока нет записей. Сохрани первую работу.'));
 }
 function reportCard(r,privateView=false,detailed=false){
  const own=r.owner_id===myId(),list=asArray(r.participants);
  const title=objectTitle(pickObject(r.object_id));
  return h('article',{class:'crew-card'},h('div',{class:'crew-card-title'},h('strong',{},title),h('small',{},dayText(r.work_date))),
   p(asArray(r.items).map(labelItem).join(' · '),'crew-lines'),
   v3&&detailed?p(reportMeta(r)):null,
   v3&&detailed?asArray(r.items).map(i=>{const line=rateLine(r,i);return line?p(publicKind(i.kind)+' · '+line):null;}):null,
   p(list.map(x=>x.name??member(x.user_id)?.name??'Мастер').join(', ')||member(r.owner_id)?.name||''),
   privateView?p((v3&&!ownAccrual(r.id)?'Моя старая личная доля: ':'Моя доля: ')+(knownAmount(crewAmount(r))==null?'—':amountText(crewAmount(r)))+((v3?ownAccrual(r.id)?.unknown_count:r.my_unknown_count)?' · Без расценки: '+(v3?ownAccrual(r.id)?.unknown_count:r.my_unknown_count):'')):null,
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
    ...filtered.map(r=>reportCard(r,true,true)),...(!filtered.length?[p('Записей пока нет.')]:[]));
  }
  draw();
  date.onchange=()=>{historyDay=date.value||null;say();draw();};
  const form=h('form',{},label('Дата работ',date),
   h('div',{class:'field-row'},h('button',{class:'primary'},'Добавить работы за этот день'),
    button('Все даты',()=>{historyDay=null;date.value=localDay();say();draw();})));
  form.onsubmit=event=>{event.preventDefault();if(date.value&&date.value<=localDay())startEditor('create',null,null,date.value);};
  return h('section',{},caption('История'),p('Корпоративный журнал · '+ctx.name+'. Твои записи и совместные работы. Чужие расценки не показываются.'),form,list,
   reports.length?button('Экспорт JSON',()=>exportHistory(false)):null);
 }
 async function exportHistory(companyWide){
  if(!ctx||exporting||companyWide&&(!v3||!isLead()))return;
  if(protectView()){say('Сначала сохрани или заверши редактирование, чтобы выгрузить актуальные данные.');return;}
  const here=ctx;exporting=true;say('Проверяю актуальность данных перед экспортом…');
  try{
   const synced=await refresh();
   if(ctx?.id!==here.id||ctx?.user!==here.user)return;
   if(!synced||!state||companyWide&&!isLead()){say('Экспорт отменён: не удалось получить или подтвердить актуальные данные сервера. Проверь соединение и повтори.');return;}
   downloadHistory(companyWide);say('Экспорт выполнен из актуального снимка сервера.');
  }finally{exporting=false;}
 }
 function downloadHistory(companyWide){
  if(companyWide&&(!v3||!isLead()))return;
  const ownOnly=companyWide?asArray(state.reports):actorReports();
  let data;
  if(!v3)data={schema:'sdelshchik-v2-crew-history',exportedAt:new Date().toISOString(),reports:ownOnly};
  else{
   const itemData=(r,i,history=false)=>{
    // Company-wide export never includes legacy/personal rates, even when the
    // current leader happens to be that legacy report's owner.
    const rate=history?(!companyWide&&r.owner_id===myId()?i.rate_kopecks:undefined):visibleRate(r,i,{forCompanyExport:companyWide});
    return {kind:i.kind,unit:i.unit,quantity:i.quantity,...(rate!==undefined?{rate_kopecks:rate}:{})};
   };
   const reports=ownOnly.map(r=>({id:r.id,object_id:r.object_id,object_name:pickObject(r.object_id)?.name,owner_id:r.owner_id,author_name:authorName(r)??actorTitle(r.owner_id,null),work_date:r.work_date,created_at:r.created_at??asArray(r.history).find(v=>v.version===1)?.created_at??null,note:r.note,version:r.version,company:!!r.company,
    items:asArray(r.items).map(i=>itemData(r,i)),participants:asArray(r.participants).map(x=>({user_id:x.user_id,name:x.name??member(x.user_id)?.name,status:x.status})),
    ...(!companyWide?{my_amount_kopecks:crewAmount(r),my_unknown_count:ownAccrual(r.id)?.unknown_count??r.my_unknown_count}:{}),
    ...((companyWide||r.owner_id===myId())?{history:asArray(r.history).map(v=>({version:v.version,actor_id:v.actor_id,actor_name:v.actor_name,created_at:v.created_at,snapshot:{work_date:v.snapshot?.work_date,note:v.snapshot?.note,items:asArray(v.snapshot?.items).map(i=>itemData(r,i,true))}}))}:{})
   }));
   const allowed=x=>companyWide||x.user_id===myId();
   const ownFinance={accruals:asArray(finance?.accruals).filter(allowed),accrual_history:asArray(finance?.accrual_history).filter(allowed),payments:asArray(finance?.payments).filter(allowed)};
   data={schema:'sdelshchik-v3-crew-history',exportedAt:new Date().toISOString(),synchronizedAt:lastSync?.toISOString(),company:{id:ctx.id,name:ctx.name},scope:companyWide?'company':'master',reports,...ownFinance,...(companyWide?{objects:asArray(state.objects),plans:asArray(state.plans)}:{})};
  }
  const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob),a=h('a',{href:url,download:(v3?'sdelshchik-v3-'+(companyWide?'company':'master'):'sdelshchik-v2-crew')+'-history.json'});
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
 }
 // The same pending request is used by the object list and the work
 // editor; a reload or a lost response must retry the exact original payload.
 const pendingObject=()=>ctx&&localRead('object-create-pending');
 function normalizeInitialPlans(rows){
  const used=new Set();
  return rows.map(row=>{
   const kind=row.kind.trim(),unit=row.unit.trim(),quantity=Number(row.quantity),key=JSON.stringify([kind,unit]);
   if(!kind||!unit||!(quantity>0&&quantity<=1000000000)||!/^(?:\d+|\d*\.\d{1,3})$/.test(String(row.quantity)))throw Error('Заполни вид работы, единицу и плановое количество больше нуля у каждой позиции.');
   if(used.has(key))throw Error('Объедини одинаковые виды работ с одной единицей измерения.');used.add(key);
   return {kind,unit,quantity};
  });
 }
 async function createObjectOnce(name,plans){
  const here=ctx;if(offline())throw Error('Создание объекта доступно только с интернетом.');if(offlineV31&&!await ensureVault())throw Error('Создание объекта отменено: черновик не защищён.');if(ctx?.id!==here.id||ctx?.user!==here.user)throw Error('Доступ изменился.');const prior=localRead('object-create-pending'),payload={name,plans};
  if(prior&&JSON.stringify({name:prior.name,plans:prior.plans})!==JSON.stringify(payload))throw Error('Сначала повтори незавершённое создание объекта. Открой раздел «Объекты».');
  const request=prior??{...payload,key:crypto.randomUUID()};
  if(!await localWrite('object-create-pending',request))throw Error('Не удалось сохранить черновик объекта на устройстве. Проверь доступ к хранилищу и повтори.');
  const clear=async()=>{if(ctx?.id===here.id&&ctx?.user===here.user&&localRead('object-create-pending')?.key===request.key)await localWrite('object-create-pending',null);};
  try{
   const result=await rpc('v3_create_object_with_plan',{p_crew:here.id,p_name:name,p_plans:plans,p_key:request.key},here.user);
   const id=typeof result==='string'?result:result?.id;
   if(!id)throw Error('Ответ сервера на создание объекта не подтверждён.');
   await clear();return id;
  }catch(err){
   // A definite validation/access failure rolls back the SQL request. An
   // uncertain transport failure or request conflict preserves it for retry.
   if(['22023','42501','22P02','PGRST202','42883'].includes(err?.code)){await clear();throw err;}
   throw Error('Ответ сервера не подтверждён. Повтори создание объекта: дубль не появится.');
  }
 }
 function objectNameWarning(name,choose){
  const box=h('div',{class:'crew-object-matches','aria-live':'polite'});
  let list=asArray(state?.objects),signature='',accepted=false;
  const candidates=()=>objectMatches(list,name.value);
  const draw=()=>{
   const found=candidates(),nextSignature=JSON.stringify([name.value.trim(),...found.map(x=>x.id).sort()]);
   if(nextSignature===signature)return;
   signature=nextSignature;accepted=false;
   const consent=h('input',{type:'checkbox',onchange:ev=>{accepted=ev.target.checked;}});
   box.replaceChildren(...(found.length?[p('Похожий объект уже есть. Выбери его или подтверди создание отдельного объекта.','crew-notice'),
    ...found.map(x=>button(objectLabel(x,list),()=>choose(x.id),'quiet crew-object-button')),
    h('label',{class:'crew-check'},consent,'Это другой объект, создать отдельно')]:[]));
  };
  name.addEventListener('input',draw);
  draw();
  return {box,async check(){
   // Recheck the latest server snapshot before allocating a fresh request.
   // A retry of an already allocated idempotency key bypasses the prompt.
   if(pendingObject())return;
   const here=ctx,query=name.value.trim();
   const fresh=await rpc('crew_app_state',{p_crew:here.id},here.user);
   if(ctx?.id!==here.id||ctx?.user!==here.user||name.value.trim()!==query)throw Error('Объект или компания изменились. Проверь выбор и повтори.');
   list=asArray(fresh?.objects);draw();
   if(candidates().length&&!accepted)throw Error('Выбери существующий объект или отметь «Это другой объект, создать отдельно».');
  }};
 }
 function objectManagement(){
  if(!v3){
   const name=h('input',{required:true,maxlength:'100'}),form=h('form',{},label('Название объекта',name));
   const b=h('button',{class:'primary'},'Создать объект');form.append(b);
   form.onsubmit=act(b,async()=>{if(!name.value.trim())throw Error('Укажи название объекта.');await rpc('create_work_object',{p_crew:ctx.id,p_name:name.value.trim()},ctx.user);},'Объект создан.');
   return form;
  }
  const pending=pendingObject(),leader=isLead();
  const name=h('input',{required:true,maxlength:'120',value:pending?.name??''});
  const rows=leader?asArray(pending?.plans).map(x=>({...x})):[],list=h('div',{class:'crew-initial-plans'}),options=catalog();
  const warning=objectNameWarning(name,async id=>{const here=ctx;const synced=await refresh();if(ctx?.id===here.id&&ctx?.user===here.user){if(synced===false||!pickObject(id)){say('Не удалось обновить список объектов. Повтори после восстановления связи.');return;}switchView('object',id);}});
  const form=h('form',{'data-testid':'v3-create-object-form'},label('Название объекта',name),warning.box);
  const help=p('Ответ сервера не подтверждён. Повтори сохранение: объект и план не продублируются.','crew-muted crew-send-help');help.hidden=!pending;
  const b=h('button',{class:'primary crew-wide'},'Создать объект');
  const lock=locked=>{
   for(const control of form.querySelectorAll('input,select,button'))if(control!==b)control.disabled=locked;
   b.textContent=locked?'Повторить создание объекта':'Создать объект';help.hidden=!locked;
  };
  if(leader){
   const plus=button('+ Добавить вид работы',()=>{
    if(rows.length>=50)return;rows.push({kind:'',unit:'шт.',quantity:''});drawRows();list.lastElementChild?.querySelector('input')?.focus();
   },'quiet');
   function drawRows(){
    list.replaceChildren(...rows.map((row,index)=>{
     const kind=h('input',{required:true,maxlength:'100',value:row.kind,placeholder:'Например, монтаж дверей','aria-label':'Вид работы, план '+(index+1)});
     const unit=h('input',{required:true,maxlength:'20',value:row.unit,'aria-label':'Единица, план '+(index+1)});
     const qty=h('input',{required:true,type:'number',inputmode:'decimal',min:'.001',max:'1000000000',step:'.001',value:row.quantity,'aria-label':'Количество, план '+(index+1)});
     const selected=options.findIndex(c=>c.kind===row.kind&&c.unit===row.unit);
     const pick=h('select',{'aria-label':'Прайс, план '+(index+1)},h('option',{value:''},'Выбрать из прайса или вписать ниже'),...options.map((c,i)=>h('option',{value:String(i)},c.kind+' · '+c.unit+(c.category?' · '+c.category:''))));
     pick.value=selected<0?'':String(selected);
     pick.onchange=()=>{const c=pick.value===''?null:options[Number(pick.value)];if(!c)return;row.kind=kind.value=c.kind;row.unit=unit.value=c.unit;qty.focus();};
     const sync=()=>{const i=options.findIndex(c=>c.kind===row.kind&&c.unit===row.unit);pick.value=i<0?'':String(i);};
     kind.oninput=()=>{row.kind=kind.value;const matches=options.filter(c=>c.kind===kind.value.trim());if(matches.length===1)row.unit=unit.value=matches[0].unit;sync();};
     unit.oninput=()=>{row.unit=unit.value;sync();};qty.oninput=()=>{row.quantity=qty.value;};
     return h('fieldset',{class:'crew-item'},h('legend',{},'План '+(index+1)),options.length?label('Прайс компании',pick):null,label('Вид работы',kind),h('div',{class:'field-row'},label('Единица измерения',unit),label('Всего нужно выполнить',qty)),button('Убрать позицию',()=>{rows.splice(index,1);drawRows();},'quiet'));
    }));plus.disabled=rows.length>=50;
   }
   drawRows();
   form.append(h('h3',{},'План работ (необязательно)'),p('Добавь нужные виды и общий объём. План можно дополнить позже; мастера увидят выполненное и остаток.'),list,plus);
  }else if(pending?.plans?.length){
   form.append(p('Незавершённый план объекта может сохранить только руководитель.'));
   b.disabled=true;
  }
  form.append(b,help);
  if(pending)lock(true);
  form.onsubmit=act(b,async()=>{
   if(!name.value.trim())throw Error('Укажи название объекта.');
   const identity=ctx,plans=normalizeInitialPlans(rows);
   await warning.check();
   lock(true);
   try{
    const id=await createObjectOnce(name.value.trim(),plans);
    if(ctx?.id===identity.id&&ctx?.user===identity.user){view='object';activeObject=id;}
   }catch(err){lock(!!pendingObject());throw err;}
  },'Объект и план сохранены.');
  return form;
 }
 function objectsView(){
  const rows=asArray(state.objects),objects=archived=>rows.filter(o=>!!o.archived_at===archived&&!(v3&&(o.merged_into||mergedTarget(o.id)))).map(o=>button(objectTitle(o),()=>switchView('object',o.id),'crew-object-button'));
  const old=objects(true);
  return h('section',{},caption('Объекты'),v3?button('Обновить',()=>refresh(),'quiet'):null,v3&&isLead()?button('Экспорт компании JSON',()=>exportHistory(true),'quiet'):null,...objects(false),!rows.some(o=>!o.archived_at)?p(isLead()||v3?'Создай первый действующий объект.':'Руководитель ещё не добавил объекты.'):null,
   old.length?h('details',{},h('summary',{},'Архив ('+old.length+')'),...old):null,
   (v3||isLead())?h('details',{open:v3&&pendingObject()?true:null},h('summary',{},'Новый объект'),objectManagement()):null);
 }
 function planForm(object){
  const kind=h('input',{required:true,maxlength:'100',...(v3?{list:'v3-plan-kind'}:{})}),unit=h('input',{required:true,maxlength:'20',value:'шт.'}),qty=h('input',{type:'number',inputmode:'decimal',min:'.001',max:'1000000000',step:'.001',required:true});
  const form=h('form',{},label('Вид работы (как в записи)',kind),h('div',{class:'field-row'},label('Единица',unit),label('Плановое количество',qty)));
  const save=h('button',{class:'primary'},'Сохранить план');if(v3){form.append(h('datalist',{id:'v3-plan-kind'},...catalog().map(c=>h('option',{value:c.kind}))));kind.oninput=()=>{const rows=catalog().filter(c=>c.kind===kind.value.trim());if(rows.length===1)unit.value=rows[0].unit;};}
  form.append(save);
  form.onsubmit=act(save,()=>rpc('crew_set_plan',{p_object:object.id,p_kind:kind.value.trim(),p_qty:qty.valueAsNumber,p_unit:unit.value.trim()},ctx.user),'План сохранён.');return form;
 }
 function planProgress(row,planned){
  const target=Number(planned.quantity),done=Number(row.quantity),value=Math.round(done*10000/target)/100,excess=Math.max(0,Math.round((done-target)*1000)/1000);
  const progress=h('progress',{class:'v3-progress'+(excess?' v3-over':'') ,max:target,value:Math.min(done,target),'aria-label':publicKind(row.kind)+' '+fmt.format(done)+' из '+fmt.format(target)});
  return h('div',{class:'v3-plan'+(excess?' v3-over':'')},p(fmt.format(done)+' из '+fmt.format(target)+' '+row.unit+' · '+fmt.format(value)+'%'),progress,p(excess?'Превышение: '+fmt.format(excess)+' '+row.unit:'Осталось: '+fmt.format(Math.max(0,target-done))+' '+row.unit,excess?'v3-excess':'crew-muted'));
 }
 function objectReportFilter(reports){
  const people=asArray(state.members),person=h('select',{'aria-label':'Мастер'},h('option',{value:''},'Все мастера'),...people.map(m=>h('option',{value:m.id},m.name||(m.role==='lead'?'Руководитель':'Мастер')))),date=h('input',{type:'date'}),out=h('div');
  const remembered=objectFilters.get(activeObject)??{};
  const exactKey=i=>JSON.stringify([i.kind,i.unit]);
  const kinds=[...totals(reports,undefined,true).values()];
  const work=h('select',{'aria-label':'Виды в детализации'},h('option',{value:''},'Все виды работ'),...kinds.map(i=>h('option',{value:exactKey(i)},publicKind(i.kind)+' · '+i.unit)));
  person.value=remembered.person??'';date.value=remembered.date??'';work.value=remembered.work??'';
  const matches=i=>!work.value||exactKey(i)===work.value;
  const draw=()=>{objectFilters.set(activeObject,{person:person.value,date:date.value,work:work.value});const filtered=reports.filter(r=>(!date.value||r.work_date===date.value)&&(!person.value||r.owner_id===person.value||asArray(r.participants).some(x=>x.user_id===person.value))&&asArray(r.items).some(matches));out.replaceChildren(...(filtered.length?filtered.map(r=>reportCard({...r,items:asArray(r.items).filter(matches)})):[p('За выбранный период работ нет.')]));};
  date.onchange=person.onchange=work.onchange=draw;draw();
  const element=h('div',{},label('Фильтр по видам',work),h('div',{class:'field-row'},label('Мастер',person),label('Дата работ',date)),out);
  return {element,selectKind:i=>{const key=exactKey(i);if(!Array.from(work.options).some(o=>o.value===key))work.append(h('option',{value:key},publicKind(i.kind)+' · '+i.unit));work.value=key;person.value='';date.value='';draw();element.scrollIntoView({block:'start'});work.focus({preventScroll:true});}};
 }
 function planHistory(object){
  const rows=asArray(company?.object_audit).filter(a=>a.action==='plan_change'&&(a.target_id===object.id||a.object_id===object.id));
  if(!rows.length)return null;
  const qty=x=>!x||x.active===false?'Нет плана':x.quantity==null?'Нет плана':fmt.format(Number(x.quantity))+' '+(x.unit??'');
  return h('details',{},h('summary',{},'История изменений плана'),...rows.map(a=>h('article',{class:'crew-card'},
   h('strong',{},publicKind(a.next?.kind??a.previous?.kind??'Работа')+' · '+(a.next?.unit??a.previous?.unit??'')),
   p(qty(a.previous)+' → '+qty(a.next),'crew-lines'),p('Автор: '+actorTitle(a.actor_id,a.actor_name,'Руководитель')+' · '+recordedAt(a.created_at)))));
 }
 function objectView(){
  const selected=pickObject(activeObject),alias=selected?.merged_into??mergedTarget(activeObject);
  const object=alias?pickObject(alias):selected;
  if(!object)return h('section',{},caption('Объект не найден'),button('К объектам',()=>switchView('objects')));
  const reports=asArray(state.reports).filter(r=>r.object_id===object.id).sort((a,b)=>b.work_date.localeCompare(a.work_date));
  const all=totals(reports,undefined,v3),today=totals(reports,localDay(),v3), planRows=asArray(state.plans).filter(x=>x.object_id===object.id),reportFilter=v3?objectReportFilter(reports):null;
  const tallyKey=v3?(kind,unit)=>JSON.stringify([kind,unit]):keyFor;
  const entries=new Map(all);for(const q of planRows){const k=tallyKey(q.kind,q.unit);if(!entries.has(k))entries.set(k,{...q,quantity:0});}
  const planMap=new Map(planRows.map(x=>[tallyKey(x.kind,x.unit),x]));
  const lines=[...entries].map(([key,row])=>{
   const planned=planMap.get(key), unit=row.unit, done=fmt.format(row.quantity)+' '+unit;
   return h('li',{},h('strong',{},publicKind(row.kind)),
    p('Сегодня '+fmt.format(today.get(key)?.quantity??0)+' '+unit+' · Всего '+done),
    planned?(v3?planProgress(row,planned):p('План '+fmt.format(+planned.quantity)+' '+unit+' · Осталось '+fmt.format(Math.max(0,+planned.quantity-row.quantity))+' '+unit)):null,
    v3?button('Записи: '+publicKind(row.kind),()=>reportFilter.selectKind(row),'quiet'):null,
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
  return h('section',{},caption(objectTitle(object)),button('Все объекты',()=>switchView('objects'),'quiet'),v3?button('Обновить',()=>refresh(),'quiet'):null,share,
   object.archived_at?p('В архиве'):button('Добавить работы',()=>startEditor('create',null,object.id),'primary crew-wide'),
   v3&&isLead()?v3ObjectControls({ctx,state,company,object,h,p,button,label,act,rpc,refresh,say,switchView}):null,
   isLead()&&!object.merged_into?action(object.archived_at?'Вернуть из архива':'Архивировать','set_object_archive',{p_object:object.id,p_archive:!object.archived_at},object.archived_at?'Объект возвращён.':'Объект перенесён в архив. Работы сохранены.'):null,
   h('h3',{},'Выполнено'),lines.length?h('ul',{class:'crew-list'},...lines):p('Работ пока нет.'),
   isLead()&&!object.archived_at?h('details',{},h('summary',{},'Задать или изменить план'),planForm(object)):null,
   v3&&isLead()?planHistory(object):null,
   h('h3',{},'Кто работал'),...(v3?[]:reports.map(r=>reportCard(r))),reportFilter?.element??null,
   h('h3',{},'Комментарии'),...comments.map(c=>h('article',{class:'crew-card'},h('strong',{},actorTitle(c.author_id,c.author_name)),p(c.body,'crew-lines'))),
   object.archived_at?null:form);
 }
 function masterCatalogView(){
  return h('section',{},caption('Прайс бригады'),button('Обновить',()=>refresh(),'quiet'),p('Расценки устанавливает руководитель. Новая цена действует только для новых работ.'),...catalog().map(c=>h('article',{class:'crew-card'},h('strong',{},c.kind),p((c.category?c.category+' · ':'')+c.unit+' · '+(c.rate_kopecks==null?'Цена не задана':amountText(c.rate_kopecks)+' за ед.')))),!catalog().length?p('Руководитель ещё не добавил расценки. Можно вносить дополнительные работы без цены.'):null,button('Добавить работы',()=>startEditor('create'),'primary crew-wide'));
 }
 function showRecovery(){
  if(!canRecover())return;
  switchView('crew');
  // May still be loading on a profile-to-dashboard transition; the next
  // refresh renders the same crew screen. Once visible, focus the heading.
  content.querySelector('#v3-recovery-heading')?.focus({preventScroll:true});
  content.querySelector('#v3-recovery-heading')?.scrollIntoView({block:'start'});
 }
 function recoverySection(){
  const output=h('div',{class:'v3-recovery-secret','aria-live':'polite'}),issue=button(company?.has_recovery?'Заменить код восстановления':'Создать код восстановления',null,'primary');
  issue.onclick=async()=>{
   if(issue.disabled||!canRecover())return;
   if(company?.has_recovery&&!window.confirm('Новый код отменит старый. У тебя будет одна действующая ссылка. Создать новый код?'))return;
   const identity=ctx;issue.disabled=true;say();
   try{const token=await rpc('v3_issue_recovery',{p_crew:identity.id},identity.user);if(ctx?.id!==identity.id||ctx?.user!==identity.user||!output.isConnected)return;
    if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw Error('Не удалось получить код восстановления.');
    const url=new URL(location.pathname,location.origin);url.searchParams.set('open','join');url.hash='recover='+token;
    const field=h('textarea',{rows:'4',readonly:true,autocomplete:'off',spellcheck:'false','aria-label':'Ссылка восстановления'});field.value=url.href;
    const copy=button('Скопировать ссылку',async()=>{try{await navigator.clipboard.writeText(field.value);say('Ссылка скопирована. Сохрани её в своём менеджере паролей.');}catch{field.focus();field.select();say('Скопируй выделенную ссылку вручную.');}},'primary');
    output.replaceChildren(p('Сохрани эту ссылку сейчас: она показывается только при создании. Кто знает ссылку, может перенести твою рабочую учётную запись. Не отправляй её руководителю и никому другому.'),field,copy,
     button('Я сохранил ссылку',()=>{output.replaceChildren();issue.disabled=false;say('Готово. Для входа на другом телефоне открой сохранённую ссылку.');},'quiet'));
    company={...company,has_recovery:true};issue.textContent='Заменить код восстановления';
   }catch(e){if(ctx?.id===identity.id&&ctx?.user===identity.user)say(errorText(e));issue.disabled=false;}
  };
  return h('div',{class:'crew-card v3-access-setup'},h('h3',{id:'v3-recovery-heading',tabindex:'-1'},'Восстановление доступа'),
    p('Сейчас вход сохранён в этом браузере. На другом устройстве открой личную ссылку или вставь её в форму «Восстановить свой доступ».'),
    p('Ссылка одноразовая, действует 180 дней. После переноса старый телефон потеряет доступ к этой компании, а работы и расчёты останутся. На новом телефоне создай следующую ссылку.'),
    company?.has_recovery?p('Действующая ссылка уже создана. Если не сохранил её, замени код, пока доступ здесь не потерян.'):p('Ссылка ещё не создана. Сохрани её до очистки данных браузера или смены устройства.'),
    issue,output);
 }
 function crewView(){
  return h('section',{},caption('Бригада'),h('h3',{},ctx.name),
   canRecover()?recoverySection():null,
   ...asArray(state.members).map(m=>h('div',{class:'crew-member'},h('strong',{},m.name||(m.role==='lead'?'Руководитель':'Мастер')),h('small',{},m.role==='lead'?'Руководитель':'Мастер'))),
   isLead()?button('Приглашения и настройки',manage):button('Настройки бригады',manage));
 }
 function v3NoticeCard(n){
  const data=n.payload??{};let heading='Новое событие',details='',route='finance',id=null;
  switch(n.kind){
   case 'payment_created':heading='Новая выплата';details=amountText(data.amount_kopecks)+(data.previous_balance_kopecks!=null?' · Долг до выплаты: '+amountText(data.previous_balance_kopecks):'')+(data.projected_balance_kopecks!=null?' · После подтверждения: '+amountText(data.projected_balance_kopecks):'');break;
   case 'payment_confirmed':heading='Выплата подтверждена';details=amountText(data.amount_kopecks);break;
   case 'payment_disputed':heading='Выплата оспорена';details=amountText(data.amount_kopecks);break;
   case 'payment_cancelled':heading='Выплата отменена';details=amountText(data.amount_kopecks)+(data.note?' · '+data.note:'');break;
   case 'object_created_by_master':case 'object_created':heading='Мастер создал объект';route='object';id=data.object_id;details=pickObject(id)?objectTitle(pickObject(id)):data.object_name??'Новый объект';break;
   case 'unknown_work_added':heading='Работа без согласованной цены';route='report';id=data.report_id;details=(objectTitle(pickObject(data.object_id)))+' · '+asArray(data.items).map(labelItem).join(' · ');break;
   case 'report_edited':heading='Мастер изменил запись';route='report';id=data.report_id;
    details=[objectTitle(pickObject(data.object_id)),...reportChangeLines(data.before,data.after)].join('\n');break;
   case 'proposal_created':case 'proposal_accepted':case 'proposal_rejected':{
    heading=n.kind==='proposal_created'?'Предложено исправление':n.kind==='proposal_accepted'?'Исправление принято':'Исправление отклонено';
    route='report';id=data.report_id;
    const q=asArray(state.proposals).find(x=>x.id===data.proposal_id),r=pickReport(id),fallback=proposalSnapshots(r,q);
    const before=data.before??fallback.before,after=data.after??fallback.after??(data.items?{items:data.items}:null);
    const label=n.kind==='proposal_created'?'Предлагается':n.kind==='proposal_accepted'?'Стало':'Предлагалось';
    details=[pickObject(data.object_id??r?.object_id)?objectTitle(pickObject(data.object_id??r?.object_id)):'Запись',...reportChangeLines(before,after,label),data.proposal_note||q?.note?'Причина: '+(data.proposal_note||q.note):null].filter(Boolean).join('\n');break;
   }
   case 'rate_proposal_created':heading='Предложена расценка';details=(data.kind??'')+' · '+amountText(data.rate_kopecks)+' за '+(data.unit??'ед.');break;
   case 'rate_proposal_accepted':heading='Расценка согласована';details=(data.kind??'')+' · '+amountText(data.rate_kopecks)+' за '+(data.unit??'ед.');break;
   case 'rate_proposal_rejected':heading='Расценка отклонена';details=data.kind??'';break;
   case 'catalog_changed':heading='Изменён прайс';route='catalog';details=(data.kind??'')+' · '+(data.active===false?'Работа скрыта':data.rate_kopecks==null?'Без цены':amountText(data.rate_kopecks)+' за '+(data.unit??'ед.'));break;
   case 'plan_exceeded':heading='Превышен план';route='object';id=data.object_id;details=(objectTitle(pickObject(id)))+' · '+(data.kind??'')+': '+fmt.format(Number(data.actual))+' из '+fmt.format(Number(data.planned))+' '+(data.unit??'')+' (+'+fmt.format(Number(data.excess))+')';break;
  }
  const open=button('Открыть',async()=>{const identity=ctx;if(!n.read_at)try{await rpc('v3_mark_notification',{p_id:n.id},ctx.user);if(ctx?.id!==identity.id||ctx?.user!==identity.user)return;n.read_at=new Date().toISOString();notifications={...notifications,unread:Math.max(0,Number(notifications?.unread??asArray(notifications?.notifications).filter(n=>!n.read_at).length+1)-1)};}catch(e){if(ctx?.id===identity.id&&ctx?.user===identity.user)say(errorText(e));return;}if(ctx?.id===identity.id&&ctx?.user===identity.user)switchView(route,id);});
  return h('article',{class:'crew-card'+(!n.read_at?' crew-new':'')},h('strong',{},heading),p(details,'crew-lines'),n.actor_id||n.actor_name?p(actorTitle(n.actor_id,n.actor_name)):null,h('small',{},recordedAt(n.created_at)),open,!n.read_at?action('Прочитано','v3_mark_notification',{p_id:n.id}):null);
 }
 function notificationView(){
  const notices=asArray(state.notifications);
  const extras=v3?asArray(notifications?.notifications):[];
  return h('section',{},caption('Уведомления'),button('Обновить',()=>refresh(),'quiet'),
   notices.length||extras.length?null:p('Новых событий пока нет.'),
   ...extras.map(v3NoticeCard),
   ...notices.map(n=>{
    const report=pickReport(n.report_id), proposal=asArray(state.proposals).find(x=>x.id===n.proposal_id);
    const snapshots=proposalSnapshots(report,proposal),companyProposal=v3&&report?.company&&proposal;
    const change=companyProposal?reportChangeLines(snapshots.before,snapshots.after,n.kind==='proposal_accepted'?'Стало':n.kind==='proposal_rejected'?'Предлагалось':'Предлагается'):[];
    const open=button('Открыть запись',async()=>{if(!n.read_at)try{await rpc('crew_mark_notification',{p_id:n.id},ctx.user);n.read_at=new Date().toISOString();}catch(e){say(errorText(e));return;}if(report)switchView('report',report.id);else paint();});
    return h('article',{class:'crew-card'+(!n.read_at?' crew-new':'')},
     h('strong',{},actorTitle(n.actor_id,n.actor_name)+' '+(noteText[n.kind]??'обновил(а) запись')),
     report?p(objectTitle(pickObject(report.object_id))+(companyProposal?'':' · '+asArray(report.items).map(labelItem).join(' · '))):null,
     companyProposal?change.map(x=>p(x,'crew-lines')):proposal?p('Предложение: '+asArray(proposal.items).map(labelItem).join(' · ')):null,
     companyProposal&&proposal.note?p('Причина: '+proposal.note,'crew-lines'):null,
     h('small',{},v3?recordedAt(n.created_at):dayText(n.created_at?.slice(0,10))),
     report?open:(!n.read_at?action('Прочитано','crew_mark_notification',{p_id:n.id}):null));
   }));
 }
 function reportView(){
  const r=pickReport(activeObject);
  if(!r)return h('section',{},caption('Запись недоступна'),button('К истории',()=>switchView('history')));
  const own=r.owner_id===myId(), rows=asArray(r.participants), mine=rows.find(x=>x.user_id===myId());
  const proposals=asArray(state.proposals).filter(x=>x.report_id===r.id);
  const pending=proposals.filter(x=>x.status==='pending'&&x.base_version===r.version);
  return h('section',{},caption(pickObject(r.object_id)?objectTitle(pickObject(r.object_id)):'Запись'),p(dayText(r.work_date)+' · Версия '+r.version),v3?p(reportMeta(r)):null,
   r.note?p(r.note,'crew-lines'):null,h('ul',{class:'crew-list'},...asArray(r.items).map(i=>{const text=v3?rateLine(r,i):own?(i.rate_kopecks==null?'Расценка не задана':amountText(i.rate_kopecks)+' за ед.'):null;return h('li',{},labelItem(i),text?p(text):null);})),
   v3&&isLead()&&companyAccrual(r.id)?p('Сумма работы по компании: '+amountText(asArray(finance?.accruals).filter(a=>a.report_id===r.id).reduce((n,a)=>n+Number(a.amount_kopecks||0),0))):null,
   own||mine?p((v3&&!ownAccrual(r.id)?'Моя старая личная доля: ':'Моя доля: ')+(knownAmount(crewAmount(r))==null?'—':amountText(crewAmount(r)))):null,
   h('h3',{},'Участники'),...rows.map(x=>p(actorTitle(x.user_id,x.name,'Мастер')+' · '+(x.user_id===r.owner_id?'Автор':statusText[x.status]??x.status),'crew-lines')),
   own&&!r.legacy?button('Редактировать свою запись',()=>startEditor('update',r.id),'primary'):null,
   mine&&!own&&!r.legacy&&mine.status!=='confirmed'?action('Подтвердить','crew_review_report',{p_report:r.id,p_version:r.version},'Работа подтверждена.'):null,
   ((mine||v3&&isLead())&&!own&&!r.legacy)?button('Предложить исправление',()=>startEditor('proposal',r.id)):null,
   proposals.length?h('h3',{},'Предложения исправлений'):null,
   ...proposals.map(q=>h('article',{class:'crew-card'},
    h('strong',{},actorTitle(q.proposer_id,q.proposer_name)+' · '+(statusText[q.status]??q.status)),
    v3&&r.company?(()=>{const {before,after}=proposalSnapshots(r,q);return reportChangeLines(before,after,q.status==='accepted'?'Стало':q.status==='rejected'?'Предлагалось':'Предлагается').map(x=>p(x,'crew-lines'));})():[
      (q.base_items||q.base_version===r.version)?p('Было: '+asArray(q.base_items??r.items).map(labelItem).join(' · ')):null,
      p('Предлагается: '+asArray(q.items).map(labelItem).join(' · '))],
    q.note?p(q.note,'crew-lines'):null,v3?h('small',{},recordedAt(q.created_at)):null,
    own&&pending.includes(q)?action('Принять','crew_resolve_proposal',{p_proposal:q.id,p_accept:true},'Исправление принято.'):null,
    own&&pending.includes(q)?action('Отклонить','crew_resolve_proposal',{p_proposal:q.id,p_accept:false},'Исправление отклонено.'):null)),
   (own||v3&&isLead())&&asArray(r.history).length>1?h('details',{},h('summary',{},'История изменений'),...asArray(r.history).slice().reverse().map(v=>h('article',{class:'crew-card'},h('strong',{},'Версия '+v.version+' · '+dayText(v.created_at?.slice(0,10))),v.actor_name||v.actor_id?p('Автор: '+actorTitle(v.actor_id,v.actor_name)):null,
    p(dayText(v.snapshot?.work_date)),p(asArray(v.snapshot?.items).map(labelItem).join(' · ')),
    ...asArray(finance?.accrual_history).filter(a=>a.report_id===r.id&&a.version===v.version&&(isLead()||a.user_id===myId())).map(a=>p((isLead()?(member(a.user_id)?.name??'Мастер')+': ':'Моя доля: ')+amountText(a.amount_kopecks)+' · '+(statusText[a.status]??a.status)+(asArray(a.items).length?' · '+asArray(a.items).map(i=>publicKind(i.kind)+': '+(i.rate_kopecks==null?'без цены':amountText(i.rate_kopecks)+' за ед.')).join(', '):''))),
    v.snapshot?.note?p(v.snapshot.note,'crew-lines'):null))):null,
   button('К истории',()=>switchView('history'),'quiet'));
 }
 function suggestions(){if(v3)return [...new Set(catalog().map(c=>c.kind))];return [...new Set(Object.values(directions).flatMap(d=>d.kinds.map(publicKind)))];}
 function favorites(){
  const past=actorReports().slice(0,20).flatMap(r=>asArray(r.items).map(i=>publicKind(i.kind)));
  return [...new Set([...past,...directions.doors.kinds.map(publicKind)])].slice(0,6);
 }
 async function openDrafts(){
  const here=ctx;
  if(await ensureVault()&&ctx?.id===here?.id&&ctx?.user===here?.user)switchView('drafts');
 }
 function draftsView(){
  const rows=drafts.map(d=>{
   const estimate=quotedShare(asArray(d.items),myId(),asArray(d.people));
   return h('article',{class:'crew-card'},h('strong',{},d.objectName||pickObject(d.object)?.name||'Объект не выбран'),
    p(dayText(d.day)+' · Предварительная доля: '+amountText(estimate.share)),
    d.sending?p('Ответ сервера не подтверждён. Повтори отправку тем же номером.'):null,
    button('Открыть черновик',()=>startEditor('create',null,null,null,{draftKey:d.key}),'primary'),
    (!d.sending||d.conflicted)?button('Удалить черновик',async()=>{
     if(!window.confirm('Удалить этот локальный черновик? Уже сохранённые работы не изменятся.'))return;
     if(await removeDraft(d.key))paint();else say('Не удалось удалить черновик.');
    },'quiet'):null);
  });
  return h('section',{},caption('Локальные черновики'),p('Хранятся на устройстве зашифрованными. Отправка только вручную после проверки доступа.'),
   button('Новый черновик',()=>startEditor('create',null,null,null,{fresh:true}),'primary crew-wide'),...rows,
   !rows.length?p('Нет сохранённых черновиков.'):null);
 }
 async function startEditor(mode,id=null,object=null,day=null,options={}){
  const here=ctx;if(offlineV31&&mode==='create'){if(!await ensureVault()||ctx?.id!==here?.id||ctx?.user!==here?.user)return;}
  if(offline()&&mode!=='create'){say('Редактирование подтверждённых записей доступно только с интернетом.');return;}
  if(v3&&company?.enabled===false){say('Сначала руководитель должен включить общий учёт 3.0.');return;}
  const report=id?pickReport(id):null;
  let draftOnAnotherObject=false;
  if(mode==='create'&&offlineV31){
   // An existing draft always takes precedence over defaults. Entry through
   // another object/day starts a distinct draft, never retargets the old one.
   const chosen=options.draftKey?drafts.find(d=>d.key===options.draftKey):options.fresh?null:drafts.find(d=>(!object||d.object===object)&&(!day||d.day===day));
   if(options.draftKey&&!chosen){say('Черновик недоступен. Открой список заново.');return;}
   if(chosen){
    editor=JSON.parse(JSON.stringify(chosen));ensureDraftObjectIdentity(editor);
   }else{
    const remembered=localRead('last-object');
    const obj=object??(draftStatus(remembered).kind==='active'?remembered:asArray(state.objects).find(o=>draftStatus(o.id).kind==='active')?.id)??'';
    editor={mode,object:obj,day:day??localDay(),items:[{kind:'',quantity:1,unit:'шт.',rate:''}],people:[],note:'',key:crypto.randomUUID(),...(day?{fromHistory:true}:{})};
    ensureDraftObjectIdentity(editor);
   }
  }else if(mode==='create'){
   if(day&&draft?.day!==day&&draft){
    say('Сначала заверши черновик во вкладке «Главная» → «Добавить работы». Его дата и содержимое не изменились.');
    return;
   }
   const remembered=localRead('last-object');
   const fallback=asArray(state.objects).find(o=>!o.archived_at)?.id;
   draftOnAnotherObject=!!(object&&draft?.object&&object!==draft.object);
   let obj=draft?.object??object??remembered??fallback;
   if(v3&&!draft?.sending)obj=mergedTarget(obj)??obj;
   if(!obj||!pickObject(obj)||(!draft?.sending&&pickObject(obj).archived_at)){
    if(v3&&!draft?.sending){obj=fallback??'';}
    else if(fallback&&!draft?.sending){draft={...draft,object:fallback};return startEditor(mode,id,object,day);}
    else{switchView('objects');say('Сначала нужен действующий объект.');return;}
   }
   editor={mode,object:obj,day:localDay(),items:[{kind:'',quantity:1,unit:'шт.',rate:''}],people:[],note:'',key:crypto.randomUUID(),...draft,object:obj,...(day?{day,fromHistory:true}:{})};
  }else if(report){
   editor={mode,id,version:report.version,object:report.object_id,day:report.work_date,note:mode==='proposal'?'':report.note??'',people:[],companyRates:!!(v3&&(report.company||companyAccrual(report.id))),
    items:asArray(report.items).map(i=>({kind:i.kind,quantity:i.quantity,unit:i.unit,rate:i.rate_kopecks==null?'':String(i.rate_kopecks/100)})),key:crypto.randomUUID()};
  }else return;
  if(offlineV31&&mode==='create')void persistDraft();
  view='editor';say(draftOnAnotherObject?'Открыт черновик с другого объекта. Проверь объект перед отправкой.':'');paint();window.scrollTo(0,0);focus();
 }
 function persistDraft(){
  if(!ctx||editor?.mode!=='create')return Promise.resolve(true);
  if(offlineV31){
   ensureDraftObjectIdentity(editor);
   draft=JSON.parse(JSON.stringify(editor));drafts=upsertDraft(drafts,draft);
   return localWrite('drafts',drafts);
  }
  draft=JSON.parse(JSON.stringify(editor));
  return localWrite('draft',draft);
 }
 function normalize(e){
  if(e.items.length<1||e.items.length>50)throw Error('Добавь от одной до 50 работ.');
  const used=new Set();
  return e.items.map(i=>{
   const kind=i.kind.trim(),unit=i.unit.trim(),quantity=Number(i.quantity),rate=v3&&(e.mode==='create'||e.companyRates)?null:parseRate(i.rate);
   if(!kind||!unit||!(quantity>0&&quantity<=100000)||!/^(?:\d+|\d*\.\d{1,3})$/.test(String(i.quantity)))throw Error('Проверь вид, единицу и количество у каждой работы.');
   if(Number.isNaN(rate)||rate>1000000000)throw Error('Укажи рубли и до двух знаков после запятой или оставь цену пустой.');
   const k=v3?JSON.stringify([kind,unit]):keyFor(kind,unit);if(used.has(k))throw Error('Объедини одинаковые работы с одной единицей измерения.');used.add(k);
   return {kind,unit,quantity,...(e.mode!=='proposal'?{rate_kopecks:rate}:{}),...(v3&&e.mode==='create'&&i.quoteKind===kind&&i.quoteUnit===unit&&Object.hasOwn(i,'quoteRate')?{expected_rate_kopecks:i.quoteRate}:{})};
  });
 }
 function editorView(){
  const e=editor;
  const create=e.mode==='create',proposal=e.mode==='proposal';
  const companyMode=v3&&(create||e.companyRates);
  const date=h('input',{type:'date',required:true,max:localDay(),value:e.day,oninput:ev=>{e.day=ev.target.value;persistDraft();}});
  const form=h('form',{'data-testid':'crew-report-form'});
  if(create){
   const status=offlineV31?draftStatus(e.object):null;
   const bad=offlineV31&&e.object&&status.kind!=='active';
   const activeObjects=asArray(state.objects).filter(o=>offlineV31?draftStatus(o.id).kind==='active':!o.archived_at||(e.sending&&o.id===e.object));
   const select=h('select',{required:true,'aria-label':'Объект',onchange:ev=>{
    if(offlineV31)rememberObject(e,ev.target.value);else e.object=ev.target.value;
    persistDraft();if(offlineV31&&bad){paint();say('Объект выбран явно. Проверь данные перед отправкой.');}
   }},v3?h('option',{value:''},'Выбери или создай объект'):null,
    bad?h('option',{value:e.object},(e.objectName||status.source?.name||'Исходный объект')+' (недоступен)'):null,
    ...activeObjects.map(o=>h('option',{value:o.id},objectTitle(o))));
   select.value=e.object;form.append(label('Объект',select));
   if(bad&&!e.sending)form.append(h('section',{role:'alert',class:'crew-card crew-new'},p(objectWarning(e,status)),
    status.kind==='merged'?button('Выбрать «'+status.target.name+'»',()=>{rememberObject(e,status.target.id);persistDraft();paint();say('Объект-преемник выбран явно. Проверь данные перед отправкой.');},'primary'):null));
   if(offlineV31&&e.originalObject&&e.originalObject!==e.object)form.append(p('Исходный объект черновика: '+e.originalObjectName));
   if(v3&&!e.sending){
    const pending=pendingObject();
    if(pending?.plans?.length){
     form.append(h('div',{},p('Есть незавершённое создание объекта с планом.'),button('Завершить создание объекта',()=>switchView('objects'),'quiet')));
    }else{
     const name=h('input',{maxlength:'120',placeholder:'Название нового объекта',value:pending?.name??'',disabled:!!pending}),b=button(pending?'Повторить создание объекта':'Создать и выбрать',null);
     const chooseExisting=async id=>{const identity=ctx;if(offlineV31)rememberObject(e,id);else e.object=id;select.value=id;persistDraft();const synced=await refresh();if(editor!==e||ctx?.id!==identity.id||ctx?.user!==identity.user)return;if(synced===false||!pickObject(id)){say('Выбор записан в черновик. Данные не обновились; повтори после восстановления связи.');return;}paint();say('Существующий объект выбран.');};
     const warning=objectNameWarning(name,chooseExisting);
     b.onclick=async()=>{if(!name.value.trim()||b.disabled)return;const identity=ctx;b.disabled=true;try{
      await warning.check();if(editor!==e)return;name.disabled=true;
      const id=await createObjectOnce(name.value.trim(),[]);
      if(ctx?.id!==identity.id||ctx?.user!==identity.user||editor!==e)return;if(offlineV31)rememberObject(e,id);else e.object=mergedTarget(id)??id;persistDraft();const synced=await refresh();
      if(ctx?.id===identity.id&&ctx?.user===identity.user&&editor===e){if(synced===false||!pickObject(e.object)){say('Объект создан. Данные не обновились; черновик сохранён.');return;}if(offlineV31){const name=pickObject(e.object)?.name;if(name){e.objectName=name;if(e.originalObject===e.object)e.originalObjectName=name;persistDraft();}}paint();say('Объект создан и выбран.');}
     }catch(err){if(ctx?.id===identity.id&&ctx?.user===identity.user){const left=pendingObject();name.disabled=!!left;if(left)name.value=left.name;b.textContent=left?'Повторить создание объекта':'Создать и выбрать';say(errorText(err));}}finally{b.disabled=false;}};
     form.append(h('details',{open:pending?true:null},h('summary',{},'Нет объекта в списке?'),label('Название нового объекта',name),warning.box,b));
    }
   }
  }else form.append(p(objectTitle(pickObject(e.object))));
  if(!proposal)form.append(label('Дата работ',date));
  const list=h('div',{class:'crew-edit-items'}),estimate=p('','crew-tally');
  const rates=()=>localRead('rates')??{};
  const rateForRow=i=>companyMode?(create?captureQuote(i,catalogRate,{legacyRetry:!!e.sending&&!Object.hasOwn(i,'quoteRate')}):asArray(pickReport(e.id)?.items).find(x=>x.kind===i.kind.trim()&&x.unit===i.unit.trim())?.rate_kopecks??null):parseRate(i.rate);
  const shownRate=i=>{const value=rateForRow(i);return value==null||Number.isNaN(Number(value))?'':String(Number(value)/100);};
  function updateEstimate(){
   if(proposal)return;
   let all=0,unknown=0;
   for(const i of e.items){
    const amount=rateForRow(i),qty=Number(i.quantity);
    if(amount==null||Number.isNaN(amount))unknown++;
    else if(qty>0&&qty<=100000)all+=Math.round(amount*qty);
   }
   const count=create?1+e.people.length:asArray(pickReport(e.id)?.participants).length||1;
   estimate.textContent=(companyMode?(offlineV31?'Оценка черновика (не начисление): ':'Предварительная доля: '):'Моя доля: ')+amountText(companyMode&&create?quotedShare(e.items,myId(),e.people).share:Math.floor(all/count))+(unknown?' · Без цены: '+unknown:'')+(count>1?' · Делится поровну':'');
  }
  function drawItems(){
   list.replaceChildren(...e.items.map((row,index)=>{
    const kind=h('input',{list:'crew-kinds',required:true,maxlength:'100',value:row.kind,placeholder:'Выбрать или вписать',oninput:ev=>{row.kind=ev.target.value;persistDraft();}});
    const unit=h('input',{required:true,maxlength:'20',value:row.unit,oninput:ev=>{row.unit=ev.target.value;persistDraft();}});
    const qty=h('input',{type:'number',inputmode:'decimal',required:true,step:'.001',min:'.001',max:'100000',value:row.quantity,'aria-label':'Количество, работа '+(index+1)});
    const rate=h('input',{inputmode:'decimal',value:companyMode?shownRate(row):row.rate,placeholder:companyMode?'Не согласована':'Если известна',readonly:companyMode?true:null});
    const updateRate=()=>{if(companyMode)rate.value=shownRate(row);persistDraft();updateEstimate();};
    let catalogSelect=null;
    if(v3&&create){
     const options=catalog(),selected=options.findIndex(c=>c.kind===row.kind&&c.unit===row.unit);
     catalogSelect=h('select',{'aria-label':'Выбрать работу из прайса, работа '+(index+1)},h('option',{value:''},'Выбрать из прайса или вписать ниже'),...options.map((c,i)=>h('option',{value:String(i)},c.kind+' · '+c.unit+' · '+(c.rate_kopecks==null?'без цены':amountText(c.rate_kopecks))+(c.category?' · '+c.category:''))));
     catalogSelect.value=selected<0?'':String(selected);
     if(selected>=0&&Object.hasOwn(row,'quoteRate'))catalogSelect.options[selected+1].textContent=row.kind+' · '+row.unit+' · '+(row.quoteRate==null?'без цены':amountText(row.quoteRate));
     catalogSelect.onchange=()=>{if(catalogSelect.value==='')return;const selected=options[Number(catalogSelect.value)];if(!selected)return;row.kind=kind.value=selected.kind;row.unit=unit.value=selected.unit;updateRate();qty.focus();};
     const syncChoice=()=>{const selected=options.findIndex(c=>c.kind===row.kind&&c.unit===row.unit);catalogSelect.value=selected<0?'':String(selected);};
     kind.oninput=()=>{row.kind=kind.value;const matching=options.filter(c=>c.kind===row.kind.trim());if(matching.length===1)row.unit=unit.value=matching[0].unit;syncChoice();updateRate();};
     unit.oninput=()=>{row.unit=unit.value;syncChoice();updateRate();};
    }else if(companyMode){kind.oninput=()=>{row.kind=kind.value;updateRate();};unit.oninput=()=>{row.unit=unit.value;updateRate();};}
    qty.oninput=()=>{row.quantity=qty.value;persistDraft();updateEstimate();};
    rate.oninput=()=>{row.rate=rate.value;persistDraft();updateEstimate();};
    kind.onchange=()=>{if(companyMode){updateRate();return;}if(create&&!row.rate){const found=rates()[keyFor(row.kind,row.unit)]??(row.unit==='шт.'?defaultRate('doors',row.kind):null);if(knownAmount(found)!=null)rate.value=row.rate=String(found/100);}persistDraft();updateEstimate();};
    const step=delta=>{qty.value=Math.max(.001,Math.min(100000,(Number(qty.value)||0)+delta));qty.oninput();};
    const stepper=h('span',{class:'quantity-stepper'},button('−',()=>step(-1),'',{'aria-label':'Уменьшить количество, работа '+(index+1)}),qty,button('+',()=>step(1),'',{'aria-label':'Увеличить количество, работа '+(index+1)}));
    return h('fieldset',{class:'crew-item'},h('legend',{},'Работа '+(index+1)),catalogSelect?label('Прайс компании',catalogSelect):null,label('Вид работы',kind),h('div',{class:'field-row'},label('Количество',stepper),label('Ед. изм.',unit),proposal?null:label(companyMode?'Цена компании за ед., ₽':'Цена за единицу, ₽',rate)),companyMode&&!proposal?p(create?'Цена из общего прайса. Дополнительная работа без цены будет записана в факт.':'Прежняя согласованная расценка сохраняется. Для нового вида работы стоимость пока не определена.'):null,
     e.items.length>1?button('Убрать позицию',()=>{e.items.splice(index,1);persistDraft();drawItems();},'quiet'):null);
   }));
   updateEstimate();
  }
  drawItems();
  if(create&&v3){
   const recentReports=actorReports().slice(0,20),past=recentReports.flatMap(r=>asArray(r.items));
   const options=catalog(),quick=[...past.map(i=>options.find(c=>c.kind===i.kind&&c.unit===i.unit)).filter(Boolean),...options].filter((c,i,a)=>a.findIndex(x=>x.kind===c.kind&&x.unit===c.unit)===i).slice(0,5);
   const recentTypes=asArray(recentReports[0]?.items).filter(i=>options.some(c=>c.kind===i.kind&&c.unit===i.unit));
   if(recentTypes.length>1)form.append(button('Повторить виды работ из последней записи',()=>{
    for(const i of recentTypes){
     if(e.items.some(row=>row.kind.trim()===i.kind&&row.unit.trim()===i.unit))continue;
     let row=e.items.find(i=>!i.kind.trim());
     if(!row&&e.items.length<50){row={kind:'',unit:i.unit,quantity:1,rate:''};e.items.push(row);}
     if(!row)break;
     row.kind=i.kind;row.unit=i.unit;row.rate='';
    }
    persistDraft();drawItems();
   },'quiet'),p('Будут добавлены только виды работ, без старых количеств и цен.'));
   if(quick.length)form.append(h('div',{class:'crew-favorites'},p('Быстрый выбор из прайса'),...quick.map(c=>button(c.kind+' · '+c.unit,()=>{
    let row=e.items.find(i=>i.kind.trim()===c.kind&&i.unit.trim()===c.unit);
    if(!row){row=e.items.find(i=>!i.kind.trim());if(!row&&e.items.length<50){row={kind:'',unit:c.unit,quantity:1,rate:''};e.items.push(row);}if(!row)return;row.kind=c.kind;row.unit=c.unit;row.rate='';persistDraft();drawItems();}
    list.children[e.items.indexOf(row)]?.querySelector('input[type=number]')?.focus();
   },'quiet'))));
  }
  if(create&&!v3)form.append(h('details',{class:'crew-favorites'},h('summary',{},'Частые работы'),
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
  if(create&&v3){
   const batchQty=h('input',{type:'number',inputmode:'decimal',min:'.001',max:'100000',step:'.001',placeholder:'Например, 6','aria-label':'Одинаковое количество для выбранных работ'});
   form.append(h('details',{class:'crew-quantity-batch'},h('summary',{},'Одинаковое количество работ?'),
    p('Применяется ко всем заполненным позициям. При необходимости количество можно поправить отдельно.'),
    h('div',{class:'field-row'},label('Количество',batchQty),button('Применить ко всем',()=>{
     const value=batchQty.value.trim(),qty=Number(value);
     if(!(qty>0&&qty<=100000)||!/^(?:\d+|\d*\.\d{1,3})$/.test(value)){say('Укажи количество больше нуля, до трёх знаков после запятой.');return;}
     if(!e.items.some(row=>row.kind.trim())){say('Сначала выбери виды работ.');return;}
     for(const row of e.items)if(row.kind.trim())row.quantity=value;
     persistDraft();drawItems();say('Количество применено ко всем выбранным работам.');
    },'quiet'))));
  }
  if(create){
   const recentPeople=new Set(asArray(localRead('people')));
   const eligible=asArray(state.members).filter(m=>m.id!==myId()&&(!v3||m.role!=='lead')).sort((a,b)=>Number(recentPeople.has(b.id))-Number(recentPeople.has(a.id)));
   const recent=eligible.filter(m=>recentPeople.has(m.id)).slice(0,3),boxes=[];
   const people=eligible.map(m=>{
    const box=h('input',{type:'checkbox',value:m.id,checked:e.people.includes(m.id)});boxes.push(box);
    box.onchange=()=>{
     if(box.checked&&e.people.length>=3){say('В одной записи могут быть не более четырёх работников, включая тебя.');box.checked=false;return;}
     say();e.people=box.checked?[...new Set([...e.people,m.id])]:e.people.filter(id=>id!==m.id);persistDraft();updateEstimate();
    };
    return h('label',{class:'crew-check'},box,m.name??'Участник');
   });
   if(people.length)form.append(h('fieldset',{class:'crew-item crew-people'},h('legend',{},'Напарники (необязательно)'),p('Ты уже в записи. Всего от 1 до 4 работников.'),v3&&recent.length?button('Повторить недавних: '+recent.map(m=>m.name??'Участник').join(', '),()=>{e.people=recent.map(m=>m.id);for(const box of boxes)box.checked=e.people.includes(box.value);persistDraft();updateEstimate();},'quiet'):null,...people));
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
   if(locked){save.textContent=uncertain?'Повторить отправку':'Сохраняю…';if(uncertain&&!form.querySelector('.crew-send-help'))form.append(p(e.conflicted?'Сервер отклонил этот пакет: номер отправки уже принадлежит другой записи. Проверь историю; после проверки можно очистить черновик.':'Ответ сервера не подтверждён. Повтор отправит тот же пакет без дублирования.','crew-muted crew-send-help'));}
   else{save.textContent='Сохранить работы';form.querySelector('.crew-send-help')?.remove();}
  };
  if(create&&e.sending)lockForm(true);
  const changes=e.priceChange;
  let quoteReview=null;
  if(create&&v3&&Array.isArray(changes)&&changes.length){
   for(const control of form.querySelectorAll('input,select,textarea,button'))control.disabled=true;
   const old=quotedShare(changes,myId(),e.people,'expected_rate_kopecks'),next=quotedShare(changes,myId(),e.people,'rate_kopecks');
   const showRate=x=>x==null?'без согласованной цены':amountText(x);
   quoteReview=h('section',{class:'crew-card crew-new','data-testid':'crew-quote-review',role:'alert'},
    h('h3',{},'Расценки изменились. Работы ещё не сохранены.'),
    ...changes.filter(x=>x.expected_rate_kopecks!==x.rate_kopecks).map(x=>p(x.kind+' · '+x.unit+': '+showRate(x.expected_rate_kopecks)+' → '+showRate(x.rate_kopecks),'crew-lines')),
    p('Стоимость всех работ: '+amountText(old.total)+' → '+amountText(next.total)),
    h('strong',{},'Твоя доля: '+amountText(old.share)+' → '+amountText(next.share)),
    p('Объект, количество, дата и напарники сохранены в черновике.'),
    button('Принять новые расценки',()=>{
     for(const [i,row] of e.items.entries()){const q=changes[i];row.quoteKind=q.kind;row.quoteUnit=q.unit;row.quoteRate=q.rate_kopecks;}
     delete e.priceChange;persistDraft();paint();say('Новые расценки приняты. Проверь сумму и сохрани работы.');
    },'primary'),
    button('Вернуться к редактированию',()=>{delete e.priceChange;persistDraft();paint();say('Запись не сохранена. Можно изменить черновик.');},'quiet'));
  }
  const submitOnline=act(save,async()=>{
   const requestCtx=ctx;
   if(offlineV31&&(needsOnlineCheck||create&&!e.sending)){if(!await refresh()||ctx?.id!==requestCtx.id||ctx?.user!==requestCtx.user||!verifiedContext)throw Error('Не удалось подтвердить актуальный доступ и данные. Черновик не отправлен.');}
   if(create&&offlineV31&&!e.sending){
    const objectState=draftStatus(e.object);
    if(objectState.kind!=='active'){await persistDraft();if(editor===e)paint();throw Error(objectWarning(e,objectState));}
   }
   if(e.priceChange)throw Error('Сначала прими новые расценки или вернись к редактированию.');
   if(create&&v3&&!e.sending)for(const row of e.items)rateForRow(row);
   const items=normalize(e);
   if(create&&!e.object)throw Error('Выбери или создай объект.');
   if(!proposal&&(!e.day||e.day>localDay()))throw Error('Укажи дату работ не позже сегодняшнего дня.');
   let reportId=e.id;
   if(create){
    e.sending=true;if(!await persistDraft()){e.sending=false;throw Error('Не удалось записать черновик. Отправка отменена.');}if(ctx?.id!==requestCtx.id||ctx?.user!==requestCtx.user||editor!==e)return;lockForm(true,false);
    try{
     reportId=await rpc(v3?'v3_save_report':'crew_save_report',{p_crew:ctx.id,p_object:e.object,p_day:e.day,p_items:items,p_participants:e.people,p_note:e.note.trim(),p_key:e.key},ctx.user);
    }catch(err){
     const changed=v3?priceConflict(err,items):null;
     if(changed){e.sending=false;e.priceChange=changed;persistDraft();await refresh();if(editor===e&&ctx?.id===requestCtx.id&&ctx?.user===requestCtx.user)paint();throw Error('Расценки изменились. Работы не сохранены. Проверь новые суммы.');}
     if(v3&&err?.code==='22023'&&/confirm current company prices/i.test(String(err.message))){e.sending=false;persistDraft();await refresh();if(editor===e&&ctx?.id===requestCtx.id&&ctx?.user===requestCtx.user)paint();throw Error('Работы не сохранены. Проверь актуальную расценку и нажми «Сохранить работы» ещё раз.');}
     if(err?.code==='22023'&&/request key already used for different data/i.test(String(err.message))){e.sending=true;e.conflicted=true;persistDraft();lockForm(true);}
     else if(err?.code&&err.code!=='57014'&&!String(err.code).startsWith('08')){
      if(offlineV31&&err.code==='42501'){
       const refreshed=await refresh();
       if(!refreshed||editor!==e||ctx?.id!==requestCtx.id||ctx?.user!==requestCtx.user){lockForm(true);throw err;}
       e.sending=false;await persistDraft();const objectState=draftStatus(e.object);if(objectState.kind!=='active'){paint();throw Error(objectWarning(e,objectState));}
       lockForm(false);
      }else{e.sending=false;await persistDraft();lockForm(false);}
     }
     else lockForm(true);
     throw err;
    }
    if(ctx?.id!==requestCtx.id||ctx?.user!==requestCtx.user)return;
    const remembered=rates();
    if(!v3)for(const i of items)if(i.rate_kopecks!=null)remembered[keyFor(i.kind,i.unit)]=i.rate_kopecks;
    if(offlineV31){const savedVault=vault;await localWrite('rates',remembered);if(savedVault!==vault)return;await localWrite('people',e.people);if(savedVault!==vault)return;await localWrite('last-object',e.object);if(savedVault!==vault)return;if(!await removeDraft(e.key))throw Error('Сервер подтвердил сохранение, но черновик не очищен. Не создавай повторную запись; повтор отправит прежний ключ.');}else{write(storage('rates'),remembered);write(storage('people'),e.people);write(storage('last-object'),e.object);write(storage('draft'),null);draft=null;}
   }else if(proposal){
    await rpc('crew_propose_report',{p_report:e.id,p_version:e.version,p_items:items,p_note:e.note.trim(),p_key:e.key},ctx.user);
   }else await rpc('crew_update_report',{p_report:e.id,p_version:e.version,p_items:items,p_note:e.note.trim(),p_day:e.day},ctx.user);
   if(ctx?.id!==requestCtx.id||ctx?.user!==requestCtx.user)return;
   if(create&&e.fromHistory){historyDay=e.day;view='history';activeObject=null;}
   else{view=reportId?'report':'history';activeObject=reportId??null;}
   editor=null;
  },proposal?'Предложение отправлено.':create?'Работы сохранены.':'Изменения сохранены.');
  form.onsubmit=async ev=>{
   if(offline()&&create){ev.preventDefault();if(e.sending){say('Отправка ожидает интернет. Повторится только по твоему нажатию.');return;}if(await persistDraft())say('Черновик сохранён на устройстве. Серверное начисление не создано.');return;}
   return submitOnline(ev);
  };
  if(offline()&&create&&!e.sending)save.textContent='Сохранить локальный черновик';
  return h('section',{},caption(proposal?'Предложить исправление':create?'Добавить работы':'Редактировать запись'),quoteReview,form,
   button(create?'Назад, сохранить черновик':'Отмена',()=>switchView(create?(e.fromHistory?'history':v3&&isLead()?'leader-home':'home'):'report',e.id),'quiet'),
   create&&offlineV31?button('Все локальные черновики',()=>switchView('drafts'),'quiet'):null,
   create&&draft&&(!e.sending||e.conflicted)?button('Очистить черновик',async()=>{
    if(!window.confirm(e.conflicted?'Проверил историю и убедился, что черновик не нужен? Уже сохранённая запись останется без изменений.':'Очистить черновик? Уже сохранённые работы не изменятся.'))return;
    if(!await removeDraft(e.key)){say('Не удалось очистить черновик.');return;}editor=null;switchView(v3&&isLead()?'leader-home':'home');
   },'quiet'):null);
 }
 const onFocus=()=>{if(ctx&&mount.closest('[hidden]')===null&&document.visibilityState!=='hidden'){paintSync();void refresh({quiet:true});}};
 const onOffline=()=>{if(ctx){if(offlineV31)needsOnlineCheck=true;syncProblem='Нет интернета. Отображаются ранее загруженные данные.';if(expired()){lockCompanyData();paint();}else paintSync();}};
 window.addEventListener('focus',onFocus);window.addEventListener('online',onFocus);window.addEventListener('offline',onOffline);document.addEventListener('visibilitychange',onFocus);
 const timer=setInterval(onFocus,pollMs);
 return {enter,leave,showRecovery,exportFromSettings:()=>exportHistory(isLead()),disconnected:()=>{closeEstimate();clearInterval(timer);window.removeEventListener('focus',onFocus);window.removeEventListener('online',onFocus);window.removeEventListener('offline',onOffline);document.removeEventListener('visibilitychange',onFocus);}};

}
