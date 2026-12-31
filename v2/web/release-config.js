export const KNOWN_TEST_PROJECT = 'mfrlvfcizyzdasvlifde';
export const KNOWN_PRODUCTION_PROJECT = 'qewjvqdjuqjwrxiemjie';
export const PRODUCTION_SITE = 'https://sdelshchik.ru/preview/';
export const TEST_V31_SITE = 'https://sdelshchik.ru/test-v31/';

function projectRef(endpoint) {
 if(!endpoint)return null;
 try{
  return new URL(endpoint).hostname.match(/^([a-z0-9]{20})\.supabase\.co$/)?.[1]??null;
 }catch{return null;}
}

function validPublicKey(key, ref) {
 if(/^sb_publishable_[a-zA-Z0-9_-]+$/.test(key))return true;
 if(!/^[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+$/.test(key))return false;
 try{
  const payload=JSON.parse(atob(key.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));
  return payload.role==='anon'&&payload.ref===ref;
 }catch{return false;}
}

export function releaseConfig(env, href) {
 const profile=env.VITE_SDELSHCHIK_PROFILE?.trim()||'test';
 if(!['test','test-v3','test-v31','production','production-v3','production-v31'].includes(profile))throw Error('Неизвестный профиль приложения.');
 const prototype=profile==='test-v31';
 const v3=['test-v3','test-v31','production-v3','production-v31'].includes(profile);
 const production=['production','production-v3','production-v31'].includes(profile);
 // A 3.1 build copied to a mirror or opened from a different URL must never
 // ask Auth to deliver links to that arbitrary origin. Other releases are unchanged.
 const callback=production?PRODUCTION_SITE:prototype?TEST_V31_SITE:new URL('./',href).href;
 const url=(production?env.VITE_PRODUCTION_SUPABASE_URL:env.VITE_SUPABASE_URL)?.trim();
 const key=(production?env.VITE_PRODUCTION_SUPABASE_PUBLISHABLE_KEY:env.VITE_SUPABASE_PUBLISHABLE_KEY)?.trim();
 const turnstileSiteKey=env.VITE_TURNSTILE_SITE_KEY?.trim()||null;
 const hcaptchaSiteKey=env.VITE_HCAPTCHA_SITE_KEY?.trim()||null;
 const captchaProvider=hcaptchaSiteKey?'hcaptcha':'turnstile';
 const ref=projectRef(url);
 if(hcaptchaSiteKey&&(production||!v3||ref!==KNOWN_TEST_PROJECT||!(url===`https://${KNOWN_TEST_PROJECT}.supabase.co`||url===`https://${KNOWN_TEST_PROJECT}.supabase.co/`)||!key||!validPublicKey(key,ref)||turnstileSiteKey||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(hcaptchaSiteKey)||/^[123]0000000-ffff-ffff-ffff-00000000000[0-9]$/i.test(hcaptchaSiteKey)))throw Error('hCaptcha разрешена только для отдельного тестового проекта с действительным публичным ключом и без Turnstile.');
 if(prototype && (url||key||turnstileSiteKey) && (ref!==KNOWN_TEST_PROJECT||!(url===`https://${KNOWN_TEST_PROJECT}.supabase.co`||url===`https://${KNOWN_TEST_PROJECT}.supabase.co/`)||!key||!validPublicKey(key,ref)))throw Error('3.1 разрешено подключение только к изолированному тестовому Supabase.');
 if(v3&&!production&&ref===KNOWN_PRODUCTION_PROJECT)throw Error('Тестовую версию 3.0 нельзя подключить к рабочей базе.');
 if(production){
  if(v3&&ref!==KNOWN_PRODUCTION_PROJECT)throw Error('Рабочая версия 3.0 требует именно рабочий проект Supabase.');
  if(ref===KNOWN_TEST_PROJECT)throw Error('Рабочую версию нельзя подключить к тестовому Supabase.');
  if(!turnstileSiteKey||!/^(?:0x)[A-Za-z0-9_-]{18,100}$/.test(turnstileSiteKey)){
   throw Error('Для рабочей версии нужен действующий публичный ключ Turnstile, не демонстрационный.');
  }
  if(!ref||url!==`https://${ref}.supabase.co`&&url!==`https://${ref}.supabase.co/`||!key||!validPublicKey(key,ref)){
   throw Error('Для рабочей версии нужны URL отдельного Supabase и его публичный ключ.');
  }
 }
 if(!production&&key&&(/^sb_secret_/i.test(key)||/^[\w-]+\.[\w-]+\.[\w-]+$/.test(key)&&ref&&!validPublicKey(key,ref))){
  throw Error('Для сайта допустим только публичный ключ Supabase.');
 }
 let namespace, authStorageKey, guestPrefix;
 if(production){
  namespace='sdelshchik-production-v2:'+ref;
  authStorageKey=namespace+':auth';
  guestPrefix=namespace+':';
 }else if(v3){
  namespace=(prototype?'sdelshchik-test-v31:':'sdelshchik-test-v3:')+(ref??'unconfigured');
  authStorageKey=namespace+':auth';
  guestPrefix=namespace+':';
 }else if(ref===KNOWN_TEST_PROJECT){
  // Retain already enrolled devices and drafts on the currently hosted test site.
  namespace='sdelshchik-test-v2';
  const hostedAtRoot=new URL(callback).pathname==='/';
  authStorageKey=hostedAtRoot?undefined:'sdelshchik-test-v2-auth';
  guestPrefix=hostedAtRoot?'':'sdelshchik-test-v2:';
 }else{
  let testHost='unconfigured';
  if(url)try{testHost=new URL(url).host;}catch{/* no usable endpoint */}
  namespace='sdelshchik-test-v2:'+(ref??testHost);
  authStorageKey=namespace+':auth';
  guestPrefix=namespace+':';
 }
 return {production,v3,url,key,callback,namespace,authStorageKey,guestPrefix,turnstileSiteKey,captchaProvider,captchaSiteKey:hcaptchaSiteKey??turnstileSiteKey};
}
