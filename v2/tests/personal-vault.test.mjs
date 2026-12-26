import test from 'node:test';
import assert from 'node:assert/strict';
import { PERSONAL_PREFIX as key,listProfiles,readLegacy,createProfile,unlockProfile } from '../web/personal-vault-core.js';

class Storage {
 #map=new Map();
 get length(){return this.#map.size}
 key(i){return [...this.#map.keys()][i]??null}
 getItem(k){return this.#map.get(k)??null}
 setItem(k,v){this.#map.set(k,String(v))}
 removeItem(k){this.#map.delete(k)}
}
const pass='Long test password one 123', other='Different local password 456';
test('profiles isolate ciphertext and prohibit stale write and unauthorized unlock',async()=>{
 const s=new Storage();
 const a=await createProfile(s,'Alice',pass);
 a.store.setItem(key,'private revenue 7500');
 a.store.setItem(key+'-draft','private draft');
 const b=await createProfile(s,'Bob',other);
 assert.equal(b.store.getItem(key),null);
 b.store.setItem(key,'private revenue 100');
 const raw=Array.from({length:s.length},(_,i)=>s.getItem(s.key(i))).join('');
 assert.ok(!raw.includes('private revenue')&&!raw.includes('private draft')&&!raw.includes(pass));
 let aa=await unlockProfile(s,a.id,pass);
 assert.equal(aa.getItem(key),'private revenue 7500');
 assert.equal(aa.getItem(key+'-draft'),'private draft');
 await assert.rejects(unlockProfile(s,a.id,other));
 assert.deepEqual(listProfiles(s).profiles.map(x=>x.label),['Alice','Bob']);
 a.store.setItem(key,'newer');
 assert.throws(()=>aa.setItem(key,'outdated'),/another tab/);
 aa.lock();assert.throws(()=>aa.getItem(key),/locked/);
 b.store.lock();a.store.lock();
 assert.equal((await unlockProfile(s,a.id,pass)).getItem(key),'newer');
});
test('migration requires explicit consent, verified encrypted data, leaves unrelated storage',async()=>{
 const s=new Storage();s.setItem(key,'old-data');s.setItem(key+'-draft-a','old-draft');s.setItem('test-v3-unrelated','keep');
 await assert.rejects(createProfile(s,'Original',pass),/requires confirmation/);
 assert.equal(s.getItem(key),'old-data');
 const a=await createProfile(s,'Original',pass,{migrate:true});
 assert.equal(a.cleanupNeeded,false);
 assert.equal(readLegacy(s).size,0);assert.equal(s.getItem('test-v3-unrelated'),'keep');
 a.store.lock();
 const reopened=await unlockProfile(s,a.id,pass);
 assert.equal(reopened.getItem(key),'old-data');
 assert.equal(reopened.getItem(key+'-draft-a'),'old-draft');
});
test('cannot silently unlock ciphertext altered on disk',async()=>{
 const s=new Storage();const a=await createProfile(s,'A',pass);
 a.store.setItem(key,'one');a.store.lock();
 const slot=s.key(0);const meta=JSON.parse(s.getItem(slot));
 meta.ciphertext=(meta.ciphertext[0]==='A'?'B':'A')+meta.ciphertext.slice(1);
 s.setItem(slot,JSON.stringify(meta));
 await assert.rejects(unlockProfile(s,a.id,pass));
});
test('failed encrypted save never changes in-memory journal',async()=>{
 const s=new Storage();const p=await createProfile(s,'A',pass);p.store.setItem(key,'safe');
 const write=s.setItem.bind(s);s.setItem=()=>{throw Error('QuotaExceeded')};
 assert.throws(()=>p.store.setItem(key,'unsafe'),/QuotaExceeded/);
 assert.equal(p.store.getItem(key),'safe');s.setItem=write;p.store.lock();
 assert.equal((await unlockProfile(s,p.id,pass)).getItem(key),'safe');
});
