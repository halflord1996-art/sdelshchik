export const KNOWN_TEST_PROJECT = 'mfrlvfcizyzdasvlifde';
export const KNOWN_PRODUCTION_PROJECT = 'qewjvqdjuqjwrxiemjie';
export const PRODUCTION_SITE = 'https://sdelshchik.ru/preview/';
export const TEST_V32_SITE = 'https://sdelshchik.ru/test-v32/';
export const TEST_V31_SITE = 'https://sdelshchik.ru/test-v31/';
export const TEST_V3_SITE = 'https://sdelshchik.ru/test-v3/';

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

const trimKey=value=>typeof value==='string'?value.trim()||null:null;
const canonicalProject=(url,ref)=>url===`https://${ref}.supabase.co`||url===`https://${ref}.supabase.co/`;
// Public staging key fingerprint from the deployed test-v31 team bundle.
// Equality guard only (not cryptographic auth); server must still validate sitekeys.
const TEST_HCAPTCHA_FINGERPRINT='84e78b9399fbf970';
function keyFingerprint(key){
 let value=0xcbf29ce484222325n;
 for(const char of key.toLowerCase())value=BigInt.asUintN(64,(value^BigInt(char.charCodeAt(0)))*0x100000001b3n);
 return value.toString(16).padStart(16,'0');
}
const knownTestKey=key=>!!key&&keyFingerprint(key)===TEST_HCAPTCHA_FINGERPRINT;
const validHCaptchaKey=key=>!!key&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)
 && !/^[0-9]0000000-ffff-ffff-ffff-00000000000[0-9]$/i.test(key)
 && !/^(?:00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i.test(key);
// Called by Vite before serialising its public runtime configuration. The
// isolated test sitekey reference is a build-only guard and is never bundled.
export function captchaBuildEnv(env,profile){
 const productionHCaptcha=trimKey(env.VITE_PRODUCTION_HCAPTCHA_SITE_KEY);
 const reference=trimKey(env.VITE_TEST_HCAPTCHA_SITE_KEY_REFERENCE);
 if(productionHCaptcha){
  if(profile!=='production-v31'||!validHCaptchaKey(productionHCaptcha)||knownTestKey(productionHCaptcha)||trimKey(env.VITE_HCAPTCHA_SITE_KEY)||trimKey(env.VITE_TURNSTILE_SITE_KEY))
   throw Error('Рабочая hCaptcha 3.1 требует отдельного ключа без тестового ключа и Turnstile.');
  if(!validHCaptchaKey(reference)||productionHCaptcha.toLowerCase()===reference.toLowerCase())
   throw Error('Для рабочей hCaptcha укажи отличный от неё действующий публичный ключ тестового сайта для сверки (только при сборке).');
 }else if(reference)throw Error('Сверка тестового ключа разрешена только при отдельной рабочей hCaptcha 3.1.');
 return {VITE_TURNSTILE_SITE_KEY:env.VITE_TURNSTILE_SITE_KEY,VITE_HCAPTCHA_SITE_KEY:env.VITE_HCAPTCHA_SITE_KEY,
  VITE_PRODUCTION_HCAPTCHA_SITE_KEY:env.VITE_PRODUCTION_HCAPTCHA_SITE_KEY};
}
function checkHCaptchaEntry(href,callback,profile){
 let page,target;
 try{page=new URL(href);target=new URL(callback);}catch{throw Error('Неверный адрес версии с hCaptcha.');}
 // The offline rollback assembler copies the verified 3.1 artifact under
 // recovery-v31 and links exactly these two pages. The regular release
 // callback and storage namespace must remain canonical; no arbitrary nested
 // path or test release may use this exception.
 const files=['','index.html','team.html','feedback.html','former.html'];
 if(profile==='production-v31'&&target.href===PRODUCTION_SITE)
  files.push('recovery-v31/index.html','recovery-v31/team.html');
 if(page.origin!==target.origin||page.username||page.password||
    !files.some(file=>page.pathname===target.pathname+file))
  throw Error('Версия с hCaptcha открыта не по своему адресу. Открой официальный сайт нужной версии.');
}

export function releaseConfig(env, href) {
 const profile=env.VITE_SDELSHCHIK_PROFILE?.trim()||'test';
 if(!['test','test-v3','test-v31','test-v32','production','production-v3','production-v31'].includes(profile))throw Error('Неизвестный профиль приложения.');
 const stand32=profile==='test-v32';
 const prototype=profile==='test-v31'||stand32;
 const v3=['test-v3','test-v31','test-v32','production-v3','production-v31'].includes(profile);
 const production=['production','production-v3','production-v31'].includes(profile);
 // A 3.1 build copied to a mirror or opened from a different URL must never
 // ask Auth to deliver links to that arbitrary origin. Other releases are unchanged.
 let callback=production?PRODUCTION_SITE:stand32?TEST_V32_SITE:prototype?TEST_V31_SITE:new URL('./',href).href;
 const url=(production?env.VITE_PRODUCTION_SUPABASE_URL:env.VITE_SUPABASE_URL)?.trim();
 const key=(production?env.VITE_PRODUCTION_SUPABASE_PUBLISHABLE_KEY:env.VITE_SUPABASE_PUBLISHABLE_KEY)?.trim();
 const turnstileSiteKey=trimKey(env.VITE_TURNSTILE_SITE_KEY);
 const testHCaptchaKey=trimKey(env.VITE_HCAPTCHA_SITE_KEY);
 const productionHCaptchaKey=trimKey(env.VITE_PRODUCTION_HCAPTCHA_SITE_KEY);
 const hcaptchaSiteKey=production?productionHCaptchaKey:testHCaptchaKey;
 const captchaProvider=hcaptchaSiteKey?'hcaptcha':'turnstile';
 const ref=projectRef(url);
 if(stand32&&(!canonicalProject(url,KNOWN_TEST_PROJECT)||!key||!validPublicKey(key,KNOWN_TEST_PROJECT)||!validHCaptchaKey(testHCaptchaKey)||!knownTestKey(testHCaptchaKey)||turnstileSiteKey||productionHCaptchaKey))throw Error('Стенд 3.2 требует действующей hCaptcha и исключительно тестового Supabase.');
 if(productionHCaptchaKey&&(!production||profile!=='production-v31'||testHCaptchaKey||turnstileSiteKey||!validHCaptchaKey(productionHCaptchaKey)||knownTestKey(productionHCaptchaKey)||ref!==KNOWN_PRODUCTION_PROJECT||!canonicalProject(url,ref)||!key||!validPublicKey(key,ref)))
  throw Error('Рабочая hCaptcha разрешена только для 3.1, отдельного рабочего проекта и отдельного действительного ключа без Turnstile.');
 if(testHCaptchaKey&&(production||!v3||ref!==KNOWN_TEST_PROJECT||!canonicalProject(url,ref)||!key||!validPublicKey(key,ref)||turnstileSiteKey||productionHCaptchaKey||!validHCaptchaKey(testHCaptchaKey)))
  throw Error('Тестовая hCaptcha разрешена только для отдельного тестового проекта с действительным публичным ключом и без Turnstile.');
 if(hcaptchaSiteKey){
  callback=production?PRODUCTION_SITE:stand32?TEST_V32_SITE:prototype?TEST_V31_SITE:TEST_V3_SITE;
  checkHCaptchaEntry(href,callback,profile);
 }
 if(prototype && (url||key||turnstileSiteKey) && (ref!==KNOWN_TEST_PROJECT||!(url===`https://${KNOWN_TEST_PROJECT}.supabase.co`||url===`https://${KNOWN_TEST_PROJECT}.supabase.co/`)||!key||!validPublicKey(key,ref)))throw Error('3.1 разрешено подключение только к изолированному тестовому Supabase.');
 if(v3&&!production&&ref===KNOWN_PRODUCTION_PROJECT)throw Error('Тестовую версию 3.0 нельзя подключить к рабочей базе.');
 if(production){
  if(v3&&ref!==KNOWN_PRODUCTION_PROJECT)throw Error('Рабочая версия 3.0 требует именно рабочий проект Supabase.');
  if(ref===KNOWN_TEST_PROJECT)throw Error('Рабочую версию нельзя подключить к тестовому Supabase.');
  if(!productionHCaptchaKey&&(!turnstileSiteKey||!/^(?:0x)[A-Za-z0-9_-]{18,100}$/.test(turnstileSiteKey))){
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
  namespace=(stand32?'sdelshchik-test-v32:':prototype?'sdelshchik-test-v31:':'sdelshchik-test-v3:')+(ref??'unconfigured');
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
