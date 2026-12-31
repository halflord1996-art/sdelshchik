-- Run ONLY in isolated test Supabase project mfrlvfcizyzdasvlifde.
-- Each section uses fresh random fixture UUIDs and explicitly rolls back.
-- No auth provider/config changes; direct auth fixture rows are NOT a login test.
-- Execute the complete section including BEGIN/ROLLBACK. Errors abort the transaction.
-- Results are returned before rollback; a separate read-only check confirms no
-- fixture profiles named QA-31-* remain. Never run this against production.

begin;
create temporary table qa31_results (test text, actual text) on commit drop;
grant insert,select on qa31_results to authenticated;
do $$
declare lead uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); d uuid:=gen_random_uuid(); otherlead uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); balanceworker uuid:=gen_random_uuid();
crew uuid; foreigncrew uuid; obj uuid; otherobj uuid; r uuid; p uuid; token text; st jsonb; fs jsonb; key uuid:=gen_random_uuid(); qty numeric; actual numeric; n int; ids uuid[]; person uuid; nm text;
begin
insert into auth.users(id,email,email_confirmed_at,is_anonymous) values
(lead,lead||'@example.invalid',now(),false),(otherlead,otherlead||'@example.invalid',now(),false),(a,null,null,true),(b,null,null,true),(c,null,null,true),(d,null,null,true),(outsider,null,null,true),(balanceworker,null,null,true);
insert into public.profiles(id,name) select x,'QA-31-'||left(x::text,8) from unnest(array[lead,a,b,c,d,otherlead,outsider,balanceworker]) x;
perform set_config('request.jwt.claim.sub',lead::text,true); execute 'set local role authenticated';
crew:=public.v3_create_company('QA31-transaction-'||lead); obj:=public.v3_create_object(crew,'QA-объект');
perform public.v3_catalog_upsert(crew,'Дверь','шт',80000,true);
perform public.v3_catalog_upsert(crew,'Пена','шт',10000,true);
perform public.v3_catalog_upsert(crew,'Ручка','шт',15000,true);
perform public.v3_catalog_upsert(crew,'Планка','шт',20000,true);
perform public.v3_catalog_upsert(crew,'Расчёт','шт',100000,true);
foreach person in array array[a,b,c,d,balanceworker] loop
 perform set_config('request.jwt.claim.sub',lead::text,true);
 token:=public.v3_issue_invite(crew,'QA-'||left(person::text,8));perform set_config('request.jwt.claim.sub',person::text,true);
 if public.v3_claim_invite(token)->>'status'<>'joined' then raise exception 'fixture invitation failed'; end if;
end loop;
perform set_config('request.jwt.claim.sub',a::text,true);
r:=public.v3_save_report(crew,obj,'2026-12-31','[{"kind":"Дверь","unit":"шт","quantity":6,"expected_rate_kopecks":80000},{"kind":"Пена","unit":"шт","quantity":6,"expected_rate_kopecks":10000},{"kind":"Ручка","unit":"шт","quantity":6,"expected_rate_kopecks":15000},{"kind":"Планка","unit":"шт","quantity":6,"expected_rate_kopecks":20000}]',array[]::uuid[],'',key);
fs:=public.v3_finance_state(crew);select (x->>'amount_kopecks')::numeric into actual from jsonb_array_elements(fs->'accruals') x where x->>'report_id'=r::text;
if actual is distinct from 750000 then raise exception 'finance=%, expected 750000',actual; end if;
insert into qa31_results values('solo four kinds','7500 RUB');
if public.v3_save_report(crew,obj,'2026-12-31','[{"kind":"Дверь","unit":"шт","quantity":6,"expected_rate_kopecks":80000},{"kind":"Пена","unit":"шт","quantity":6,"expected_rate_kopecks":10000},{"kind":"Ручка","unit":"шт","quantity":6,"expected_rate_kopecks":15000},{"kind":"Планка","unit":"шт","quantity":6,"expected_rate_kopecks":20000}]',array[]::uuid[],'',key)<>r then raise exception 'idempotency failed'; end if;
insert into qa31_results values('same-key retry','same report');
begin
 perform public.v3_save_report(crew,obj,'2026-12-31','[{"kind":"Дверь","unit":"шт","quantity":7,"expected_rate_kopecks":80000}]',array[]::uuid[],'',key);
 raise exception 'changed retry unexpectedly allowed';
