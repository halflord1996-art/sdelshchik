import test from 'node:test';
import assert from 'node:assert/strict';
import {releaseConfig, KNOWN_TEST_PROJECT, KNOWN_PRODUCTION_PROJECT} from '../web/release-config.js';
import {appearanceKey} from '../web/theme.js';
const env={VITE_SDELSHCHIK_PROFILE:'test-v31'};
test('3.1 prototype has isolated local storage, not a production release',()=>{
 const configuration=releaseConfig(env,'http://127.0.0.1/test-v31/team.html');
 assert.equal(configuration.production,false);
 assert.equal(configuration.v3,true);
 assert.equal(configuration.namespace,'sdelshchik-test-v31:unconfigured');
 assert.equal(configuration.authStorageKey,'sdelshchik-test-v31:unconfigured:auth');
 assert.equal(appearanceKey('test-v31','/test-v31/'),'sdelshchik-test-v31-theme');
});
test('3.1 refuses production, partial or unrelated configuration',()=>{
 for(const extra of [
   {VITE_SUPABASE_URL:`https://${KNOWN_TEST_PROJECT}.supabase.co`},
   {VITE_SUPABASE_URL:`https://${KNOWN_PRODUCTION_PROJECT}.supabase.co`},
   {VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'},
   {VITE_TURNSTILE_SITE_KEY:'test'}
 ])assert.throws(()=>releaseConfig({...env,...extra},'http://127.0.0.1/test-v31/team.html'),/только к изолированному тестовому Supabase/);
});

test('3.1 permits only isolated test backend with separate auth key',()=>{const c=releaseConfig({...env,VITE_SUPABASE_URL:`https://${KNOWN_TEST_PROJECT}.supabase.co`,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'},'https://sdelshchik.ru/test-v31/team.html');assert.equal(c.namespace,`sdelshchik-test-v31:${KNOWN_TEST_PROJECT}`);assert.notEqual(c.authStorageKey,releaseConfig({VITE_SDELSHCHIK_PROFILE:'test-v3',VITE_SUPABASE_URL:`https://${KNOWN_TEST_PROJECT}.supabase.co`,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'},'https://sdelshchik.ru/test-v3/team.html').authStorageKey);});

// The public auth redirect is not inferred from arbitrary document URLs.
test('3.1 signup and recovery callback is the exact allowlisted deployment URL',()=>{
 for(const href of ['https://sdelshchik.ru/test-v31/team.html?open=lead','https://unrelated.invalid/path/team.html','http://127.0.0.1:4173/team.html']){
  const c=releaseConfig(env,href);assert.equal(c.callback,'https://sdelshchik.ru/test-v31/');
 }
 const v3=releaseConfig({VITE_SDELSHCHIK_PROFILE:'test-v3'},'https://sdelshchik.ru/test-v3/team.html');
 assert.equal(v3.callback,'https://sdelshchik.ru/test-v3/');
});
