import test from 'node:test';
import assert from 'node:assert/strict';
import {parseAccessToken,fragmentInvite,fragmentRecovery} from '../web/v3-access.js';
import {releaseConfig,KNOWN_PRODUCTION_PROJECT,KNOWN_TEST_PROJECT} from '../web/release-config.js';
const token='ab'.repeat(32);
test('V3 invite accepts exact 256 bit fragment, not query or malformed value',()=>{
 assert.equal(fragmentInvite('#invite='+token),token);assert.equal(fragmentRecovery('#recover='+token),token);assert.equal(parseAccessToken('https://x.test/?open=join#recover='+token,'recover'),token);
 assert.equal(parseAccessToken('https://sdelshchik.ru/test-v3/team.html?open=join#invite='+token,'invite'),token);
 assert.equal(parseAccessToken(token.toUpperCase(),'recover'),token);
 assert.equal(parseAccessToken('https://x.test/?invite='+token,'invite'),null);
 assert.equal(parseAccessToken(token+'xx','invite'),null);
 assert.equal(fragmentInvite('#invite='+token.slice(0,-1)),null);
});
test('V3 cannot use production project or 2.0 storage namespace',()=>{
 const env={VITE_SDELSHCHIK_PROFILE:'test-v3',VITE_SUPABASE_URL:'https://'+KNOWN_TEST_PROJECT+'.supabase.co',VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'};
 const v3=releaseConfig(env,'https://sdelshchik.ru/test-v3/team.html');
 assert(v3.v3);assert.match(v3.authStorageKey,/test-v3/);
 assert.notEqual(v3.authStorageKey,releaseConfig({...env,VITE_SDELSHCHIK_PROFILE:'test'},'https://sdelshchik.ru/test-v2/team.html').authStorageKey);
 assert.throws(()=>releaseConfig({...env,VITE_SUPABASE_URL:'https://'+KNOWN_PRODUCTION_PROJECT+'.supabase.co'},'https://sdelshchik.ru/test-v3/'),/рабочей базе/);
});
