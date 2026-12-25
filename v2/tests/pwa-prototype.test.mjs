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
test('3.1 prototype refuses any configured backend or Turnstile key',()=>{
 for(const extra of [
   {VITE_SUPABASE_URL:`https://${KNOWN_TEST_PROJECT}.supabase.co`},
   {VITE_SUPABASE_URL:`https://${KNOWN_PRODUCTION_PROJECT}.supabase.co`},
   {VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'},
   {VITE_TURNSTILE_SITE_KEY:'test'}
 ])assert.throws(()=>releaseConfig({...env,...extra},'http://127.0.0.1/test-v31/team.html'),/не подключается к серверу/);
});