exception when sqlstate '22023' then insert into qa31_results values('changed same-key retry','22023 rejected'); end;
for n in 2..4 loop
 perform set_config('request.jwt.claim.sub',a::text,true); ids:=(array[b,c,d])[1:n-1];
 r:=public.v3_save_report(crew,obj,'2026-12-31',jsonb_build_array(jsonb_build_object('kind','Дверь','unit','шт','quantity',3*n,'expected_rate_kopecks',80000)),ids,'',gen_random_uuid());
 foreach person in array ids loop
 perform set_config('request.jwt.claim.sub',person::text,true); perform public.crew_review_report(r,1);
 end loop;
 perform set_config('request.jwt.claim.sub',lead::text,true);fs:=public.v3_finance_state(crew);
 select count(*),sum((x->>'amount_kopecks')::numeric) into qty,actual from jsonb_array_elements(fs->'accruals') x where x->>'report_id'=r::text and x->>'status'='confirmed' and (x->>'amount_kopecks')::numeric=240000;
 if qty<>n or actual<>240000*n then raise exception 'joint % failed % %',n,qty,actual;end if;
 insert into qa31_results values('joint '||n,qty||' x 2400 RUB');
end loop;
perform set_config('request.jwt.claim.sub',a::text,true);
r:=public.v3_save_report(crew,obj,'2026-12-31','[{"kind":"Дверь","unit":"шт","quantity":1,"expected_rate_kopecks":80000}]',array[b,c],'',gen_random_uuid());
perform set_config('request.jwt.claim.sub',lead::text,true); fs:=public.v3_finance_state(crew);
select count(*),sum((x->>'amount_kopecks')::numeric) into qty,actual from jsonb_array_elements(fs->'accruals') x where x->>'report_id'=r::text;
if qty<>3 or actual<>80000 then raise exception 'rounding failed';end if;
insert into qa31_results values('rounding 800/3','800 RUB exact sum');
perform set_config('request.jwt.claim.sub',balanceworker::text,true);
r:=public.v3_save_report(crew,obj,'2026-12-31','[{"kind":"Расчёт","unit":"шт","quantity":105,"expected_rate_kopecks":100000}]',array[]::uuid[],'',gen_random_uuid());
perform set_config('request.jwt.claim.sub',lead::text,true);
p:=public.v3_register_payment(crew,balanceworker,4000000,'2026-12-31','Перевод','',gen_random_uuid());
perform set_config('request.jwt.claim.sub',balanceworker::text,true);
select (x->>'balance_kopecks')::numeric into actual from jsonb_array_elements(public.v3_finance_state(crew)->'members') x where x->>'user_id'=balanceworker::text;
if actual is distinct from 10500000 then raise exception 'pending changed balance %',actual;end if;
insert into qa31_results values('pending payment','105000 RUB');
perform public.v3_resolve_payment(p,true,'');perform public.v3_resolve_payment(p,true,'');
select (x->>'balance_kopecks')::numeric into actual from jsonb_array_elements(public.v3_finance_state(crew)->'members') x where x->>'user_id'=balanceworker::text;
if actual is distinct from 6500000 then raise exception 'confirmed payment failed %',actual;end if;
insert into qa31_results values('confirmed 40000 and duplicate confirmation','65000 RUB');
perform set_config('request.jwt.claim.sub',lead::text,true);
p:=public.v3_register_payment(crew,balanceworker,2000000,'2026-12-31','Перевод','',gen_random_uuid());perform set_config('request.jwt.claim.sub',balanceworker::text,true);perform public.v3_resolve_payment(p,false,'Не получил');
select (x->>'balance_kopecks')::numeric into actual from jsonb_array_elements(public.v3_finance_state(crew)->'members') x where x->>'user_id'=balanceworker::text;
if actual is distinct from 6500000 then raise exception 'disputed changed balance %',actual;end if;
insert into qa31_results values('disputed 20000','65000 RUB');
perform set_config('request.jwt.claim.sub',a::text,true);
begin perform public.v3_catalog_upsert(crew,'Дверь','шт',1,true);raise exception 'master price allowed';exception when insufficient_privilege then insert into qa31_results values('master price','42501 rejected');end;
begin perform public.crew_set_plan(obj,'Дверь',100,'шт');raise exception 'master plan allowed';exception when insufficient_privilege then insert into qa31_results values('master plan','42501 rejected');end;
begin perform public.v3_register_payment(crew,b,100,'2026-12-31','Перевод','',gen_random_uuid());raise exception 'master payment allowed';exception when insufficient_privilege then insert into qa31_results values('master payment','42501 rejected');end;
begin perform public.v3_resolve_payment(p,true,'');raise exception 'foreign payment approval allowed';exception when insufficient_privilege then insert into qa31_results values('other payment confirmation','42501 rejected');end;
begin perform public.crew_update_report(r,1,'[{"kind":"Дверь","unit":"шт","quantity":1}]','','2026-12-31');raise exception 'master foreign report update allowed';exception when insufficient_privilege then insert into qa31_results values('master чужая работа','42501 rejected');end;
begin update public.crew_members set role='lead' where crew_id=crew and user_id=a;raise exception 'role escalation allowed';exception when insufficient_privilege then insert into qa31_results values('role escalation','42501 rejected');end;
fs:=public.v3_finance_state(crew);if jsonb_array_length(fs->'members')<>1 or exists(select 1 from jsonb_array_elements(fs->'accruals') x where x->>'user_id'<>a::text) then raise exception 'other master finances exposed';end if;
insert into qa31_results values('master finance isolation','only own rows');
perform set_config('request.jwt.claim.sub',otherlead::text,true);foreigncrew:=public.v3_create_company('QA31-other-'||otherlead);
begin perform public.v3_finance_state(crew);raise exception 'foreign lead finances allowed';exception when insufficient_privilege then insert into qa31_results values('foreign leader','42501 rejected');end;
perform set_config('request.jwt.claim.sub',a::text,true);
begin perform public.v3_finance_state(foreigncrew);raise exception 'foreign company allowed';exception when insufficient_privilege then insert into qa31_results values('foreign master','42501 rejected');end;
perform set_config('request.jwt.claim.sub',lead::text,true);
begin perform public.crew_update_report(r,1,'[{"kind":"Дверь","unit":"шт","quantity":1}]','','2026-12-31');raise exception 'leader edit allowed';exception when insufficient_privilege then insert into qa31_results values('leader history','42501 rejected');end;
begin delete from sdel_private.v3_payments where id=p;raise exception 'leader delete allowed';exception when insufficient_privilege then insert into qa31_results values('leader delete payment','42501 rejected');end;
execute 'reset role';
end $$;
select * from qa31_results; rollback;

