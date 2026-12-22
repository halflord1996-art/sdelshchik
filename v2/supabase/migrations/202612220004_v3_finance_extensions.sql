begin;
-- Additive follow-up: never edit/replay 202612220002 on an existing deployment.
-- Terminal cancellation is an audit event; confirmed transfers cannot be reversed.
alter table sdel_private.v3_payments drop constraint v3_payments_status_check;
alter table sdel_private.v3_payments add constraint v3_payments_status_check
 check(status in ('pending','confirmed','disputed','cancelled'));
alter table sdel_private.v3_payment_history drop constraint v3_payment_history_status_check;
alter table sdel_private.v3_payment_history add constraint v3_payment_history_status_check
 check(status in ('pending','confirmed','disputed','cancelled'));
alter table sdel_private.v3_payments add column previous_balance_kopecks bigint;
alter table sdel_private.v3_payments add column projected_balance_kopecks bigint;
alter table sdel_private.v3_payments add constraint v3_payment_balance_snapshot_check check(
 (previous_balance_kopecks is null and projected_balance_kopecks is null)
 or (previous_balance_kopecks is not null and projected_balance_kopecks is not null and projected_balance_kopecks=previous_balance_kopecks-amount_kopecks));

-- Former-worker access is deliberately narrower than membership: only an
-- explicitly disconnected identity may settle its own outstanding company pay.
-- A recovered-away old identity must never regain access to financial records.
create function sdel_private.v3_is_former_payee(p_crew uuid,p_user uuid) returns boolean
language sql stable set search_path='' as $$
 select p_user is not null and exists(
  select 1 from public.crew_members m join sdel_private.v3_member_blocks b
   on b.crew_id=m.crew_id and b.user_id=m.user_id
  where m.crew_id=p_crew and m.user_id=p_user and not m.active and m.role<>'lead'
 ) and not exists(select 1 from sdel_private.v3_recovery_transfers t
  where t.crew_id=p_crew and t.old_user_id=p_user)
$$;
create function sdel_private.v3_assert_payment_party(p_crew uuid,p_user uuid) returns void
language plpgsql set search_path='' as $$
declare still_active boolean;
begin
 select active into still_active from public.crew_members
 where crew_id=p_crew and user_id=p_user and role<>'lead' for share;
 if not found or exists(select 1 from sdel_private.v3_recovery_transfers t
  where t.crew_id=p_crew and t.old_user_id=p_user) then raise insufficient_privilege; end if;
 if not still_active and not sdel_private.v3_is_former_payee(p_crew,p_user) then raise insufficient_privilege; end if;
end; $$;
create function sdel_private.v3_payment_notice(p_crew uuid,p_user uuid,p_kind text,p_payload jsonb) returns void
language sql set search_path='' as $$
 insert into sdel_private.v3_notices(crew_id,recipient_id,actor_id,kind,payload)
 select p_crew,p_user,auth.uid(),p_kind,p_payload
 where p_kind in ('payment_created','payment_cancelled') and (
 exists(select 1 from public.crew_members m where m.crew_id=p_crew and m.user_id=p_user and m.active and m.role<>'lead')
 or sdel_private.v3_is_former_payee(p_crew,p_user))
$$;
create function sdel_private.v3_payment_balance(p_crew uuid,p_user uuid) returns bigint
language sql stable set search_path='' as $$
 select coalesce((select sum(p.amount_kopecks) from sdel_private.v3_report_payees p
  join sdel_private.crew_reports r on r.id=p.report_id
  join sdel_private.crew_report_people s on s.report_id=p.report_id and s.user_id=p.user_id
  where r.crew_id=p_crew and p.user_id=p_user and s.status='confirmed'),0)::bigint
 -coalesce((select sum(amount_kopecks) from sdel_private.v3_payments
  where crew_id=p_crew and user_id=p_user and status='confirmed'),0)::bigint
$$;

