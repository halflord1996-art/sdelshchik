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
 assert.deepEqual(Object.keys(opts).sort(),['callback','chalexpired-callback','error-callback','expired-callback','sitekey','size'].sort());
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