-- Independent financial control set. Flush deferred plan constraints before checking notice.
begin;
create temporary table qa31_results (test text, actual text) on commit drop;
grant insert,select on qa31_results to authenticated;
do $$
declare lead uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); d uuid:=gen_random_uuid(); otherlead uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); balanceworker uuid:=gen_random_uuid();
crew uuid; foreigncrew uuid; obj uuid; otherobj uuid; r uuid; p uuid; token text; st jsonb; fs jsonb; key uuid:=gen_random_uuid(); qty numeric; actual numeric; n int; ids uuid[]; person uuid; nm text;
begin
insert into auth.users(id,email,email_confirmed_at,is_anonymous) values
(lead,lead||'@example.invalid',now(),false),(otherlead,otherlead||'@example.invalid',now(),false),(a,null,null,true),(b,null,null,true),(c,null,null,true),(d,null,null,true),(outsider,null,null,true),(balanceworker,null,null,true);
insert into public.profiles(id,name) select x,'QA-31-'||left(x::text,8) from unnest(array[lead,a,b,c,d,otherlead,outsider,balanceworker]) x;
perform set_config('request.jwt.claim.sub',lead::text,true); execute 'set local role authenticated';
crew:=public.v3_create_company('QA31-transaction-'||lead); obj:=public.v3_create_object(crew,'QA-объект');
perform public.v3_catalog_upsert(crew,'Дверь','шт',80000,true);
perform public.v3_catalog_upsert(crew,'Пена','шт',10000,true);
perform public.v3_catalog_upsert(crew,'Ручка','шт',15000,true);
perform public.v3_catalog_upsert(crew,'Планка','шт',20000,true);
perform public.v3_catalog_upsert(crew,'Расчёт','шт',100000,true);
foreach person in array array[a,b,c,d,balanceworker] loop
 perform set_config('request.jwt.claim.sub',lead::text,true);
 token:=public.v3_issue_invite(crew,'QA-'||left(person::text,8));perform set_config('request.jwt.claim.sub',person::text,true);
 if public.v3_claim_invite(token)->>'status'<>'joined' then raise exception 'fixture invitation failed'; end if;
