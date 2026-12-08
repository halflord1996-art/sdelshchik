import {createClient} from '@supabase/supabase-js';
const $=id=>document.getElementById(id);
const show=(id,yes)=>($(id).hidden=!yes);
const msg=s=>($('status').textContent=s);
const url=import.meta.env.VITE_SUPABASE_URL, key=import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const callback=location.origin+location.pathname;
let actor=null, recovery=false, renderGeneration=0;
const directions={
 doors:{title:'Монтаж дверей',kinds:['Установка дверей','Запенивание дверей','Установка ручек','Обмотка дверей','Монтаж планок']},
 electric:{title:'Электромонтаж',kinds:['Установка розеток','Установка выключателей','Прокладка кабеля']},
 plumbing:{title:'Сантехника',kinds:['Установка смесителей','Монтаж труб','Установка сантехники']},
 tile:{title:'Плитка',kinds:['Укладка плитки, м²','Затирка швов, м²']},
 painting:{title:'Малярные работы',kinds:['Покраска, м²','Шпаклёвка, м²','Грунтовка, м²','Штукатурка, м²']}
};
let currentPanel='home',activeDirection=null,recentRequest=0;
const guestKey='sdelshchik-v2-personal-v1';
let guest=null,guestReadable=true,loginRequested=false,viewReady=false,lastActorId=null;
function readGuest(){
 try{const source=localStorage.getItem(guestKey);const p=source?JSON.parse(source):null;
 if(p&&(!Object.hasOwn(directions,p.direction)||typeof p.name!=='string'||!Array.isArray(p.entries)))throw Error();
 return p;
 }catch{guestReadable=false;return null;}
}
function saveGuest(next){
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
 if(isGuest()&&guest.direction!==id){try{saveGuest({...guest,direction:id});}catch{msg('Не получилось запомнить направление. Работу всё равно можно открыть.');}}
 const d=directions[id];activeDirection=id;$('work-title').textContent=d.title;
 $('work-kind').replaceChildren(...d.kinds.map(x=>new Option(x,x)));
 $('work-qty').value='';panel('work',true);recent(client).catch(()=>msg('Не удалось загрузить записи.'));
}
function paintAccess(){
 const local=!actor&&!loginRequested&&!!guest;
 show('guest-start',viewReady&&!actor&&!guest&&!loginRequested&&!recovery);
 show('login',viewReady&&!actor&&loginRequested&&!recovery);
 show('workspace',viewReady&&!recovery&&(!!actor||local));
 show('recovery',recovery);
 if(actor||local)panel(currentPanel);
 if(local){
  $('local-identity').textContent=guest.name;
  $('crew-summary').textContent='Если работаешь в команде, вступи по приглашению.';
 }
}

function panel(which,focus=false){
 currentPanel=which;
 for(const p of ['home','work','crew'])show(p+'-panel',p===which);
 show('profile-panel',which==='profile'&&!!actor);
 show('local-profile',which==='profile'&&isGuest());
 show('crew-login-box',!actor);show('crew-account-controls',!!actor);markDirections();
 show('go-home',which!=='home'); show('go-profile',which!=='profile');
 if(focus){const h=$(which==='profile'&&isGuest()?'local-profile':which+'-panel').querySelector('h2');h.tabIndex=-1;h.focus();}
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
 const r=await client.from('work_entries').select('kind,quantity,work_date').eq('owner_id',owner).is('object_id',null).in('kind',directions[current].kinds).order('work_date',{ascending:false}).order('created_at',{ascending:false}).limit(5);
 if(ticket!==recentRequest||actor?.id!==owner||activeDirection!==current||currentPanel!=='work')return;
 const rows=r.error?['Не удалось загрузить записи.']:r.data.length?r.data.map(x=>x.kind+' · '+x.quantity+' · '+x.work_date):['Записей пока нет.'];
 list.replaceChildren(...rows.map(text=>{const li=document.createElement('li');li.textContent=text;return li;}));
}

