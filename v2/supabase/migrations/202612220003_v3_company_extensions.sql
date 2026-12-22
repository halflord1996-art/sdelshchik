begin;
-- Additive V3 follow-up. Migrations 001 and 002 were applied already and are immutable.
alter table sdel_private.v3_catalog add column category text
 check(category is null or (category=btrim(category) and char_length(category) between 1 and 80));
create table sdel_private.v3_member_blocks(
 crew_id uuid not null references public.crews,
 user_id uuid not null references auth.users,
 disconnected_at timestamptz not null default now(),
 disconnected_by uuid references auth.users,
 source text not null default 'leader' check(source in ('leader','legacy')),
 primary key(crew_id,user_id)
);
alter table sdel_private.v3_member_blocks enable row level security;
revoke all on sdel_private.v3_member_blocks from public,anon,authenticated;
-- Old revocations lacked an author/timestamp. Record existing inactive non-
-- recovered memberships as a legacy restriction observed at migration time.
insert into sdel_private.v3_member_blocks(crew_id,user_id,source)
select m.crew_id,m.user_id,'legacy' from public.crew_members m where not m.active and m.role<>'lead'
 and not exists(select 1 from sdel_private.v3_recovery_transfers t where t.crew_id=m.crew_id and t.old_user_id=m.user_id);

create function sdel_private.v3_block_disabled_membership() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.active and exists(select 1 from sdel_private.v3_member_blocks b where b.crew_id=new.crew_id and b.user_id=new.user_id)
 then raise insufficient_privilege using message='Disconnected worker requires explicit leader reactivation'; end if;
 return new;
end; $$;
create trigger v3_block_disabled_membership before insert or update on public.crew_members
 for each row execute function sdel_private.v3_block_disabled_membership();

create function public.v3_disconnect_member(p_crew uuid,p_user uuid) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); m public.crew_members%rowtype;
begin
 if not sdel_private.has_crew(p_crew,true) or p_user is null or p_user=actor then raise insufficient_privilege; end if;
 perform sdel_private.v3_assert_active_member(p_crew,actor);
 select * into m from public.crew_members where crew_id=p_crew and user_id=p_user for update;
 if not found or m.role='lead' or exists(select 1 from sdel_private.v3_recovery_transfers t where t.crew_id=p_crew and t.old_user_id=p_user)
 then raise insufficient_privilege; end if;
 if not m.active and exists(select 1 from sdel_private.v3_member_blocks where crew_id=p_crew and user_id=p_user) then return; end if;
 update public.crew_members set active=false where crew_id=p_crew and user_id=p_user;
 insert into sdel_private.v3_member_blocks(crew_id,user_id,disconnected_by)
 values(p_crew,p_user,actor)
 on conflict(crew_id,user_id) do update set disconnected_at=excluded.disconnected_at,disconnected_by=excluded.disconnected_by,source='leader';
 -- Do not let a former secret re-enrol a disconnected identity, even if its
 -- original account is explicitly reactivated later. A fresh secret can be
 -- created by that worker after restoration. Do not delete any history.
 update sdel_private.v3_recovery_keys set expires_at=least(expires_at,now()) where crew_id=p_crew and user_id=p_user and used_at is null;
 update sdel_private.crew_invites i set accepted_at=now() from auth.users u where i.crew_id=p_crew and u.id=p_user
  and lower(btrim(u.email))=i.email and i.accepted_at is null;
 perform sdel_private.v3_audit(p_crew,'member_disconnect',p_user,jsonb_build_object('active',m.active,'role',m.role),
 jsonb_build_object('active',false,'role',m.role));
end; $$;

create function public.v3_reactivate_member(p_crew uuid,p_user uuid) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); m public.crew_members%rowtype;
begin
 if not sdel_private.has_crew(p_crew,true) or p_user is null or p_user=actor then raise insufficient_privilege; end if;
 perform sdel_private.v3_assert_active_member(p_crew,actor);
 select * into m from public.crew_members where crew_id=p_crew and user_id=p_user for update;
 if not found or m.role='lead' or exists(select 1 from sdel_private.v3_recovery_transfers t where t.crew_id=p_crew and t.old_user_id=p_user)
 then raise insufficient_privilege; end if;
 if m.active then return; end if;
 delete from sdel_private.v3_member_blocks where crew_id=p_crew and user_id=p_user;
 if not found then raise insufficient_privilege using message='Only explicitly disconnected accounts can be reactivated'; end if;
 update public.crew_members set active=true where crew_id=p_crew and user_id=p_user;
 perform sdel_private.v3_audit(p_crew,'member_reactivate',p_user,jsonb_build_object('active',false,'role',m.role),
 jsonb_build_object('active',true,'role',m.role));
end; $$;
-- Old public revoke endpoint must use the same audited rule. Triggers guard all
-- legacy invitation reactivation paths; no old code can clear this block.
create or replace function public.revoke_crew_member(p_crew uuid,p_user uuid) returns void
language plpgsql security definer set search_path='' as $$
begin perform public.v3_disconnect_member(p_crew,p_user); end; $$;

