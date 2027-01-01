// Read-only diagnostic of the CURRENT v3/v31 candidate. No network, no data,
// no deployment. Synthetic public-shaped keys only -- never submit real keys.
// A successful diagnostic means the blockers were reproduced, NOT a release GO.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {releaseConfig, KNOWN_PRODUCTION_PROJECT, KNOWN_TEST_PROJECT, PRODUCTION_SITE, TEST_V31_SITE} from '../web/release-config.js';

const endpoint = ref => 'https://' + ref + '.supabase.co';
const publicFixture = 'sb_publishable_canary_fixture_only';
const env = {VITE_PRODUCTION_SUPABASE_URL: endpoint(KNOWN_PRODUCTION_PROJECT),
 VITE_PRODUCTION_SUPABASE_PUBLISHABLE_KEY: publicFixture,
 VITE_TURNSTILE_SITE_KEY: '0xFixtureOnly1234567890123456'};
const v3 = {...env, VITE_SDELSHCHIK_PROFILE:'production-v3'};
const v31 = {...env, VITE_SDELSHCHIK_PROFILE:'production-v31'};
const hc = {...v31, VITE_TURNSTILE_SITE_KEY: undefined,
 VITE_PRODUCTION_HCAPTCHA_SITE_KEY:'a1234567-b123-c123-d123-e123456789ab'};
const staging = {VITE_SDELSHCHIK_PROFILE:'test-v31',
 VITE_SUPABASE_URL:endpoint(KNOWN_TEST_PROJECT),
 VITE_SUPABASE_PUBLISHABLE_KEY:publicFixture,
 VITE_HCAPTCHA_SITE_KEY:'5abcdef1-b123-c123-d123-e123456789ab'};
const canary = new URL('/preview-canary/team.html?open=lead',PRODUCTION_SITE).href;
const regular = new URL('team.html?open=lead',PRODUCTION_SITE).href;
const checks=[];
function check(name, fn) {fn();checks.push(name);}
check('staging rejects production database',()=>assert.throws(()=>releaseConfig({...staging,VITE_SUPABASE_URL:endpoint(KNOWN_PRODUCTION_PROJECT)},TEST_V31_SITE)));
check('staging retains test namespace and callback',()=>{
 const c=releaseConfig(staging,TEST_V31_SITE);
 assert.equal(c.callback,TEST_V31_SITE);
 assert.equal(c.production,false);
 assert.notEqual(c.namespace,releaseConfig(v31,regular).namespace);
});
check('production hCaptcha rejects a copied pilot URL',()=>assert.throws(()=>releaseConfig(hc,canary),/своему адресу/));
check('production hCaptcha accepts only approved recovery exception and canonical callback',()=>{
 const c=releaseConfig(hc,new URL('recovery-v31/team.html?open=records',PRODUCTION_SITE).href);
 assert.equal(c.callback,PRODUCTION_SITE);
 assert.equal(c.captchaProvider,'hcaptcha');
 assert.throws(()=>releaseConfig(hc,new URL('recovery-v31/feedback.html',PRODUCTION_SITE).href));
});
check('Turnstile copy silently keeps production callback: a separate link is not a pilot',()=>{
 const c=releaseConfig(v31,canary);
 assert.equal(c.callback,PRODUCTION_SITE);
 assert.equal(new URL('team.html?open=lead',c.callback).href,regular);
});
check('3.0 and 3.1 share production auth/crew/guest keys',()=>{
 const old=releaseConfig(v3,regular), current=releaseConfig(v31,regular), switched=releaseConfig(hc,regular);
 for(const k of ['namespace','authStorageKey','guestPrefix']) assert.equal(old[k],current[k]);
 assert.equal(old.authStorageKey,switched.authStorageKey);
 assert.equal(old.captchaProvider,'turnstile');
 assert.equal(switched.captchaProvider,'hcaptcha');
});
const build=await readFile(new URL('../pwa-prototype/build.mjs',import.meta.url),'utf8');
const install=await readFile(new URL('../pwa-prototype/install.js',import.meta.url),'utf8');
const storage=await readFile(new URL('../web/personal-vault-core.js',import.meta.url),'utf8');
check('PWA manifest and scope are fixed to the production entry, not a pilot path',()=>{
 assert.match(build,/scope=release==='production-v31'\?'\/preview\/'/);
 assert.match(build,/start_url:scope,scope/);
 assert.match(install,/scope=profile==='production-v31'\?'\/preview\/'/);
 assert.match(install,/\[scope, scope\+'index.html', scope\+'team.html'\]\.includes\(location.pathname\)/);
});
check('personal storage keys use production profile, independent of URL path',()=>{
 assert.match(storage,/PERSONAL_PREFIX = PRODUCTION\?'sdelshchik-preview-v2'/);
 assert.match(storage,/VAULT_PREFIX = PRODUCTION\?'sdelshchik-production-v31'/);
});
console.log(JSON.stringify({diagnostic:'PASS',reproduced:checks.length,checks,
 productionCanary:'BLOCKED',reason:'Separate production link is unsupported and a single shared Supabase Auth provider cannot safely be split by crew; no publication or users enrolled.'},null,2));
