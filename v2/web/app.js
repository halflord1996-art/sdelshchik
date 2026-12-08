import {createClient} from '@supabase/supabase-js';
const $=id=>document.getElementById(id);
const show=(id,yes)=>($(id).hidden=!yes);
const msg=s=>($('status').textContent=s);
const url=import.meta.env.VITE_SUPABASE_URL, key=import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const callback=location.origin+location.pathname;
let actor=null, recovery=false, renderGeneration=0;
function error(){throw Error('Не удалось выполнить действие. Проверь данные и подключение.');}
async function render(client){
 const g=++renderGeneration;
 const {data}=await client.auth.getSession();if(g!==renderGeneration)return;
 actor=data.session?.user??null;
 show('login',!actor&&!recovery);show('workspace',!!actor&&!recovery);show('recovery',recovery);
 if(!actor||recovery)return;
 $('identity').textContent=actor.email;
 $('display-name').value='';$('crews').textContent='';$('lead-crews').replaceChildren();show('invite-form',false);
 const [profile,crew]=await Promise.all([
  client.from('profiles').select('name').eq('id',actor.id).maybeSingle(),
  client.from('crew_members').select('role,crews(id,name)').eq('user_id',actor.id).eq('active',true)
 ]);if(g!==renderGeneration)return;
 if(profile.error||crew.error){msg('Не удалось загрузить профиль или бригады.');return;}
 $('display-name').value=profile.data?.name??'';
 const rows=crew.data.filter(x=>x.crews);
 $('crews').textContent=rows.length?rows.map(x=>x.crews.name+' · '+({master:'мастер',assistant:'помощник',lead:'руководитель'})[x.role]).join(', '):'Самостоятельный режим';
 const leads=rows.filter(x=>x.role==='lead');
 $('lead-crews').replaceChildren(...leads.map(x=>new Option(x.crews.name,x.crews.id)));show('invite-form',leads.length>0);
}
function form(id,run){$(id).onsubmit=async e=>{e.preventDefault();const controls=[...e.target.querySelectorAll('button')];controls.forEach(b=>b.disabled=true);msg('');try{await run(e);}catch(e){msg(e.message);}finally{controls.forEach(b=>b.disabled=false);}};}
if(!url||!key){msg('Тестовое подключение не настроено. Нужны URL Supabase и публичный ключ.');}
else{
 const client=createClient(url,key,{auth:{flowType:'pkce'}});
 client.auth.onAuthStateChange(event=>{
  if(event==='PASSWORD_RECOVERY')recovery=true;
  if(event==='SIGNED_OUT'){recovery=false;$('created-code').value='';show('code-label',false);}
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
