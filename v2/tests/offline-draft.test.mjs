import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeOfflineVault} from '../web/offline-draft.js';
const password='QA local phrase 2026';
const storage={map:new Map(),getItem(k){return this.map.get(k)??null;},setItem(k,v){this.map.set(k,v);}};
const create=(user='user1',crew='company1',namespace='test-31')=>makeOfflineVault({namespace,user,crew,storage});
const draft={mode:'create',object:'Secret QA Site',items:[{kind:'door',quantity:6,quoteRate:80000}],key:'stable-retry-id'};
test('encrypted draft persists, without plain text, after page/session restart',async()=>{
 storage.map.clear();const first=create();await first.unlock(password);await first.save('draft',draft);
 const raw=[...storage.map.values()].join('');assert(!raw.includes('Secret QA Site'));assert(!raw.includes('stable-retry-id'));assert(!raw.includes(password));first.lock();assert.equal(first.read('draft'),null);
 const reopened=create();await reopened.unlock(password);assert.deepEqual(reopened.read('draft'),draft);await reopened.save('draft',null);assert.equal(reopened.read('draft'),null);
});
test('wrong password, other user, company, profile, and copied ciphertext do not expose draft',async()=>{
 storage.map.clear();const first=create();await first.unlock(password);await first.save('draft',draft);const before=[...storage.map.entries()][0];first.lock();
 const wrong=create();await assert.rejects(wrong.unlock('incorrect test phrase'));assert.equal(wrong.read('draft'),null);assert.equal(storage.map.get(before[0]),before[1]);
 for(const actor of [create('user2'),create('user1','company2'),create('user1','company1','other')]){assert.equal(actor.exists(),false);assert.equal(actor.read('draft'),null);}
 storage.map.set(JSON.stringify(['test-31','user2','company1',1])+':encrypted-drafts',before[1]);const moved=create('user2');await assert.rejects(moved.unlock(password));assert.equal(moved.read('draft'),null);
});
test('two tabs do not silently overwrite each other; ordered rapid writes preserve last edit',async()=>{
 storage.map.clear();const a=create();await a.unlock(password);const b=create();await b.unlock(password);
 await Promise.all([a.save('draft',{q:1}),a.save('draft',{q:2}),a.save('draft',{q:3})]);assert.deepEqual(a.read('draft'),{q:3});await assert.rejects(b.save('draft',{q:4}),/другой вкладке/);const c=create();await c.unlock(password);assert.deepEqual(c.read('draft'),{q:3});
});

import {readDraftCollection,upsertDraft,draftObjectStatus} from '../web/offline-draft.js';
test('legacy single draft is migrated atomically without changing the saved operation',async()=>{
 storage.map.clear();const a=create();await a.unlock(password);await a.save('draft',draft);const list=await readDraftCollection(a);
 assert.deepEqual(list,[draft]);assert.equal(a.read('draft'),null);
 const second={...draft,key:'another-key',object:'Another object'};await a.save('drafts',upsertDraft(list,second));a.lock();
 const b=create();await b.unlock(password);assert.deepEqual(await readDraftCollection(b),[second,draft]);await b.save('drafts',[second]);b.lock();
 const c=create();await c.unlock(password);assert.deepEqual(await readDraftCollection(c),[second]);assert(![...storage.map.values()].join('').includes(second.object));
});
test('archive or merge resolution never picks an unrelated active object',()=>{
 const objects=[{id:'a',name:'Old',archived_at:'today'},{id:'b',name:'Unrelated'},{id:'c',name:'Target'}];
 assert.equal(draftObjectStatus('a',objects).kind,'archived');
 assert.equal(draftObjectStatus('missing',objects).kind,'missing');
 assert.equal(draftObjectStatus('a',objects,{a:'c'}).target.id,'c');
 assert.equal(draftObjectStatus('a',objects,{a:'b',b:'c'}).target.id,'c');
 assert.equal(draftObjectStatus('a',objects,{a:'b',b:'a'}).kind,'archived');
 assert.equal(draftObjectStatus('c',objects).kind,'active');
});
