import {createClient} from '@supabase/supabase-js';
import {authFetch,authNetworkError} from './auth-network.js';
import {recoveryCallback,scrubAuthCallback,recoveryMessage,recoverySessionId} from './auth-recovery.js';
import {parseAccessToken,fragmentInvite,fragmentRecovery} from './v3-access.js';
import {directions,listDirections,kindKey} from './directions.js';
import {setupCrewDashboard} from './crew-dashboard.js';
import {captchaControl,protectedDeviceAuth,protectedPasswordAuth} from './captcha.js';
import {loadHCaptcha} from './hcaptcha-preflight.js';
import {releaseConfig} from './release-config.js';
import {needsSession,sessionRetry} from './session-retry.js';
import {alreadyMemberText,crewView,membershipLabel} from './crew-view.js';
import {entryPriceKey,lookupRate,parseRate,priceText,publicKind,rateKey} from './ledger.js';
const $=id=>document.getElementById(id);
const show=(id,yes)=>($(id).hidden=!yes);
const msg=s=>($('status').textContent=s);
let config,configError;
try{
 config=releaseConfig(__SDEL_RUNTIME_CONFIG__,location.href);
}catch(e){configError=e.message;}
const {production,v3,url,key,callback,namespace,authStorageKey,captchaProvider,captchaSiteKey,guestPrefix=''}=config??{};
const scopeKey=prefix=>guestPrefix+prefix;
const personalVaultRequired=['test-v31','test-v32','production-v31'].includes(__SDEL_RUNTIME_CONFIG__.VITE_SDELSHCHIK_PROFILE);
const offlineV31=['test-v31','test-v32','production-v31'].includes(__SDEL_RUNTIME_CONFIG__.VITE_SDELSHCHIK_PROFILE);
let actorExpiry=null, locallySignedOut=false;
$('crew-release-label').textContent=production?(v3?'Компания':'Бригада'):v3?(offlineV31?('Тестовая версия '+(document.querySelector('meta[name="sdel-build-version"]')?.content==='3.2'?'3.2':'3.1')+' · Компания'):'Тестовая версия 3.0 · Компания'):'Тестовая версия · Бригада';
const query=new URLSearchParams(location.search);
const personalInvite=v3?fragmentInvite(location.hash):null;
const personalRecovery=v3&&!personalInvite?fragmentRecovery(location.hash):null;
// Remove the bearer secret from the address immediately, before Supabase parses it.
if(personalInvite||personalRecovery){query.set('open','join');history.replaceState(history.state,'',location.pathname+'?'+query.toString());}
function accessMode(){
 const mode=v3?$('join-mode').value:'legacy',legacy=mode==='legacy';
 show('v3-access-mode',v3);show('legacy-join-fields',legacy);
 show('v3-token-label',v3&&!legacy);
 $('join-name').required=legacy;$('invite-code').required=legacy;$('v3-token').required=v3&&!legacy;
 if(v3){
  $('join-title').textContent=mode==='recover'?'Восстановить доступ':'Вступить в компанию';
  $('join-form').querySelector('button.primary').textContent=mode==='recover'?'Восстановить доступ':'Вступить';
  $('v3-access-help').textContent=mode==='recover'?'Вставь свою личную сохранённую ссылку или код. Работы и расчёты будут перенесены на этот телефон; старый доступ к этой компании закроется. Код одноразовый.':mode==='invite'?'Приглашение создаёт личный профиль в компании с заданным руководителем именем. Подключайся только на своём устройстве. После входа сохрани личную ссылку восстановления.':'Короткий код действует 24 часа.';
 }
 return mode;
}
// Email confirmation and password recovery may return directly to team.html.
const callbackParams=new URLSearchParams(location.hash.slice(1));
const recoveryLink=v3?recoveryCallback(location.href):null;
let recoveryToken=recoveryLink?.token??null,recoveryVerified=false,recoveryFailure=!!recoveryLink&&!recoveryToken,recoveryIdentity=null;
const callbackError=['error','error_code','error_description'].some(k=>query.has(k)||callbackParams.has(k));
const returningFromAuth=!!recoveryLink||query.has('code')||callbackError||callbackParams.has('access_token')||callbackParams.has('refresh_token');
const originalCode=query.has('code');
if(returningFromAuth){
 query.set('open','lead');
 if(recoveryLink||callbackError)history.replaceState(history.state,'',scrubAuthCallback(location.href));
 else history.replaceState(history.state,'',location.pathname+'?'+query.toString()+location.hash);
}
const recoveryKey=(authStorageKey??namespace??'sdelshchik')+':password-recovery-ui';
function saveRecoveryMarker(session){try{const id=recoverySessionId(session);if(id)sessionStorage.setItem(recoveryKey,id);else sessionStorage.removeItem(recoveryKey);}catch{}}
function clearRecoveryMarker(){try{sessionStorage.removeItem(recoveryKey);}catch{}}
function hasRecoveryMarker(session){try{const id=recoverySessionId(session);return !!id&&sessionStorage.getItem(recoveryKey)===id;}catch{return false;}}
const requested=query.get('open');
const sharedCrew=query.get('crew'), sharedObject=query.get('object');
let processedShare=false;
let firstRoute=true,recordsRoutePending=requested==='records',crewMode=requested==='join'?'join':requested==='lead'?'lead':'choose',crewRows=[];
let actor=null, recovery=!!recoveryLink||callbackError, renderGeneration=0;
let runWithSession,dashboard,selectedCrew=null,authCaptcha,joinCaptcha,hasAuthSession=false;
const iconPaths={
 door:'M4 21h16M7 21V4h10v17M14 12h.01',
 bolt:'m13 2-8 12h6l-1 8 9-12h-6z',
 brush:'m14 6 4-4 4 4-4 4M14 6l4 4-7 7-4-4zM7 13c-4 0-5 3-5 7 4 0 7-1 7-5',
 grid:'M3 3h18v18H3zM12 3v18M3 12h18',
 drop:'M12 2C8 8 5 11 5 15a7 7 0 0 0 14 0c0-4-3-7-7-13zM8 16a4 4 0 0 0 4 3',
 roof:'m3 11 9-7 9 7M5 10v10h14V10M10 20v-6h4v6',
 tool:'m14 6 4 4M3 21l9-9M9 5l4-3 8 8-3 4z',
 box:'m3 7 9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10',
 fan:'M12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM10 10C3 8 5 3 8 3c3 0 4 3 4 5m2 2c5-4 9 0 7 3-1 2-4 3-7-1m-2 0c3 7-2 9-5 7-3-2-2-5 3-7'
};
function icon(id){const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),p=document.createElementNS(ns,'path');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.classList.add('direction-icon');p.setAttribute('d',iconPaths[id]??iconPaths.tool);svg.append(p);return svg;}
let catalogOpen=false, returnToCrew=false, lastChoice=null, cloudChoices=[];
const cleanChoices=ids=>Array.isArray(ids)?[...new Set(ids.filter(id=>typeof id==='string'&&Object.hasOwn(directions,id)))]:[];
const menuKey=id=>scopeKey('sdelshchik-v2-menu:')+id;
function readCloudChoices(id){try{return cleanChoices(JSON.parse(localStorage.getItem(menuKey(id))));}catch{return [];}}