function error(){throw Error('Не удалось выполнить действие. Проверь данные и подключение.');}
async function render(client){
 const g=++renderGeneration;
 const {data}=await client.auth.getSession();if(g!==renderGeneration)return;
 actor=data.session?.user??null;viewReady=true;
 if(actor?.id&&actor.id!==lastActorId){currentPanel='home';activeDirection=null;loginRequested=false;}
 lastActorId=actor?.id??null;paintAccess();
 if(!actor||recovery)return;
 $('identity').textContent=actor.email;
 $('display-name').value='';$('crews').textContent='';$('lead-crews').replaceChildren();show('invite-form',false);
 const [profile,crew]=await Promise.all([
  client.from('profiles').select('name').eq('id',actor.id).maybeSingle(),
  client.from('crew_members').select('role,crews(id,name)').eq('user_id',actor.id).eq('active',true)
 ]);if(g!==renderGeneration)return;
 if(profile.error||crew.error){msg('Не удалось загрузить профиль или бригады.');return;}
 $('display-name').value=profile.data?.name??guest?.name??'';
 const rows=crew.data.filter(x=>x.crews);
 $('crews').textContent=rows.length?rows.map(x=>x.crews.name+' · '+({master:'мастер',assistant:'помощник',lead:'руководитель'})[x.role]).join(', '):'Самостоятельный режим';
 $('crew-summary').textContent=rows.length?rows.map(x=>x.crews.name).join(', '):'Есть приглашение? Введи код в разделе «Бригада».';
 const leads=rows.filter(x=>x.role==='lead');
 $('lead-crews').replaceChildren(...leads.map(x=>new Option(x.crews.name,x.crews.id)));show('invite-form',leads.length>0);
}
function form(id,run){$(id).onsubmit=async e=>{e.preventDefault();const controls=[...e.target.querySelectorAll('button')];controls.forEach(b=>b.disabled=true);msg('');try{await run(e);}catch(e){msg(e.message);}finally{controls.forEach(b=>b.disabled=false);}};}
if(!url||!key){msg('Тестовое подключение не настроено. Нужны URL Supabase и публичный ключ.');}
else{
 const client=createClient(url,key,{auth:{flowType:'pkce'}});
 guest=readGuest();if(!guestReadable)msg('Не удалось прочитать локальные данные. Не очищай данные сайта.');
 $('guest-direction').append(...Object.entries(directions).map(([id,d])=>new Option(d.title,id)));
 for(const [id,d] of Object.entries(directions)){
  const b=document.createElement('button');b.type='button';b.textContent=d.title;b.dataset.direction=id;
  b.onclick=()=>{msg('');openDirection(id,client);};
  $('directions').append(b);
 }
 for(const [button,p] of [['go-home','home'],['go-crew','crew'],['go-profile','profile']]){
  $(button).onclick=()=>{msg('');panel(p,true);};
 }
 const askLogin=()=>{msg('');loginRequested=true;paintAccess();$('email').focus();};
 for(const id of ['start-login','crew-login','profile-login'])$(id).onclick=askLogin;
 $('cancel-login').onclick=()=>{msg('');loginRequested=false;paintAccess();};
 form('guest-form',async ()=>{
  const name=$('guest-name').value.trim(), id=$('guest-direction').value;
  if(!name||name.length>80||!Object.hasOwn(directions,id))throw Error('Введи имя и выбери направление.');
  if(guest)throw Error('Личный профиль уже есть на этом телефоне.');
  saveGuest({schema:'sdelshchik-v2-personal-v1',name,direction:id,entries:[]});paintAccess();openDirection(id,client);
 });
 $('guest-export').onclick=()=>{
  if(!isGuest())return;
  const href=URL.createObjectURL(new Blob([JSON.stringify(guest,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=href;a.download='sdelshchik-v2-personal-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(href),30000);
 };
 form('work-form',async ()=>{
  if((!actor&&!isGuest())||!activeDirection)return;
  const kind=$('work-kind').value, quantity=$('work-qty').valueAsNumber, source=activeDirection;
  if(!directions[source].kinds.includes(kind)||!Number.isInteger(quantity)||quantity<1||quantity>100000)throw Error('Проверь вид работы и количество.');
  if(isGuest()){
   saveGuest({...guest,entries:[...guest.entries,{id:crypto.randomUUID(),direction:source,kind,quantity,work_date:localToday()}]});
   $('work-qty').value='';await recent(client);msg('Работа сохранена на этом телефоне.');return;
  }
  const result=await client.rpc('add_work_entry',{p_object:null,p_kind:kind,p_quantity:quantity,p_note:'',p_day:localToday()});
  if(result.error)throw Error('Сохранение не подтверждено. Проверь последние записи перед повтором.');
  if(activeDirection===source&&currentPanel==='work'){$('work-qty').value='';await recent(client);}
  msg('Работа сохранена в личном журнале.');
 });
 client.auth.onAuthStateChange(event=>{
  if(event==='PASSWORD_RECOVERY')recovery=true;
  if(event==='SIGNED_OUT'){recovery=false;loginRequested=false;currentPanel='home';activeDirection=null;recentRequest++;$('recent-work').replaceChildren();$('created-code').value='';show('code-label',false);}
  setTimeout(()=>render(client).catch(()=>msg('Не удалось проверить вход.')),0);
 });
 form('auth-form',async e=>{
  const action=e.submitter?.value??'signin', email=$('email').value.trim(), password=$('password').value;
  if(!$('email').reportValidity())return;
  if(action==='reset'){
   const r=await client.auth.resetPasswordForEmail(email,{redirectTo:callback});
   if(r.error)error();msg('Если аккаунт существует, придёт письмо для сброса.');return;
  }
  if(action==='signup'&&password.length<12)throw Error('Нужно не меньше 12 символов в пароле.');
  const r=action==='signup'?await client.auth.signUp({email,password,options:{emailRedirectTo:callback}}):await client.auth.signInWithPassword({email,password});
  if(r.error)error();$('password').value='';
  if(action==='signup'&&!r.data.session)msg('Подтверди почту по письму и войди.');
 });
 form('recovery-form',async ()=>{const r=await client.auth.updateUser({password:$('new-password').value});if(r.error)error();$('new-password').value='';recovery=false;await render(client);msg('Пароль обновлён.');});
 form('profile-form',async ()=>{const r=await client.from('profiles').upsert({id:actor.id,name:$('display-name').value.trim()});if(r.error)error();msg('Имя сохранено.');});
 form('crew-form',async ()=>{const r=await client.rpc('create_crew',{p_name:$('crew-name').value});if(r.error)error();$('crew-name').value='';await render(client);msg('Бригада создана.');});
 form('join-form',async ()=>{const r=await client.rpc('accept_crew_invite',{p_token:$('invite-code').value.trim()});if(r.error)throw Error('Код недействителен, истёк или выдан на другую подтверждённую почту.');$('invite-code').value='';await render(client);msg('Ты в бригаде.');});
 form('invite-form',async ()=>{show('code-label',false);$('created-code').value='';const r=await client.rpc('invite_crew_member',{p_crew:$('lead-crews').value,p_email:$('invite-email').value,p_role:$('invite-role').value});if(r.error)error();$('created-code').value=r.data;show('code-label',true);msg('Код действует 72 часа. Передай только приглашённому.');});
 $('signout').onclick=async ()=>{const r=await client.auth.signOut();msg(r.error?'Не удалось выйти. Попробуй ещё раз.':'');};
}