create or replace function public.v3_register_payment(p_crew uuid,p_user uuid,p_amount_kopecks bigint,p_paid_on date,p_method text,p_note text,p_key uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare p sdel_private.v3_payments%rowtype; pid uuid; method_clean text:=btrim(p_method); note_clean text:=coalesce(p_note,''); balance_before bigint;
begin
 if not sdel_private.has_crew(p_crew,true) or p_user=auth.uid() then raise insufficient_privilege; end if;
 perform sdel_private.v3_assert_active_member(p_crew,auth.uid());
 perform 1 from public.crews where id=p_crew for share;
 if not exists(select 1 from sdel_private.v3_companies where crew_id=p_crew) then
  raise insufficient_privilege using message='Leader must enable company V3 accounting'; end if;
 if p_key is null or p_amount_kopecks is null or p_amount_kopecks not between 1 and 1000000000000
 or p_paid_on is null or not isfinite(p_paid_on) or p_paid_on>current_date
 or method_clean is null or char_length(method_clean) not between 1 and 80 or char_length(note_clean)>280 then raise invalid_parameter_value; end if;
 -- A lost response can be retried after device recovery, but must not create
 -- new payments for a recovered-away identity.
 select * into p from sdel_private.v3_payments where crew_id=p_crew and issuer_id=auth.uid() and client_key=p_key;
 if found then
  if (p.user_id is distinct from p_user and p.original_user_id is distinct from p_user) or p.amount_kopecks<>p_amount_kopecks
   or p.paid_on<>p_paid_on or p.method<>method_clean or p.note<>note_clean then raise invalid_parameter_value using message='Client key reused for a different payment'; end if;
  return p.id;
 end if;
 perform sdel_private.v3_assert_payment_party(p_crew,p_user);
 perform pg_advisory_xact_lock(hashtextextended('sdel-v3-payment:'||p_crew::text||':'||p_user::text,0));
 balance_before:=sdel_private.v3_payment_balance(p_crew,p_user);
 insert into sdel_private.v3_payments(crew_id,user_id,original_user_id,issuer_id,client_key,amount_kopecks,paid_on,method,note,
  previous_balance_kopecks,projected_balance_kopecks)
 values(p_crew,p_user,p_user,auth.uid(),p_key,p_amount_kopecks,p_paid_on,method_clean,note_clean,
  balance_before,balance_before-p_amount_kopecks)
 on conflict(crew_id,issuer_id,client_key) do nothing returning id into pid;
 if not found then
  select * into p from sdel_private.v3_payments where crew_id=p_crew and issuer_id=auth.uid() and client_key=p_key;
  if (p.user_id is distinct from p_user and p.original_user_id is distinct from p_user) or p.amount_kopecks<>p_amount_kopecks
  or p.paid_on<>p_paid_on or p.method<>method_clean or p.note<>note_clean then raise invalid_parameter_value using message='Client key reused for a different payment'; end if;
  return p.id;
 end if;
 insert into sdel_private.v3_payment_history(payment_id,status,actor_id,note) values(pid,'pending',auth.uid(),note_clean);
 perform sdel_private.v3_payment_notice(p_crew,p_user,'payment_created',
  jsonb_build_object('payment_id',pid,'user_id',p_user,'amount_kopecks',p_amount_kopecks,
   'previous_balance_kopecks',balance_before,'projected_balance_kopecks',balance_before-p_amount_kopecks,
   'paid_on',p_paid_on,'method',method_clean,'note',note_clean));
 return pid;
end; $$;

create or replace function public.v3_resolve_payment(p_payment uuid,p_accept boolean,p_note text) returns void
language plpgsql security definer set search_path='' as $$
declare p sdel_private.v3_payments%rowtype; target text; note_clean text:=coalesce(p_note,'');
begin
 select * into p from sdel_private.v3_payments where id=p_payment and user_id=auth.uid();
 if not found then raise insufficient_privilege; end if;
 perform sdel_private.v3_assert_payment_party(p.crew_id,auth.uid());
 perform pg_advisory_xact_lock(hashtextextended('sdel-v3-payment:'||p.crew_id::text||':'||p.user_id::text,0));
 select * into p from sdel_private.v3_payments where id=p_payment and user_id=auth.uid() for update;
 if not found then raise insufficient_privilege; end if;
 if p_accept is null or char_length(note_clean)>280 then raise invalid_parameter_value; end if;
 target:=case when p_accept then 'confirmed' else 'disputed' end;
 if p.status=target then return; end if;
 if p.status in ('confirmed','cancelled') then raise serialization_failure using message='Settled or cancelled payment cannot be rewritten'; end if;
 update sdel_private.v3_payments set status=target,resolved_at=now(),resolution_note=note_clean where id=p_payment;
 insert into sdel_private.v3_payment_history(payment_id,status,actor_id,note) values(p_payment,target,auth.uid(),note_clean);
 perform sdel_private.v3_notify_leads(p.crew_id,'payment_'||target,
  jsonb_build_object('payment_id',p_payment,'user_id',auth.uid(),'amount_kopecks',p.amount_kopecks,'note',note_clean));
end; $$;
create function public.v3_cancel_payment(p_payment uuid,p_note text) returns void
language plpgsql security definer set search_path='' as $$
declare p sdel_private.v3_payments%rowtype; note_clean text:=btrim(p_note);
begin
 select * into p from sdel_private.v3_payments where id=p_payment;
 if not found or not sdel_private.has_crew(p.crew_id,true) then raise insufficient_privilege; end if;
 perform sdel_private.v3_assert_active_member(p.crew_id,auth.uid());
 select * into p from sdel_private.v3_payments where id=p_payment for update;
 if not found then raise insufficient_privilege; end if;
 if note_clean is null or char_length(note_clean) not between 1 and 280 then raise invalid_parameter_value using message='Cancellation requires a reason'; end if;
 if p.status='cancelled' then
  if p.resolution_note is distinct from note_clean then raise serialization_failure using message='Cancellation already recorded'; end if;
  return;
 end if;
 if p.status not in ('pending','disputed') then raise serialization_failure using message='Confirmed payment cannot be cancelled'; end if;
 update sdel_private.v3_payments set status='cancelled',resolved_at=now(),resolution_note=note_clean where id=p_payment;
 insert into sdel_private.v3_payment_history(payment_id,status,actor_id,note) values(p_payment,'cancelled',auth.uid(),note_clean);
 perform sdel_private.v3_payment_notice(p.crew_id,p.user_id,'payment_cancelled',
  jsonb_build_object('payment_id',p.id,'user_id',p.user_id,'amount_kopecks',p.amount_kopecks,'note',note_clean));
end; $$;

create or replace function public.v3_finance_state(p_crew uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); leader boolean; former boolean;
begin
 former:=sdel_private.v3_is_former_payee(p_crew,actor);
 if not sdel_private.has_crew(p_crew,false) and not former then raise insufficient_privilege; end if;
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
  'former',former,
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
   where r.crew_id=p_crew and (leader or r.owner_id=actor) and (not former or p.status<>'pending')),'[]'::jsonb),
  'accrual_history',coalesce((select jsonb_agg(jsonb_build_object('report_id',h.report_id,'user_id',h.user_id,'actor_id',h.actor_id,
   'actor_name',ap.name,'version',h.version,'status',h.status,'amount_kopecks',h.amount_kopecks,'items',h.items,'work_date',h.work_date,
   'created_at',h.created_at) order by h.id)
   from sdel_private.v3_accrual_history h join sdel_private.crew_reports r on r.id=h.report_id
   left join public.profiles ap on ap.id=h.actor_id where r.crew_id=p_crew and (leader or h.user_id=actor)),'[]'::jsonb)
 )
 );
