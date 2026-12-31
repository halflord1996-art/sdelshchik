-- ISOLATED TEST SUPABASE ONLY mfrlvfcizyzdasvlifde. NEVER USE PRODUCTION.
-- Entire test transaction; no private auth values; restores synthetic fixture-only snapshot into temporary tables, not a managed backup or login test.
BEGIN;
CREATE TEMP TABLE qa_restore_result(metric text, result text) ON COMMIT DROP;
CREATE TEMP TABLE qa_restore_snapshot(tbl text primary key, rows jsonb) ON COMMIT DROP;
CREATE TEMP TABLE qa_auth (id uuid primary key,email text,is_anonymous boolean) ON COMMIT DROP;
CREATE TEMP TABLE qa_profiles (LIKE public.profiles INCLUDING ALL) ON COMMIT DROP;
CREATE TEMP TABLE qa_crews (LIKE public.crews INCLUDING ALL) ON COMMIT DROP;
CREATE TEMP TABLE qa_members (LIKE public.crew_members INCLUDING ALL) ON COMMIT DROP;
CREATE TEMP TABLE qa_objects (LIKE public.work_objects INCLUDING ALL) ON COMMIT DROP;
CREATE TEMP TABLE qa_companies (LIKE sdel_private.v3_companies INCLUDING ALL) ON COMMIT DROP;
CREATE TEMP TABLE qa_catalog (LIKE sdel_private.v3_catalog INCLUDING ALL) ON COMMIT DROP;
CREATE TEMP TABLE qa_plans (LIKE sdel_private.crew_plans INCLUDING ALL) ON COMMIT DROP;
CREATE TEMP TABLE qa_reports (LIKE sdel_private.crew_reports INCLUDING ALL) ON COMMIT DROP;
CREATE TEMP TABLE qa_company_reports (LIKE sdel_private.v3_company_reports INCLUDING ALL) ON COMMIT DROP;
CREATE TEMP TABLE qa_rates (LIKE sdel_private.v3_report_rates INCLUDING ALL) ON COMMIT DROP;
CREATE TEMP TABLE qa_payees (LIKE sdel_private.v3_report_payees INCLUDING ALL) ON COMMIT DROP;
CREATE TEMP TABLE qa_payments (LIKE sdel_private.v3_payments INCLUDING ALL) ON COMMIT DROP;
ALTER TABLE qa_profiles ADD FOREIGN KEY(id) REFERENCES qa_auth;
ALTER TABLE qa_members ADD FOREIGN KEY(user_id) REFERENCES qa_auth, ADD FOREIGN KEY(crew_id) REFERENCES qa_crews;
ALTER TABLE qa_objects ADD FOREIGN KEY(crew_id) REFERENCES qa_crews;
ALTER TABLE qa_companies ADD FOREIGN KEY(crew_id) REFERENCES qa_crews, ADD FOREIGN KEY(enabled_by) REFERENCES qa_auth;
ALTER TABLE qa_catalog ADD FOREIGN KEY(crew_id) REFERENCES qa_crews;
ALTER TABLE qa_plans ADD FOREIGN KEY(object_id) REFERENCES qa_objects;
ALTER TABLE qa_reports ADD FOREIGN KEY(crew_id) REFERENCES qa_crews, ADD FOREIGN KEY(owner_id) REFERENCES qa_auth, ADD FOREIGN KEY(object_id) REFERENCES qa_objects;
ALTER TABLE qa_company_reports ADD FOREIGN KEY(report_id) REFERENCES qa_reports;
ALTER TABLE qa_rates ADD FOREIGN KEY(report_id) REFERENCES qa_reports, ADD FOREIGN KEY(actor_id) REFERENCES qa_auth;
ALTER TABLE qa_payees ADD FOREIGN KEY(report_id) REFERENCES qa_reports, ADD FOREIGN KEY(user_id) REFERENCES qa_auth, ADD FOREIGN KEY(original_user_id) REFERENCES qa_auth;
ALTER TABLE qa_payments ADD FOREIGN KEY(crew_id) REFERENCES qa_crews, ADD FOREIGN KEY(user_id) REFERENCES qa_auth, ADD FOREIGN KEY(original_user_id) REFERENCES qa_auth, ADD FOREIGN KEY(issuer_id) REFERENCES qa_auth;
DO $$
DECLARE lead uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); crew uuid; obj uuid; rp uuid; pp uuid; tok text; pers uuid; rs jsonb; actual bigint; snap record; cnt integer;
BEGIN
INSERT INTO auth.users(id,email,email_confirmed_at,is_anonymous) VALUES(lead,lead||'@example.invalid',now(),false),(a,null,null,true),(b,null,null,true);
INSERT INTO public.profiles(id,name) SELECT x,'QA-BACKUP-'||left(x::text,8) FROM unnest(array[lead,a,b]) x;
perform set_config('request.jwt.claim.sub',lead::text,true); execute 'set local role authenticated';
crew:=public.v3_create_company('QA-BACKUP-'||lead); obj:=public.v3_create_object(crew,'QA-restore');
perform public.v3_catalog_upsert(crew,'Дверь','шт',80000,true);
perform public.crew_set_plan(obj,'Дверь',15,'шт');
foreach pers in array array[a,b] loop
  perform set_config('request.jwt.claim.sub',lead::text,true);
  tok:=public.v3_issue_invite(crew,'QA-'||left(pers::text,8));
  perform set_config('request.jwt.claim.sub',pers::text,true);
  if public.v3_claim_invite(tok)->>'status'<>'joined' then raise exception 'fixture invite failed'; end if;
