import test from 'node:test';
import assert from 'node:assert/strict';
import {releaseConfig,captchaBuildEnv,KNOWN_PRODUCTION_PROJECT,KNOWN_TEST_PROJECT,PRODUCTION_SITE,TEST_V3_SITE,TEST_V31_SITE} from '../web/release-config.js';
import {captchaControl,protectedPasswordAuth} from '../web/captcha.js';
import {adaptHCaptcha} from '../web/hcaptcha-preflight.js';
// Fictional, never issued credentials; all calls in this suite are local.
const prodKey='c1e00220-229b-4acc-a3c5-010122334455',testKey='d2e00220-229b-4acc-a3c5-010122334455';
const endpoint=ref=>'https://'+ref+'.supabase.co';
const prod={VITE_SDELSHCHIK_PROFILE:'production-v31',VITE_PRODUCTION_SUPABASE_URL:endpoint(KNOWN_PRODUCTION_PROJECT),VITE_PRODUCTION_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',VITE_PRODUCTION_HCAPTCHA_SITE_KEY:prodKey};
const staging={VITE_SDELSHCHIK_PROFILE:'test-v31',VITE_SUPABASE_URL:endpoint(KNOWN_TEST_PROJECT),VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test_fixture',VITE_HCAPTCHA_SITE_KEY:testKey};
const turnstile='0xFixtureOnly1234567890123456';
const jwt=(ref,role)=>'unit.'+Buffer.from(JSON.stringify({role,ref})).toString('base64url')+'.fixture';
test('production-v31 explicitly uses own hCaptcha key and stable production sessions, canonical callback',()=>{
 const selected=captchaBuildEnv({...prod,VITE_TEST_HCAPTCHA_SITE_KEY_REFERENCE:testKey},'production-v31');
 assert.equal(selected.VITE_PRODUCTION_HCAPTCHA_SITE_KEY,prodKey);
 assert.equal(selected.VITE_HCAPTCHA_SITE_KEY,undefined);
 assert.equal(selected.VITE_TEST_HCAPTCHA_SITE_KEY_REFERENCE,undefined);
 const old=releaseConfig({...prod,VITE_SDELSHCHIK_PROFILE:'production-v3',VITE_PRODUCTION_HCAPTCHA_SITE_KEY:undefined,VITE_TURNSTILE_SITE_KEY:turnstile},PRODUCTION_SITE+'team.html');
 for(const page of ['','index.html','team.html','feedback.html','former.html']){
  const cfg=releaseConfig(prod,PRODUCTION_SITE+page+'?open=lead#type=recovery');
  assert.equal(cfg.captchaProvider,'hcaptcha');assert.equal(cfg.captchaSiteKey,prodKey);assert.equal(cfg.turnstileSiteKey,null);
  for(const k of ['namespace','authStorageKey','guestPrefix','callback','url','key'])assert.equal(cfg[k],old[k],k);
 }
});
test('only official production-v31 rollback recovery entry pages may retain canonical hCaptcha and auth storage',()=>{
 const normal=releaseConfig(prod,PRODUCTION_SITE+'team.html');
 for(const page of ['recovery-v31/index.html','recovery-v31/team.html?open=records','recovery-v31/team.html?open=lead#type=recovery']){
  const recovered=releaseConfig(prod,PRODUCTION_SITE+page);
  assert.deepEqual(recovered,normal);
  assert.equal(recovered.callback,PRODUCTION_SITE);
  assert.equal(recovered.captchaProvider,'hcaptcha');
 }
 for(const href of [
  PRODUCTION_SITE+'recovery-v31/',PRODUCTION_SITE+'recovery-v31/team.html/',
  PRODUCTION_SITE+'recovery-v31/other.html',PRODUCTION_SITE+'recovery-v31/feedback.html',
  PRODUCTION_SITE+'recovery-v31/former.html',PRODUCTION_SITE+'recovery-v31/team.html/other.html',
  PRODUCTION_SITE+'recovery-v31-evil/team.html',PRODUCTION_SITE+'other-recovery/team.html',
  PRODUCTION_SITE+'recovery-v31//team.html',PRODUCTION_SITE+'recovery-v31/%74eam.html',
  TEST_V31_SITE+'recovery-v31/team.html',TEST_V3_SITE+'recovery-v31/team.html',
  'http://sdelshchik.ru/preview/recovery-v31/team.html',
  'https://untrusted.invalid/preview/recovery-v31/team.html',
  'https://foo@sdelshchik.ru/preview/recovery-v31/team.html',
  'https://sdelshchik.ru:444/preview/recovery-v31/team.html',
 ])assert.throws(()=>releaseConfig(prod,href),/адрес/,href);
 for(const [profile,site] of [['test-v3',TEST_V3_SITE],['test-v31',TEST_V31_SITE]]){
  const env={...staging,VITE_SDELSHCHIK_PROFILE:profile};
  assert.throws(()=>releaseConfig(env,site+'recovery-v31/team.html'),/адрес/);
  assert.throws(()=>releaseConfig(env,PRODUCTION_SITE+'recovery-v31/team.html'),/адрес/);
 }
});
test('wrong profile, project, credential, provider mix, demo and malformed keys fail closed',()=>{
 for(const overrides of [
  {VITE_SDELSHCHIK_PROFILE:'production-v3'},{VITE_SDELSHCHIK_PROFILE:'production'},{VITE_SDELSHCHIK_PROFILE:'test-v31'},
  {VITE_PRODUCTION_SUPABASE_URL:endpoint(KNOWN_TEST_PROJECT)},{VITE_PRODUCTION_SUPABASE_URL:endpoint(KNOWN_PRODUCTION_PROJECT)+'/wrong'},
  {VITE_PRODUCTION_SUPABASE_URL:'http://'+KNOWN_PRODUCTION_PROJECT+'.supabase.co'},
  {VITE_PRODUCTION_SUPABASE_PUBLISHABLE_KEY:'sb_secret_example'},
  {VITE_PRODUCTION_SUPABASE_PUBLISHABLE_KEY:jwt(KNOWN_TEST_PROJECT,'anon')},
  {VITE_PRODUCTION_SUPABASE_PUBLISHABLE_KEY:jwt(KNOWN_PRODUCTION_PROJECT,'service_role')},
  {VITE_PRODUCTION_HCAPTCHA_SITE_KEY:undefined},{VITE_PRODUCTION_HCAPTCHA_SITE_KEY:'not-public-key'},
  {VITE_PRODUCTION_HCAPTCHA_SITE_KEY:'10000000-ffff-ffff-ffff-000000000001'},
  {VITE_PRODUCTION_HCAPTCHA_SITE_KEY:'20000000-ffff-ffff-ffff-000000000002'},
  {VITE_PRODUCTION_HCAPTCHA_SITE_KEY:'30000000-ffff-ffff-ffff-000000000003'},
  {VITE_PRODUCTION_HCAPTCHA_SITE_KEY:'00000000-0000-0000-0000-000000000000'},
  {VITE_HCAPTCHA_SITE_KEY:testKey},{VITE_TURNSTILE_SITE_KEY:turnstile},
 ])assert.throws(()=>releaseConfig({...prod,...overrides},PRODUCTION_SITE+'team.html'),undefined,JSON.stringify(overrides));
 for(const href of [TEST_V31_SITE+'team.html',TEST_V3_SITE+'team.html','https://untrusted.test/preview/team.html','http://sdelshchik.ru/preview/team.html',PRODUCTION_SITE+'other.html','https://foo@sdelshchik.ru/preview/team.html'])
  assert.throws(()=>releaseConfig(prod,href),/адрес/);
});
test('prod key build reference is required, distinct case-insensitively, never leaked or mixed',()=>{
 for(const ref of [undefined,'',prodKey,prodKey.toUpperCase(),'10000000-ffff-ffff-ffff-000000000001'])
  assert.throws(()=>captchaBuildEnv({...prod,VITE_TEST_HCAPTCHA_SITE_KEY_REFERENCE:ref},'production-v31'));
 assert.throws(()=>captchaBuildEnv({...prod,VITE_TEST_HCAPTCHA_SITE_KEY_REFERENCE:testKey,VITE_TURNSTILE_SITE_KEY:turnstile},'production-v31'));
 assert.throws(()=>captchaBuildEnv({...prod,VITE_TEST_HCAPTCHA_SITE_KEY_REFERENCE:testKey,VITE_HCAPTCHA_SITE_KEY:testKey},'production-v31'));
 assert.throws(()=>captchaBuildEnv({...prod,VITE_TEST_HCAPTCHA_SITE_KEY_REFERENCE:testKey},'production-v3'));
 const selected=captchaBuildEnv({...prod,VITE_TEST_HCAPTCHA_SITE_KEY_REFERENCE:testKey},'production-v31');
 assert(!JSON.stringify(selected).includes(testKey));
});
test('test 3.0 and 3.1 hCaptcha remain isolated with canonical callbacks; old prod Turnstile rollback unchanged',()=>{
 for(const [profile,site] of [['test-v3',TEST_V3_SITE],['test-v31',TEST_V31_SITE]]){
  const cfg=releaseConfig({...staging,VITE_SDELSHCHIK_PROFILE:profile},site+'team.html');
  assert.equal(cfg.callback,site);assert.equal(cfg.captchaProvider,'hcaptcha');assert.equal(cfg.captchaSiteKey,testKey);assert.match(cfg.namespace,new RegExp(profile));
  assert.throws(()=>releaseConfig({...staging,VITE_SDELSHCHIK_PROFILE:profile},PRODUCTION_SITE+'team.html'));
  assert.throws(()=>releaseConfig({...staging,VITE_SDELSHCHIK_PROFILE:profile,VITE_PRODUCTION_HCAPTCHA_SITE_KEY:prodKey},site+'team.html'));
 }
 for(const profile of ['production','production-v3','production-v31']){
  const cfg=releaseConfig({...prod,VITE_SDELSHCHIK_PROFILE:profile,VITE_PRODUCTION_HCAPTCHA_SITE_KEY:undefined,VITE_TURNSTILE_SITE_KEY:turnstile},PRODUCTION_SITE+'team.html');
  assert.equal(cfg.captchaProvider,'turnstile');assert.equal(cfg.captchaSiteKey,turnstile);
 }
});
test('hCaptcha render readiness, challenge open/close, failures, and synchronous callback ordering',async()=>{
 let options,mode='plain',clock=0,requests=0;const callbacks=new Map();let nextId=0;
 const api=adaptHCaptcha({render(_mount,o){options=o;if(mode==='sync-success')o.callback('synthetic');if(mode==='sync-error')o['error-callback']('network-error');return 'widget';},remove(){},reset(){}});
 const root={},mount={},status={},retry={};
 const gate=captchaControl({siteKey:prodKey,required:true,root,mount,status,retry,action:'crew_auth',load:async()=>api,clock:()=>clock,
  schedule(fn){callbacks.set(++nextId,fn);return nextId;},cancel(id){callbacks.delete(id);}});
 const auth={signInWithPassword:async v=>{requests++;assert.equal(v.options.captchaToken,'synthetic');return {error:{code:'captcha_failed'}};}};
 const submit=()=>protectedPasswordAuth(auth,gate,{action:'signin',email:'fixture@invalid.test',password:'fixture-password',callback:PRODUCTION_SITE});
 gate.show(true);await Promise.resolve();
 assert.match(status.textContent,/Я человек/);assert.doesNotMatch(status.textContent,/пройдена/);
 await assert.rejects(submit(),/Пройди проверку/);assert.equal(requests,0);
 options['open-callback']();assert.match(status.textContent,/открывшемся окне/);
 options['close-callback']();assert.match(status.textContent,/Я человек/);assert.equal(retry.hidden,false);
 await assert.rejects(submit(),/Пройди проверку/);assert.equal(requests,0);
 const obsolete=options;[...callbacks.values()][0]();assert.match(status.textContent,/не завершена/);
 mode='sync-error';retry.onclick();await Promise.resolve();
 assert.match(status.textContent,/по сети/);obsolete.callback('obsolete');
 await assert.rejects(submit(),/Пройди проверку/);assert.equal(requests,0);
 mode='sync-success';retry.onclick();await Promise.resolve();assert.equal(status.textContent,'Проверка пройдена.');
 const result=await submit();assert.equal(result.error.code,'captcha_failed');assert.equal(requests,1);
 assert.match(status.textContent,/Я человек/);await assert.rejects(submit(),/Пройди проверку/);assert.equal(requests,1);
 gate.show(false);
});
