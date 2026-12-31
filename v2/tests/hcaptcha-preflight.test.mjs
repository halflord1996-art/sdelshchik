import test from 'node:test';
import assert from 'node:assert/strict';
import {captchaControl} from '../web/captcha.js';
import {adaptHCaptcha} from '../web/hcaptcha-preflight.js';

test('isolated hCaptcha adapter translates callbacks, never forwards Turnstile options',async()=>{
 const calls=[]; let opts;
 const api=adaptHCaptcha({
  render(mount,config){opts=config;calls.push(['render',mount]);return 'id';},
  reset(id){calls.push(['reset',id]);},remove(id){calls.push(['remove',id]);}
 });
 const root={},mount={},status={},retry={};
 let time=0;
 const gate=captchaControl({siteKey:'fixture-not-a-real-site-key',required:true,root,mount,status,retry,action:'crew_auth',load:async()=>api,clock:()=>time});
 gate.show(true);await Promise.resolve();
 assert.match(status.textContent,/Я человек/);
 assert.doesNotMatch(status.textContent,/пройдена/);
 assert.deepEqual(Object.keys(opts).sort(),['callback','chalexpired-callback','error-callback','expired-callback','open-callback','close-callback','sitekey','size'].sort());
 await assert.rejects(gate.withToken(()=>assert.fail()),/Пройди проверку/);
 opts.callback('one');
 time=120000;
 await assert.rejects(gate.withToken(()=>assert.fail()),/истекло/);
 opts.callback('two');
 opts['chalexpired-callback']();
 await assert.rejects(gate.withToken(()=>assert.fail()),/Пройди проверку/);
 opts.callback('three');
 opts['error-callback']('network-error');
 await assert.rejects(gate.withToken(()=>assert.fail()),/Пройди проверку/);
 opts.callback('four');
 assert.equal(await gate.withToken(async token=>token),'four');
 await assert.rejects(gate.withToken(()=>assert.fail()),/Пройди проверку/);
 gate.show(false);
 opts.callback('stale');
 await assert.rejects(gate.withToken(()=>assert.fail()),/Пройди проверку/);
 assert.deepEqual(calls,[['render',mount],['reset','id'],['reset','id'],['remove','id']]);
});

test('loader waits for explicit hCaptcha callback; failed script permits retry',async()=>{
 const {loadHCaptcha}=await import('../web/hcaptcha-preflight.js?load-test');
 const oldDoc=globalThis.document,oldAPI=globalThis.hcaptcha;
 let script;
 globalThis.hcaptcha=undefined;
 globalThis.document={
  createElement(tag){assert.equal(tag,'script');return {remove(){this.removed=true;}};},
  head:{append(element){script=element;}}
 };
 try{
  const failure=loadHCaptcha();
  assert.equal(failure,loadHCaptcha());
  const callback1=new URL(script.src).searchParams.get('onload');
  script.onerror();
  await assert.rejects(failure,/не загрузилась/);
  assert.equal(script.removed,true);
  assert.equal(globalThis[callback1],undefined);
  const request=loadHCaptcha();
  const url=new URL(script.src);
  assert.equal(url.origin,'https://js.hcaptcha.com');
  assert.equal(url.searchParams.get('hl'),'ru');
  const callback2=url.searchParams.get('onload');
  assert.notEqual(callback2,callback1);
  globalThis.hcaptcha={render(){return 1;},reset(){},remove(){}};
  globalThis[callback2]();
  assert.equal((await request).maxTokenAgeMs,120000);
  assert.equal(globalThis[callback2],undefined);
 }finally{globalThis.document=oldDoc;globalThis.hcaptcha=oldAPI;}
});

test('hCaptcha configuration requires exactly the test project and a single real provider key',async()=>{
 const {releaseConfig,KNOWN_TEST_PROJECT}=await import('../web/release-config.js');
 const env={VITE_SDELSHCHIK_PROFILE:'test-v31',VITE_SUPABASE_URL:'https://'+KNOWN_TEST_PROJECT+'.supabase.co',VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',VITE_HCAPTCHA_SITE_KEY:'c1420e1f-91d0-47a9-9052-bd26ea35a09b'};
 const href='https://sdelshchik.ru/test-v31/team.html';
 const cfg=releaseConfig(env,href);
 assert.equal(cfg.captchaProvider,'hcaptcha');
 assert.equal(cfg.captchaSiteKey,env.VITE_HCAPTCHA_SITE_KEY);
 for(const overrides of [
 {VITE_SDELSHCHIK_PROFILE:'production-v31'},
 {VITE_SDELSHCHIK_PROFILE:'test'},
 {VITE_SUPABASE_URL:'https://qewjvqdjuqjwrxiemjie.supabase.co'},
 {VITE_TURNSTILE_SITE_KEY:'0xFixtureOnly1234567890123456'},
 {VITE_HCAPTCHA_SITE_KEY:'10000000-ffff-ffff-ffff-000000000001'},
 {VITE_HCAPTCHA_SITE_KEY:'20000000-ffff-ffff-ffff-000000000002'},
 {VITE_SUPABASE_URL:'https://'+KNOWN_TEST_PROJECT+'.supabase.co/incorrect'},
 {VITE_HCAPTCHA_SITE_KEY:'secret-string'},
 {VITE_SUPABASE_PUBLISHABLE_KEY:'sb_secret_example'}
 ])assert.throws(()=>releaseConfig({...env,...overrides},href));
});

test('native compact widget is selected at all initial widths and remains compact on resize',()=>{
 const rendered=[];
 const api=adaptHCaptcha({render(mount,options){rendered.push(options.size);return 'widget';},reset(){},remove(){}});
 for(const width of [0,240,280,320,390,900]){
  const mount={clientWidth:width};api.render(mount,{});mount.clientWidth=240;
 }
 assert.deepEqual(rendered,Array(6).fill('compact'));
});
