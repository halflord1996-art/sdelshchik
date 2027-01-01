// A pending payout stores only an opaque UUID in a browser transaction, keyed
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
export function paymentRetryStore({indexedDB=globalThis.indexedDB,crypto=globalThis.crypto}={}){
 return {
  reserve(scope,legacyKey=null){
   return change(indexedDB,scope,(store,prior)=>{
    if(prior!==undefined){if(!uuid(prior))throw unsafe();return {value:prior,retry:true};}
    if(legacyKey!==null&&!uuid(legacyKey))throw unsafe();
    const value=legacyKey??crypto.randomUUID();
    if(!uuid(value))throw unsafe();
    store.add(value,scope);
    return {value,retry:legacyKey!==null};
   });
  },
  complete(scope,key){
   if(!uuid(key))return Promise.reject(unsafe());
   // An older tab must not remove a subsequent operation's reservation.
   return change(indexedDB,scope,(store,prior)=>{
    if(prior!==undefined&&!uuid(prior))throw unsafe();
    if(prior===key)store.delete(scope);
    return prior===key;
   });
  }
 };
}
const alreadyRecorded=error=>error?.code==='22023'&&error.message==='Client key reused for a different payment';

export async function submitProtectedPayment({
 scope,legacyKey=null,store=paymentRetryStore(),isCurrent,confirmRetry,confirmConflict,
 send,onResolved=()=>{}
}){
 if(!isCurrent())throw Error('Доступ к компании изменился. Выплата не отправлена.');
 const op=await store.reserve(scope,legacyKey);
 if(!isCurrent())throw Error('Доступ к компании изменился. Номер выплаты сохранён для безопасной проверки.');
 if(op.retry&&!confirmRetry())throw Error('Незавершённая выплата сохранена для повторной проверки. Новая выплата не отправлена.');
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