function cards(client){
 const latest=isGuest()?guest.direction:lastChoice;
 const make=id=>{const d=directions[id],b=document.createElement('button');b.type='button';b.dataset.direction=id;
 const label=document.createElement('span');label.textContent=d.title;b.append(icon(d.icon),label);
 b.classList.toggle('recent-choice',id===latest);b.onclick=()=>{msg('');openDirection(id,client);};return b;};
 const pinned=isGuest()?cleanChoices(guest.pinnedDirections??[guest.direction]):cloudChoices;
 $('directions').replaceChildren(...(pinned.length?pinned:listDirections('',false,latest)).map(make));
 const ids=listDirections($('direction-search').value,true);
 $('catalog-results').replaceChildren(...ids.map(make));show('no-directions',ids.length===0);
}
let currentPanel='home',activeDirection=null,recentRequest=0;
let fetchedRates={},rateRequest=0,historyRequest=0,showLocalHistory=false;
const guestKey=scopeKey('sdelshchik-v2-personal-v1');
let guest=null,guestReadable=true,loginRequested=false,viewReady=false,lastActorId=null;
function readGuest(){
 if(personalVaultRequired)return null;
 try{const source=localStorage.getItem(guestKey);const p=source?JSON.parse(source):null;
 if(p&&(!Object.hasOwn(directions,p.direction)||typeof p.name!=='string'||!Array.isArray(p.entries)))throw Error();
 return p;
 }catch{guestReadable=false;return null;}
}
function saveGuest(next){
 if(personalVaultRequired)throw Error('Личный журнал 3.1 открывается с локальным паролем на главной странице.');
 if(!guestReadable)throw Error('Не удалось прочитать личные данные. Ничего не перезаписано.');
 try{localStorage.setItem(guestKey,JSON.stringify(next));guest=next;}
 catch{throw Error('Телефон не сохранил запись. Ранее сохранённое не изменено.');}
}
function isGuest(){return !actor&&!!guest;}
function markDirections(){
 for(const b of $('directions').children)b.classList.toggle('recent-choice',isGuest()&&guest.direction===b.dataset.direction);
}
function openDirection(id,client){
 if(!Object.hasOwn(directions,id))return;
 if(isGuest()){
  const pinned=cleanChoices(guest.pinnedDirections??[guest.direction]);
  if(guest.direction!==id||!pinned.includes(id)){
   try{saveGuest({...guest,direction:id,pinnedDirections:cleanChoices([...pinned,id])});}
   catch{msg('Не получилось запомнить направление. Работу всё равно можно открыть.');}
  }
 }else if(actor&&!cloudChoices.includes(id)){
  cloudChoices=[...cloudChoices,id];try{localStorage.setItem(menuKey(actor.id),JSON.stringify(cloudChoices));}catch{/* this layout can remain session-only */}
 }
 const d=directions[id];activeDirection=id;lastChoice=id;cards(client);closeCatalog();$('work-title').textContent=d.title;
 $('work-kind').replaceChildren(...d.kinds.map(x=>new Option(x,x)));
 $('work-qty').value='1';panel('work',true);preparePrices(client,'work');recent(client).catch(()=>msg('Не удалось загрузить записи.'));
}
function closeCatalog(){catalogOpen=false;show('catalog',false);$('toggle-catalog').setAttribute('aria-expanded','false');$('toggle-catalog').textContent='+ Добавить направление';$('direction-search').value='';}
function syncCaptcha(){
 authCaptcha?.show(!$('login').hidden);
 joinCaptcha?.show(!hasAuthSession&&!$('workspace').hidden&&!$('crew-panel').hidden&&!$('join-form').hidden);
}
function paintAccess(){
 const local=!actor&&!loginRequested&&!!guest;
 const joining=!actor&&!loginRequested&&currentPanel==='crew';
 show('guest-start',viewReady&&!actor&&!guest&&!joining&&!loginRequested&&!recovery);
 show('login',viewReady&&!actor&&loginRequested&&!recovery);
 show('workspace',viewReady&&!recovery&&(!!actor||local||joining));
 show('recovery',recovery);
 if(offlineV31&&$('recovery-title'))$('recovery-title').textContent=originalCode&&recoveryFailure?'Подтверждение почты / восстановление пароля':'Восстановление пароля руководителя';
 show('recovery-check',recovery&&!!recoveryToken&&!recoveryVerified);
 show('recovery-form',recovery&&recoveryVerified&&!recoveryFailure);
 if(actor||local||joining)panel(currentPanel);
 syncCaptcha();
 if(local){
  $('local-identity').textContent=guest.name;
  $('crew-summary').textContent='Если работаешь в команде, вступи по приглашению.';
 }
}

function panel(which,focus=false){
 currentPanel=which;
 for(const p of ['home','work','crew','history','rates','dashboard'])show(p+'-panel',p===which);
 show('profile-panel',which==='profile'&&!!actor);
 show('local-profile',which==='profile'&&isGuest());
 show('crew-login-box',!actor);show('master-login',!actor);markDirections();paintCrew();
 show('signout',!!actor&&!actor.is_anonymous);show('manage-companies',v3&&which==='profile'&&!!actor&&!actor.is_anonymous);show('return-dashboard',!!actor&&!!crewRows.length&&which==='profile');show('device-local-export',!!actor&&!!guest);
 if(v3&&$('profile-recovery'))show('profile-recovery',which==='profile'&&!!actor?.is_anonymous&&crewRows.some(r=>r.role!=='lead'));
 show('go-profile',which!=='profile'&&(!!actor||!!guest));
 show('workspace-tabs',which!=='dashboard'&&(!!actor||!!guest));
 show('route-bar',which!=='dashboard');
 for(const id of ['home','work','history','rates']) $('tab-'+id).setAttribute('aria-current',which===id?'page':'false');
 show('go-home',which==='crew'||((which==='profile'||which==='home')&&!!actor&&!!crewRows.length));$('go-home').textContent=(!actor&&!guest)?'Назад':'Все направления';
 syncCaptcha();
 if(focus&&which!=='dashboard'){const h=$(which==='profile'&&isGuest()?'local-profile':which+'-panel').querySelector('h2');h.tabIndex=-1;h.focus();}
}
function paintCrew(){
 const v=crewView(crewMode,actor,crewRows);
 show('crew-account-controls',v.manager);show('invite-form',v.invite&&!v3);
 show('join-form',v.join && !(v3&&actor&&!actor.is_anonymous));show('crew-join-lead',v.joinAsLeader || !!(v3&&actor&&!actor.is_anonymous&&crewMode==='join'));
 const label=actor?membershipLabel(crewRows):'';
 $('crew-membership').textContent=label?'Твоя роль: '+label:'';
 show('crew-membership',!!label);show('crew-picker',!!actor&&crewRows.length>0);
 const select=$('my-crews'),prior=selectedCrew??select.value;
 select.replaceChildren(...crewRows.map(x=>new Option(x.crews.name,x.crews.id)));
 if(crewRows.some(x=>x.crews.id===prior))select.value=prior;
}
function crewResult(message=''){
 $('crew-join-result').textContent=message;
 show('crew-join-result',!!message);
}
function localToday(){
 const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}
