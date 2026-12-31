const SCRIPT_URL='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const MAX_TOKEN_AGE_MS=5*60*1000;
let loading;

export function loadTurnstile() {
 if(globalThis.turnstile?.render)return Promise.resolve(globalThis.turnstile);
 if(loading)return loading;
 loading=new Promise((resolve,reject)=>{
  const script=document.createElement('script');
  script.src=SCRIPT_URL;
  script.async=true;
  const fail=()=>{
   clearTimeout(timeout);
   script.remove();
   reject(Error('Проверка безопасности не загрузилась.'));
  };
  // Slow or high-latency networks need more time to fetch the provider script.
  const timeout=setTimeout(fail,45000);
  script.onerror=fail;
  script.onload=()=>{
   const api=globalThis.turnstile;
   // With async api.js, the load event is the readiness signal.
   // Calling Turnstile.ready here throws for async/deferred scripts.
   if(typeof api?.render!=='function'||!script.isConnected)return fail();
   clearTimeout(timeout);resolve(api);
  };
  document.head.append(script);
 }).catch(error=>{loading=null;throw error;});
 return loading;
}

export function captchaControl({siteKey,required=false,root,mount,status,retry,action,load=loadTurnstile,clock=Date.now,schedule=setTimeout,cancel=clearTimeout}){
 const enabled=required||!!siteKey;
 let active=false, generation=0, api=null, widget=null, token=null, receivedAt=0, pending=false, watchdog=null, noticeVersion=0;
 const notice=(message,canRetry=false)=>{noticeVersion++;status.textContent=message;retry.hidden=!canRetry;};
 const expire=()=>{token=null;receivedAt=0;};
 // Rendering an SDK widget is not proof that the network challenge is loaded
 // or solved. Give useful instructions rather than leaving «Загружаю…».
 const waitingNotice=()=>api?.renderNotice??'Дождись завершения проверки. Если виджет попросит, выполни её.';
 // Some networks leave the rendered challenge waiting without delivering a
 // success/error callback. Offer a manual retry without cancelling a human
 // who is still working on the challenge or accepting an unverified token.
 const clearWatchdog=()=>{if(watchdog!=null){cancel(watchdog);watchdog=null;}};
 const watch=()=>{
  clearWatchdog();
  const ticket=generation;
  watchdog=schedule(()=>{
   watchdog=null;
   if(ticket===generation&&active&&!pending&&!token)
    notice('Проверка ещё не завершена. Продолжи в виджете; если он не отвечает, обнови проверку.',true);
  },90000);
  watchdog?.unref?.();
 };
 const reset=()=>{
  expire();
  if(!active||!api||widget==null)return;
  notice(waitingNotice());
  watch();
  try{api.reset(widget);}catch{clearWatchdog();notice('Проверка безопасности недоступна.',true);}
 };
 const dispose=()=>{
  generation++;expire();clearWatchdog();
  if(api&&widget!=null){try{api.remove(widget);}catch{/* discard local state regardless */}}
  api=null;widget=null;
 };
 const start=async()=>{
  dispose();
  const ticket=generation;
  if(!siteKey){notice('Проверка безопасности не настроена.');return;}
  notice('Загружаю проверку безопасности…');
  try{
   const next=await load();
   if(ticket!==generation||!active)return;
   api=next;
   watch();
   const beforeRender=noticeVersion;
   widget=api.render(mount,{
    sitekey:siteKey,action,size:'flexible',language:'ru',
    'response-field':false,'refresh-expired':'auto','refresh-timeout':'auto',retry:'auto',
    callback:value=>{
     if(ticket!==generation||!active||pending)return;
     clearWatchdog();
     if(typeof value==='string'&&value.trim()){token=value;receivedAt=clock();notice('Проверка пройдена.');}
     else{expire();notice('Проверка не подтверждена.',true);}
    },
    'open-callback':()=>{
     if(ticket!==generation||!active||pending||token)return;
     notice('Заверши проверку в открывшемся окне.');watch();
    },
    'close-callback':()=>{
     if(ticket!==generation||!active||pending||token)return;
     notice(api?.renderNotice??'Проверка не завершена. Повтори действие.',true);watch();
    },
    'expired-callback':()=>{
     if(ticket!==generation||!active)return;
     expire();clearWatchdog();notice('Проверка обновляется. Повтори действие после проверки.',true);
    },
    'error-callback':code=>{
     if(ticket!==generation||!active)return;
     expire();clearWatchdog();
     const safeCode=/^[0-9]{6}$/.test(String(code))?String(code):'';
     const detail=String(code)==='network-error'
      ? 'Проверка не получила ответ по сети. Проверь интернет и обнови проверку.'
      : /^(300|600)/.test(safeCode)
      ? 'Проверка безопасности не подтверждена. Обнови её; если ошибка повторится, попробуй обычный браузер или другую сеть.'
      : 'Проверка безопасности недоступна. Попробуй обновить проверку.';
     notice(detail+(safeCode?' (Код '+safeCode+')':''),true);
     // Returning false preserves the provider's standard automatic retry.
     return false;
    },
    'unsupported-callback':()=>{
     if(ticket!==generation||!active)return;
     expire();clearWatchdog();notice('Браузер не поддерживает проверку безопасности. Открой приложение в обновлённом браузере.',true);
    },
    'timeout-callback':()=>{
     if(ticket!==generation||!active)return;
     expire();clearWatchdog();notice('Время проверки истекло. Попробуй ещё раз.',true);
    }
   });
   if(widget==null)throw Error('Виджет не создан');
   // render() returning an id means the SDK accepted the widget, not that a
   // challenge was solved. Never overwrite a synchronous success/error.
   if(beforeRender===noticeVersion)notice(waitingNotice());
  }catch{
   if(ticket===generation&&active){expire();clearWatchdog();notice('Проверка не загрузилась. Проверь интернет или настройки блокировки содержимого.',true);}
  }
 };
 root.hidden=true;
 retry.onclick=()=>{if(active&&!pending)void start();};
 function show(wanted){
  const next=enabled&&!!wanted;
  if(next===active)return;
  active=next;root.hidden=!active;
  if(active)void start();
  else dispose();
 }
 async function withToken(run){
  if(!enabled)return run(undefined);
  if(pending)throw Error('Дождись завершения текущего действия.');
  if(!active||!token||widget==null)throw Error('Пройди проверку безопасности и попробуй снова.');
  if(clock()-receivedAt>=Math.min(MAX_TOKEN_AGE_MS,api?.maxTokenAgeMs??MAX_TOKEN_AGE_MS)){
   reset();throw Error('Время проверки истекло. Попробуй снова после обновления проверки.');
  }
  const fresh=token;
  pending=true;expire();clearWatchdog();
  try{return await run(fresh);}
  finally{
   pending=false;
   reset();
  }
 }
 return {show,withToken};
}

// Supabase GoTrue verifies these tokens server-side. The recovery email request
// supports captchaToken; updating the password requires the recovery session.
export function protectedPasswordAuth(auth,gate,{action,email,password,callback}) {
 return gate.withToken(captchaToken=>{
  if(action==='reset')return auth.resetPasswordForEmail(email,{redirectTo:callback,captchaToken});
  if(action==='signup')return auth.signUp({email,password,options:{emailRedirectTo:callback,captchaToken}});
  return auth.signInWithPassword({email,password,options:{captchaToken}});
 });
}
export function protectedDeviceAuth(auth,gate) {
 return gate.withToken(captchaToken=>auth.signInAnonymously({options:{captchaToken}}));
}
