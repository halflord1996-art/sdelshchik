// Isolated 3.1 encrypted per-account/per-company draft storage. A server
// verified identity is required by the caller before unlock. No token, key,
// passphrase, snapshot or plaintext is written to browser storage.
const enc=new TextEncoder(),dec=new TextDecoder();
const b64=bytes=>{const a=new Uint8Array(bytes);let str='';for(let i=0;i<a.length;i+=16384)str+=String.fromCharCode(...a.subarray(i,i+16384));return btoa(str);};
const un64=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
const clone=x=>JSON.parse(JSON.stringify(x));
const ITERATIONS=600000;
export const DRAFT_VERSION=1;
export function draftScope(namespace,user,crew){
 if(!namespace||!user||!crew)throw Error('Не удалось подтвердить профиль черновика.');
 return JSON.stringify([namespace,user,crew,DRAFT_VERSION]);
}
export function makeOfflineVault({namespace,user,crew,storage,crypto=globalThis.crypto}){
 const scope=draftScope(namespace,user,crew),keyName=scope+':encrypted-drafts',aad=enc.encode(scope);
 let key=null,salt=null,raw=null,values={},queue=Promise.resolve(),generation=0,unlocked=false;
 const check=(g)=>{if(g!==generation)throw Error('Доступ к черновику закрыт.');};
 async function derive(passphrase,salt){
  const material=await crypto.subtle.importKey('raw',enc.encode(passphrase),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:ITERATIONS},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 }
 const getRaw=()=>storage.getItem(keyName);
 const api={get unlocked(){return unlocked;},exists:()=>getRaw()!=null,
  async unlock(passphrase){
   if(typeof passphrase!=='string'||passphrase.length<12||passphrase.length>256)throw Error('Используй не менее 12 символов для защиты черновиков.');
   const g=++generation;unlocked=false;key=null;values={};
   const existing=getRaw();
   if(existing){
    try{const envelope=JSON.parse(existing);if(envelope.v!==DRAFT_VERSION)throw Error();
     const nextSalt=un64(envelope.salt),iv=un64(envelope.iv);if(nextSalt.length!==16||iv.length!==12)throw Error();
     const nextKey=await derive(passphrase,nextSalt);
     const next=JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:aad},nextKey,un64(envelope.data))));
     if(!next||Array.isArray(next)||typeof next!=='object')throw Error();check(g);
     raw=existing;salt=nextSalt;key=nextKey;values=next;unlocked=true;
    }catch{throw Error('Не удалось открыть защищённый черновик. Проверь пароль. Исходные данные не изменены.');}
   }else{
    const nextSalt=crypto.getRandomValues(new Uint8Array(16)),nextKey=await derive(passphrase,nextSalt);check(g);
    if(getRaw()!=null)throw Error('Черновик уже создан в другой вкладке. Открой его заново.');
    raw=null;salt=nextSalt;key=nextKey;values={};unlocked=true;
    await api.save('__created',true); // Persist authentication envelope immediately.
   }
  },read(type){return unlocked&&Object.hasOwn(values,type)?clone(values[type]):null;},
  save(type,value){return api.saveMany({[type]:value});},
  saveMany(changes){
   if(!unlocked)return Promise.reject(Error('Сначала разблокируй локальные черновики.'));
   const g=generation,k=key,s=salt;for(const [type,value] of Object.entries(changes)){if(value==null)delete values[type];else values[type]=clone(value);}
   const next=clone(values);
   const job=queue.catch(()=>{}).then(async()=>{
    check(g);
    const iv=crypto.getRandomValues(new Uint8Array(12));let payload;
    try{payload=enc.encode(JSON.stringify(next));if(payload.length>1024*1024)throw Error();
     const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},k,payload);
     check(g);
     if(getRaw()!==raw)throw Error('Черновик изменён в другой вкладке. Не перезаписываю его.');
     const stored=JSON.stringify({v:DRAFT_VERSION,salt:b64(s),iv:b64(iv),data:b64(encrypted)});
     storage.setItem(keyName,stored);raw=stored;
    }catch(e){if(e?.message?.startsWith('Черновик изменён')||e?.message?.startsWith('Доступ к черновику'))throw e;
     throw Error('Не удалось записать защищённый черновик. Не закрывай страницу.');}
   });queue=job;return job;
  },flush:()=>queue,lock(){generation++;unlocked=false;key=null;salt=null;raw=null;values={};}
 };
 return api;
}

// Preserve operation identity and migrate the old single-draft slot in one
// authenticated envelope. Old unresolved submissions must retain exact payload.
export async function readDraftCollection(vault){
 const list=vault.read('drafts')??[], legacy=vault.read('draft');
 if(!Array.isArray(list)||list.some(d=>!d||typeof d.key!=='string')||legacy&&typeof legacy.key!=='string')throw Error('Не удалось прочитать список черновиков. Исходные данные не изменены.');
 const unique=new Map(list.map(d=>[d.key,d]));
 if(legacy&&!unique.has(legacy.key))unique.set(legacy.key,legacy);
 const drafts=[...unique.values()];
 if(legacy)await vault.saveMany({drafts,draft:null});
 return drafts;
}
export function upsertDraft(drafts,draft){
 if(!draft?.key)throw Error('Черновик без номера операции.');
 return [clone(draft),...drafts.filter(d=>d.key!==draft.key)];
}
// Resolve an archived or merged source only for explanation, not mutation.
// A missing/invalid successor is treated as unavailable.
export function draftObjectStatus(id,objects,aliases={}){
 const byId=new Map(objects.map(o=>[o.id,o])),source=byId.get(id);
 if(!id)return {kind:'missing'};
 let next=id;const seen=new Set();
 while(!seen.has(next)){
  seen.add(next);
  const target=byId.get(next)?.merged_into??aliases[next];
  if(!target)break;
  next=target;
 }
 const current=byId.get(next);
 if(next!==id&&current&&!current.archived_at&&!current.merged_into&&!aliases[next])return {kind:'merged',source,target:current};
 if(source&&!source.archived_at&&!source.merged_into&&!aliases[id])return {kind:'active',source,target:source};
 return {kind:source?.archived_at?'archived':'missing',source};
}
