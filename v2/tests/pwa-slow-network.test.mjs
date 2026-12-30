import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const code=await readFile(new URL('../pwa-prototype/install.js',import.meta.url),'utf8');
async function fixture({failFirst=false}={}){
 const timers=[], listeners={}, nodes=[];
 let resolveReady, count=0;
 const ready=new Promise(r=>resolveReady=r);
 const registration={active:null,installing:{addEventListener(){}},waiting:null,addEventListener(){},update:async()=>{}};
 const sw={ready,controller:null,addEventListener(){},register:async()=>{
  count++;if(failFirst&&count===1)throw Error('network unavailable');return registration;
 }};
 const main={prepend(){},before(){}};
 const doc={
  querySelector(sel){return sel==='main'?main:{content:'test-v31'}},
  createElement(tag){let n={tag,append(){},setAttribute(){},addEventListener(){}};nodes.push(n);return n;}
 };
 const navigator={serviceWorker:sw,onLine:true,userAgent:'Safari'};
 vm.runInNewContext(code,{document:doc,navigator,location:{pathname:'/test-v31/team.html',search:'?open=lead',hash:''},URLSearchParams,matchMedia:()=>({matches:false,addEventListener(){}}),localStorage:{getItem(){return null}},addEventListener:(e,f)=>(listeners[e]??=[]).push(f),setTimeout:(f,ms)=>timers.push({f,ms}),confirm:()=>false});
 const settle=()=>new Promise(r=>setImmediate(r));
 await settle();
 return {status:nodes.find(n=>n.className==='pwa-status'),timers,sw,navigator,listeners,count:()=>count,activate:async()=>{registration.active={};sw.controller={};resolveReady(registration);await settle()},settle};
}
test('late service worker activation corrects the slow-network warning',async()=>{
 const f=await fixture();
 f.timers.find(t=>t.ms===30000).f();await f.settle();
 assert.match(f.status.textContent,/занимает больше времени/);
 await f.activate();
 assert.match(f.status.textContent,/Оболочка доступна без интернета/);
});
test('initial service worker registration failure retries when network returns',async()=>{
 const f=await fixture({failFirst:true});
 assert.match(f.status.textContent,/недоступен/);
 for(const fn of f.listeners.online)fn();await f.settle();
 assert.equal(f.count(),2);
 await f.activate();
 assert.match(f.status.textContent,/Оболочка доступна без интернета/);
});
