import { gcm } from '@noble/ciphers/aes.js';

const PRODUCTION=typeof __SDEL_RUNTIME_CONFIG__!=='undefined' && __SDEL_RUNTIME_CONFIG__.VITE_SDELSHCHIK_PROFILE==='production-v31';
const STAND32=typeof __SDEL_RUNTIME_CONFIG__!=='undefined' && __SDEL_RUNTIME_CONFIG__.VITE_SDELSHCHIK_PROFILE==='test-v32';
export const PERSONAL_PREFIX = STAND32?'sdelshchik-test-v32-personal':PRODUCTION?'sdelshchik-preview-v2':'sdelshchik-test-v31-personal';
export const VAULT_PREFIX = STAND32?'sdelshchik-test-v32':PRODUCTION?'sdelshchik-production-v31':'sdelshchik-test-v31';
const SLOT_PREFIX = VAULT_PREFIX+':vault:';
const VERSION = 1;
const ITERATIONS = 600000;
const utf8 = new TextEncoder();
const utf8decode = new TextDecoder('utf-8', { fatal: true });
function b64(bytes) {
  let s = '';
  for (let i=0;i<bytes.length;i+=0x4000) s += String.fromCharCode(...bytes.subarray(i,i+0x4000));
  return btoa(s);
}
function unb64(s, length) {
  if(typeof s!=='string' || s.length>15000000)throw Error('Invalid vault');
  const bytes=Uint8Array.from(atob(s),x=>x.charCodeAt(0));
  if(length!==undefined&&bytes.length!==length)throw Error('Invalid vault');
  return bytes;
}
function random(length) { return crypto.getRandomValues(new Uint8Array(length)); }
function matches(key){ return key===PERSONAL_PREFIX || key.startsWith(PERSONAL_PREFIX+'-'); }
function readMeta(raw,id) {
  const x = JSON.parse(raw);
  if(!x||x.version!==VERSION||x.id!==id||x.iterations!==ITERATIONS||typeof x.label!=='string'||x.label.length<1||x.label.length>60) throw Error('Invalid vault');
  unb64(x.salt,16); unb64(x.nonce,12);
  return x;
}
function aad(meta){ return utf8.encode(JSON.stringify([SLOT_PREFIX,meta.version,meta.id,meta.label,meta.iterations,meta.salt])); }
async function derive(passphrase,salt) {
  if(typeof passphrase!=='string'||passphrase.length<12||passphrase.length>256)throw Error('Password must be 12–256 characters');
  const bytes=utf8.encode(passphrase);
  try{
    const material=await crypto.subtle.importKey('raw',bytes,'PBKDF2',false,['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',salt,iterations:ITERATIONS,hash:'SHA-256'},material,256));
  }finally{bytes.fill(0)}
}
function decodePayload(meta,key) {
  const p = gcm(key,unb64(meta.nonce,12),aad(meta)).decrypt(unb64(meta.ciphertext));
  try{
    const entries=JSON.parse(utf8decode.decode(p));
    if(!Array.isArray(entries)||!entries.every(x=>Array.isArray(x)&&x.length===2&&typeof x[0]==='string'&&matches(x[0])&&typeof x[1]==='string'))throw Error('Invalid vault payload');
    const map=new Map(entries);
    if(map.size!==entries.length)throw Error('Invalid vault payload');
    return map;
  }finally{p.fill(0)}
}
function seal(meta,key,map) {
  const nonce=random(12),p=utf8.encode(JSON.stringify([...map]));
  try {
    const ciphertext=gcm(key,nonce,aad(meta)).encrypt(p);
    return JSON.stringify({...meta,nonce:b64(nonce),ciphertext:b64(ciphertext)});
  }finally{p.fill(0)}
}
function vaultKey(id){ if(typeof id!=='string'||!/^[-a-zA-Z0-9_]{16,64}$/.test(id))throw Error('Invalid vault ID'); return SLOT_PREFIX+id; }
function makeStore(storage,meta,key,raw,map) {
  const slot = vaultKey(meta.id);
  let closed=false;
  const assertOpen=()=>{if(closed)throw Error('Vault locked')};
  function write(next){
    assertOpen();
    if(storage.getItem(slot)!==raw)throw Error('Vault changed in another tab');
    const nextRaw=seal(meta,key,next);
    storage.setItem(slot,nextRaw);
    if(storage.getItem(slot)!==nextRaw)throw Error('Vault write not verified');
    raw=nextRaw;map=next;
  }
  return Object.freeze({
    get length(){assertOpen();return map.size},
    key(i){assertOpen();return [...map.keys()][i]??null},
    getItem(k){assertOpen();return typeof k==='string'&&matches(k)?map.get(k)??null:null},
    setItem(k,v){
      assertOpen();if(typeof k!=='string'||!matches(k))throw Error('Wrong local journal');
      const value=String(v);
      if(storage.getItem(slot)!==raw)throw Error('Vault changed in another tab');
      if(map.get(k)===value)return;
      const next=new Map(map);next.set(k,value);write(next);
    },
    removeItem(k){assertOpen();if(!map.has(k))return;const next=new Map(map);next.delete(k);write(next)},
    lock(){closed=true;key.fill(0);map.clear();raw=''}
  });
}
export function listProfiles(storage){
  const found=[];let damaged=0;
  for(let i=0;i<storage.length;i++){
    const slot=storage.key(i);if(!slot?.startsWith(SLOT_PREFIX))continue;
    const id=slot.slice(SLOT_PREFIX.length);
    try{const x=readMeta(storage.getItem(vaultKey(id)),id);found.push({id,label:x.label})}catch{damaged++}
  }
  return {profiles:found,damaged};
}
export function readLegacy(storage){
  const entries=new Map();
  for(let i=0;i<storage.length;i++){
    const k=storage.key(i);
    if(k&&matches(k)){const v=storage.getItem(k);if(v!==null)entries.set(k,v)}
  }
  return entries;
}
export async function unlockProfile(storage,id,passphrase){
  const slot=vaultKey(id),raw=storage.getItem(slot),meta=readMeta(raw,id);
  const key=await derive(passphrase,unb64(meta.salt,16));
  try{
    const map=decodePayload(meta,key);
    if(storage.getItem(slot)!==raw)throw Error('Vault changed in another tab');
    return makeStore(storage,meta,key,raw,map);
  }catch(error){key.fill(0);throw error}
}
export async function createProfile(storage,label,passphrase,{migrate=false}={}){
  label=String(label||'').trim();
  if(!label||label.length>60)throw Error('Invalid label');
  const legacy=readLegacy(storage);
  if(legacy.size&&!migrate)throw Error('Migration requires confirmation');
  const id=crypto.randomUUID(),salt=random(16),meta={version:VERSION,id,label,iterations:ITERATIONS,salt:b64(salt)};
  const key=await derive(passphrase,salt),slot=vaultKey(id);
  try{
    if(storage.getItem(slot)!==null)throw Error('Vault already exists');
    const raw=seal(meta,key,legacy);
    storage.setItem(slot,raw);
    if(storage.getItem(slot)!==raw)throw Error('Vault write not verified');
    const restored=decodePayload(readMeta(raw,id),key);
    if(JSON.stringify([...restored])!==JSON.stringify([...legacy]))throw Error('Migration verification failed');
    // Keep originals if another tab changed anything during encryption. Never delete
    // unverified material. A verified encrypted copy exists even if cleanup fails.
    let cleanupNeeded=false;
    if(legacy.size){
      const current=readLegacy(storage);
      if(JSON.stringify([...current])!==JSON.stringify([...legacy]))cleanupNeeded=true;
      else try{
        for(const [k,v] of legacy)if(storage.getItem(k)===v)storage.removeItem(k);else cleanupNeeded=true;
        cleanupNeeded ||= readLegacy(storage).size>0;
      }catch{cleanupNeeded=true}
    }
    return {id,store:makeStore(storage,meta,key,raw,restored),cleanupNeeded};
  }catch(error){key.fill(0);throw error}
}