-- The only company discovery available to a disconnected worker. This does not
-- grant access to shared company state or any other members. Finance extension
-- uses the block to permit self-only historical payment settlement.
create function public.v3_former_companies() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('crew_id',b.crew_id,'company_name',c.name,'disconnected_at',b.disconnected_at)
 order by b.disconnected_at desc,b.crew_id),'[]'::jsonb)
 from sdel_private.v3_member_blocks b join public.crews c on c.id=b.crew_id
 join public.crew_members m on m.crew_id=b.crew_id and m.user_id=b.user_id
 where b.user_id=auth.uid() and not m.active and m.role<>'lead'
 and not exists(select 1 from sdel_private.v3_recovery_transfers t where t.crew_id=b.crew_id and t.old_user_id=b.user_id)
$$;

-- Keep the old five-argument RPC contract: PostgREST/SQL callers may omit the
-- new optional final argument. NULL means preserve old category; empty clears.
drop function public.v3_catalog_upsert(uuid,text,text,bigint,boolean);
create function public.v3_catalog_upsert(p_crew uuid,p_kind text,p_unit text,p_rate_kopecks bigint,p_active boolean default true,p_category text default null) returns uuid
language plpgsql security definer set search_path='' as $$
declare prior sdel_private.v3_catalog%rowtype; saved sdel_private.v3_catalog%rowtype; k text:=btrim(p_kind); u text:=btrim(p_unit); cat text;
begin
 if not sdel_private.has_crew(p_crew,true) then raise insufficient_privilege; end if;
 perform sdel_private.v3_assert_active_member(p_crew,auth.uid());
 if k is null or char_length(k) not between 1 and 100 or u is null or char_length(u) not between 1 and 20
 or (p_rate_kopecks is not null and p_rate_kopecks not between 0 and 1000000000) or p_active is null
 or char_length(btrim(p_category))>80 then raise invalid_parameter_value; end if;
 perform 1 from public.crews where id=p_crew for update;
 select * into prior from sdel_private.v3_catalog where crew_id=p_crew and kind=k and unit=u;
 cat:=case when p_category is null then prior.category else nullif(btrim(p_category),'') end;
 if found and prior.rate_kopecks is not distinct from p_rate_kopecks and prior.active=p_active and prior.category is not distinct from cat then return prior.id; end if;
 insert into sdel_private.v3_catalog(crew_id,kind,unit,rate_kopecks,active,category)
 values(p_crew,k,u,p_rate_kopecks,p_active,cat)
 on conflict(crew_id,kind,unit) do update set rate_kopecks=excluded.rate_kopecks,active=excluded.active,category=excluded.category,updated_at=now()
 returning * into saved;
 perform sdel_private.v3_audit(p_crew,'catalog_upsert',saved.id,to_jsonb(prior),to_jsonb(saved));
 return saved.id;
end; $$;

-- Existing finance notice trigger already handles rates/active. Extend it to
-- categories as well, without duplicate notifications on a no-op update.
create or replace function sdel_private.v3_catalog_notice_trigger() returns trigger
language plpgsql set search_path='' as $$
begin
 if tg_op='UPDATE' then
  if new.rate_kopecks is not distinct from old.rate_kopecks and new.active=old.active and new.category is not distinct from old.category then return new; end if;
 end if;
 insert into sdel_private.v3_notices(crew_id,recipient_id,actor_id,kind,payload)
 select new.crew_id,m.user_id,auth.uid(),'catalog_changed',
 jsonb_build_object('kind',new.kind,'unit',new.unit,'rate_kopecks',new.rate_kopecks,'active',new.active,'category',new.category)
 from public.crew_members m where m.crew_id=new.crew_id and m.active and m.role<>'lead' and m.user_id is distinct from auth.uid();
 return new;
end; $$;

-- Audit every real plan change, including source deactivation and the target
-- total adjustment on merge. Keep old and new quantity/unit/status unchanged
-- in an append-only journal; avoid duplicate events for no-op changes.
create function sdel_private.v3_plan_audit_trigger() returns trigger
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); cid uuid; oid uuid; prior jsonb; after_plan jsonb;
begin
 if actor is null then return coalesce(new,old); end if;
 oid:=case when tg_op='DELETE' then old.object_id else new.object_id end;
 select crew_id into cid from public.work_objects where id=oid;
 if cid is null then raise insufficient_privilege; end if;
 if tg_op='UPDATE' and new.quantity=old.quantity and new.active=old.active and new.kind=old.kind and new.unit=old.unit and new.object_id=old.object_id then return new; end if;
 prior:=case when tg_op='INSERT' then jsonb_build_object('kind',new.kind,'unit',new.unit,'quantity',null,'active',false)
 else jsonb_build_object('kind',old.kind,'unit',old.unit,'quantity',old.quantity,'active',old.active) end;
 after_plan:=case when tg_op='DELETE' then jsonb_build_object('kind',old.kind,'unit',old.unit,'quantity',null,'active',false)
 else jsonb_build_object('kind',new.kind,'unit',new.unit,'quantity',new.quantity,'active',new.active) end;
 perform sdel_private.v3_audit(cid,'plan_change',oid,prior,after_plan);
 return coalesce(new,old);
