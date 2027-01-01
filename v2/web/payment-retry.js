// A pending payout stores an opaque UUID and submitted flag in a browser transaction, keyed
// by release namespace, authorized user and company. Never cache money, notes,
// credentials or a reversible/guessable digest. The same pending key is shared
// by all tabs and survives reload/close; only confirmed completion can clear it.
const DB='sdel-v31-payment-retry', TABLE='pending';
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const unsafe=()=>Error('Не удалось надёжно сохранить номер выплаты на устройстве. Выплата не отправлена. Разреши локальное хранилище в браузере и повтори.');
export function paymentScope(namespace,user,crew){
 if(typeof namespace!=='string'||!namespace||!uuid(user)||!uuid(crew))throw unsafe();
 return JSON.stringify([namespace,user,crew]);
}
function openStore(indexedDB){
 if(!indexedDB)return Promise.reject(unsafe());
 return new Promise((resolve,reject)=>{
  let request,blocked=false;
  try{request=indexedDB.open(DB,1);}catch{reject(unsafe());return;}
  request.onupgradeneeded=()=>request.result.createObjectStore(TABLE);
  request.onblocked=()=>{blocked=true;reject(unsafe());};
  request.onerror=()=>reject(unsafe());
  request.onsuccess=()=>{if(blocked){request.result.close();return;}resolve(request.result);};
 });
}
async function change(indexedDB,scope,fn){
 const db=await openStore(indexedDB);
 try{return await new Promise((resolve,reject)=>{
  let tx,store,request,result;
  try{tx=db.transaction(TABLE,'readwrite',{durability:'strict'});store=tx.objectStore(TABLE);request=store.get(scope);}catch{reject(unsafe());return;}
  tx.oncomplete=()=>resolve(result);tx.onabort=tx.onerror=()=>reject(unsafe());
  request.onsuccess=()=>{try{result=fn(store,request.result);}catch{try{tx.abort();}catch{}reject(unsafe());}};
 });}finally{db.close();}
}
// Prior 3.1 releases stored only a UUID. We cannot tell whether that key
// reached the server, so conservatively treat it as already submitted.
function pendingRecord(prior){
 if(prior===undefined)return null;
 if(uuid(prior))return {value:prior,submitted:true};
 if(!prior||Object.keys(prior).sort().join(',')!=='submitted,value'||!uuid(prior.value)||typeof prior.submitted!=='boolean')throw unsafe();
 return prior;
}
export function paymentRetryStore({indexedDB=globalThis.indexedDB,crypto=globalThis.crypto}={}){
 return {
  reserve(scope,legacyKey=null){
   return change(indexedDB,scope,(store,prior)=>{
    const record=pendingRecord(prior);
    if(record){
     // Two different older operation identities cannot be reconciled by
     // choosing one or deleting the other; preserve both and stop locally.
     if(legacyKey!==null&&legacyKey!==record.value)return {conflictingLegacy:true};
     return {...record,retry:true};
    }
    if(legacyKey!==null&&!uuid(legacyKey))throw unsafe();
    const value=legacyKey??crypto.randomUUID();
    if(!uuid(value))throw unsafe();
    const next={value,submitted:legacyKey!==null};store.add(next,scope);
    return {...next,retry:legacyKey!==null};
   });
  },
  markSubmitted(scope,key){
   if(!uuid(key))return Promise.reject(unsafe());
   return change(indexedDB,scope,(store,prior)=>{
    const record=pendingRecord(prior);
    if(record?.value!==key)return false;
    store.put({value:key,submitted:true},scope);return true;
   });
  },
  abandonUnsent(scope,key){
   if(!uuid(key))return Promise.reject(unsafe());
   return change(indexedDB,scope,(store,prior)=>{
    const record=pendingRecord(prior);
    if(record?.value===key&&!record.submitted){store.delete(scope);return true;}
    return false;
   });
  },
  complete(scope,key){
   if(!uuid(key))return Promise.reject(unsafe());
   // An older tab must not remove a subsequent operation's reservation.
   return change(indexedDB,scope,(store,prior)=>{
    const record=pendingRecord(prior);
    if(record?.value===key){store.delete(scope);return true;}
    return false;
   });
  }
 };
}
// The comparison is performed on a NEW authorized server snapshot, not on data
// cached in a stale tab. Dates, amount and recipient are sufficient for a warning
// even when the note or payment method differs. Never persist these fields here.
export function matchingPaymentCount(finance,payment){
 if(!Array.isArray(finance?.payments))throw Error('Не удалось подтвердить историю выплат на сервере.');
 return finance.payments.filter(p=>p.user_id===payment.p_user&&
  (p.paid_on??p.payment_date)===payment.p_paid_on&&Number(p.amount_kopecks)===payment.p_amount_kopecks).length;
}
const alreadyRecorded=error=>error?.code==='22023'&&error.message==='Client key reused for a different payment';