end; $$;

create or replace function public.v3_notifications(p_crew uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare former boolean:=sdel_private.v3_is_former_payee(p_crew,auth.uid());
begin
 if not sdel_private.has_crew(p_crew,false) and not former then raise insufficient_privilege; end if;
 return (select jsonb_build_object(
  'notifications',coalesce(jsonb_agg(jsonb_build_object('id',n.id,'kind',n.kind,'payload',n.payload,'actor_id',n.actor_id,
  'actor_name',p.name,'created_at',n.created_at,'read_at',n.read_at) order by n.created_at desc,n.id),'[]'::jsonb),
  'unread',count(*) filter(where n.read_at is null))
  from sdel_private.v3_notices n left join public.profiles p on p.id=n.actor_id
  where n.crew_id=p_crew and n.recipient_id=auth.uid() and (not former or n.kind in ('payment_created','payment_cancelled')));
end; $$;
create or replace function public.v3_mark_notification(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 update sdel_private.v3_notices set read_at=coalesce(read_at,now())
 where id=p_id and recipient_id=auth.uid() and (
  sdel_private.has_crew(crew_id,false) or (kind in ('payment_created','payment_cancelled') and sdel_private.v3_is_former_payee(crew_id,auth.uid())));
 if not found then raise insufficient_privilege; end if;
end; $$;

-- Keep the canonical report audit fields available without exposing private
-- earnings. Historical ledger amount/rate changes are in the finance state.
alter function public.crew_app_state(uuid) set schema sdel_private;
alter function sdel_private.crew_app_state(uuid) rename to crew_app_state_v3_base;
revoke execute on function sdel_private.crew_app_state_v3_base(uuid) from public,anon,authenticated;
create function public.crew_app_state(p_crew uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare j jsonb; reports jsonb;
begin
 if not sdel_private.has_crew(p_crew,false) then raise insufficient_privilege; end if;
 j:=sdel_private.crew_app_state_v3_base(p_crew);
 select coalesce(jsonb_agg(base.item||jsonb_build_object('created_at',coalesce(r.created_at,e.created_at),
  'owner_name',owner.name) order by base.ord),'[]'::jsonb) into reports
 from jsonb_array_elements(j->'reports') with ordinality base(item,ord)
 left join sdel_private.crew_reports r on r.id=(base.item->>'id')::uuid and r.crew_id=p_crew
 left join public.work_entries e on e.id=(base.item->>'id')::uuid and (base.item->>'legacy')::boolean
 left join public.profiles owner on owner.id=coalesce(r.owner_id,e.owner_id);
 return j||jsonb_build_object('reports',reports);
end; $$;

-- One notice per newly introduced unknown work line, not per resave or changed
-- quantity. Old reports get dedup markers only; avoid surprise notification spam.
create table sdel_private.v3_unknown_work_notified (
 report_id uuid not null references sdel_private.v3_company_reports,
 kind text not null, unit text not null,
 noted_at timestamptz not null default now(),
 primary key(report_id,kind,unit)
);
alter table sdel_private.v3_unknown_work_notified enable row level security;
revoke all on sdel_private.v3_unknown_work_notified from public,anon,authenticated;
insert into sdel_private.v3_unknown_work_notified(report_id,kind,unit)
 select r.report_id,r.kind,r.unit from sdel_private.v3_report_rates r where r.rate_kopecks is null;
create function sdel_private.v3_unknown_notice_trigger() returns trigger
language plpgsql set search_path='' as $$
declare r sdel_private.crew_reports%rowtype; added jsonb;
begin
 if not exists(select 1 from sdel_private.v3_company_reports where report_id=new.report_id) then return new; end if;
 select * into r from sdel_private.crew_reports where id=new.report_id;
 -- After v3_snapshot_after_insert, the authoritative catalog snapshot for
 -- every line exists. Join to that private snapshot, never client prices.
 with inserted as (
  insert into sdel_private.v3_unknown_work_notified(report_id,kind,unit)
  select new.report_id,x->>'kind',x->>'unit' from jsonb_array_elements(sdel_private.v3_company_items(new.report_id)) x
  where x->>'rate_kopecks' is null
  on conflict(report_id,kind,unit) do nothing returning kind,unit
 )
 select coalesce(jsonb_agg(x-'rate_kopecks'),'[]'::jsonb) into added
 from jsonb_array_elements(r.items) x join inserted i on i.kind=x->>'kind' and i.unit=x->>'unit';
 if jsonb_array_length(added)>0 then
  perform sdel_private.v3_notify_leads(r.crew_id,'unknown_work_added',
   jsonb_build_object('report_id',r.id,'object_id',r.object_id,'work_date',r.work_date,
    'items',added,'unknown_count',jsonb_array_length(added)));
 end if;
 return new;
end; $$;
create trigger v3_unknown_after_snapshot after insert on sdel_private.crew_report_history
 for each row execute function sdel_private.v3_unknown_notice_trigger();

revoke execute on function sdel_private.v3_is_former_payee(uuid,uuid),sdel_private.v3_assert_payment_party(uuid,uuid),
 sdel_private.v3_payment_notice(uuid,uuid,text,jsonb),sdel_private.v3_payment_balance(uuid,uuid),
 sdel_private.v3_unknown_notice_trigger(),sdel_private.crew_app_state_v3_base(uuid)
 from public,anon,authenticated;
revoke execute on function public.v3_cancel_payment(uuid,text),public.crew_app_state(uuid),
 public.v3_register_payment(uuid,uuid,bigint,date,text,text,uuid),public.v3_resolve_payment(uuid,boolean,text),
 public.v3_finance_state(uuid),public.v3_notifications(uuid),public.v3_mark_notification(uuid)
 from public,anon,authenticated;
grant execute on function public.v3_cancel_payment(uuid,text),public.crew_app_state(uuid),
 public.v3_register_payment(uuid,uuid,bigint,date,text,text,uuid),public.v3_resolve_payment(uuid,boolean,text),
 public.v3_finance_state(uuid),public.v3_notifications(uuid),public.v3_mark_notification(uuid)
 to authenticated;
commit;