async function recent(client){
 const ticket=++recentRequest, owner=actor?.id, current=activeDirection;
 if(!current)return;
 const list=$('recent-work');list.replaceChildren();
 if(isGuest()){
  const rows=guest.entries.filter(x=>x.direction===current).slice(-5).reverse();
  list.replaceChildren(...(rows.length?rows.map(x=>x.kind+' · '+x.quantity+' · '+x.work_date):['Записей пока нет.']).map(text=>{const li=document.createElement('li');li.textContent=text;return li;}));
  return;
 }
 if(!owner)return;
 const r=await runWithSession(owner,()=>client.from('work_entries').select('kind,quantity,work_date').eq('owner_id',owner).is('object_id',null).in('kind',directions[current].kinds.map(k=>kindKey(current,k))).order('work_date',{ascending:false}).order('created_at',{ascending:false}).limit(5));
 if(ticket!==recentRequest||actor?.id!==owner||activeDirection!==current||currentPanel!=='work')return;
 const rows=r.error?['Не удалось загрузить записи.']:r.data.length?r.data.map(x=>(directions[current].kinds.find(k=>kindKey(current,k)===x.kind)??x.kind)+' · '+x.quantity+' · '+x.work_date):['Записей пока нет.'];
 list.replaceChildren(...rows.map(text=>{const li=document.createElement('li');li.textContent=text;return li;}));
}

function ratesMap(){return isGuest()?(guest.rates??{}):fetchedRates;}
function chosenRate(id,kind){return lookupRate(ratesMap(),id,kind);}
function estimate(){
 const raw=$('work-rate').value, price=parseRate(raw), qty=$('work-qty').valueAsNumber;
 $('work-total').textContent=Number.isSafeInteger(price)&&Number.isInteger(qty)&&qty>0&&qty<=100000?priceText(price*qty):'—';
}
function priceCards(fromRate=false){
 const id=activeDirection;if(!id)return;
 const kind=$('work-kind').value;
 if(!fromRate){
  const k=chosenRate(id,kind);$('work-rate').value=k===null?'':String(k/100);
 }
 const $el=$('work-tiles');
 if($el.children.length===directions[id].kinds.length&&$el.dataset.currentDirection===id){
  for(const b of $el.children){
   b.classList.toggle('recent-choice',b.dataset.kind===kind);
   b.setAttribute('aria-pressed',String(b.dataset.kind===kind));
   b.lastChild.textContent=priceText(chosenRate(id,b.dataset.kind));
  }
 }else{
  $el.dataset.currentDirection=id;
  $el.replaceChildren(...directions[id].kinds.map(item=>{
   const b=document.createElement('button'), title=document.createElement('span'), price=document.createElement('small');
   b.type='button';b.dataset.kind=item;title.textContent=publicKind(item);price.textContent=priceText(chosenRate(id,item));
   b.setAttribute('aria-pressed',String(item===kind));b.classList.toggle('recent-choice',item===kind);
   b.append(title,price);b.onclick=()=>{$('work-kind').value=item;priceCards();};return b;
  }));
 }
 estimate();
}
async function rememberRate(client,id,kind,rate){
 const key=rateKey(id,kind);
 if(!Number.isSafeInteger(rate))throw Error('Укажи цену в рублях. Пустая цена не сохраняется.');
 if(isGuest()){saveGuest({...guest,rates:{...(guest.rates??{}),[key]:rate}});return;}
 const owner=actor?.id;if(!owner)error();
 const r=await runWithSession(owner,()=>client.from('personal_finance').upsert({owner_id:owner,item_key:key,amount_kopecks:rate}));
 if(r.error)throw Error('Не удалось сохранить расценку.');
 if(actor?.id===owner)fetchedRates[key]=rate;
}
function renderRatesList(client,id){
 $('rates-list').replaceChildren(...directions[id].kinds.map(item=>{
  const form=document.createElement('form'),label=document.createElement('label'),input=document.createElement('input'),b=document.createElement('button');
  form.className='rate-row';label.textContent=publicKind(item)+' · ₽';input.inputMode='decimal';input.placeholder='Не задана';input.required=true;
  const known=chosenRate(id,item);input.value=known===null?'':String(known/100);
  label.append(input);b.textContent='Сохранить';form.append(label,b);
  form.onsubmit=async e=>{e.preventDefault();b.disabled=true;try{await rememberRate(client,id,item,parseRate(input.value));msg('Расценка сохранена.');}catch(e){msg(e.message);}finally{b.disabled=false;}};
  return form;
 }));
}
async function preparePrices(client,which){
 const id=which==='work'?activeDirection:$('rates-direction').value;
 const gen=++rateRequest, owner=actor?.id;
 if(!id)return;
 if(which==='work')priceCards();
 else{if(owner)$('rates-list').textContent='Загружаю расценки…';else renderRatesList(client,id);}
 if(!owner)return;
 // Do not replace numbers typed while the private rate list was loading.
 const kind=$('work-kind').value, previous=$('work-rate').value;
 try{
  const keys=directions[id].kinds.map(k=>rateKey(id,k));
  const r=await runWithSession(owner,()=>client.from('personal_finance').select('item_key,amount_kopecks').eq('owner_id',owner).in('item_key',keys));
  if(gen!==rateRequest||owner!==actor?.id||currentPanel!==which)return;
  if(r.error)throw Error();
  for(const f of r.data)fetchedRates[f.item_key]=Number(f.amount_kopecks);
  if(which==='work')priceCards(kind!==$('work-kind').value||previous!==$('work-rate').value);
  else renderRatesList(client,id);
 }catch{if(gen===rateRequest&&currentPanel===which){if(which==='rates')$('rates-list').textContent='Не удалось загрузить расценки.';else msg('Личные расценки не загрузились. Проверь цену перед сохранением.');}}
}
async function historyView(client){
 const g=++historyRequest,owner=actor?.id,local=!owner||showLocalHistory;
 const target=$('history-list');
 show('history-switch',!!owner&&!!guest?.entries.length);
 $('history-switch').textContent=local?'Записи аккаунта':'Записи на этом телефоне';
 $('history-source').textContent=local?'Личный журнал на этом телефоне':'Личный журнал аккаунта · последние 50 работ';
 target.textContent='Загружаю историю…';
 try{
  let rows, prices={};
  if(local)rows=[...(guest?.entries??[])].reverse();
  else{
   const r=await runWithSession(owner,()=>client.from('work_entries').select('id,kind,quantity,work_date').eq('owner_id',owner).is('object_id',null).order('work_date',{ascending:false}).order('created_at',{ascending:false}).limit(50));
   if(r.error)throw Error();rows=r.data;
   if(rows.length){
    const rates=await runWithSession(owner,()=>client.from('personal_finance').select('item_key,amount_kopecks').eq('owner_id',owner).in('item_key',rows.map(x=>entryPriceKey(x.id))));
    if(rates.error)$('history-source').textContent='Личный журнал аккаунта · цены не загрузились';
    else prices=Object.fromEntries(rates.data.map(x=>[x.item_key,Number(x.amount_kopecks)]));
   }
  }
  if(g!==historyRequest||owner!==actor?.id||currentPanel!=='history')return;
  if(!rows.length){target.textContent='Пока нет записей. Сохрани первую работу, и она появится здесь.';return;}
  const sections=new Map();
  for(const row of rows){
   if(!sections.has(row.work_date)){const group=document.createElement('div'),heading=document.createElement('h3');
    heading.textContent=row.work_date.split('-').reverse().join('.');group.className='history-day';group.append(heading);sections.set(row.work_date,group);}
   const line=document.createElement('div'),work=document.createElement('strong'),sum=document.createElement('small');
   line.className='history-row';work.textContent=publicKind(row.kind)+' × '+row.quantity;
   const rate=local?row.unit_price_kopecks:prices[entryPriceKey(row.id)];
   sum.textContent=Number.isSafeInteger(rate)?priceText(rate*row.quantity)+' · '+priceText(rate)+' за ед.':'Без сохранённой расценки';
   line.append(work,sum);sections.get(row.work_date).append(line);
  }
  target.replaceChildren(...sections.values());
 }catch{if(g===historyRequest)target.textContent='История не загрузилась. Попробуй открыть её ещё раз.';}
}