end loop;

perform set_config('request.jwt.claim.sub',a::text,true);
r:=public.v3_save_report(crew,obj,'2026-12-31','[{"kind":"Дверь","unit":"шт","quantity":1,"expected_rate_kopecks":80000}]',array[]::uuid[],'',gen_random_uuid());
perform set_config('request.jwt.claim.sub',lead::text,true);perform public.v3_catalog_upsert(crew,'Дверь','шт',100000,true);
perform set_config('request.jwt.claim.sub',a::text,true);
p:=public.v3_save_report(crew,obj,'2026-12-31','[{"kind":"Дверь","unit":"шт","quantity":1,"expected_rate_kopecks":100000}]',array[]::uuid[],'',gen_random_uuid());
fs:=public.v3_finance_state(crew);
select (x->>'amount_kopecks')::numeric into actual from jsonb_array_elements(fs->'accruals') x where x->>'report_id'=r::text;
if actual is distinct from 80000 then raise exception 'historical price changed';end if;
select (x->>'amount_kopecks')::numeric into actual from jsonb_array_elements(fs->'accruals') x where x->>'report_id'=p::text;
if actual is distinct from 100000 then raise exception 'new price wrong';end if;
insert into qa31_results values('old/new tariff','800/1000 preserved');
perform set_config('request.jwt.claim.sub',lead::text,true);perform public.v3_catalog_upsert(crew,'Дверь','шт',80000,true);
otherobj:=public.v3_create_object(crew,'QA-plan');
perform public.crew_set_plan(otherobj,'Дверь',100,'шт');
perform set_config('request.jwt.claim.sub',a::text,true);
foreach n in array array[50,40,10,2] loop
 r:=public.v3_save_report(crew,otherobj,'2026-12-31',jsonb_build_array(jsonb_build_object('kind','Дверь','unit','шт','quantity',n,'expected_rate_kopecks',80000)),array[]::uuid[],'',gen_random_uuid());
