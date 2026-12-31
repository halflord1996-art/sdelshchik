# CAPTCHA release gate – 31 December 2026

Status: **NO GO** for production 3.1.

The owner reproduced the failed security check on an actual iPhone even during an opportunity for better connectivity. Read-only Cloudflare dashboard observation: five challenges issued in the preceding 24 hours, zero solved, zero Siteverify requests. The exact error code on the owner's device is unknown. This isolates the observed failure to challenge completion before the server verifies a login token; it does not establish the ultimate provider/network cause. Both published paths still respond. Production remains 3.0.

## Candidate alternative (not shipped)

Supabase Auth officially supports both Turnstile and hCaptcha:
https://supabase.com/docs/guides/auth/auth-captcha
hCaptcha Basic is a free offering (check quota and conditions before activation):
https://www.hcaptcha.com/plans
https://docs.hcaptcha.com/configuration

The experimental client adapter in `web/hcaptcha-preflight.js` waits for hCaptcha readiness, translates callbacks, expires tokens at 120 seconds, supports widget reset/removal, and works with the existing one-use gate. It is not imported by the public release, is not a runtime fallback, and does not switch a backend provider. Mocked tests confirm token handling and callback/load failure behavior; these are not real hCaptcha or real login tests.

## Release gate and verification

Two Supabase projects are active (test and production); free quota is two.
https://supabase.com/docs/guides/platform/billing-faq
Do not delete or pause either project to obtain another slot. A provider change is project-wide, so changing the existing test project's Auth settings independently of both published test clients would break their authentication. Do not change production. Never place a private CAPTCHA secret in a frontend or publish demonstration keys. No CAPTCHA bypass or disabled protection.

Next: configure a real free provider account/site key with permission and preserve secrets server-side; exercise a temporary isolated local Auth instance with real credentials and actual Safari/Chrome/Android browser challenges (no test keys for public deployments). If using the existing hosted test project, plan a coordinated switch of all test-only clients, retain the previous provider configuration privately, and preserve the test company data. Verify accepted login, signup/confirmation, reset, anonymous device invite, invalid/missing/expired/reused tokens, cold PWA launch, slow connections, and actual device behavior. Independent acceptance and a successful protected real-device login remain mandatory before promotion. No paid services; no production writes.

## Observed tests

- Focused captcha unit tests: 10/10 PASS, including eight legacy and two new mocked scenarios.
- Complete local Node test suite: 281/281 PASS after restoring dependencies with the pinned lockfile. No real provider/browser acceptance inferred.
- Actual protected hCaptcha login, registration and recovery: BLOCKED (real keys and isolated Auth configuration unavailable).
- Actual iPhone Turnstile: FAIL (owner report).
- Actual device offline cold start: not reconfirmed.