export async function submitProtectedPayment({
 scope,legacyKey=null,store=paymentRetryStore(),isCurrent,confirmRetry,confirmConflict,
 loadMatches,confirmDuplicate,send,onResolved=()=>{}
}){
 if(!isCurrent())throw Error('Доступ к компании изменился. Выплата не отправлена.');
 const op=await store.reserve(scope,legacyKey);
 if(op.conflictingLegacy)throw Error('Обнаружены два разных номера незавершённых выплат. Новая выплата не отправлена. Не очищай данные сайта; сверь историю с администратором.');
 if(!isCurrent())throw Error('Доступ к компании изменился. Номер выплаты сохранён для безопасной проверки.');
 if(op.retry&&!confirmRetry(op.submitted))throw Error('Незавершённая выплата сохранена для повторной проверки. Новая выплата не отправлена.');
 if(!isCurrent())throw Error('Доступ к компании изменился. Номер выплаты сохранён.');
 if(!op.submitted){
  let matches;
  try{
   // Reserve before the fresh read: if a different tab just completed a
   // payment, this newly allocated UUID sees it. Concurrent same-profile
   // reservations still share the same key, even when both read before commit.
   matches=await loadMatches();
   if(!Number.isSafeInteger(matches)||matches<0)throw Error();
  }catch{
   await store.abandonUnsent(scope,op.value);
   throw Error('Не удалось сверить историю выплат на сервере. Выплата не отправлена.');
  }
  if(!isCurrent())throw Error('Доступ к компании изменился. Выплата не отправлена.');
  if(matches&&!confirmDuplicate(matches)){
   await store.abandonUnsent(scope,op.value);
   throw Error('Похожая выплата уже есть в истории. Новая выплата не отправлена.');
  }
 }
 if(!isCurrent())throw Error('Доступ к компании изменился. Выплата не отправлена.');
 // Persist that a request may reach the server BEFORE any network mutation.
 // If a different tab completed/abandoned the slot while this form was being
 // reviewed, do not submit the obsolete form with a brand-new key.
 if(!await store.markSubmitted(scope,op.value))throw Error('Номер выплаты изменён в другой вкладке. Проверь историю. Выплата не отправлена.');
 if(!isCurrent())throw Error('Доступ к компании изменился. Номер выплаты сохранён.');
 let receipt;
 try{receipt=await send(op.value);}catch(error){
  // This exact server error proves our key already identifies a persisted
  // payout, NOT that the newly entered payout was saved. A person must check
  // history and acknowledge reconciliation; never auto-send a different one.
  if(alreadyRecorded(error)&&op.retry&&isCurrent()&&confirmConflict()){
   await store.complete(scope,op.value);onResolved();
   throw Error('Прежняя выплата уже записана. Введённая сейчас выплата не отправлена. После проверки истории запиши новую отдельно.');
  }
  if(alreadyRecorded(error))throw Error('Прежняя выплата уже записана с другими данными. Новая выплата не отправлена. Проверь историю.');
  throw Error('Ответ о выплате не подтверждён. Проверь историю и повтори именно прежнюю выплату; номер отправки сохранён.');
 }
 // A malformed/empty receipt does not mean success. Leave pending for retry.
 if(!uuid(receipt))throw Error('Сервер не подтвердил номер выплаты. Проверь историю и повтори именно прежнюю выплату.');
 if(!isCurrent())throw Error('Доступ изменился после отправки. Номер выплаты сохранён для проверки.');
 try{await store.complete(scope,op.value);}catch{
  throw Error('Сервер подтвердил выплату, но локальный номер не очищен. Проверь историю и при необходимости повтори именно эту выплату; дубль не появится.');
 }
 onResolved();return receipt;
}
