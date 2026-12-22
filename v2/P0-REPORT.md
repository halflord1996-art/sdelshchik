# Сдельщик 2.0 — проверка входа 22 декабря 2026

Source = local 2d57dee53e6a98800ff3bfc806a13eeebe30038f (route fix + Auth HTTP timeout). Main prior to publication: 19fc99a3a22583d4ffaca428e0d5faba001e6f4a. Current prepared release commit: a380177e6942abade50ec3d413b4cf40feeab7ee. Backup branch backup-preview-before-auth-p0-2026-12-22 verified at original main.

## Findings
- Production edge logs, aggregate only 16:22:50–18:12 UTC: password token POST 200 once, 400 once; no profile/membership/create_crew. Not attributable to any one person. Earlier successful token POST without visible continuation does not prove password incorrect, exact browser root cause, or network block.
- Tested source preserves leader role across PKCE return from email, uses emitted/returned session, and aborts stalled Auth HTTP (15 sec) including response body, resets one-time anti-bot token, reports explicit connection error. No server permission changes.
- No real production account credentials used; no production records/settings touched.

## Isolated real test (not production)
- Separate test Supabase project, synthetic Gmail QA aliases delivered to an existing authorized controlled inbox. Exactly two confirmation emails. First verified server-side (HTTP 303, DB confirmed=1) but browser harness failed following cross-origin intercepted redirect. Second actual signup 200, real confirmation email, verify 303, exact redirect preserved in same browser PKCE storage and navigated; token 200, profile and membership 200, leader crew form opened. No new user mail beyond synthetic tests.
- Desktop leader created/opened crew, second fresh browser password login reopened crew; leader created object. Two anonymous synthetic mobile masters joined by one-time code on separate profiles. Second master saved 5 units; backend report RPC returned 200, success notice displayed, read-only DB independently confirmed exactly one report and total quantity 5. Mobile master reload displayed "Сегодня 5 шт. · Всего 5 шт." and ARIA snapshot. Initial harness used an ambiguous navigation locator and later expected wrong summary punctuation; these were harness flaws, not app defects; observed actual output not relabeled as full script pass.
- Fresh mobile leader password login opened same crew, object and report: exact report readback and mobile viewport width passed.
- 64/64 Node tests; production Vite build; production exact artifact with mocked Auth/Turnstile login: 1280x800 and 390x844 PASS. Two production analytics-entry tests PASS.
- Real password recovery initially 429, Supabase auth log code over_email_send_rate_limit after two confirmation mails, built-in provider 2/hour. Mocked recovery: request -> PKCE callback -> new password UI -> update user request -> successful message and leader cabinet PASS. Actual email recovery pending.

## Narrow release guard
Verified candidate tree exactly three blobs changed vs main, SHA matched local bytes: preview/index.html (only auth callback), preview/team.html (only new hashed JS reference), preview/assets/team-yNP4y--C.js (new compiled source). CSS and old assets kept, root/CNAME unchanged. Same public production endpoint, publishable key and Turnstile site key, same production local/auth namespace and analytics. No production ref update yet, pending actual recovery.
