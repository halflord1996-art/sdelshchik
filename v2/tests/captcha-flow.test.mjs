import test from 'node:test';
import assert from 'node:assert/strict';
import {captchaControl} from '../web/captcha.js';

function setup({siteKey='public-widget-key',required=true,loadFail=false,schedule,cancel}={}){
 const root={},mount={},status={},retry={};
 const events=[],options=[];
 let now=0;
 const api={
  render(el,config){assert.equal(el,mount);options.push(config);events.push('render');return 'instance';},
  reset(widget){assert.equal(widget,'instance');events.push('reset');},
  remove(widget){assert.equal(widget,'instance');events.push('remove');}
 };
 const control=captchaControl({siteKey,required,root,mount,status,retry,action:'crew_auth',
  load:async()=>{if(loadFail)throw Error('fixture');return api;},clock:()=>now,...(schedule?{schedule,cancel}:{})});
 return {control,root,status,retry,events,options,setTime:time=>{now=time;}};
}
test('production widget does not submit without a visible, recent verified token',async()=>{
 const {control,options,root,events}=setup();
 let submitted=0;
 const submit=async token=>{submitted++;return token;};
 await assert.rejects(control.withToken(submit),/Пройди проверку/);
 control.show(true);await Promise.resolve();
 assert.equal(root.hidden,false);
 await assert.rejects(control.withToken(submit),/Пройди проверку/);
 assert.equal(options[0].action,'crew_auth');
 assert.equal(options[0]['response-field'],false);
 options[0].callback('cannot-be-retained');
 options[0].callback('   ');
 await assert.rejects(control.withToken(submit),/Пройди проверку/);
 options[0].callback('fresh-fixture-token');
 assert.equal(await control.withToken(submit),'fresh-fixture-token');
 assert.equal(submitted,1);
 assert.deepEqual(events,['render','reset']);
 await assert.rejects(control.withToken(submit),/Пройди проверку/);
});
test('failed or concurrent submission never reuses a token',async()=>{
 const {control,options,events}=setup();
 control.show(true);await Promise.resolve();options[0].callback('one');
 let fail;
 const pending=control.withToken(()=>new Promise((_,reject)=>{fail=reject;}));
 await assert.rejects(control.withToken(()=>assert.fail()),/Дождись завершения/);
 fail(Error('network failure'));
 await assert.rejects(pending,/network failure/);
 await assert.rejects(control.withToken(()=>assert.fail()),/Пройди проверку/);
 assert.deepEqual(events,['render','reset']);
});
test('expired and dismissed widgets discard their tokens and callbacks',async()=>{
 const {control,options,retry,setTime}=setup();
 control.show(true);await Promise.resolve();
 const earlier=options[0];
 earlier.callback('old');
 setTime(300000);
 await assert.rejects(control.withToken(()=>assert.fail()),/истекло/);
 earlier.callback('expire-me');
 earlier['expired-callback']();
 await assert.rejects(control.withToken(()=>assert.fail()),/Пройди проверку/);
 assert.equal(retry.hidden,false);
 control.show(false);control.show(true);await Promise.resolve();
 earlier.callback('from-hidden-widget');
 await assert.rejects(control.withToken(()=>assert.fail()),/Пройди проверку/);
 options[1].callback('new-widget-token');
 assert.equal(await control.withToken(async token=>token),'new-widget-token');
});
test('failed provider load and missing key in production both fail closed',async()=>{
 const missing=setup({siteKey:''});missing.control.show(true);
 const blocked=setup({loadFail:true});blocked.control.show(true);await Promise.resolve();
 assert.match(missing.status.textContent,/не настроена/);
 assert.equal(blocked.retry.hidden,false);
 await assert.rejects(missing.control.withToken(()=>assert.fail()),/Пройди проверку/);
 await assert.rejects(blocked.control.withToken(()=>assert.fail()),/Пройди проверку/);
});
test('staging without a provided key keeps its prior unchallenged client flow',async()=>{
 const {control,root,events}=setup({siteKey:'',required:false});
 control.show(true);
 assert.equal(await control.withToken(async token=>token),undefined);
 assert.equal(root.hidden,true);
 assert.deepEqual(events,[]);
});
test('passes one correct form-scoped token through Supabase SDK for every protected Auth endpoint',async()=>{
 const {protectedPasswordAuth,protectedDeviceAuth}=await import('../web/captcha.js');
 const leader=setup(),device=setup();leader.control.show(true);device.control.show(true);await Promise.resolve();
 const calls=[];
 const auth=Object.fromEntries(['signInWithPassword','signUp','resetPasswordForEmail','signInAnonymously'].map(method=>[method,(...args)=>{calls.push([method,...args]);return {error:null};}]));
 const inputs={email:'leader@example.test',password:'fake-password-only-for-test',callback:'https://example.test/preview/'};
 device.options[0].callback('device');
 await assert.rejects(protectedPasswordAuth(auth,leader.control,{...inputs,action:'signup'}),/Пройди проверку/);
 for(const action of ['signup','signin','reset']){
  leader.options[0].callback('leader-'+action);
  await protectedPasswordAuth(auth,leader.control,{...inputs,action});
 }
 await protectedDeviceAuth(auth,device.control);
 assert.deepEqual(calls,[
  ['signUp',{email:inputs.email,password:inputs.password,options:{emailRedirectTo:inputs.callback,captchaToken:'leader-signup'}}],
  ['signInWithPassword',{email:inputs.email,password:inputs.password,options:{captchaToken:'leader-signin'}}],
  ['resetPasswordForEmail',inputs.email,{redirectTo:inputs.callback,captchaToken:'leader-reset'}],
  ['signInAnonymously',{options:{captchaToken:'device'}}]
 ]);
});

