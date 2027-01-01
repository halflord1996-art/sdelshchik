// Offline source-only isolation verification. The keys are deliberately
// synthetic-format values, not actual credentials, and no fetch is invoked.
import assert from 'node:assert/strict';
import cfg from './web/vite.config.js';
import {releaseConfig,KNOWN_TEST_PROJECT,TEST_V31_SITE} from './web/release-config.js';
const synthetic={VITE_SDELSHCHIK_PROFILE:'test-v31',
 VITE_SUPABASE_URL:'https://'+KNOWN_TEST_PROJECT+'.supabase.co',
 VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_synthetic_guard_test_only',
 VITE_HCAPTCHA_SITE_KEY:'5aaa695e-faba-4313-8ca7-003bb7b3a0c0'};
const c=releaseConfig(synthetic,TEST_V31_SITE+'team.html');
assert.equal(c.callback,TEST_V31_SITE);assert.equal(c.captchaProvider,'hcaptcha');
for(const target of ['http://127.0.0.1:4173/test-v31/team.html','https://sdelshchik.ru/test-v32/team.html','https://private-qa.example/test-v31/team.html'])
 assert.throws(()=>releaseConfig(synthetic,target),/не по своему адресу/);
Object.assign(process.env,synthetic,{VITE_SDEL_CANDIDATE_VERSION:'3.2'});
assert.throws(()=>cfg({mode:'production'}),/только без подключений к Supabase/);
console.log('PASS 5 local-only preflight checks: canonical existing staging accepted with synthetic-format data; local/new path/private host rejected; 3.2 candidate refuses hosted backend. No network request, no credentials, no CAPTCHA execution.');
