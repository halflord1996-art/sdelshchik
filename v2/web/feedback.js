import {createClient} from '@supabase/supabase-js';
import {authFetch} from './auth-network.js';
import {loadHCaptcha} from './hcaptcha-preflight.js';
import {releaseConfig} from './release-config.js';
import {captchaControl,protectedDeviceAuth} from './captcha.js';
import {CATEGORY_LABELS,STATUS_LABELS,BUCKET,validateFeedback,prepareScreenshotValidation,createFeedbackSender} from './feedback-core.js';

const $=id=>document.getElementById(id);
const say=(message='')=>{$('feedback-status').textContent=message;};
const isAdmin=new URL(location.href).searchParams.get('admin')==='1';
const options=(id,map)=>$(id).append(...Object.entries(map).map(([v,label])=>new Option(label,v)));
const element=(tag,text)=>{const node=document.createElement(tag);if(text!=null)node.textContent=text;return node;};
const action=(title,fn)=>{
 const b=element('button',title);b.type='button';
 b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){say(e.message);}finally{b.disabled=false;}};return b;
};
if(new URL(location.href).searchParams.get('from')==='crew')$('back').href='./team.html';
if(isAdmin){$('page-title').textContent='Отзывы о приложении';document.title='Отзывы · Сдельщик';}

async function setup(){
 let config;
 try{config=releaseConfig(__SDEL_RUNTIME_CONFIG__,location.href);}catch{return say('Обратная связь пока недоступна.');}
 const appVersion=__SDEL_RUNTIME_CONFIG__.VITE_SDELSHCHIK_PROFILE==='test-v32'?'3.2':['test-v31','production-v31'].includes(__SDEL_RUNTIME_CONFIG__.VITE_SDELSHCHIK_PROFILE)?'3.1':config.v3?'3.0':'2.0';
 if(config.v3)$('feedback-release').textContent='Сдельщик '+appVersion+(config.production?'':' · Тест');
 if(!config.url||!config.key)return say('Обратная связь пока недоступна.');
 const client=createClient(config.url,config.key,{global:{fetch:authFetch(config.url,{deadlineMs:config.v3?30000:15000})},auth:{flowType:'pkce',autoRefreshToken:true,...config.authStorageKey&&{storageKey:config.authStorageKey}}});
 const session=async()=>{const r=await client.auth.getSession();if(r.error)throw Error('Не удалось проверить вход. Обнови страницу.');return r.data.session;};
 if(isAdmin)return setupAdmin(client,await session());
 const send=createFeedbackSender(client);
 const canCreateDevice=!!config.captchaSiteKey||config.v3;
 const gate=captchaControl({siteKey:config.captchaSiteKey,required:config.production||!config.v3||config.captchaProvider==='hcaptcha',...(config.captchaProvider==='hcaptcha'?{load:loadHCaptcha}:{}),root:$('feedback-captcha'),mount:$('feedback-captcha-widget'),status:$('feedback-captcha-status'),retry:$('feedback-captcha-retry'),action:'app_feedback_signup'});
 options('feedback-category',CATEGORY_LABELS);
 $('feedback-section').hidden=false;
 let pending=false;
 const paint=current=>{
  $('device-consent').hidden=!!current||!canCreateDevice;
  $('login-link').hidden=!!current||!!canCreateDevice;
  $('feedback-submit').disabled=pending||(!current&&!canCreateDevice);
  gate.show(!current&&canCreateDevice&&$('device-confirm').checked);
 };
 paint(await session());
 client.auth.onAuthStateChange((_event,current)=>paint(current));
 $('device-confirm').onchange=async()=>{try{paint(await session());}catch(e){say(e.message);}};
 let attachmentWarning='';
 $('feedback-image').onchange=()=>{
  const file=$('feedback-image').files[0];
  $('image-confirm').checked=false;
  $('image-confirm-wrap').hidden=!file;
  $('image-confirm').required=!!file;
  const prior=attachmentWarning;attachmentWarning='';
  if(file)try{prepareScreenshotValidation(file);}catch(e){attachmentWarning=e.message;say(attachmentWarning);}
  if(!attachmentWarning&&prior&&$('feedback-status').textContent===prior)say();
 };
 $('feedback-form').onsubmit=async ev=>{
  ev.preventDefault();if(pending)return;
  say();pending=true;
  const form=$('feedback-form');
  const controls=[...form.querySelectorAll('input,button,textarea,select')];
  const wasDisabled=controls.map(el=>el.disabled);
  controls.forEach(el=>{el.disabled=true;});
  let current;
  try{
   const category=$('feedback-category').value,message=$('feedback-message').value,file=$('feedback-image').files[0],imageConsent=$('image-confirm').checked;
   validateFeedback(category,message,!!file,imageConsent);
   if(file)prepareScreenshotValidation(file);
   current=await session();
   if(!current){
    if(!canCreateDevice||!$('device-confirm').checked)throw Error('Войди или разреши создать защищённый вход на этом устройстве.');
    const device=await protectedDeviceAuth(client.auth,gate);
    if(device.error||!device.data.session)throw Error('Не удалось создать защищённый вход. Пройди проверку ещё раз или войди в аккаунт.');
    current=device.data.session;
   }
   await send({userId:current.user.id,category,message,appVersion,file,imageConsent});
   form.reset();$('feedback-image').onchange();
   say('Спасибо! Отзыв отправлен.');
  }catch(e){say(e.message);}
  finally{
   pending=false;controls.forEach((el,i)=>{el.disabled=wasDisabled[i];});
   try{paint(await session());}catch{paint(current);}
  }
 };
}

