import test from 'node:test';
import assert from 'node:assert/strict';
import {releaseConfig,KNOWN_TEST_PROJECT,PRODUCTION_SITE} from '../web/release-config.js';

const endpoint=ref=>'https://'+ref+'.supabase.co';
const prodRef='a'.repeat(20);
const publicExample='sb_publishable_example_for_unit_testing';
const production={
 VITE_SDELSHCHIK_PROFILE:'production',
 VITE_TURNSTILE_SITE_KEY:'0xFixtureOnly1234567890123456',
 VITE_PRODUCTION_SUPABASE_URL:endpoint(prodRef),
 VITE_PRODUCTION_SUPABASE_PUBLISHABLE_KEY:publicExample,
 VITE_SUPABASE_URL:endpoint(KNOWN_TEST_PROJECT),
 VITE_SUPABASE_PUBLISHABLE_KEY:publicExample
};
const href='https://sdelshchik.ru/preview/team.html?open=lead';
const fixtureJwt=(ref,role)=>'unit.'+Buffer.from(JSON.stringify({role,ref})).toString('base64url')+'.test';
test('explicit production profile uses its own endpoint and canonical return path',()=>{
 const config=releaseConfig(production,'http://localhost:5173/mirror/team.html?code=example#test');
 assert.equal(config.url,endpoint(prodRef));
 assert.equal(config.callback,PRODUCTION_SITE);
 assert.equal(new URL('team.html?open=join',config.callback).href,'https://sdelshchik.ru/preview/team.html?open=join');
 assert.match(config.authStorageKey,new RegExp(prodRef));
});
test('production rejects known test project and missing credentials without fallback',()=>{
 assert.throws(()=>releaseConfig({...production,VITE_PRODUCTION_SUPABASE_URL:endpoint(KNOWN_TEST_PROJECT)},href),/тестовому Supabase/);
 assert.throws(()=>releaseConfig({...production,VITE_PRODUCTION_SUPABASE_URL:undefined},href),/отдельного Supabase/);
 assert.throws(()=>releaseConfig({...production,VITE_PRODUCTION_SUPABASE_PUBLISHABLE_KEY:undefined},href),/публичный ключ/);
 assert.throws(()=>releaseConfig({...production,VITE_PRODUCTION_SUPABASE_URL:endpoint(prodRef)+'.invalid'},href),/отдельного Supabase/);
 assert.throws(()=>releaseConfig({...production,VITE_SDELSHCHIK_PROFILE:'prodution'},href),/Неизвестный профиль/);
});
test('only publishable or matching legacy anon keys are accepted in production',()=>{
 for(const key of ['sb_secret_example_only',fixtureJwt(prodRef,'service_role'),fixtureJwt(KNOWN_TEST_PROJECT,'anon')]){
  assert.throws(()=>releaseConfig({...production,VITE_PRODUCTION_SUPABASE_PUBLISHABLE_KEY:key},href),/публичный ключ/);
 }
 assert.equal(releaseConfig({...production,VITE_PRODUCTION_SUPABASE_PUBLISHABLE_KEY:fixtureJwt(prodRef,'anon')},href).production,true);
});
test('current hosted test preserves device sessions and draft names, and never shares the production namespace',()=>{
 const testEnv={VITE_SUPABASE_URL:endpoint(KNOWN_TEST_PROJECT),VITE_SUPABASE_PUBLISHABLE_KEY:publicExample};
 const hosted=releaseConfig(testEnv,'https://example.test/team.html?crew=1');
 assert.equal(hosted.callback,'https://example.test/');
 assert.equal(hosted.authStorageKey,undefined);
 assert.equal(hosted.guestPrefix,'');
 assert.equal(hosted.namespace,'sdelshchik-test-v2');
 const subpath=releaseConfig({...testEnv,VITE_SUPABASE_URL:endpoint(prodRef)},href);
 const prod=releaseConfig(production,href);
 assert.notEqual(subpath.namespace,prod.namespace);
 assert.notEqual(subpath.authStorageKey,prod.authStorageKey);
 assert.notEqual(subpath.guestPrefix,prod.guestPrefix);
});

test('production requires a real-format public challenge key and refuses vendor demo keys',()=>{
 const built=releaseConfig(production,href);
 assert.equal(built.turnstileSiteKey,production.VITE_TURNSTILE_SITE_KEY);
 for (const key of [undefined, '', '1x00000000000000000000AA','2x00000000000000000000AB','token string']) {
  assert.throws(()=>releaseConfig({...production,VITE_TURNSTILE_SITE_KEY:key},href),/ключ Turnstile/);
 }
 assert.equal(releaseConfig({},'http://127.0.0.1:4173/team.html').turnstileSiteKey,null);
});

test('production V3 preserves existing production auth and draft keys, rejects test project, requires CAPTCHA',()=>{
 const env={...production,VITE_PRODUCTION_SUPABASE_URL:endpoint('qewjvqdjuqjwrxiemjie')};
 const v2=releaseConfig(env,href);
 const v3=releaseConfig({...env,VITE_SDELSHCHIK_PROFILE:'production-v3'},href);
 assert(v3.production&&v3.v3);
 assert.equal(v3.callback,PRODUCTION_SITE);
 for(const key of ['namespace','authStorageKey','guestPrefix'])assert.equal(v3[key],v2[key]);
 assert.throws(()=>releaseConfig({...env,VITE_SDELSHCHIK_PROFILE:'production-v3',VITE_PRODUCTION_SUPABASE_URL:endpoint(KNOWN_TEST_PROJECT)},href));
 assert.throws(()=>releaseConfig({...env,VITE_SDELSHCHIK_PROFILE:'production-v3',VITE_TURNSTILE_SITE_KEY:undefined},href),/Turnstile/);
});
