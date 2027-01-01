import test from 'node:test';
import assert from 'node:assert/strict';
import {releaseConfig,KNOWN_TEST_PROJECT,KNOWN_PRODUCTION_PROJECT,TEST_V31_SITE,TEST_V32_SITE} from '../web/release-config.js';
import {appearanceKey} from '../web/theme.js';
// Public site identifier already shipped on test-v31, never the secret.
const env={VITE_SDELSHCHIK_PROFILE:'test-v32',VITE_SUPABASE_URL:'https://'+KNOWN_TEST_PROJECT+'.supabase.co',VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture_not_a_real_key',VITE_HCAPTCHA_SITE_KEY:'030a0380-4150-472c-b6c8-18dc8eb20b82'};
test('protected 3.2 accepts only exact deployed path and callback, including ordinary entry routes',()=>{
 for(const file of ['', 'index.html','team.html?open=lead','team.html?open=join','feedback.html','former.html']){
  const config=releaseConfig(env,TEST_V32_SITE+file);
  assert.equal(config.callback,TEST_V32_SITE);
  assert.equal(config.captchaProvider,'hcaptcha');
  assert.equal(config.production,false);
  assert.equal(config.v3,true);
 }
 for(const url of [TEST_V31_SITE, 'https://sdelshchik.ru/preview/', 'https://sdelshchik.ru/test-v32/extra/team.html','http://localhost:9000/test-v32/','https://sdelshchik.ru.example.org/test-v32/','https://user@sdelshchik.ru/test-v32/'])assert.throws(()=>releaseConfig(env,url));
});
test('protected 3.2 fails closed for missing credentials, disabled or wrong captcha, production project or wrong endpoint',()=>{
 for(const changes of [{VITE_SUPABASE_URL:undefined},{VITE_SUPABASE_PUBLISHABLE_KEY:undefined},{VITE_SUPABASE_PUBLISHABLE_KEY:'sb_secret_fixture'}, {VITE_HCAPTCHA_SITE_KEY:undefined},{VITE_HCAPTCHA_SITE_KEY:'12345678-1234-1234-1234-123456789012'}, {VITE_TURNSTILE_SITE_KEY:'0xFakeFixture1234567'},{VITE_SUPABASE_URL:'https://'+KNOWN_PRODUCTION_PROJECT+'.supabase.co'}, {VITE_SUPABASE_URL:'https://'+KNOWN_TEST_PROJECT+'.supabase.co/anything'}])assert.throws(()=>releaseConfig({...env,...changes},TEST_V32_SITE));
});
test('test-v32 uses a distinct storage namespace from existing team, personal preference and old test site',()=>{
 const a=releaseConfig(env,TEST_V32_SITE),b=releaseConfig({...env,VITE_SDELSHCHIK_PROFILE:'test-v31'},TEST_V31_SITE);
 for(const k of ['namespace','authStorageKey','guestPrefix']){assert.notEqual(a[k],b[k]);assert.match(a[k],/test-v32/);}
 assert.equal(appearanceKey('test-v32','/test-v32/'),'sdelshchik-test-v32-theme');
 assert.equal(appearanceKey('test-v31','/test-v31/'),'sdelshchik-test-v31-theme');
});