async function setupAdmin(client,current){
 const section=$('feedback-admin'), results=$('admin-results');
 if(!current){say('Войди в аккаунт администратора, затем открой эту страницу снова.');$('back').href='./team.html?open=lead';$('back').textContent='Войти';return;}
 const check=await client.rpc('app_feedback_is_admin');
 if(check.error||check.data!==true){say('Этот раздел доступен только администратору приложения.');return;}
 section.hidden=false;
 options('admin-filter',STATUS_LABELS);
 const pageSize=25;
 let offset=0,generation=0;
 const urls=new Set();
 const cleanup=()=>{for(const url of urls)URL.revokeObjectURL(url);urls.clear();};
 window.addEventListener('pagehide',cleanup);
 client.auth.onAuthStateChange((_event,next)=>{
  if(next?.user.id===current.user.id)return;
  generation++;cleanup();results.replaceChildren();section.hidden=true;
  say('Вход изменился. Открой раздел заново.');
 });
 async function load(){
  const ticket=++generation;
  const res=await client.rpc('list_app_feedback',{p_status:$('admin-filter').value||null,p_limit:pageSize,p_offset:offset});
  if(ticket!==generation)return;
  cleanup();results.replaceChildren();
  if(res.error){say('Не удалось загрузить отзывы. Проверь доступ администратора.');return;}
  say('');
  const rows=Array.isArray(res.data)?res.data:[];
  $('admin-back').disabled=offset===0;$('admin-more').disabled=rows.length<pageSize;
  if(!rows.length)results.append(element('p','Отзывов с этим статусом пока нет.'));
  for(const row of rows){
   const article=element('article');article.className='crew-card';
   const message=element('p',row.message);message.className='crew-lines';
   const when=new Date(row.created_at);
   const detail=element('small',(Number.isNaN(+when)?'':when.toLocaleString('ru-RU')+' · ')+'Версия '+row.app_version);
   article.append(element('h3',CATEGORY_LABELS[row.category]??'Отзыв'),detail,message);
   if(row.screenshot_path){
    const attachment=action('Показать вложение',async()=>{
     const r=await client.storage.from(BUCKET).download(row.screenshot_path);
     if(r.error)throw Error('Не удалось открыть вложение.');
     const img=element('img');img.alt='Скриншот к отзыву';img.style.maxWidth='100%';
     const blobUrl=URL.createObjectURL(r.data);urls.add(blobUrl);img.src=blobUrl;
     if(!article.isConnected){URL.revokeObjectURL(blobUrl);urls.delete(blobUrl);return;}
     attachment.replaceWith(img);
    });article.append(attachment);
   }
   const label=element('label','Статус');
   const select=element('select');
   select.append(...Object.entries(STATUS_LABELS).map(([v,name])=>new Option(name,v)));select.value=row.status;
   label.append(select);
   article.append(label,action('Сохранить статус',async()=>{
    const r=await client.rpc('update_app_feedback_status',{p_id:row.id,p_status:select.value});
    if(r.error)throw Error('Не удалось сохранить статус.');
    await load();say('Статус сохранён.');
   }));
   results.append(article);
  }
 }
 $('admin-filter').onchange=()=>{offset=0;void load();};
 $('admin-back').onclick=()=>{offset=Math.max(0,offset-pageSize);void load();};
 $('admin-more').onclick=()=>{offset+=pageSize;void load();};
 await load();
}
setup().catch(e=>say(e.message));
