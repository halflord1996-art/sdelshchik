begin;
-- V3 company compensation is deliberately separate from all historical/private personal prices.
-- Only an explicit leader choice enables the company accounting contract. This
-- protects V3 from old clients injecting physical reports without agreed pay,
-- while the 2.0 pilot still uses its private legacy account model.
create table sdel_private.v3_companies (
 crew_id uuid primary key references public.crews,
 enabled_by uuid not null references auth.users,
 enabled_at timestamptz not null default now()
);
alter table sdel_private.v3_companies enable row level security;
revoke all on sdel_private.v3_companies from public,anon,authenticated;

create function public.v3_enable_company(p_crew uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not sdel_private.has_crew(p_crew,true) then raise insufficient_privilege; end if;
 perform sdel_private.v3_assert_active_member(p_crew,auth.uid());
 -- Serialize with the legacy write entry points' SHARE lock. Existing
 -- pre-upgrade work is untouched and never assumed to have company rates.
 perform 1 from public.crews where id=p_crew for update;
 if not found then raise insufficient_privilege; end if;
 insert into sdel_private.v3_companies(crew_id,enabled_by) values(p_crew,auth.uid()) on conflict(crew_id) do nothing;
end; $$;
create function public.v3_create_company(p_name text) returns uuid
language plpgsql security definer set search_path='' as $$
declare cid uuid;
begin
 cid:=public.create_crew(p_name);
 perform public.v3_enable_company(cid);
 return cid;
end; $$;
alter function public.v3_company_state(uuid) set schema sdel_private;
alter function sdel_private.v3_company_state(uuid) rename to v3_company_state_base;
create function public.v3_company_state(p_crew uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not sdel_private.has_crew(p_crew,false) then raise insufficient_privilege; end if;
 return sdel_private.v3_company_state_base(p_crew)||jsonb_build_object(
  'enabled',exists(select 1 from sdel_private.v3_companies where crew_id=p_crew));
end; $$;
alter function public.crew_save_report(uuid,uuid,date,jsonb,uuid[],text,uuid) set schema sdel_private;
alter function sdel_private.crew_save_report(uuid,uuid,date,jsonb,uuid[],text,uuid) rename to crew_save_report_v2;
create function public.crew_save_report(p_crew uuid,p_object uuid,p_day date,p_items jsonb,p_participants uuid[],p_note text,p_key uuid) returns uuid
language plpgsql security definer set search_path='' as $$
begin
 if not sdel_private.has_crew(p_crew,false) then raise insufficient_privilege; end if;
 perform sdel_private.v3_assert_active_member(p_crew,auth.uid());
 perform 1 from public.crews where id=p_crew for share;
 if exists(select 1 from sdel_private.v3_companies where crew_id=p_crew) then
  raise insufficient_privilege using message='Use the company V3 report entry point'; end if;
 return sdel_private.crew_save_report_v2(p_crew,p_object,p_day,p_items,p_participants,p_note,p_key);
end; $$;
alter function public.add_work_entry(uuid,text,int,text,date) set schema sdel_private;
alter function sdel_private.add_work_entry(uuid,text,int,text,date) rename to add_work_entry_v2;
create function public.add_work_entry(p_object uuid,p_kind text,p_quantity int,p_note text,p_day date) returns uuid
language plpgsql security definer set search_path='' as $$
declare cid uuid;
begin
 if auth.uid() is null or not sdel_private.can_write_object(p_object) then raise insufficient_privilege; end if;
 if p_object is not null then
  select crew_id into cid from public.work_objects where id=p_object;
  if not found then raise insufficient_privilege; end if;
  perform sdel_private.v3_assert_active_member(cid,auth.uid());
  perform 1 from public.crews where id=cid for share;
  if exists(select 1 from sdel_private.v3_companies where crew_id=cid) then
   raise insufficient_privilege using message='Use the company V3 report entry point'; end if;
 end if;
 return sdel_private.add_work_entry_v2(p_object,p_kind,p_quantity,p_note,p_day);
end; $$;
revoke execute on function sdel_private.crew_save_report_v2(uuid,uuid,date,jsonb,uuid[],text,uuid),
 sdel_private.add_work_entry_v2(uuid,text,int,text,date),sdel_private.v3_company_state_base(uuid)
 from public,anon,authenticated;
revoke execute on function public.v3_enable_company(uuid),public.v3_create_company(text),public.v3_company_state(uuid),
 public.crew_save_report(uuid,uuid,date,jsonb,uuid[],text,uuid),public.add_work_entry(uuid,text,int,text,date)
 from public,anon,authenticated;
grant execute on function public.v3_enable_company(uuid),public.v3_create_company(text),public.v3_company_state(uuid),
 public.crew_save_report(uuid,uuid,date,jsonb,uuid[],text,uuid),public.add_work_entry(uuid,text,int,text,date)
 to authenticated;

create table sdel_private.v3_company_reports (
 report_id uuid primary key references sdel_private.crew_reports,
 created_at timestamptz not null default now()
);
create table sdel_private.v3_report_rates (
 report_id uuid not null references sdel_private.v3_company_reports,
 kind text not null, unit text not null,
 rate_kopecks bigint check(rate_kopecks between 0 and 1000000000),
 actor_id uuid not null references auth.users,
 locked_at timestamptz not null default now(),
 primary key(report_id,kind,unit)
);
create table sdel_private.v3_report_payees (
 report_id uuid not null references sdel_private.v3_company_reports,
 user_id uuid not null references auth.users,
 original_user_id uuid not null references auth.users,
 slot smallint not null check(slot between 0 and 3),
 amount_kopecks bigint not null default 0 check(amount_kopecks>=0),
 primary key(report_id,user_id), unique(report_id,slot)
);
create index v3_payee_user_idx on sdel_private.v3_report_payees(user_id,report_id);
create table sdel_private.v3_accrual_history (
 id bigint generated always as identity primary key,
 report_id uuid not null references sdel_private.v3_company_reports,
 user_id uuid not null references auth.users,
 original_user_id uuid not null references auth.users,
 actor_id uuid references auth.users,
 version int not null, status text not null check(status in ('pending','confirmed')),
 amount_kopecks bigint not null check(amount_kopecks>=0),
 items jsonb not null, work_date date not null,
 created_at timestamptz not null default now()
);
create index v3_accrual_history_idx on sdel_private.v3_accrual_history(report_id,user_id,id);
create table sdel_private.v3_payments (
 id uuid primary key default gen_random_uuid(),
 crew_id uuid not null references public.crews,
 user_id uuid not null references auth.users,
 original_user_id uuid not null references auth.users,
 issuer_id uuid not null references auth.users,
 client_key uuid not null,
 amount_kopecks bigint not null check(amount_kopecks between 1 and 1000000000000),
 paid_on date not null, method text not null check(char_length(method) between 1 and 80),
 note text not null check(char_length(note)<=280),
 status text not null default 'pending' check(status in ('pending','confirmed','disputed')),
 resolution_note text,
 created_at timestamptz not null default now(), resolved_at timestamptz,
 unique(crew_id,issuer_id,client_key)
);
create index v3_payment_crew_user_idx on sdel_private.v3_payments(crew_id,user_id,paid_on desc);
create table sdel_private.v3_payment_history (
 id bigint generated always as identity primary key,
 payment_id uuid not null references sdel_private.v3_payments,
 status text not null check(status in ('pending','confirmed','disputed')),
 actor_id uuid not null references auth.users,
 note text not null, created_at timestamptz not null default now()
);
create index v3_payment_history_idx on sdel_private.v3_payment_history(payment_id,id);
create table sdel_private.v3_rate_proposals (
 id uuid primary key default gen_random_uuid(),
 report_id uuid not null references sdel_private.v3_company_reports,
 kind text not null, unit text not null,
 proposer_id uuid not null references auth.users,
 base_version int not null,
 rate_kopecks bigint not null check(rate_kopecks between 0 and 1000000000),
 note text not null check(char_length(note)<=280),
 client_key uuid not null,
 status text not null default 'pending' check(status in ('pending','accepted','rejected','superseded')),
 created_at timestamptz not null default now(), resolved_at timestamptz,
 unique(report_id,proposer_id,client_key),
 foreign key(report_id,kind,unit) references sdel_private.v3_report_rates(report_id,kind,unit)
);
create unique index v3_rate_one_pending_idx on sdel_private.v3_rate_proposals(report_id,kind,unit) where status='pending';
create table sdel_private.v3_notices (
 id uuid primary key default gen_random_uuid(),
 crew_id uuid not null references public.crews,
 recipient_id uuid not null references auth.users,
 actor_id uuid references auth.users,
 kind text not null, payload jsonb not null,
 created_at timestamptz not null default now(), read_at timestamptz
);
create index v3_notice_inbox_idx on sdel_private.v3_notices(recipient_id,crew_id,created_at desc);
create table sdel_private.v3_plan_observations (
 object_id uuid not null references public.work_objects,
 kind text not null, unit text not null,
 actual numeric not null, planned numeric not null,
 primary key(object_id,kind,unit)
);
alter table sdel_private.v3_company_reports enable row level security;
alter table sdel_private.v3_report_rates enable row level security;
alter table sdel_private.v3_report_payees enable row level security;
alter table sdel_private.v3_accrual_history enable row level security;
alter table sdel_private.v3_payments enable row level security;
alter table sdel_private.v3_payment_history enable row level security;
alter table sdel_private.v3_rate_proposals enable row level security;
alter table sdel_private.v3_notices enable row level security;
alter table sdel_private.v3_plan_observations enable row level security;
revoke all on sdel_private.v3_company_reports,sdel_private.v3_report_rates,sdel_private.v3_report_payees,
 sdel_private.v3_accrual_history,sdel_private.v3_payments,sdel_private.v3_payment_history,
 sdel_private.v3_rate_proposals,sdel_private.v3_notices,sdel_private.v3_plan_observations
 from public,anon,authenticated;

create function sdel_private.v3_notify(p_crew uuid,p_user uuid,p_kind text,p_payload jsonb) returns void
language sql set search_path='' as $$
 insert into sdel_private.v3_notices(crew_id,recipient_id,actor_id,kind,payload)
 select p_crew,p_user,auth.uid(),p_kind,p_payload
 where exists(select 1 from public.crew_members m where m.crew_id=p_crew and m.user_id=p_user and m.active)
$$;
create function sdel_private.v3_notify_leads(p_crew uuid,p_kind text,p_payload jsonb) returns void
language sql set search_path='' as $$
 insert into sdel_private.v3_notices(crew_id,recipient_id,actor_id,kind,payload)
 select p_crew,m.user_id,auth.uid(),p_kind,p_payload from public.crew_members m
 where m.crew_id=p_crew and m.role='lead' and m.active
$$;

-- Never use crew_reports.items.rate_kopecks in company calculations.
create function sdel_private.v3_company_items(p_report uuid) returns jsonb
language sql stable set search_path='' as $$
 select coalesce(jsonb_agg((i.item-'rate_kopecks')||jsonb_build_object('rate_kopecks',s.rate_kopecks)
 order by i.ord),'[]'::jsonb)
 from sdel_private.crew_reports r
 cross join lateral jsonb_array_elements(r.items) with ordinality i(item,ord)
 left join sdel_private.v3_report_rates s on s.report_id=r.id and s.kind=i.item->>'kind' and s.unit=i.item->>'unit'
 where r.id=p_report
$$;
create function sdel_private.v3_recalculate(p_report uuid) returns void
language plpgsql set search_path='' as $$
declare r sdel_private.crew_reports%rowtype; n bigint; total bigint; j jsonb;
begin
 if not exists(select 1 from sdel_private.v3_company_reports where report_id=p_report) then return; end if;
 select * into r from sdel_private.crew_reports where id=p_report;
 if not found then return; end if;
 -- New lines introduced by a later correction must be agreed explicitly. Removed/re-added
 -- lines keep the original rate; catalog changes never rewrite a prior agreement.
 insert into sdel_private.v3_report_rates(report_id,kind,unit,rate_kopecks,actor_id)
 select r.id,x->>'kind',x->>'unit',null,coalesce(auth.uid(),r.owner_id)
 from jsonb_array_elements(r.items) x on conflict(report_id,kind,unit) do nothing;
 j:=sdel_private.v3_company_items(p_report);
 select coalesce(sum(round((x->>'quantity')::numeric*(x->>'rate_kopecks')::numeric)),0)::bigint into total
 from jsonb_array_elements(j) x;
 select count(*) into n from sdel_private.v3_report_payees where report_id=p_report;
 if n not between 1 and 4 then raise invalid_parameter_value using message='Invalid company report participant count'; end if;
 update sdel_private.v3_report_payees set amount_kopecks=total/n+case when slot<total%n then 1 else 0 end
 where report_id=p_report;
end; $$;
create function sdel_private.v3_record_accruals(p_report uuid,p_only uuid) returns void
language sql set search_path='' as $$
 insert into sdel_private.v3_accrual_history(report_id,user_id,original_user_id,actor_id,version,status,amount_kopecks,items,work_date)
 select r.id,p.user_id,p.original_user_id,auth.uid(),r.version,s.status,p.amount_kopecks,sdel_private.v3_company_items(r.id),r.work_date
 from sdel_private.crew_reports r
 join sdel_private.v3_report_payees p on p.report_id=r.id
 join sdel_private.crew_report_people s on s.report_id=r.id and s.user_id=p.user_id
 where r.id=p_report and (p_only is null or p.user_id=p_only)
$$;
create function sdel_private.v3_snapshot_trigger() returns trigger
language plpgsql set search_path='' as $$
begin
 if not exists(select 1 from sdel_private.v3_company_reports where report_id=new.report_id) then return new; end if;
 perform sdel_private.v3_recalculate(new.report_id);
 perform sdel_private.v3_record_accruals(new.report_id,null);
 update sdel_private.v3_rate_proposals set status='superseded',resolved_at=now()
 where report_id=new.report_id and status='pending' and base_version<>new.version;
 return new;
end; $$;
create trigger v3_snapshot_after_insert after insert on sdel_private.crew_report_history
 for each row execute function sdel_private.v3_snapshot_trigger();
create function sdel_private.v3_confirm_trigger() returns trigger
language plpgsql set search_path='' as $$
begin
 -- Material report edits reset statuses before writing the new version snapshot.
 -- That final snapshot records the new entire allocation once. A standalone
 -- confirmation in the same version records only the changed person's status.
 if new.user_id=old.user_id and new.status<>old.status and exists(
 select 1 from sdel_private.v3_company_reports v join sdel_private.crew_reports r on r.id=v.report_id
 join sdel_private.crew_report_history h on h.report_id=r.id and h.version=r.version where v.report_id=new.report_id) then
 perform sdel_private.v3_record_accruals(new.report_id,new.user_id);
 end if;
 return new;
end; $$;
create trigger v3_person_confirm_after_update after update of status on sdel_private.crew_report_people
 for each row execute function sdel_private.v3_confirm_trigger();

create function public.v3_save_report(p_crew uuid,p_object uuid,p_day date,p_items jsonb,p_participants uuid[],p_note text,p_key uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); rid uuid; people uuid[]; actual_items jsonb;
begin
 if not sdel_private.has_crew(p_crew,false) then raise insufficient_privilege; end if;
 perform sdel_private.v3_assert_active_member(p_crew,actor);
 perform 1 from public.crews where id=p_crew for share;
 if not exists(select 1 from sdel_private.v3_companies where crew_id=p_crew) then
  raise insufficient_privilege using message='Leader must enable company V3 accounting'; end if;
 select id into rid from sdel_private.crew_reports where crew_id=p_crew and owner_id=actor and client_key=p_key;
 if found then
  if not exists(select 1 from sdel_private.v3_company_reports where report_id=rid) then raise invalid_parameter_value using message='Client key belongs to a legacy report'; end if;
  return rid;
 end if;
 if p_key is null or p_day is null or not isfinite(p_day) or char_length(coalesce(p_note,''))>280
 or cardinality(coalesce(p_participants,'{}'::uuid[]))>4 then raise invalid_parameter_value; end if;
 if not exists(select 1 from public.work_objects where id=p_object and crew_id=p_crew and archived_at is null for share)
 then raise insufficient_privilege; end if;
 select array_agg(distinct member order by member) into people
 from unnest(array_append(coalesce(p_participants,'{}'::uuid[]),actor)) member;
 if cardinality(people) not between 1 and 4 or array_position(people,null) is not null then raise invalid_parameter_value; end if;
 if exists(select 1 from unnest(people) member where not exists(
 select 1 from public.crew_members m where m.crew_id=p_crew and m.user_id=member and m.active)) then raise insufficient_privilege; end if;
 actual_items:=sdel_private.crew_clean_items(p_items,false); -- unauthoritative client rates discarded
 insert into sdel_private.crew_reports(crew_id,object_id,owner_id,work_date,note,items,client_key)
 values(p_crew,p_object,actor,p_day,coalesce(p_note,''),actual_items,p_key)
 on conflict(crew_id,owner_id,client_key) do nothing returning id into rid;
 if not found then
  select id into rid from sdel_private.crew_reports where crew_id=p_crew and owner_id=actor and client_key=p_key;
  if not exists(select 1 from sdel_private.v3_company_reports where report_id=rid) then raise invalid_parameter_value using message='Client key belongs to a legacy report'; end if;
  return rid;
 end if;
 insert into sdel_private.v3_company_reports(report_id) values(rid);
 insert into sdel_private.crew_report_people select rid,member,case when member=actor then 'confirmed' else 'pending' end from unnest(people) member;
 insert into sdel_private.v3_report_payees(report_id,user_id,original_user_id,slot)
 select rid,m.member,m.member,(m.ord-1)::smallint from unnest(people) with ordinality m(member,ord);
 insert into sdel_private.v3_report_rates(report_id,kind,unit,rate_kopecks,actor_id)
 select rid,x->>'kind',x->>'unit',c.rate_kopecks,actor from jsonb_array_elements(actual_items) x
 left join sdel_private.v3_catalog c on c.crew_id=p_crew and c.kind=x->>'kind' and c.unit=x->>'unit' and c.active;
 perform sdel_private.crew_take_snapshot(rid);
 perform sdel_private.crew_notify(rid,null,'report_created');
 return rid;
end; $$;

-- Same owner-only report update, with client-provided prices ignored for V3.
create or replace function public.crew_update_report(p_report uuid,p_version int,p_items jsonb,p_note text,p_day date) returns int
language plpgsql security definer set search_path='' as $$
declare r sdel_private.crew_reports%rowtype; i jsonb; material boolean;
begin
 select * into r from sdel_private.crew_reports where id=p_report and owner_id=auth.uid() for update;
 if not found or not sdel_private.has_crew(r.crew_id,false) then raise insufficient_privilege; end if;
 if r.version is distinct from p_version then raise serialization_failure using message='Report version changed'; end if;
 if p_day is null or not isfinite(p_day) or char_length(coalesce(p_note,''))>280 then raise invalid_parameter_value; end if;
 i:=sdel_private.crew_clean_items(p_items,not exists(select 1 from sdel_private.v3_company_reports where report_id=p_report));
 -- An older correction may have introduced null private fields. For company
 -- reports always compare canonical physical values, never client prices.
 if exists(select 1 from sdel_private.v3_company_reports where report_id=p_report) then
  material:=i<>sdel_private.crew_public_items(r.items) or p_day<>r.work_date;
  if not material and coalesce(p_note,'')=r.note then return r.version; end if;
 else
  if i=r.items and p_day=r.work_date and coalesce(p_note,'')=r.note then return r.version; end if;
  material:=i<>r.items or p_day<>r.work_date;
 end if;
 update sdel_private.crew_reports set items=i,note=coalesce(p_note,''),work_date=p_day,version=version+1 where id=p_report;
 update sdel_private.crew_proposals set status='superseded',resolved_at=now() where report_id=p_report and status='pending';
 if material then
  update sdel_private.crew_report_people set status='pending' where report_id=p_report and user_id<>auth.uid();
  perform sdel_private.crew_notify(p_report,null,'report_changed');
 end if;
 perform sdel_private.crew_take_snapshot(p_report);
 return r.version+1;
end; $$;

-- Proposals may be sent by the leader as well as participant. Only the owner can
-- resolve. Preserve V2 behavior on private reports: never expose their rate.
create or replace function public.crew_propose_report(p_report uuid,p_version int,p_items jsonb,p_note text,p_key uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare r sdel_private.crew_reports%rowtype; pid uuid; items_clean jsonb;
begin
 select * into r from sdel_private.crew_reports where id=p_report for update;
 if not found or not sdel_private.has_crew(r.crew_id,false) or r.owner_id=auth.uid()
 or (not sdel_private.has_crew(r.crew_id,true) and not exists(
 select 1 from sdel_private.crew_report_people where report_id=p_report and user_id=auth.uid()))
 then raise insufficient_privilege; end if;
 select id into pid from sdel_private.crew_proposals where report_id=p_report and proposer_id=auth.uid() and client_key=p_key;
 if found then return pid; end if;
 if r.version is distinct from p_version then raise serialization_failure using message='Report version changed'; end if;
 if p_key is null or char_length(coalesce(p_note,''))>280 then raise invalid_parameter_value; end if;
 items_clean:=sdel_private.crew_clean_items(p_items,false);
 if items_clean=sdel_private.crew_public_items(r.items) then raise invalid_parameter_value using message='No changes proposed'; end if;
 insert into sdel_private.crew_proposals(report_id,proposer_id,base_version,items,note,client_key)
 values(p_report,auth.uid(),p_version,items_clean,coalesce(p_note,''),p_key) returning id into pid;
 perform sdel_private.crew_notify(p_report,pid,'proposal_created',r.owner_id);
 return pid;
end; $$;
create function sdel_private.v3_proposal_result_trigger() returns trigger
language plpgsql set search_path='' as $$
declare r sdel_private.crew_reports%rowtype;
begin
 -- Crew notifications cover participant proposers already. A leader who is
 -- not a participant must receive the resolution without getting private pay.
 if new.status<>old.status and new.status in ('accepted','rejected') and not exists(
  select 1 from sdel_private.crew_report_people where report_id=new.report_id and user_id=new.proposer_id) then
  select * into r from sdel_private.crew_reports where id=new.report_id;
  perform sdel_private.v3_notify(r.crew_id,new.proposer_id,'proposal_'||new.status,
   jsonb_build_object('report_id',r.id,'proposal_id',new.id));
 end if;
 return new;
end; $$;
create trigger v3_proposal_result_after_update after update of status on sdel_private.crew_proposals
 for each row execute function sdel_private.v3_proposal_result_trigger();

create function public.v3_propose_rate(p_report uuid,p_kind text,p_unit text,p_rate_kopecks bigint,p_note text,p_key uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare r sdel_private.crew_reports%rowtype; q sdel_private.v3_rate_proposals%rowtype; rid uuid; k text:=btrim(p_kind); u text:=btrim(p_unit);
begin
 select * into r from sdel_private.crew_reports where id=p_report for update;
 if not found or not sdel_private.has_crew(r.crew_id,true)
 or not exists(select 1 from sdel_private.v3_company_reports where report_id=p_report) then raise insufficient_privilege; end if;
 if p_key is null or p_rate_kopecks is null or p_rate_kopecks<0 or p_rate_kopecks>1000000000 or
 k is null or u is null or char_length(coalesce(p_note,''))>280 then raise invalid_parameter_value; end if;
 select * into q from sdel_private.v3_rate_proposals where report_id=p_report and proposer_id=auth.uid() and client_key=p_key;
 if found then
  if q.kind<>k or q.unit<>u or q.rate_kopecks<>p_rate_kopecks or q.note<>coalesce(p_note,'') then raise invalid_parameter_value using message='Client key reused for a different rate'; end if;
  return q.id;
 end if;
 if not exists(select 1 from jsonb_array_elements(r.items) x where x->>'kind'=k and x->>'unit'=u)
 or not exists(select 1 from sdel_private.v3_report_rates where report_id=p_report and kind=k and unit=u and rate_kopecks is null)
 then raise invalid_parameter_value using message='Only a current unpriced company item can be agreed'; end if;
 insert into sdel_private.v3_rate_proposals(report_id,kind,unit,proposer_id,base_version,rate_kopecks,note,client_key)
 values(p_report,k,u,auth.uid(),r.version,p_rate_kopecks,coalesce(p_note,''),p_key) returning id into rid;
 perform sdel_private.v3_notify(r.crew_id,r.owner_id,'rate_proposal_created',
  jsonb_build_object('proposal_id',rid,'report_id',p_report,'kind',k,'unit',u,'rate_kopecks',p_rate_kopecks));
 return rid;
end; $$;
create function public.v3_resolve_rate(p_proposal uuid,p_accept boolean) returns void
language plpgsql security definer set search_path='' as $$
declare r sdel_private.crew_reports%rowtype; p sdel_private.v3_rate_proposals%rowtype;
begin
 select * into r from sdel_private.crew_reports where id=(select report_id from sdel_private.v3_rate_proposals where id=p_proposal)
 and owner_id=auth.uid() for update;
 if not found or not sdel_private.has_crew(r.crew_id,false) then raise insufficient_privilege; end if;
 if p_accept is null then raise invalid_parameter_value; end if;
 select * into p from sdel_private.v3_rate_proposals where id=p_proposal for update;
 if (p.status='accepted' and p_accept) or (p.status='rejected' and not p_accept) then return; end if;
 if p.status<>'pending' or p.base_version<>r.version then raise serialization_failure using message='Rate proposal or report version changed'; end if;
 update sdel_private.v3_rate_proposals set status=case when p_accept then 'accepted' else 'rejected' end,resolved_at=now() where id=p.id;
 if p_accept then
  update sdel_private.v3_report_rates set rate_kopecks=p.rate_kopecks,locked_at=now(),actor_id=auth.uid()
  where report_id=r.id and kind=p.kind and unit=p.unit and rate_kopecks is null;
  if not found then raise serialization_failure using message='Rate already agreed'; end if;
  update sdel_private.crew_reports set version=version+1 where id=r.id;
  update sdel_private.crew_proposals set status='superseded',resolved_at=now() where report_id=r.id and status='pending';
  update sdel_private.crew_report_people set status='pending' where report_id=r.id and user_id<>auth.uid();
  perform sdel_private.crew_take_snapshot(r.id);
  perform sdel_private.crew_notify(r.id,null,'report_changed');
 end if;
 perform sdel_private.v3_notify(r.crew_id,p.proposer_id,case when p_accept then 'rate_proposal_accepted' else 'rate_proposal_rejected' end,
  jsonb_build_object('proposal_id',p.id,'report_id',r.id,'kind',p.kind,'unit',p.unit,'rate_kopecks',p.rate_kopecks));
end; $$;

create function public.v3_register_payment(p_crew uuid,p_user uuid,p_amount_kopecks bigint,p_paid_on date,p_method text,p_note text,p_key uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare p sdel_private.v3_payments%rowtype; pid uuid; method_clean text:=btrim(p_method); note_clean text:=coalesce(p_note,'');
begin
 if not sdel_private.has_crew(p_crew,true) or p_user=auth.uid() or not exists(
  select 1 from public.crew_members where crew_id=p_crew and user_id=p_user and role<>'lead') then raise insufficient_privilege; end if;
 perform sdel_private.v3_assert_active_member(p_crew,auth.uid());
 perform 1 from public.crews where id=p_crew for share;
 if not exists(select 1 from sdel_private.v3_companies where crew_id=p_crew) then
  raise insufficient_privilege using message='Leader must enable company V3 accounting'; end if;
 perform 1 from public.crew_members where crew_id=p_crew and user_id=p_user and role<>'lead' for share;
 if not found then raise insufficient_privilege; end if;
 if exists(select 1 from sdel_private.v3_recovery_transfers t where t.crew_id=p_crew and t.old_user_id=p_user) then
  -- An already-rotated identity must not accrue new unreachable payments.
  select * into p from sdel_private.v3_payments where crew_id=p_crew and issuer_id=auth.uid() and client_key=p_key;
  if not found or p.original_user_id<>p_user or p.amount_kopecks is distinct from p_amount_kopecks or p.paid_on is distinct from p_paid_on
   or p.method is distinct from method_clean or p.note is distinct from note_clean then raise insufficient_privilege; end if;
  return p.id;
 end if;
 if p_key is null or p_amount_kopecks is null or p_amount_kopecks not between 1 and 1000000000000
 or p_paid_on is null or not isfinite(p_paid_on) or p_paid_on>current_date
 or method_clean is null or char_length(method_clean) not between 1 and 80 or char_length(note_clean)>280 then raise invalid_parameter_value; end if;
 -- Inactive/former workers remain visible to settle existing debt; they cannot
 -- see the company while inactive and cannot resolve until restored.
 insert into sdel_private.v3_payments(crew_id,user_id,original_user_id,issuer_id,client_key,amount_kopecks,paid_on,method,note)
 values(p_crew,p_user,p_user,auth.uid(),p_key,p_amount_kopecks,p_paid_on,method_clean,note_clean)
 on conflict(crew_id,issuer_id,client_key) do nothing returning id into pid;
 if not found then
  select * into p from sdel_private.v3_payments where crew_id=p_crew and issuer_id=auth.uid() and client_key=p_key;
  if (p.user_id<>p_user and p.original_user_id<>p_user) or p.amount_kopecks<>p_amount_kopecks or
  p.paid_on<>p_paid_on or p.method<>method_clean or p.note<>note_clean then raise invalid_parameter_value using message='Client key reused for a different payment'; end if;
  return p.id;
 end if;
 insert into sdel_private.v3_payment_history(payment_id,status,actor_id,note) values(pid,'pending',auth.uid(),note_clean);
 perform sdel_private.v3_notify(p_crew,p_user,'payment_created',
  jsonb_build_object('payment_id',pid,'user_id',p_user,'amount_kopecks',p_amount_kopecks));
 return pid;
end; $$;
create function public.v3_resolve_payment(p_payment uuid,p_accept boolean,p_note text) returns void
language plpgsql security definer set search_path='' as $$
declare p sdel_private.v3_payments%rowtype; target text; note_clean text:=coalesce(p_note,'');
begin
 select * into p from sdel_private.v3_payments where id=p_payment and user_id=auth.uid();
 if not found or not sdel_private.has_crew(p.crew_id,false) then raise insufficient_privilege; end if;
 perform sdel_private.v3_assert_active_member(p.crew_id,auth.uid());
 select * into p from sdel_private.v3_payments where id=p_payment and user_id=auth.uid() for update;
 if not found then raise insufficient_privilege; end if;
 if p_accept is null or char_length(note_clean)>280 then raise invalid_parameter_value; end if;
 target:=case when p_accept then 'confirmed' else 'disputed' end;
 if p.status=target then return; end if;
 if p.status='confirmed' then raise serialization_failure using message='Confirmed payment cannot be rewritten'; end if;
 update sdel_private.v3_payments set status=target,resolved_at=now(),resolution_note=note_clean where id=p_payment;
 insert into sdel_private.v3_payment_history(payment_id,status,actor_id,note) values(p_payment,target,auth.uid(),note_clean);
 perform sdel_private.v3_notify_leads(p.crew_id,'payment_'||target,
  jsonb_build_object('payment_id',p_payment,'user_id',auth.uid(),'amount_kopecks',p.amount_kopecks));
end; $$;

create function public.v3_finance_state(p_crew uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); leader boolean;
begin
 if not sdel_private.has_crew(p_crew,false) then raise insufficient_privilege; end if;
 leader:=sdel_private.has_crew(p_crew,true);
 return (
 with scoped_accruals as (
  select pp.report_id,pp.user_id,pp.amount_kopecks,r.object_id,o.name as object_name,r.work_date,s.status,
   pr.name,(select count(*) from jsonb_array_elements(sdel_private.v3_company_items(r.id)) x where x->>'rate_kopecks' is null) as unknown_count,
   sdel_private.v3_company_items(r.id) as items
  from sdel_private.v3_report_payees pp
  join sdel_private.crew_reports r on r.id=pp.report_id
  join sdel_private.crew_report_people s on s.report_id=pp.report_id and s.user_id=pp.user_id
  join public.work_objects o on o.id=r.object_id
  left join public.profiles pr on pr.id=pp.user_id
  where r.crew_id=p_crew and (leader or pp.user_id=actor)
 ), scoped_payments as (
  select p.*,pr.name from sdel_private.v3_payments p left join public.profiles pr on pr.id=p.user_id
  where p.crew_id=p_crew and (leader or p.user_id=actor)
 ), earned as (
  select user_id,sum(amount_kopecks)::bigint as earned_kopecks,
   coalesce(sum(amount_kopecks) filter(where status='confirmed'),0)::bigint as accrued_kopecks
  from scoped_accruals group by user_id
 ), paid as (
  select user_id,coalesce(sum(amount_kopecks) filter(where status='confirmed'),0)::bigint as paid_kopecks,
   coalesce(sum(amount_kopecks) filter(where status='pending'),0)::bigint as pending_kopecks,
   coalesce(sum(amount_kopecks) filter(where status='disputed'),0)::bigint as disputed_kopecks
  from scoped_payments group by user_id
 ), summary as (
  select m.user_id,pr.name,m.role,m.active,
   coalesce(e.earned_kopecks,0) as earned_kopecks,coalesce(e.accrued_kopecks,0) as accrued_kopecks,
   coalesce(p.paid_kopecks,0) as paid_kopecks,coalesce(p.pending_kopecks,0) as pending_kopecks,
   coalesce(p.disputed_kopecks,0) as disputed_kopecks,
   coalesce(e.accrued_kopecks,0)-coalesce(p.paid_kopecks,0) as balance_kopecks
  from public.crew_members m left join public.profiles pr on pr.id=m.user_id
  left join earned e on e.user_id=m.user_id left join paid p on p.user_id=m.user_id
  where m.crew_id=p_crew and (leader or m.user_id=actor)
   and not exists(select 1 from sdel_private.v3_recovery_transfers t where t.crew_id=p_crew and t.old_user_id=m.user_id)
   and (m.role<>'lead' or e.user_id is not null or p.user_id is not null)
 )
 select jsonb_build_object(
  'members',coalesce((select jsonb_agg(to_jsonb(s) order by s.name,s.user_id) from summary s),'[]'::jsonb),
  'totals', (select jsonb_build_object('earned_kopecks',coalesce(sum(earned_kopecks),0),'accrued_kopecks',coalesce(sum(accrued_kopecks),0),
   'paid_kopecks',coalesce(sum(paid_kopecks),0),'pending_kopecks',coalesce(sum(pending_kopecks),0),'disputed_kopecks',coalesce(sum(disputed_kopecks),0),
   'balance_kopecks',coalesce(sum(balance_kopecks),0),'outstanding_kopecks',coalesce(sum(greatest(balance_kopecks,0)),0),
   'overpaid_kopecks',coalesce(sum(greatest(-balance_kopecks,0)),0)) from summary),
  'accruals',coalesce((select jsonb_agg(to_jsonb(a) order by a.work_date desc,a.report_id,a.user_id) from scoped_accruals a),'[]'::jsonb),
  'payments',coalesce((select jsonb_agg((to_jsonb(p)-'client_key'-'original_user_id')||
   jsonb_build_object('history',(select jsonb_agg(jsonb_build_object('status',h.status,'actor_id',h.actor_id,
   'actor_name',ap.name,'note',h.note,'created_at',h.created_at) order by h.id)
   from sdel_private.v3_payment_history h left join public.profiles ap on ap.id=h.actor_id where h.payment_id=p.id))
   order by p.paid_on desc,p.created_at desc,p.id) from scoped_payments p),'[]'::jsonb),
  'rate_proposals',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'report_id',p.report_id,
   'object_id',r.object_id,'owner_id',r.owner_id,'kind',p.kind,'unit',p.unit,'proposer_id',p.proposer_id,
   'rate_kopecks',p.rate_kopecks,'note',p.note,'status',p.status,'base_version',p.base_version,'created_at',p.created_at,'resolved_at',p.resolved_at)
   order by p.created_at desc,p.id) from sdel_private.v3_rate_proposals p join sdel_private.crew_reports r on r.id=p.report_id
   where r.crew_id=p_crew and (leader or r.owner_id=actor)),'[]'::jsonb),
  'accrual_history',coalesce((select jsonb_agg(jsonb_build_object('report_id',h.report_id,'user_id',h.user_id,'actor_id',h.actor_id,
   'actor_name',ap.name,'version',h.version,'status',h.status,'amount_kopecks',h.amount_kopecks,'items',h.items,'work_date',h.work_date,
   'created_at',h.created_at) order by h.id)
   from sdel_private.v3_accrual_history h join sdel_private.crew_reports r on r.id=h.report_id
   left join public.profiles ap on ap.id=h.actor_id where r.crew_id=p_crew and (leader or h.user_id=actor)),'[]'::jsonb)
 )
 );
end; $$;

-- The old state API preserves existing personal/legacy records. Company reports
-- substitute only the actor's own company amount for the empty private rate fields.
-- Leaders may read the physical revision history, never private rates/sums.
alter function public.crew_app_state(uuid) set schema sdel_private;
alter function sdel_private.crew_app_state(uuid) rename to crew_app_state_v2;
revoke execute on function sdel_private.crew_app_state_v2(uuid) from public,anon,authenticated;
create function public.crew_app_state(p_crew uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); leader boolean; j jsonb; reports jsonb;
begin
 if not sdel_private.has_crew(p_crew,false) then raise insufficient_privilege; end if;
 leader:=sdel_private.has_crew(p_crew,true);
 j:=sdel_private.crew_app_state_v2(p_crew);
 select coalesce(jsonb_agg(base.item||
 case when v.report_id is not null then
  jsonb_build_object('company',true,'my_amount_kopecks',payee.amount_kopecks,
  'my_unknown_count',case when payee.user_id is not null then
   (select count(*) from jsonb_array_elements(sdel_private.v3_company_items(r.id)) x where x->>'rate_kopecks' is null) end,
  'items',case when r.owner_id=actor then sdel_private.v3_company_items(r.id) else sdel_private.crew_public_items(r.items) end)
 else '{}'::jsonb end ||
 case when r.id is not null and (leader or r.owner_id=actor or (v.report_id is not null and payee.user_id is not null)) then
  jsonb_build_object('history',(select jsonb_agg(jsonb_build_object('version',h.version,'actor_id',h.actor_id,
   'actor_name',ap.name,'created_at',h.created_at,'snapshot',
   case when r.owner_id=actor and v.report_id is null then h.snapshot
   else h.snapshot||jsonb_build_object('items',sdel_private.crew_public_items(h.snapshot->'items')) end)
   order by h.version) from sdel_private.crew_report_history h left join public.profiles ap on ap.id=h.actor_id where h.report_id=r.id))
 else '{}'::jsonb end order by base.ord),'[]'::jsonb) into reports
 from jsonb_array_elements(j->'reports') with ordinality base(item,ord)
 left join sdel_private.crew_reports r on r.id=(base.item->>'id')::uuid and r.crew_id=p_crew
 left join sdel_private.v3_company_reports v on v.report_id=r.id
 left join sdel_private.v3_report_payees payee on payee.report_id=r.id and payee.user_id=actor;
 return j||jsonb_build_object('reports',reports);
end; $$;
create function public.v3_notifications(p_crew uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not sdel_private.has_crew(p_crew,false) then raise insufficient_privilege; end if;
 return (select jsonb_build_object(
  'notifications',coalesce(jsonb_agg(jsonb_build_object('id',n.id,'kind',n.kind,'payload',n.payload,'actor_id',n.actor_id,
  'actor_name',p.name,'created_at',n.created_at,'read_at',n.read_at) order by n.created_at desc,n.id),'[]'::jsonb),
  'unread',count(*) filter(where n.read_at is null))
  from sdel_private.v3_notices n left join public.profiles p on p.id=n.actor_id
  where n.crew_id=p_crew and n.recipient_id=auth.uid());
end; $$;
create function public.v3_mark_notification(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 update sdel_private.v3_notices set read_at=coalesce(read_at,now())
 where id=p_id and recipient_id=auth.uid() and sdel_private.has_crew(crew_id,false);
 if not found then raise insufficient_privilege; end if;
end; $$;

create function sdel_private.v3_catalog_notice_trigger() returns trigger
language plpgsql set search_path='' as $$
begin
 if tg_op='UPDATE' then
  if new.rate_kopecks is not distinct from old.rate_kopecks and new.active=old.active then return new; end if;
 end if;
 insert into sdel_private.v3_notices(crew_id,recipient_id,actor_id,kind,payload)
 select new.crew_id,m.user_id,auth.uid(),'catalog_changed',
 jsonb_build_object('kind',new.kind,'unit',new.unit,'rate_kopecks',new.rate_kopecks,'active',new.active)
 from public.crew_members m where m.crew_id=new.crew_id and m.active and m.role<>'lead' and m.user_id is distinct from auth.uid();
 return new;
end; $$;
create trigger v3_catalog_notice after insert or update on sdel_private.v3_catalog
 for each row execute function sdel_private.v3_catalog_notice_trigger();

-- Match the displayed plan unit (шт and шт. are the same). Count each report
-- exactly once, irrespective of participants or private rates. A deferred
-- trigger evaluates final transactional state, including object merging.
create function sdel_private.v3_check_plan_object(p_object uuid) returns void
language plpgsql set search_path='' as $$
declare cid uuid; p sdel_private.crew_plans%rowtype; prior sdel_private.v3_plan_observations%rowtype; fact numeric; old_found boolean;
begin
 if p_object is null then return; end if;
 perform pg_advisory_xact_lock(hashtextextended('sdel-v3-plan:'||p_object::text,0));
 select crew_id into cid from public.work_objects where id=p_object;
 if not found then return; end if;
 delete from sdel_private.v3_plan_observations s where s.object_id=p_object and not exists(
 select 1 from sdel_private.crew_plans plan where plan.object_id=s.object_id and plan.kind=s.kind and plan.unit=s.unit and plan.active);
 for p in select * from sdel_private.crew_plans where object_id=p_object and active loop
  select coalesce((select sum((x->>'quantity')::numeric) from sdel_private.crew_reports r
   cross join lateral jsonb_array_elements(r.items) x where r.object_id=p_object
   and lower(btrim(x->>'kind'))=lower(btrim(p.kind))
   and rtrim(lower(btrim(x->>'unit')),'.')=rtrim(lower(btrim(p.unit)),'.')),0)
   +coalesce((select sum(e.quantity) from public.work_entries e where e.object_id=p_object
   and lower(btrim(e.kind))=lower(btrim(p.kind)) and rtrim(lower(btrim(p.unit)),'.')='шт'),0)
  into fact;
  select * into prior from sdel_private.v3_plan_observations where object_id=p_object and kind=p.kind and unit=p.unit;
  old_found:=found;
  if fact>p.quantity and (not old_found or prior.actual<=prior.planned or fact-p.quantity>prior.actual-prior.planned) then
   perform sdel_private.v3_notify_leads(cid,'plan_exceeded',jsonb_build_object(
    'object_id',p_object,'kind',p.kind,'unit',p.unit,'actual',fact,'planned',p.quantity,'excess',fact-p.quantity));
  end if;
  insert into sdel_private.v3_plan_observations(object_id,kind,unit,actual,planned) values(p_object,p.kind,p.unit,fact,p.quantity)
  on conflict(object_id,kind,unit) do update set actual=excluded.actual,planned=excluded.planned;
 end loop;
end; $$;
create function sdel_private.v3_plan_change_trigger() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then perform sdel_private.v3_check_plan_object(old.object_id);
 elsif tg_op='INSERT' then perform sdel_private.v3_check_plan_object(new.object_id);
 elsif new.object_id is distinct from old.object_id then
  perform sdel_private.v3_check_plan_object(least(new.object_id,old.object_id));
  perform sdel_private.v3_check_plan_object(greatest(new.object_id,old.object_id));
 else perform sdel_private.v3_check_plan_object(new.object_id);
 end if;
 return null;
end; $$;
create constraint trigger v3_reports_plan after insert or update or delete on sdel_private.crew_reports
 deferrable initially deferred for each row execute function sdel_private.v3_plan_change_trigger();
create constraint trigger v3_legacy_plan after insert or update or delete on public.work_entries
 deferrable initially deferred for each row execute function sdel_private.v3_plan_change_trigger();
create constraint trigger v3_plan_update after insert or update or delete on sdel_private.crew_plans
 deferrable initially deferred for each row execute function sdel_private.v3_plan_change_trigger();

create function sdel_private.v3_finance_recovery_trigger() returns trigger
language plpgsql set search_path='' as $$
begin
 -- Preserve slot: UUID sorting must never change cent-rounding allocations on
 -- recovery. Original payee and every historical actor are retained.
 update sdel_private.v3_report_payees p set user_id=new.new_user_id where p.user_id=new.old_user_id
 and exists(select 1 from sdel_private.crew_reports r where r.id=p.report_id and r.crew_id=new.crew_id);
 update sdel_private.v3_accrual_history h set user_id=new.new_user_id where h.user_id=new.old_user_id
 and exists(select 1 from sdel_private.crew_reports r where r.id=h.report_id and r.crew_id=new.crew_id);
 update sdel_private.v3_payments set user_id=new.new_user_id where crew_id=new.crew_id and user_id=new.old_user_id;
 update sdel_private.v3_notices set recipient_id=new.new_user_id where crew_id=new.crew_id and recipient_id=new.old_user_id;
 update sdel_private.v3_notices set payload=payload||jsonb_build_object('user_id',new.new_user_id)
 where crew_id=new.crew_id and payload->>'user_id'=new.old_user_id::text;
 return new;
end; $$;
create trigger v3_finance_recovered after insert on sdel_private.v3_recovery_transfers
 for each row execute function sdel_private.v3_finance_recovery_trigger();

revoke execute on function sdel_private.v3_notify(uuid,uuid,text,jsonb),sdel_private.v3_notify_leads(uuid,text,jsonb),
 sdel_private.v3_company_items(uuid),sdel_private.v3_recalculate(uuid),sdel_private.v3_record_accruals(uuid,uuid),
 sdel_private.v3_snapshot_trigger(),sdel_private.v3_confirm_trigger(),sdel_private.v3_proposal_result_trigger(),
 sdel_private.v3_catalog_notice_trigger(),sdel_private.v3_check_plan_object(uuid),sdel_private.v3_plan_change_trigger(),
 sdel_private.v3_finance_recovery_trigger(),sdel_private.crew_app_state_v2(uuid)
 from public,anon,authenticated;
revoke execute on function public.v3_save_report(uuid,uuid,date,jsonb,uuid[],text,uuid),
 public.v3_propose_rate(uuid,text,text,bigint,text,uuid),public.v3_resolve_rate(uuid,boolean),
 public.v3_register_payment(uuid,uuid,bigint,date,text,text,uuid),public.v3_resolve_payment(uuid,boolean,text),
 public.v3_finance_state(uuid),public.v3_notifications(uuid),public.v3_mark_notification(uuid),public.crew_app_state(uuid),
 public.crew_update_report(uuid,int,jsonb,text,date),public.crew_propose_report(uuid,int,jsonb,text,uuid)
 from public,anon,authenticated;
grant execute on function public.v3_save_report(uuid,uuid,date,jsonb,uuid[],text,uuid),
 public.v3_propose_rate(uuid,text,text,bigint,text,uuid),public.v3_resolve_rate(uuid,boolean),
 public.v3_register_payment(uuid,uuid,bigint,date,text,text,uuid),public.v3_resolve_payment(uuid,boolean,text),
 public.v3_finance_state(uuid),public.v3_notifications(uuid),public.v3_mark_notification(uuid),public.crew_app_state(uuid),
 public.crew_update_report(uuid,int,jsonb,text,date),public.crew_propose_report(uuid,int,jsonb,text,uuid)
 to authenticated;
commit;