end; $$;
create trigger v3_plan_audit after insert or update or delete on sdel_private.crew_plans
 for each row execute function sdel_private.v3_plan_audit_trigger();

create function sdel_private.v3_master_object_notice() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is not null and exists(select 1 from public.crew_members m where m.crew_id=new.crew_id and m.user_id=auth.uid()
 and m.active and m.role in ('master','assistant')) then
 perform sdel_private.v3_notify_leads(new.crew_id,'object_created',jsonb_build_object('object_id',new.id,'object_name',new.name,'user_id',auth.uid()));
 end if;
 return new;
end; $$;
create trigger v3_master_object_notice after insert on public.work_objects
 for each row execute function sdel_private.v3_master_object_notice();

-- Finance migration keeps its public wrapper adding 'enabled'. Replace the
-- private base, preserving that wrapper's behavior and existing grants.
create or replace function sdel_private.v3_company_state_base(p_crew uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); member_role public.crew_role;
begin
 select role into member_role from public.crew_members where crew_id=p_crew and user_id=actor and active;
 if not found then raise insufficient_privilege; end if;
 return jsonb_build_object(
 'crew_id',p_crew,
 'company_name',(select name from public.crews where id=p_crew),
 'catalog',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'unit',c.unit,'rate_kopecks',c.rate_kopecks,'active',c.active,'category',c.category)
  order by c.category nulls last,c.kind,c.unit) from sdel_private.v3_catalog c where c.crew_id=p_crew),'[]'::jsonb),
 'invites',case when member_role='lead' then coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,
  'expires_at',i.expires_at,'claimed_at',i.claimed_at,'cancelled_at',i.cancelled_at,'claimed_by',i.claimed_by)
  order by i.created_at desc,i.id) from sdel_private.v3_personal_invites i where i.crew_id=p_crew),'[]'::jsonb) else '[]'::jsonb end,
 'has_recovery',member_role<>'lead' and exists(select 1 from sdel_private.v3_recovery_keys k where k.crew_id=p_crew and k.user_id=actor and k.expires_at>statement_timestamp() and k.used_at is null),
 'merged_objects',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'target_id',o.merged_into) order by o.id)
   from public.work_objects o where o.crew_id=p_crew and o.merged_into is not null),'[]'::jsonb),
 'members',case when member_role='lead' then coalesce((select jsonb_agg(jsonb_build_object('id',m.user_id,'name',p.name,'role',m.role,'active',m.active,
  'disconnected_at',b.disconnected_at,'disconnect_source',b.source) order by p.name,m.user_id)
  from public.crew_members m left join public.profiles p on p.id=m.user_id left join sdel_private.v3_member_blocks b on b.crew_id=m.crew_id and b.user_id=m.user_id
  where m.crew_id=p_crew and not exists(select 1 from sdel_private.v3_recovery_transfers t where t.crew_id=p_crew and t.old_user_id=m.user_id)),'[]'::jsonb)
  else '[]'::jsonb end,
 'object_audit',case when member_role='lead' then coalesce((select jsonb_agg((to_jsonb(a)-'crew_id')||jsonb_build_object('actor_name',p.name) order by a.created_at desc,a.id)
   from sdel_private.v3_company_audit a left join public.profiles p on p.id=a.actor_id where a.crew_id=p_crew and a.action in
   ('object_create','object_rename','object_merge','object_archive','catalog_upsert','invite_issue','invite_cancel','recovery','plan_change','member_disconnect','member_reactivate')),'[]'::jsonb)
   else '[]'::jsonb end
 );
end; $$;

revoke execute on function sdel_private.v3_block_disabled_membership(),sdel_private.v3_plan_audit_trigger(),sdel_private.v3_master_object_notice(),
 sdel_private.v3_company_state_base(uuid),sdel_private.v3_catalog_notice_trigger() from public,anon,authenticated;
revoke execute on function public.v3_disconnect_member(uuid,uuid),public.v3_reactivate_member(uuid,uuid),
 public.v3_catalog_upsert(uuid,text,text,bigint,boolean,text),public.v3_former_companies(),public.revoke_crew_member(uuid,uuid)
 from public,anon,authenticated;
grant execute on function public.v3_disconnect_member(uuid,uuid),public.v3_reactivate_member(uuid,uuid),
 public.v3_catalog_upsert(uuid,text,text,bigint,boolean,text),public.v3_former_companies(),public.revoke_crew_member(uuid,uuid)
 to authenticated;
commit;
