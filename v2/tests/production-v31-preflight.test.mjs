import test from 'node:test';
import assert from 'node:assert/strict';
import {releaseConfig,KNOWN_TEST_PROJECT,KNOWN_PRODUCTION_PROJECT,PRODUCTION_SITE} from '../web/release-config.js';
import {makeOfflineVault,migratePlaintextCrewDraft} from '../web/offline-draft.js';
import {appearanceKey} from '../web/theme.js';
class Storage{m=new Map;getItem(k){return this.m.get(k)??null}setItem(k,v){this.m.set(k,v)}removeItem(k){this.m.delete(k)}}
const passphrase='QA migration long password', namespace='sdelshchik-production-v2:'+KNOWN_PRODUCTION_PROJECT,user='u',crew='c';
const env={VITE_SDELSHCHIK_PROFILE:'production-v31',VITE_PRODUCTION_SUPABASE_URL:'https://'+KNOWN_PRODUCTION_PROJECT+'.supabase.co',VITE_PRODUCTION_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',VITE_TURNSTILE_SITE_KEY:'0xFixtureOnly1234567890123456'};
const href='https://sdelshchik.ru/preview/team.html';
test('production 3.1 is an explicit production release with exactly the old auth, company and theme storage keys',()=>{
 const cfg=releaseConfig(env,href),old=releaseConfig({...env,VITE_SDELSHCHIK_PROFILE:'production-v3'},href);
 for(const k of ['namespace','authStorageKey','guestPrefix','callback','url','key'])assert.equal(cfg[k],old[k],k);
 assert.equal(cfg.production,true);assert.equal(cfg.v3,true);assert.equal(cfg.callback,PRODUCTION_SITE);
 assert.equal(appearanceKey('production-v31','/preview/'),appearanceKey('production-v3','/preview/'));
 for(const extra of [{VITE_PRODUCTION_SUPABASE_URL:'https://'+KNOWN_TEST_PROJECT+'.supabase.co'},{VITE_PRODUCTION_SUPABASE_URL:undefined},{VITE_TURNSTILE_SITE_KEY:undefined},{VITE_PRODUCTION_SUPABASE_PUBLISHABLE_KEY:'sb_secret_example'}])assert.throws(()=>releaseConfig({...env,...extra},href));
});
const draft={mode:'create',object:'archive-old-uuid',day:'2026-12-22',people:['partner'],items:[{kind:'door',quantity:8,unit:'шт.',rate:'800',quoteRate:80000}],note:'Do not expose',key:'exact-operation-id',sending:true};
const oldkey=(type,u=user,c=crew)=>namespace+':crew:'+u+':'+c+':'+type;
async function setup(){
 const storage=new Storage;const vault=makeOfflineVault({namespace,user,crew,storage});await vault.unlock(passphrase);
 const migrate=(auth=()=>true)=>migratePlaintextCrewDraft({vault,storage,namespace,user,crew,passphrase,stillAuthorized:auth});
 return {vault,storage,migrate};
}
test('authenticated 3.0 local migration preserves exact operation key, pending object, work, preferences, other users; encrypts and verifies before cleanup',async()=>{
 const {vault,storage,migrate}=await setup();storage.setItem(oldkey('draft'),JSON.stringify(draft));const pending={key:'pending-object-request',payload:{name:'More',plans:[]}};storage.setItem(oldkey('object-create-pending'),JSON.stringify(pending));storage.setItem(oldkey('people'),JSON.stringify(['partner']));storage.setItem(oldkey('draft','other'),JSON.stringify(draft));
 assert.deepEqual(await migrate(),[draft]);assert.equal(storage.getItem(oldkey('draft')),null);assert.equal(storage.getItem(oldkey('object-create-pending')),null);assert.ok(storage.getItem(oldkey('draft','other')));assert.deepEqual(vault.read('object-create-pending'),pending);assert.deepEqual(vault.read('people'),['partner']);
 vault.lock();await vault.unlock(passphrase);assert.deepEqual(vault.read('drafts'),[draft]);assert.deepEqual(await migrate(),[draft]);
});
test('conflicting draft, corrupt data, loss of authorization fail closed and retain old data',async()=>{
 const {vault,storage,migrate}=await setup();storage.setItem(oldkey('draft'),JSON.stringify(draft));await assert.rejects(migrate(()=>false),/Доступ изменился/);assert.ok(storage.getItem(oldkey('draft')));
 await vault.save('drafts',[{...draft,note:'other version'}]);await assert.rejects(migrate(),/изменён в разных версиях/);assert.equal(vault.read('drafts')[0].note,'other version');assert.ok(storage.getItem(oldkey('draft')));
 storage.setItem(oldkey('draft'),'broken');await assert.rejects(migrate(),/не удалось прочитать/);assert.equal(storage.getItem(oldkey('draft')),'broken');
});