end loop;
perform set_config('request.jwt.claim.sub',a::text,true);
rp:=public.v3_save_report(crew,obj,'2026-12-31','[{"kind":"Дверь","unit":"шт","quantity":6,"expected_rate_kopecks":80000}]',array[b],'restore-check',gen_random_uuid());
perform set_config('request.jwt.claim.sub',b::text,true); perform public.crew_review_report(rp,1);
perform set_config('request.jwt.claim.sub',lead::text,true);
pp:=public.v3_register_payment(crew,a,100000,'2026-12-31','Перевод','restore-check',gen_random_uuid());
perform set_config('request.jwt.claim.sub',a::text,true); perform public.v3_resolve_payment(pp,true,'');
rs:=public.v3_finance_state(crew);
select (x->>'balance_kopecks')::bigint into actual from jsonb_array_elements(rs->'members') x where x->>'user_id'=a::text;
if actual is distinct from 140000 then raise exception 'unexpected fixture balance %',actual; end if;
execute 'reset role';
insert into qa_restore_snapshot values
('qa_auth',(select jsonb_agg(to_jsonb(t)) from (select id,email,is_anonymous from auth.users where id=ANY(array[lead,a,b])) t)),
('qa_profiles',(select jsonb_agg(to_jsonb(t)) from public.profiles t where id=ANY(array[lead,a,b]))),
('qa_crews',(select jsonb_agg(to_jsonb(t)) from public.crews t where id=crew)),
('qa_members',(select jsonb_agg(to_jsonb(t)) from public.crew_members t where crew_id=crew)),
('qa_objects',(select jsonb_agg(to_jsonb(t)) from public.work_objects t where crew_id=crew)),
('qa_companies',(select jsonb_agg(to_jsonb(t)) from sdel_private.v3_companies t where crew_id=crew)),
('qa_catalog',(select jsonb_agg(to_jsonb(t)) from sdel_private.v3_catalog t where crew_id=crew)),
('qa_plans',(select jsonb_agg(to_jsonb(t)) from sdel_private.crew_plans t where object_id=obj)),
('qa_reports',(select jsonb_agg(to_jsonb(t)) from sdel_private.crew_reports t where id=rp)),
('qa_company_reports',(select jsonb_agg(to_jsonb(t)) from sdel_private.v3_company_reports t where report_id=rp)),
('qa_rates',(select jsonb_agg(to_jsonb(t)) from sdel_private.v3_report_rates t where report_id=rp)),
('qa_payees',(select jsonb_agg(to_jsonb(t)) from sdel_private.v3_report_payees t where report_id=rp)),
('qa_payments',(select jsonb_agg(to_jsonb(t)) from sdel_private.v3_payments t where id=pp));
FOREACH pers IN ARRAY array[lead,a,b] LOOP
  IF NOT EXISTS(select 1 from qa_restore_snapshot where tbl='qa_auth' and rows @> jsonb_build_array(jsonb_build_object('id',pers))) THEN raise exception 'account identity omitted'; END IF;
END LOOP;
FOR snap IN SELECT s.* FROM qa_restore_snapshot s JOIN unnest(array['qa_auth','qa_profiles','qa_crews','qa_members','qa_objects','qa_companies','qa_catalog','qa_plans','qa_reports','qa_company_reports','qa_rates','qa_payees','qa_payments']) WITH ORDINALITY o(tbl,n) USING(tbl) ORDER BY o.n LOOP
  IF snap.rows IS NULL THEN raise exception 'empty fixture snapshot: %',snap.tbl; END IF;
  execute format('insert into %I select * from jsonb_populate_recordset(null::%I,$1)',snap.tbl,snap.tbl) USING snap.rows;
  execute format('select count(*) from %I',snap.tbl) INTO cnt;
  IF cnt<>jsonb_array_length(snap.rows) THEN raise exception 'row count mismatch: %',snap.tbl; END IF;
  execute format('select count(*) from ((select to_jsonb(x) from %I x except all select value from jsonb_array_elements($1)) union all (select value from jsonb_array_elements($1) except all select to_jsonb(x) from %I x)) diffs',snap.tbl,snap.tbl) INTO cnt USING snap.rows;
  if cnt<>0 then raise exception 'round-trip row mismatch: %',snap.tbl; end if;
  insert into qa_restore_result values(snap.tbl,jsonb_array_length(snap.rows)||' rows; exact JSON round-trip and local constraints');
END LOOP;
select coalesce(sum(amount_kopecks),0) into actual from qa_payees where user_id=a;
if actual<>240000 then raise exception 'restored earnings wrong'; end if;
select actual-coalesce(sum(amount_kopecks),0) into actual from qa_payments where user_id=a and status='confirmed';
if actual<>140000 then raise exception 'restored balance wrong: %',actual; end if;
insert into qa_restore_result values('financial invariant','6 doors; 2,400 RUB share; 1,000 confirmed payment; 1,400 RUB balance');
insert into qa_restore_result values('scope','test-only transaction, UUIDs and source records synthetic, auth metadata only');
END $$;
SELECT * FROM qa_restore_result;
ROLLBACK;
