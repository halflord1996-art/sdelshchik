import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {IDBFactory} from 'fake-indexeddb';
import {paymentRetryStore,paymentScope,submitProtectedPayment,matchingPaymentCount} from '../web/payment-retry.js';

const scope=()=>paymentScope('test-fixture',randomUUID(),randomUUID());
const open=async indexedDB=>new Promise((resolve,reject)=>{
 const r=indexedDB.open('sdel-v31-payment-retry',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
});
const getAll=async indexedDB=>{
 const db=await open(indexedDB);try{return await new Promise((resolve,reject)=>{
  const tx=db.transaction('pending'),store=tx.objectStore('pending'),keys=store.getAllKeys(),values=store.getAll();tx.oncomplete=()=>resolve([keys.result,values.result]);tx.onabort=()=>reject(tx.error);
 });}finally{db.close();}
};

test('durable transaction serializes concurrent tabs, scopes users/crews/releases; no money, note, hash or token stored',async()=>{
 const indexedDB=new IDBFactory(),a=paymentRetryStore({indexedDB}),b=paymentRetryStore({indexedDB});
 const user=randomUUID(),crew=randomUUID(),s=paymentScope('test-fixture',user,crew);
 const [x,y]=await Promise.all([a.reserve(s),b.reserve(s)]);
 assert.equal(x.value,y.value);assert.deepEqual([x.retry,y.retry],[false,true]);
 const otherScopes=[paymentScope('test-fixture',randomUUID(),crew),paymentScope('test-fixture',user,randomUUID()),paymentScope('prod-fixture',user,crew)];
 const others=await Promise.all(otherScopes.map(k=>a.reserve(k)));
 assert.equal(new Set([x.value,...others.map(o=>o.value)]).size,4);
 const [keys,values]=await getAll(indexedDB);
 assert.deepEqual(new Set(keys),new Set([s,...otherScopes]));
 assert.deepEqual(new Set(values.map(v=>v.value)),new Set([x.value,...others.map(o=>o.value)]));
 assert.ok(values.every(v=>Object.keys(v).sort().join(',')==='submitted,value'&&v.value.length===36&&v.submitted===false));
 await a.complete(s,x.value);
 const next=await b.reserve(s);assert.notEqual(next.value,x.value);
 assert.equal(await a.complete(s,x.value),false);
 assert.equal((await a.reserve(s)).value,next.value);
});
test('existing 3.0 same-tab UUID is carried into new durable reservation without persisting digest',async()=>{
 const indexedDB=new IDBFactory(),store=paymentRetryStore({indexedDB}),s=scope(),legacy=randomUUID();
 const old=await store.reserve(s,legacy);assert.deepEqual(old,{value:legacy,submitted:true,retry:true});
 assert.deepEqual(await paymentRetryStore({indexedDB}).reserve(s,randomUUID()),{conflictingLegacy:true});
 assert.deepEqual(await getAll(indexedDB),[[s],[{value:legacy,submitted:true}]]);
});
test('cancel after ambiguous result retains slot; new tab retries explicitly and an intentional identical subsequent operation gets new UUID',async()=>{
 const indexedDB=new IDBFactory(),s=scope(),receipts=new Map(),calls=[];
 let lose=true,confirmed=false,legacyClears=0;
 const send=async key=>{
  calls.push(key);if(!receipts.has(key))receipts.set(key,randomUUID());
  if(lose){lose=false;throw Error('network failure after commit');}return receipts.get(key);
 };
 const args={scope:s,isCurrent:()=>true,confirmRetry:()=>confirmed,confirmConflict:()=>false,loadMatches:async()=>0,confirmDuplicate:()=>true,send,onResolved:()=>legacyClears++};
 await assert.rejects(submitProtectedPayment({...args,store:paymentRetryStore({indexedDB})}),/Ответ о выплате не подтверждён/);
 assert.equal(receipts.size,1);assert.equal(legacyClears,0);
 await assert.rejects(submitProtectedPayment({...args,store:paymentRetryStore({indexedDB})}),/Незавершённая/);
 assert.equal(calls.length,1);
 confirmed=true;
 const retry=await submitProtectedPayment({...args,store:paymentRetryStore({indexedDB})});
 assert.equal(retry,receipts.get(calls[0]));assert.equal(calls[0],calls[1]);assert.equal(receipts.size,1);assert.equal(legacyClears,1);
 await submitProtectedPayment({...args,store:paymentRetryStore({indexedDB})});
 assert.notEqual(calls[2],calls[1]);assert.equal(receipts.size,2);
});
test('different-payload conflict is not silently cleared; only explicit reconciliation clears and never sends the new payout',async()=>{
 const indexedDB=new IDBFactory(),store=paymentRetryStore({indexedDB}),s=scope();
 const original=await store.reserve(s);await store.markSubmitted(s,original.value);let attempts=0,clear=0,approve=false;
 const args={scope:s,store,isCurrent:()=>true,confirmRetry:()=>true,confirmConflict:()=>approve,loadMatches:async()=>0,confirmDuplicate:()=>true,
  send:async key=>{attempts++;assert.equal(key,original.value);throw Object.assign(Error('Client key reused for a different payment'),{code:'22023'});},
  onResolved:()=>clear++};
 await assert.rejects(submitProtectedPayment(args),/Проверь историю/);
 assert.equal((await store.reserve(s)).value,original.value);assert.equal(clear,0);
 approve=true;await assert.rejects(submitProtectedPayment(args),/Введённая сейчас выплата не отправлена/);
 assert.equal(attempts,2);assert.equal(clear,1);
 assert.notEqual((await store.reserve(s)).value,original.value);
});
test('storage unavailable or damaged, switched identity, expired access, uncertain receipt and logout all fail closed',async()=>{
 const indexedDB=new IDBFactory(),s=scope(),store=paymentRetryStore({indexedDB});
 let current=true,calls=0;
 const args={scope:s,isCurrent:()=>current,confirmRetry:()=>true,confirmConflict:()=>false,loadMatches:async()=>0,confirmDuplicate:()=>true,send:async()=>{calls++;return randomUUID();}};
 await assert.rejects(submitProtectedPayment({...args,store:paymentRetryStore({indexedDB:null})}),/Выплата не отправлена/);
 current=false;await assert.rejects(submitProtectedPayment({...args,store}),/Доступ к компании изменился/);assert.equal(calls,0);
 current=true;
 await assert.rejects(submitProtectedPayment({...args,store,send:async()=>null}),/не подтвердил номер/);
 const original=await store.reserve(s);
 await assert.rejects(submitProtectedPayment({...args,store,send:async()=>{current=false;return randomUUID();}}),/Доступ изменился после отправки/);
 assert.equal((await store.reserve(s)).value,original.value);
 current=true;
 const db=await open(indexedDB);await new Promise(resolve=>{const tx=db.transaction('pending','readwrite');tx.objectStore('pending').put('corrupt',s);tx.oncomplete=resolve;});db.close();
 await assert.rejects(submitProtectedPayment({...args,store}),/Выплата не отправлена/);assert.equal(calls,0);
});
test('confirmed receipt followed by local cleanup failure remains an ambiguous retry, not a new payment',async()=>{
 const indexedDB=new IDBFactory(),base=paymentRetryStore({indexedDB}),s=scope();let calls=0;
 const broken={...base,complete:async()=>{throw Error('storage failed');}};
 const args={scope:s,isCurrent:()=>true,confirmRetry:()=>true,confirmConflict:()=>false,loadMatches:async()=>0,confirmDuplicate:()=>true,send:async()=>{calls++;return randomUUID();}};
 await assert.rejects(submitProtectedPayment({...args,store:broken}),/Сервер подтвердил выплату/);
 const pending=await base.reserve(s);assert.equal(pending.retry,true);
 await submitProtectedPayment({...args,store:base,send:async key=>{assert.equal(key,pending.value);calls++;return randomUUID();}});
 assert.equal(calls,2);
});

test('new stale form fetches current ledger after reserving; identical payout declined, deliberate new payment confirmed',async()=>{
 const indexedDB=new IDBFactory(),s=scope(),a=paymentRetryStore({indexedDB}),b=paymentRetryStore({indexedDB});
 let committed=0,checks=0,warnings=0,allow=false;const sent=[];
 const args={scope:s,isCurrent:()=>true,confirmRetry:()=>true,confirmConflict:()=>false,
  loadMatches:async()=>{checks++;return committed;},confirmDuplicate:n=>{warnings++;assert.ok(n>=1);return allow;},
  send:async key=>{sent.push(key);committed++;return randomUUID();}};
 await submitProtectedPayment({...args,store:a});assert.equal(committed,1);assert.equal(warnings,0);
 await assert.rejects(submitProtectedPayment({...args,store:b}),/Похожая выплата/);
 assert.equal(committed,1);assert.equal(warnings,1);assert.equal(checks,2);
 assert.deepEqual(await getAll(indexedDB),[[],[]]);
 allow=true;await submitProtectedPayment({...args,store:b});
 assert.equal(committed,2);assert.equal(warnings,2);assert.notEqual(sent[0],sent[1]);
});
test('compare-and-abandon can never erase submitted marker; stale form cannot send after another tab completes',async()=>{
 const indexedDB=new IDBFactory(),s=scope(),a=paymentRetryStore({indexedDB}),b=paymentRetryStore({indexedDB});
 const key=await a.reserve(s);assert.equal(key.submitted,false);
 await b.markSubmitted(s,key.value);assert.equal(await a.abandonUnsent(s,key.value),false);
 assert.equal((await a.reserve(s)).submitted,true);
 await b.complete(s,key.value);
 assert.equal(await a.markSubmitted(s,key.value),false);
 let sends=0;
 await assert.rejects(submitProtectedPayment({scope:s,store:a,isCurrent:()=>true,confirmRetry:()=>true,confirmConflict:()=>false,
  loadMatches:async()=>{const old=await b.reserve(s);await b.markSubmitted(s,old.value);await b.complete(s,old.value);await b.reserve(s);return 0;},
  confirmDuplicate:()=>true,send:async()=>{sends++;return randomUUID();}}),/Номер выплаты изменён/);
 assert.equal(sends,0);
});
test('fresh history unavailable is fail-closed; old UUID-only marker remains recoverable',async()=>{
 const indexedDB=new IDBFactory(),s=scope(),a=paymentRetryStore({indexedDB});let sends=0;
 const args={scope:s,store:a,isCurrent:()=>true,confirmRetry:()=>true,confirmConflict:()=>false,
  loadMatches:async()=>{throw Error('network loss');},confirmDuplicate:()=>true,send:async()=>{sends++;return randomUUID();}};
 await assert.rejects(submitProtectedPayment(args),/Не удалось сверить историю/);
 assert.equal(sends,0);assert.deepEqual(await getAll(indexedDB),[[],[]]);
 const key=randomUUID(),db=await open(indexedDB);
 await new Promise(resolve=>{const tx=db.transaction('pending','readwrite');tx.objectStore('pending').put(key,s);tx.oncomplete=resolve;});db.close();
 const restored=await a.reserve(s);assert.deepEqual(restored,{value:key,submitted:true,retry:true});
 await submitProtectedPayment({...args,send:async actual=>{assert.equal(actual,key);sends++;return randomUUID();}});
 assert.equal(sends,1);
});
test('similarity uses only refreshed recipient/date/amount and ignores note or method; no other user/period match',()=>{
 const payment={p_user:'a',p_paid_on:'2026-12-31',p_amount_kopecks:3715100};
 const paymentRow={user_id:'a',paid_on:'2026-12-31',amount_kopecks:'3715100',note:'Other note',method:'Other'};
 assert.equal(matchingPaymentCount({payments:[paymentRow,{...paymentRow,user_id:'b'},{...paymentRow,paid_on:'2026-12-30'}]},payment),1);
 assert.throws(()=>matchingPaymentCount({},payment));
});

test('a different unresolved same-tab legacy UUID never replaces or clears the current opaque reservation',async()=>{
 const indexedDB=new IDBFactory(),store=paymentRetryStore({indexedDB}),s=scope(),first=await store.reserve(s);await store.markSubmitted(s,first.value);
 let calls=0;const legacy=randomUUID();
 await assert.rejects(submitProtectedPayment({scope:s,legacyKey:legacy,store,isCurrent:()=>true,confirmRetry:()=>true,confirmConflict:()=>true,loadMatches:async()=>0,confirmDuplicate:()=>true,send:async()=>{calls++;return randomUUID();}}),/два разных номера/);
 assert.equal(calls,0);assert.equal((await store.reserve(s)).value,first.value);
});
