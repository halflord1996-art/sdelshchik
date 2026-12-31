// Experimental alternative for an isolated authorization preflight.
// Explicit test-only configuration; never a provider fallback.
const API_URL='https://js.hcaptcha.com/1/api.js';
let loading, sequence=0;
export function adaptHCaptcha(api){
 if(typeof api?.render!=='function'||typeof api.reset!=='function'||typeof api.remove!=='function')
  throw Error('Проверка безопасности не загрузилась.');
 return {
  maxTokenAgeMs:120000,
  render(mount,options){
   // Do not forward Cloudflare-specific options to hCaptcha.
   return api.render(mount,{
    // Native compact widget stays within 320px even if the screen rotates or resizes.
    // Re-rendering an active challenge on resize would discard the user's progress.
    sitekey:options.sitekey,size:'compact',
    callback:options.callback,
    'expired-callback':options['expired-callback'],
    'chalexpired-callback':options['timeout-callback'],
    'error-callback':options['error-callback']
   });
  },
  reset:widget=>api.reset(widget),
  remove:widget=>api.remove(widget)
 };
}
export function loadHCaptcha(){
 if(globalThis.hcaptcha?.render)return Promise.resolve().then(()=>adaptHCaptcha(globalThis.hcaptcha));
 if(loading)return loading;
 loading=new Promise((resolve,reject)=>{
  const script=document.createElement('script');
  const callback='__sdelHCaptchaReady'+ ++sequence;
  const url=new URL(API_URL);
  url.searchParams.set('render','explicit');
  url.searchParams.set('onload',callback);
  url.searchParams.set('hl','ru');
  script.src=url.href;
  script.async=true;
  let done=false;
  const cleanup=()=>{clearTimeout(timer);delete globalThis[callback];};
  const fail=()=>{
   if(done)return;
   done=true;cleanup();script.remove();
   reject(Error('Проверка безопасности не загрузилась.'));
  };
  const timer=setTimeout(fail,45000);
  globalThis[callback]=()=>{
   if(done)return;
   try{
    const api=adaptHCaptcha(globalThis.hcaptcha);
    done=true;cleanup();resolve(api);
   }catch{fail();}
  };
  script.onerror=fail;
  // Wait for the provider's explicit onload callback, not the script load event.
  document.head.append(script);
 }).catch(error=>{loading=null;throw error;});
 return loading;
}