function error(){throw Error('Не удалось выполнить действие. Проверь данные и подключение.');}
function authError(e){
 if(v3&&(e?.code==='over_email_send_rate_limit'||e?.status===429))throw Error('Слишком много запросов или попыток входа. Подожди и повтори позже.');
 if(authNetworkError(e))throw Error('Сервер входа не ответил. Проверь интернет и повтори после новой проверки безопасности.');
 if(e?.code==='captcha_failed')throw Error('Сервер не подтвердил проверку безопасности. Дождись новой проверки и повтори.');
 error();
}
async function render(client,session=undefined){
 const g=++renderGeneration;
 const result=session===undefined?await client.auth.getSession():{data:{session}};if(g!==renderGeneration)return;
 if(result.error){msg('Не удалось проверить вход. Попробуй снова.');return;}
 const user=result.data.session?.user??null;
 if(offlineV31){
  // Do not infer identity or active membership from a persisted JWT alone.
  // A cold offline entry shows the login/personal navigation, never company data.
  if(locallySignedOut||(!user&&(actor||lastActorId))||(lastActorId&&lastActorId!==user?.id)){
   dashboard?.leave();actor=null;actorExpiry=null;selectedCrew=null;crewRows=[];fetchedRates={};rateRequest++;historyRequest++;currentPanel='home';viewReady=false;
  }
  if(locallySignedOut){viewReady=true;paintAccess();msg('Выход на этом устройстве. Войди через интернет для доступа к компании.');return;}
  if(navigator.onLine===false){
   if(!actor||actor.id!==user?.id||!result.data.session?.expires_at||result.data.session.expires_at*1000<=Date.now()){
    dashboard?.leave();actor=null;actorExpiry=null;crewRows=[];selectedCrew=null;viewReady=true;currentPanel='crew';paintAccess();msg('Нет интернета. Для открытия корпоративных данных нужен проверенный вход. Личные записи доступны в личном Сдельщике.');
   }
   return;
  }
  actorExpiry=result.data.session?.expires_at??null;
 }

 if(!recovery&&hasRecoveryMarker(result.data.session)){recovery=true;recoveryVerified=true;recoveryIdentity=recoverySessionId(result.data.session);}
 if(recoveryVerified&&(!recoveryIdentity||recoveryIdentity!==recoverySessionId(result.data.session))){recoveryVerified=false;recoveryFailure=true;recoveryIdentity=null;clearRecoveryMarker();msg('Вход изменился или истёк. Запроси новую ссылку восстановления пароля.');}
 if(recovery){dashboard?.leave();viewReady=true;paintAccess();return;}
 const membership=id=>runWithSession(id,()=>client.from('crew_members').select('role,crews(id,name)').eq('user_id',id).eq('active',true));
 const deviceCrew=user?.is_anonymous?await membership(user.id):null;
 if(g!==renderGeneration)return;
 if(deviceCrew?.error){if(offlineV31&&actor?.id!==user?.id){dashboard?.leave();actor=null;crewRows=[];selectedCrew=null;viewReady=true;currentPanel='crew';paintAccess();}msg('Не удалось проверить бригаду. Попробуй обновить страницу.');return;}
 actor=deviceCrew&&!deviceCrew.data?.length?null:user;hasAuthSession=!!user;viewReady=true;
 if(actor?.id&&actor.id!==lastActorId){dashboard?.leave();selectedCrew=null;crewRows=[];crewResult();fetchedRates={};showLocalHistory=false;currentPanel=returnToCrew||requested==='lead'||actor.is_anonymous&&currentPanel==='crew'?'crew':'home';if(requested==='lead'&&!actor.is_anonymous)crewMode='lead';activeDirection=null;lastChoice=null;cloudChoices=readCloudChoices(actor.id);loginRequested=false;returnToCrew=false;closeCatalog();}
 if(firstRoute&&!recovery){
  firstRoute=false;
  if(requested==='join'||requested==='lead'){
   currentPanel='crew';
   if(!actor&&requested==='lead'){returnToCrew=true;loginRequested=true;}
  }
  // A corporate deep link is never a request for the personal history.
  if(requested==='records')currentPanel='crew';
 }
 lastActorId=actor?.id??null;cards(client);
 // The corporate route must wait for membership, including after a login or
 // a recovered device identity; do not flash an empty personal journal.
 if(recordsRoutePending&&actor&&!recovery){viewReady=false;msg('Загружаю компании и корпоративный журнал…');}
 paintAccess();
 if(currentPanel==='history'&&!recovery)historyView(client);
 if(!actor||recovery){dashboard?.leave();return;}
 $('identity').textContent=actor.is_anonymous?(v3?'Вход мастера. Код восстановления доступен из кабинета компании.':'Вход по коду на этом устройстве. Восстановление на другом телефоне пока не настроено.'):actor.email;

 const [profile,crew]=await Promise.all([
  runWithSession(actor.id,()=>client.from('profiles').select('name').eq('id',actor.id).maybeSingle()),
  deviceCrew??membership(actor.id)
 ]);if(g!==renderGeneration)return;
 if(profile.error||crew.error){if(offlineV31&&currentPanel==='dashboard'){dashboard?.leave();crewRows=[];selectedCrew=null;panel('crew');}msg('Не удалось загрузить профиль или бригады. Обнови страницу и повтори.');return;}
 if(recordsRoutePending){viewReady=true;currentPanel='crew';paintAccess();}
 $('display-name').value=profile.data?.name??guest?.name??'';
 const rows=crew.data.filter(x=>x.crews);crewRows=rows;
 $('crews').textContent=membershipLabel(rows)||'Самостоятельный режим';
 $('crew-summary').textContent=rows.length?membershipLabel(rows):'Есть приглашение? Введи код в разделе «Бригада».';
 $('go-crew').textContent=rows.length?(v3?'Моя компания':'Моя бригада'):(v3?'Вступить по приглашению':'Вступить по коду');
 const select=$('lead-crews'), previous=select.value;
 const leads=crewView(crewMode,actor,rows).leads;
 select.replaceChildren(...leads.map(x=>new Option(x.crews.name,x.crews.id)));
 if(leads.some(x=>x.crews.id===previous))select.value=previous;
 paintCrew();
 if(sharedCrew&&sharedObject&&!processedShare){
  processedShare=true;
  if(rows.some(x=>x.crews.id===sharedCrew))openDashboard(sharedCrew,sharedObject);
  else msg('Этот объект недоступен для текущего аккаунта.');
 }else if(recordsRoutePending){
  if(rows.length===1)openDashboard(rows[0].crews.id,null,false,true);
  else {panel('crew');msg(rows.length?'Выбери компанию, чтобы открыть корпоративный журнал.':'У тебя пока нет компании. Вступи по приглашению или войди как руководитель.');}
 }else if(v3&&rows.length===1&&currentPanel==='crew'&&['lead','join'].includes(requested))openDashboard(rows[0].crews.id);
 else if(rows.length&&currentPanel==='home'&&(!requested||requested==='crew'))openDashboard(rows[0].crews.id);
 else if(currentPanel==='dashboard'){
  if(rows.some(x=>x.crews.id===selectedCrew))openDashboard(selectedCrew);
  else panel('crew');
 }
}
function openDashboard(id,object=null,restoreAccess=false,records=false){
 const row=crewRows.find(x=>x.crews.id===id);
 if(!actor||!row)return;
 const openRecords=(records||recordsRoutePending)&&(!v3||row.role!=='lead');recordsRoutePending=false;
 selectedCrew=id;msg('');panel('dashboard');
 dashboard.enter({id,user:actor.id,name:row.crews.name,role:row.role,object,initialView:openRecords?'history':undefined,anonymous:actor.is_anonymous===true,...(offlineV31?{expiresAt:actorExpiry}:{})});
 if(restoreAccess&&v3&&row.role!=='lead')dashboard.showRecovery();
}
function form(id,run){$(id).onsubmit=async e=>{e.preventDefault();const controls=[...e.target.querySelectorAll('button')];controls.forEach(b=>b.disabled=true);msg('');try{await run(e);}catch(e){msg(e.message);}finally{controls.forEach(b=>b.disabled=false);}};}
if(configError||!url||!key){msg(configError??'Тестовое подключение не настроено. Нужны URL Supabase и публичный ключ.');}
else{
 const createCaptcha=(slot,action)=>captchaControl({siteKey:captchaSiteKey,required:production||captchaProvider==='hcaptcha',...(captchaProvider==='hcaptcha'?{load:loadHCaptcha}:{}),root:$(slot+'-captcha'),mount:$(slot+'-captcha-widget'),status:$(slot+'-captcha-status'),retry:$(slot+'-captcha-retry'),action});
 authCaptcha=createCaptcha('auth','crew_auth');
 joinCaptcha=createCaptcha('join','crew_device_signup');
 const client=createClient(url,key,{global:{fetch:authFetch(url,{deadlineMs:v3?30000:15000})},auth:{flowType:'pkce',autoRefreshToken:true,...(authStorageKey?{storageKey:authStorageKey}:{})}});
 runWithSession=sessionRetry(client);
 const callRPC=async (name,args,owner)=>{
   if(actor?.id!==owner)throw Error('Срок входа истёк.');
   if(offlineV31&&navigator.onLine===false)throw Error('Нет интернета. Действие не отправлено.');
   const result=await runWithSession(owner,()=>{const request=client.rpc(name,args);return name==='v3_dashboard_state'?request.abortSignal(AbortSignal.timeout(15000)):request;});
   if(actor?.id!==owner)throw Error('Срок входа истёк.');
   if(result.error)throw result.error;
   return result.data;
  };
 dashboard=setupCrewDashboard({
  mount:$('dashboard-panel'),namespace,callback,v3,offlineV31,rpc:callRPC,
  // V3 reads must share a database snapshot: four separate requests could
  // otherwise straddle a concurrent edit and disagree on quantity and pay.
  snapshot:v3?(id,owner)=>callRPC('v3_dashboard_state',{p_crew:id},owner):undefined,
  back:()=>panel('profile',true),
  manage:()=>{crewMode=crewRows.find(x=>x.crews.id===selectedCrew)?.role==='lead'?'lead':'join';panel('crew',true);
   const select=$('lead-crews');
   if(crewMode==='lead'&&Array.from(select.options).some(o=>o.value===selectedCrew)&&select.value!==selectedCrew){select.value=selectedCrew;select.onchange?.();}}
 });
 $('open-dashboard').onclick=()=>openDashboard($('my-crews').value);
 $('return-dashboard').onclick=()=>openDashboard(selectedCrew??crewRows[0]?.crews.id);
 $('manage-companies').onclick=()=>{if(!v3||!actor||actor.is_anonymous)return;crewMode='lead';crewResult();panel('crew',true);};
 if(offlineV31){
  window.addEventListener('sdel-settings-guest-name',event=>{
   if(!isGuest()||currentPanel!=='profile')return;
   const name=typeof event.detail?.name==='string'?event.detail.name.trim().slice(0,80):'';
   if(!name)return;
   try{saveGuest({...guest,name});$('local-identity').textContent=guest.name;event.detail.ok=true;}catch{}
  });
  window.addEventListener('sdel-settings-company-export',()=>{
   if(!actor||currentPanel!=='profile')return;
   const row=crewRows.find(r=>r.crews.id===selectedCrew)??(crewRows.length===1?crewRows[0]:null);
   if(!row){panel('crew',true);msg('Выбери компанию перед экспортом.');return;}
   openDashboard(row.crews.id);void dashboard.exportFromSettings();
  });
 }
 $('my-crews').onchange=()=>{selectedCrew=$('my-crews').value;};
 if(v3){
  for(const id of ['guest-start','profile-panel','local-profile']){
   const link=document.createElement('a');link.href='./feedback.html?from=crew';link.textContent='Помочь улучшить приложение';link.className='quiet';$(id).append(link);
  }
  for(const id of ['crew-panel','profile-panel']){
   const link=document.createElement('a');link.href='./former.html';link.textContent='Расчёты с прежней компанией';link.className='quiet';$(id).append(link);
  }
  $('start-join').textContent='Вступить по приглашению';$('go-crew').textContent='Вступить по приглашению';
  const restoreAccess=document.createElement('button');restoreAccess.type='button';restoreAccess.id='profile-recovery';restoreAccess.textContent='Восстановление доступа на другом телефоне';restoreAccess.hidden=true;
  $('return-dashboard').after(restoreAccess);
  restoreAccess.onclick=()=>{
   const row=crewRows.find(r=>r.crews.id===selectedCrew&&r.role!=='lead')??crewRows.find(r=>r.role!=='lead');
   if(row)openDashboard(row.crews.id,null,true);
  };
  for(const id of ['guest-start','local-profile']){
   const link=document.createElement('a');link.href='./team.html?open=join&access=recover';link.textContent='Уже есть аккаунт мастера? Восстановить доступ';$(id).append(link);
  }
  $('crew-form').querySelector('label').firstChild.textContent='Название компании / бригады';
  $('crew-form').querySelector('button').textContent='Создать компанию';
  $('join-mode').onchange=()=>{ $('v3-token').value='';crewResult();accessMode(); };
  if(personalInvite||personalRecovery){$('join-mode').value=personalInvite?'invite':'recover';$('v3-token').value=personalInvite??personalRecovery;if(personalRecovery)$('join-mode').disabled=true;}
  else if(requested==='join'&&query.get('access')==='recover')$('join-mode').value='recover';
 }
 accessMode();
 if(personalVaultRequired){
  $('guest-start').querySelector('h2').textContent='Личный журнал';
  $('guest-start').querySelector('p').textContent='Личные записи и черновики защищены отдельным локальным паролем.';
  $('guest-form').hidden=true;
  const personalLink=document.createElement('a');personalLink.href='./index.html';personalLink.textContent='Открыть личный журнал';$('guest-form').after(personalLink);
 }
 guest=readGuest();if(!guestReadable)msg('Не удалось прочитать локальные данные. Не очищай данные сайта.');
 $('guest-direction').append(...listDirections('',true).map(id=>new Option(directions[id].title,id)));
 cards(client);
 $('toggle-catalog').onclick=()=>{if(catalogOpen){closeCatalog();return;}catalogOpen=true;show('catalog',true);$('toggle-catalog').setAttribute('aria-expanded','true');$('toggle-catalog').textContent='Скрыть каталог';cards(client);};
 $('direction-search').oninput=()=>{const ids=listDirections($('direction-search').value,true);const target=$('catalog-results');const buttons=[...target.children];if(buttons.length===Object.keys(directions).length){for(const b of buttons)b.hidden=!ids.includes(b.dataset.direction);show('no-directions',ids.length===0);}else cards(client);};
 for(const [button,p] of [['go-home','home'],['go-crew','crew'],['go-profile','profile']]){
  $(button).onclick=()=>{msg('');panel(p,true);};
 }
 $('start-join').onclick=()=>{msg('');crewMode='join';crewResult();currentPanel='crew';paintAccess();panel('crew',true);};
 $('go-home').onclick=()=>{msg('');currentPanel='home';paintAccess();if(actor||guest)panel('home',true);};
 const goWork=()=>{msg('');const mine=isGuest()?guest.direction:cloudChoices[0];openDirection(activeDirection??mine??'doors',client);};
 $('home-add-work').onclick=$('tab-work').onclick=goWork;
 $('tab-home').onclick=()=>{msg('');panel('home',true);};
 const goHistory=()=>{msg('');showLocalHistory=false;panel('history',true);historyView(client);};
 $('tab-history').onclick=$('work-history').onclick=goHistory;
 $('history-switch').onclick=()=>{showLocalHistory=!showLocalHistory;historyView(client);};
 $('rates-direction').append(...listDirections('',true).map(id=>new Option(directions[id].title,id)));
 $('tab-rates').onclick=()=>{msg('');$('rates-direction').value=activeDirection??(isGuest()?guest.direction:cloudChoices[0])??'doors';panel('rates',true);preparePrices(client,'rates');};
 $('rates-direction').onchange=()=>preparePrices(client,'rates');
 $('work-kind').onchange=()=>priceCards();
 $('work-qty').oninput=$('work-rate').oninput=estimate;
 for(const [id,delta] of [['qty-minus',-1],['qty-plus',1]])$(id).onclick=()=>{$('work-qty').value=String(Math.max(1,Math.min(100000,($('work-qty').valueAsNumber||0)+delta)));estimate();};
 $('save-work-rate').onclick=async ()=>{const id=activeDirection,kind=$('work-kind').value,button=$('save-work-rate');if(!id||!kind)return;
  button.disabled=true;try{await rememberRate(client,id,kind,parseRate($('work-rate').value));if(activeDirection===id)priceCards(true);msg('Расценка сохранена.');}catch(e){msg(e.message);}finally{button.disabled=false;}
 };
 const oldGoCrew=$('go-crew').onclick;
 $('go-crew').onclick=()=>{crewMode=crewRows.some(x=>x.role==='lead')?'lead':'join';crewResult();if(crewRows.length){openDashboard(selectedCrew??crewRows[0].crews.id);return;}if(!$('join-name').value&&guest)$('join-name').value=guest.name;oldGoCrew();};
 const askLogin=e=>{msg('');returnToCrew=['crew-login','start-login','master-login'].includes(e?.currentTarget?.id);if(returnToCrew)crewMode='lead';loginRequested=true;paintAccess();$('email').focus();};
 for(const id of ['start-login','crew-login','profile-login','master-login'])$(id).onclick=askLogin;
 $('cancel-login').onclick=()=>{
  if(v3){location.assign('./index.html');return;}
  msg('');loginRequested=false;returnToCrew=false;paintAccess();
 };
 form('guest-form',async ()=>{
  const name=$('guest-name').value.trim(), id=$('guest-direction').value;
  if(!name||name.length>80||!Object.hasOwn(directions,id))throw Error('Введи имя и выбери направление.');
  if(guest)throw Error('Личный профиль уже есть на этом телефоне.');
  saveGuest({schema:'sdelshchik-v2-personal-v1',name,direction:id,pinnedDirections:[id],entries:[]});paintAccess();openDirection(id,client);
 });
 $('device-local-export').onclick=$('guest-export').onclick=()=>{
  if(!guest)return;
  const href=URL.createObjectURL(new Blob([JSON.stringify(guest,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=href;a.download='sdelshchik-v2-personal-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(href),30000);
 };
 form('work-form',async ()=>{
  if((!actor&&!isGuest())||!activeDirection)return;
  const kind=$('work-kind').value, quantity=$('work-qty').valueAsNumber, source=activeDirection,rate=parseRate($('work-rate').value);
  if(Number.isNaN(rate))throw Error('Проверь цену: укажи рубли и до двух знаков после запятой.');
  if(!directions[source].kinds.includes(kind)||!Number.isInteger(quantity)||quantity<1||quantity>100000)throw Error('Проверь вид работы и количество.');
  if(isGuest()){
   saveGuest({...guest,entries:[...guest.entries,{id:crypto.randomUUID(),direction:source,kind,quantity,work_date:localToday(),unit_price_kopecks:rate}]});
   $('work-qty').value='1';estimate();await recent(client);msg('Работа сохранена. Смотри в «Истории».');return;
  }
  const owner=actor.id;
  const entry={p_object:null,p_kind:kindKey(source,kind),p_quantity:quantity,p_note:'',p_day:localToday()};
  const result=await runWithSession(owner,()=>client.rpc('add_work_entry',entry));
  if(needsSession(result))throw Error('Срок входа истёк. Запись не отправлена. Обнови страницу, чтобы восстановить вход.');
  if(result.error)throw Error('Сохранение не подтверждено. Проверь последние записи перед повтором.');
  let priceSaved=true;
  if(Number.isSafeInteger(rate)&&actor?.id===owner){
   try{const p=await runWithSession(owner,()=>client.from('personal_finance').upsert({owner_id:owner,item_key:entryPriceKey(result.data),amount_kopecks:rate}));priceSaved=!p.error;}catch{priceSaved=false;}
  }
  if(activeDirection===source&&currentPanel==='work'){$('work-qty').value='1';estimate();await recent(client);}
  if(currentPanel==='history')historyView(client);
  msg(priceSaved?'Работа сохранена. Смотри в «Истории».':'Работа сохранена, но цену записать не удалось. Не добавляй работу повторно.');
 });
 let authBoot=true;
 client.auth.onAuthStateChange((event,session)=>{
  if(offlineV31&&session?.user?.id&&lastActorId&&session.user.id!==lastActorId){dashboard.leave();actor=null;crewRows=[];selectedCrew=null;viewReady=false;paintAccess();}
  if(event==='PASSWORD_RECOVERY'&&recoverySessionId(session)){recovery=true;recoveryToken=null;recoveryVerified=true;recoveryIdentity=recoverySessionId(session);recoveryFailure=false;saveRecoveryMarker(session);}
  if(event==='SIGNED_OUT'){if(offlineV31){actor=null;actorExpiry=null;viewReady=false;paintAccess();}recordsRoutePending=requested==='records';hasAuthSession=false;processedShare=false;dashboard.leave();selectedCrew=null;crewRows=[];crewMode='join';crewResult();returnToCrew=false;lastChoice=null;cloudChoices=[];fetchedRates={};rateRequest++;historyRequest++;closeCatalog();$('go-crew').textContent=v3?'Вступить по приглашению':'Вступить по коду';recoveryFailure=recoveryVerified||recoveryFailure;recovery=!!recoveryToken||recoveryFailure;recoveryVerified=false;recoveryIdentity=null;clearRecoveryMarker();if(recoveryFailure)msg('Срок входа истёк. Запроси новую ссылку восстановления пароля.');loginRequested=false;currentPanel='home';activeDirection=null;recentRequest++;$('recent-work').replaceChildren();$('created-code').value='';show('code-label',false);}
  // Use the emitted session; defer database work outside the auth callback.
  if(!authBoot)setTimeout(()=>render(client,session).catch(()=>msg('Не удалось проверить вход.')),0);
 });
 // The PKCE code can only be exchanged from the requesting browser. Legacy email
 // links opened elsewhere must fail visibly, not silently display ordinary login.
 client.auth.initialize().then(async result=>{
  authBoot=false;
  if(callbackError||recoveryFailure){recovery=true;recoveryFailure=true;recoveryVerified=false;msg(recoveryMessage({status:400}));}
  else if(originalCode&&(result?.error||new URLSearchParams(location.search).has('code'))){
   history.replaceState(history.state,'',scrubAuthCallback(location.href));recovery=true;recoveryFailure=true;recoveryVerified=false;
   msg(offlineV31?'Не удалось открыть сессию по ссылке подтверждения. Если подтверждал почту в другом браузере, вернись ко входу и попробуй войти с паролем. Если это сброс пароля, запроси новое письмо: старые ссылки работают только в браузере, где запросили письмо.':'Не удалось открыть ссылку подтверждения. Если это сброс пароля, запроси новое письмо; старые ссылки работают только в браузере, где запросили письмо.');
  }else if(recoveryToken)msg('');
  await render(client);
 }).catch(()=>{authBoot=false;msg('Не удалось проверить вход. Проверь интернет и повтори.');});
 if(offlineV31)window.addEventListener('online',()=>{if(!locallySignedOut)void render(client).catch(()=>msg('Не удалось подтвердить вход после восстановления связи.'));});
 $('recovery-restart').onclick=()=>clearRecoveryMarker();
 $('recovery-verify').onclick=async()=>{
  const b=$('recovery-verify');if(!recoveryToken||b.disabled)return;
  b.disabled=true;msg('Проверяем одноразовую ссылку…');
  try{
   const result=await client.auth.verifyOtp({token_hash:recoveryToken,type:'recovery'});
   if(result.error){const code=result.error.code;if(code==='otp_expired'||[400,401,403].includes(result.error.status)){recoveryToken=null;recoveryFailure=true;paintAccess();}msg(recoveryMessage(result.error));return;}
   if(!recoverySessionId(result.data.session)){recoveryToken=null;recoveryFailure=true;paintAccess();msg(recoveryMessage({status:400}));return;}
   recoveryToken=null;recoveryVerified=true;recoveryIdentity=recoverySessionId(result.data.session);recoveryFailure=false;recovery=true;saveRecoveryMarker(result.data.session);paintAccess();msg('Ссылка подтверждена. Укажи новый пароль.');$('new-password').focus();
  }catch{msg(recoveryMessage({status:0}));}finally{b.disabled=false;}
 };
 form('auth-form',async e=>{
  const action=e.submitter?.value??'signin', email=$('email').value.trim(), password=$('password').value;
  if(!$('email').reportValidity())return;
  if(action==='reset'){
   const r=await protectedPasswordAuth(client.auth,authCaptcha,{action,email,callback});
   if(r.error)authError(r.error);msg('Если аккаунт существует, придёт письмо для сброса.');return;
  }
  if(action==='signup'&&password.length<12)throw Error('Нужно не меньше 12 символов в пароле.');
  const leader=returnToCrew||crewMode==='lead'||requested==='lead';
  msg(action==='signup'?'Создаём аккаунт…':'Входим…');
  const r=await protectedPasswordAuth(client.auth,authCaptcha,{action,email,password,callback});
  if(r.error)authError(r.error);$('password').value='';
  if(action==='signup'&&!r.data.session){msg('Подтверди почту по письму и войди.');return;}
  if(r.data.session){
   if(leader){returnToCrew=true;crewMode='lead';currentPanel='crew';}
   // Do not wait on a redundant getSession or another auth event.
   await render(client,r.data.session);
   if(leader&&actor&&!recovery){returnToCrew=false;crewMode='lead';if(v3&&crewRows.length===1){if(currentPanel!=='dashboard')openDashboard(crewRows[0].crews.id);}else panel('crew');}
   if($('status').textContent==='Входим…'||$('status').textContent==='Создаём аккаунт…')msg('');
  }
 });
 form('recovery-form',async ()=>{
  if(!recovery||!recoveryVerified)throw Error('Сначала подтверди ссылку восстановления.');
  const current=await client.auth.getSession();
  if(current.error||!recoveryIdentity||recoveryIdentity!==recoverySessionId(current.data.session)){recoveryVerified=false;recoveryFailure=true;recoveryIdentity=null;clearRecoveryMarker();paintAccess();throw Error('Вход изменился или истёк. Запроси новую ссылку восстановления пароля.');}
  const r=await client.auth.updateUser({password:$('new-password').value});
  if(r.error){if(r.error.code==='same_password')throw Error('Новый пароль должен отличаться от прежнего.');if(r.error.code==='weak_password')throw Error('Новый пароль слишком простой. Выбери более надёжный.');if(authNetworkError(r.error))throw Error('Сервер не подтвердил смену пароля. Проверь интернет и попробуй войти с новым паролем.');if(r.error.status===401||r.error.status===403){recoveryVerified=false;recoveryFailure=true;clearRecoveryMarker();paintAccess();throw Error(recoveryMessage(r.error));}authError(r.error);}
  $('new-password').value='';recovery=false;recoveryVerified=false;recoveryIdentity=null;clearRecoveryMarker();
  returnToCrew=true;crewMode='lead';currentPanel='crew';await render(client);msg('Пароль обновлён.');
 });
 form('profile-form',async ()=>{const r=await client.from('profiles').upsert({id:actor.id,name:$('display-name').value.trim()});if(r.error)error();msg('Имя сохранено.');});
 form('crew-form',async ()=>{const r=await client.rpc(v3?'v3_create_company':'create_crew',{p_name:$('crew-name').value});if(r.error)error();$('crew-name').value='';await render(client);if(v3&&selectedCrew!==r.data)openDashboard(r.data);msg(v3?'Компания создана.':'Бригада создана.');});
 form('join-form',async ()=>{
  crewResult();const mode=accessMode(),code=$('invite-code').value.trim().toUpperCase(),name=$('join-name').value.trim();
  const secureToken=mode==='legacy'?null:parseAccessToken($('v3-token').value,mode);
  if(mode==='legacy'&&(!/^[A-HJ-NP-Z2-9]{8}$/.test(code)||!name))throw Error('Введи имя и код из 8 символов.');
  if(mode!=='legacy'&&!secureToken)throw Error('Проверь персональную ссылку или код восстановления.');
  const current=await client.auth.getSession();
  if(current.error)error();
  if(v3&&mode!=='legacy'&&current.data.session&&!current.data.session.user?.is_anonymous)throw Error('В этом браузере открыт аккаунт руководителя. Используй личное устройство мастера.');
  if(!current.data.session){
   const device=await protectedDeviceAuth(client.auth,joinCaptcha);
   if(device.error){
    if(device.error.code==='anonymous_provider_disabled')throw Error('Вход по коду пока не включён.');
    if(device.error.status===429)throw Error('Слишком много попыток. Попробуй позже.');
    authError(device.error);
   }
   hasAuthSession=true;syncCaptcha();
  }
  const r=mode==='legacy'?await client.rpc('join_crew_device_code',{p_code:code,p_name:name}):
   await client.rpc(mode==='recover'?'v3_recover':'v3_claim_invite',{p_token:secureToken});
  if(r.error)error();
  if(r.data?.status==='limited')throw Error('Слишком много попыток. Попробуй через 15 минут.');
  if(mode==='recover'&&r.data?.status==='already_member'&&!r.data.crew_id)throw Error('В этом браузере уже есть другой профиль мастера. Для переноса используй свой браузер на новом устройстве без другого профиля.');
  if(!(mode==='recover'?['recovered','already_member']:['joined','already_member']).includes(r.data?.status))throw Error(mode==='recover'?'Код восстановления неверный, просрочен или использован.':'Приглашение неверное, просрочено или использовано. Попроси новое у руководителя.');
  const already=r.data.status==='already_member';
  $('invite-code').value='';$('v3-token').value='';currentPanel='crew';await render(client);
  if(already){crewResult(alreadyMemberText(crewRows,r.data.crew_id));if(v3&&r.data.crew_id)openDashboard(r.data.crew_id);}
  else {if(currentPanel!=='dashboard'||selectedCrew!==r.data.crew_id)openDashboard(r.data.crew_id,null,mode==='recover');else if(mode==='recover')dashboard.showRecovery();msg(mode==='recover'?'Доступ восстановлен. Сохрани новую ссылку восстановления.':v3?(r.data.name?'Ты в компании: '+r.data.name+'. Сохрани личную ссылку восстановления.':'Ты в компании. Сохрани личную ссылку восстановления.'):'Ты в бригаде.');}
 });
 const clearCode=()=>{show('code-label',false);$('created-code').value='';};
 $('lead-crews').onchange=clearCode;
 form('invite-form',async ()=>{
  clearCode();const r=await client.rpc('rotate_crew_device_code',{p_crew:$('lead-crews').value,p_role:$('invite-role').value});
  if(r.error)error();$('created-code').value=r.data;show('code-label',true);msg('Код готов. Передай его одному участнику.');
 });
 $('cancel-code').onclick=async ()=>{const b=$('cancel-code');b.disabled=true;try{
  const r=await client.rpc('cancel_crew_device_code',{p_crew:$('lead-crews').value});
  if(r.error)error();clearCode();msg('Код отменён.');
 }catch(e){msg(e.message);}finally{b.disabled=false;}};
 $('copy-code').onclick=async ()=>{const input=$('created-code');try{await navigator.clipboard.writeText(input.value);msg('Код скопирован.');}catch{input.focus();input.select();input.setSelectionRange(0,input.value.length);msg('Код выделен. Скопируй его вручную.');}};
 async function closeForLocalLogout(){if(!offlineV31)return true;locallySignedOut=true;++renderGeneration;const pending=dashboard.leave();actor=null;actorExpiry=null;crewRows=[];selectedCrew=null;currentPanel='home';viewReady=false;paintAccess();const saved=await pending;if(!saved)msg('Последняя правка локального черновика не записалась; предыдущая сохранённая копия осталась. Выход продолжается.');return saved;}
 // Offline logout must not leave the previous account's company on screen.
 // Remove only this isolated test profile's auth token when local signout
 // transport fails; never touch production or another profile's auth data.
 function finishLocalLogout(){if(!offlineV31)return;if(authStorageKey)try{localStorage.removeItem(authStorageKey);}catch{}location.replace(new URL(navigator.onLine===false?'team.html':'team.html?open=lead',callback).href);}
 $('leave-leader').onclick=async ()=>{await closeForLocalLogout();const r=await client.auth.signOut({scope:'local'});if(offlineV31&&r.error){finishLocalLogout();return;}if(r.error){crewResult('Не удалось выйти. Попробуй ещё раз.');return;}location.assign(new URL('team.html?open=join',callback).href);};
 $('signout').onclick=async ()=>{await closeForLocalLogout();const r=await client.auth.signOut();if(offlineV31){finishLocalLogout();return;}msg(r.error?'Не удалось выйти. Попробуй ещё раз.':'');};
}