test('async Turnstile script is usable on load without calling ready', async () => {
 const {loadTurnstile}=await import('../web/captcha.js?loader-regression');
 const previousDocument=globalThis.document, previousWidget=globalThis.turnstile;
 let appended;
 globalThis.turnstile=undefined;
 globalThis.document={
  createElement(tag){assert.equal(tag,'script');return {isConnected:false,remove(){this.isConnected=false;}};},
  head:{append(script){appended=script;script.isConnected=true;}}
 };
 try {
  const request=loadTurnstile();
  assert.equal(loadTurnstile(),request);
  assert.equal(appended.async,true);
  globalThis.turnstile={render(){},ready(){assert.fail('async script rejects ready');}};
  appended.onload();
  assert.equal(await request,globalThis.turnstile);
 } finally {
  globalThis.document=previousDocument;
  globalThis.turnstile=previousWidget;
 }
});

test('provider rejection reports only a numeric error code and never authorizes a request',async()=>{
 const {control,options,status,retry}=setup();
 control.show(true);await Promise.resolve();
 const widget=options[0];
 widget.callback('initial-fixture');
 widget['error-callback']('600010');
 assert.match(status.textContent,/600010/);
 assert.equal(retry.hidden,false);
 await assert.rejects(control.withToken(()=>assert.fail()),/Пройди проверку/);
 widget['error-callback']('<private value>');
 assert.doesNotMatch(status.textContent,/private value/);
 widget.callback('retried-fixture');
 assert.equal(await control.withToken(async token=>token),'retried-fixture');
});

test('silent challenge offers a reversible retry without granting a token',async()=>{
 const callbacks=new Map();let count=0;
 const {control,options,status,retry}=setup({
  schedule(fn,ms){assert.equal(ms,90000);callbacks.set(++count,fn);return count;},
  cancel(id){callbacks.delete(id);}
 });
 control.show(true);await Promise.resolve();
 assert.equal(retry.hidden,true);
 const first=options[0],run=callbacks.get(1);callbacks.delete(1);run();
 assert.equal(retry.hidden,false);
 assert.match(status.textContent,/не завершена/);
 await assert.rejects(control.withToken(()=>assert.fail()),/Пройди проверку/);
 retry.onclick();await Promise.resolve();
 first.callback('obsolete-fixture');
 await assert.rejects(control.withToken(()=>assert.fail()),/Пройди проверку/);
 options[1].callback('fresh-fixture');
 assert.equal(retry.hidden,true);
 assert.equal(status.textContent,'Проверка пройдена.');
 assert.equal(await control.withToken(async token=>token),'fresh-fixture');
 control.show(false);
 assert.equal(callbacks.size,0);
});

test('network error and 300031 are actionable, still fail closed, and successful callback restores state',async()=>{
 const {control,options,status,retry}=setup();
 control.show(true);await Promise.resolve();
 options[0]['error-callback']('network-error');
 assert.match(status.textContent,/по сети/);
 await assert.rejects(control.withToken(()=>assert.fail()),/Пройди проверку/);
 options[0]['error-callback']('300031');
 assert.match(status.textContent,/300031/);
 assert.match(status.textContent,/обычный браузер/);
 assert.equal(retry.hidden,false);
 options[0].callback('fresh-fixture');
 assert.equal(retry.hidden,true);
 assert.equal(await control.withToken(async token=>token),'fresh-fixture');
 control.show(false);
});

test('default provider leaves the loading message as soon as render creates the widget, without granting a token',async()=>{
 const {control,options,status,retry}=setup();
 control.show(true);
 assert.equal(status.textContent,'Загружаю проверку безопасности…');
 await Promise.resolve();
 assert.match(status.textContent,/Дождись завершения проверки/);
 assert.doesNotMatch(status.textContent,/Загружаю|пройдена/);
 assert.equal(retry.hidden,true);
 await assert.rejects(control.withToken(()=>assert.fail()),/Пройди проверку/);
 options[0].callback('fixture-only');
 assert.equal(status.textContent,'Проверка пройдена.');
 assert.equal(await control.withToken(async token=>token),'fixture-only');
 assert.match(status.textContent,/Дождись завершения проверки/);
 await assert.rejects(control.withToken(()=>assert.fail()),/Пройди проверку/);
 control.show(false);
});

test('synchronous render callbacks preserve accurate success and error notices',async()=>{
 for(const event of ['callback','error-callback']){
  const root={},mount={},status={},retry={};
  const gate=captchaControl({siteKey:'fixture-only',required:true,root,mount,status,retry,
   load:async()=>({
    render(_,options){options[event](event==='callback'?'fixture-only':'network-error');return 1;},
    remove(){},reset(){}
   })});
  gate.show(true);await Promise.resolve();
  if(event==='callback'){
   assert.equal(status.textContent,'Проверка пройдена.');
  }else{
   assert.match(status.textContent,/по сети/);
   assert.equal(retry.hidden,false);
   await assert.rejects(gate.withToken(()=>assert.fail()),/Пройди проверку/);
  }
  gate.show(false);
 }
});