end loop;
execute 'set constraints all immediate';
perform set_config('request.jwt.claim.sub',lead::text,true);
st:=public.crew_app_state(crew);select sum((i->>'quantity')::numeric) into actual from jsonb_array_elements(st->'reports') x cross join lateral jsonb_array_elements(x->'items') i where x->>'object_id'=otherobj::text;
if actual is distinct from 102 then raise exception 'plan total wrong %',actual;end if;
if not exists(select 1 from jsonb_array_elements(public.v3_notifications(crew)->'notifications') x where x->>'kind'='plan_exceeded' and x->'payload'->>'object_id'=otherobj::text and (x->'payload'->>'excess')::numeric=2) then raise exception 'excess notice missing';end if;
insert into qa31_results values('100 plan exceeds','102, excess 2, notice');
perform public.crew_set_plan(otherobj,'Дверь',120,'шт');
if not exists(select 1 from jsonb_array_elements(public.crew_app_state(crew)->'plans') x where x->>'object_id'=otherobj::text and (x->>'quantity')::numeric=120) then raise exception 'new plan wrong';end if;
insert into qa31_results values('120 plan revised','remaining 18, 85%');
perform set_config('request.jwt.claim.sub',a::text,true);
r:=public.v3_save_report(crew,obj,'2026-12-31','[{"kind":"Доп","unit":"шт","quantity":5,"expected_rate_kopecks":null}]',array[]::uuid[],'',gen_random_uuid());
select sum((x->>'amount_kopecks')::numeric) into actual from jsonb_array_elements(public.v3_finance_state(crew)->'accruals') x where x->>'report_id'=r::text;
if coalesce(actual,0)<>0 then raise exception 'unknown work accrual';end if;
perform set_config('request.jwt.claim.sub',lead::text,true);p:=public.v3_propose_rate(r,'Доп','шт',30000,'',gen_random_uuid());
perform set_config('request.jwt.claim.sub',a::text,true);perform public.v3_resolve_rate(p,true);
select sum((x->>'amount_kopecks')::numeric) into actual from jsonb_array_elements(public.v3_finance_state(crew)->'accruals') x where x->>'report_id'=r::text;
if actual is distinct from 150000 then raise exception 'unknown resolution wrong';end if;
insert into qa31_results values('unknown work price approval','0→1500 RUB');
r:=public.v3_save_report(crew,obj,'2026-12-31','[{"kind":"Дверь","unit":"шт","quantity":19,"expected_rate_kopecks":80000}]',array[]::uuid[],'',gen_random_uuid());
perform set_config('request.jwt.claim.sub',lead::text,true);p:=public.crew_propose_report(r,1,'[{"kind":"Дверь","unit":"шт","quantity":17}]','',gen_random_uuid());
perform set_config('request.jwt.claim.sub',a::text,true);perform public.crew_resolve_proposal(p,true);
select (x->>'amount_kopecks')::numeric into actual from jsonb_array_elements(public.v3_finance_state(crew)->'accruals') x where x->>'report_id'=r::text;
if actual is distinct from 1360000 then raise exception 'corrected report %',actual;end if;
insert into qa31_results values('19→17 at 800 RUB','13600, reduction 1600');
perform set_config('request.jwt.claim.sub',lead::text,true);
ids:=array[public.v3_create_object(crew,'QA-merge1'),public.v3_create_object(crew,'QA-merge2'),public.v3_create_object(crew,'QA-merge3')];
perform set_config('request.jwt.claim.sub',a::text,true);
for n in 1..3 loop
 perform public.v3_save_report(crew,ids[n],'2026-12-31',jsonb_build_array(jsonb_build_object('kind','Дверь','unit','шт','quantity',(array[19,12,8])[n],'expected_rate_kopecks',80000)),array[]::uuid[],'',gen_random_uuid());
end loop;
perform set_config('request.jwt.claim.sub',lead::text,true);perform public.v3_merge_objects(ids[2],ids[1]);perform public.v3_merge_objects(ids[3],ids[1]);
select sum((i->>'quantity')::numeric) into actual from jsonb_array_elements(public.crew_app_state(crew)->'reports') x cross join lateral jsonb_array_elements(x->'items') i where x->>'object_id'=ids[1]::text;
if actual is distinct from 39 then raise exception 'merge failed %',actual;end if;
insert into qa31_results values('merge 19+12+8','39');
perform set_config('request.jwt.claim.sub',balanceworker::text,true);
perform public.v3_save_report(crew,obj,'2026-11-29','[{"kind":"Расчёт","unit":"шт","quantity":20,"expected_rate_kopecks":100000}]',array[]::uuid[],'',gen_random_uuid());
perform public.v3_save_report(crew,obj,'2026-12-31','[{"kind":"Расчёт","unit":"шт","quantity":50,"expected_rate_kopecks":100000}]',array[]::uuid[],'',gen_random_uuid());
perform set_config('request.jwt.claim.sub',lead::text,true);
p:=public.v3_register_payment(crew,balanceworker,1000000,'2026-11-30','Перевод','',gen_random_uuid());r:=public.v3_register_payment(crew,balanceworker,1500000,'2026-12-31','Перевод','',gen_random_uuid());
perform set_config('request.jwt.claim.sub',balanceworker::text,true);perform public.v3_resolve_payment(p,true,'');perform public.v3_resolve_payment(r,true,'');
select (x->>'balance_kopecks')::numeric into actual from jsonb_array_elements(public.v3_finance_state(crew)->'members') x where x->>'user_id'=balanceworker::text;
if actual is distinct from 4500000 then raise exception 'cross-month balance %',actual;end if;
insert into qa31_results values('two months','45000 RUB');
perform set_config('request.jwt.claim.sub',a::text,true);insert into public.personal_finance values(a,'QA-31-private',12345678);
perform set_config('request.jwt.claim.sub',lead::text,true);
if exists(select * from public.personal_finance where owner_id=a) then raise exception 'leader sees personal finance';end if;
insert into qa31_results values('private personal finances','leader sees no rows');
execute 'reset role';
end $$;
select * from qa31_results; rollback;
