begin;
-- V3 company workspace; crews remain the canonical company boundary.
-- These tables are deliberately inaccessible through the Data API except for guarded RPCs.
alter table public.work_objects add column merged_into uuid;
alter table public.work_objects add constraint work_objects_merge_fk foreign key(merged_into,crew_id) references public.work_objects(id,crew_id);
alter table public.work_objects add constraint work_objects_merge_check check(merged_into is null or (merged_into<>id and archived_at is not null));
create index work_objects_merge_target on public.work_objects(merged_into) where merged_into is not null;

create table sdel_private.v3_catalog (
 id uuid primary key default gen_random_uuid(),
 crew_id uuid not null references public.crews,
 kind text not null check(char_length(btrim(kind)) between 1 and 100 and kind=btrim(kind)),
 unit text not null check(char_length(btrim(unit)) between 1 and 20 and unit=btrim(unit)),
 rate_kopecks bigint check(rate_kopecks between 0 and 1000000000),
 active boolean not null default true,
 updated_at timestamptz not null default now(),
 unique(crew_id,kind,unit)
);
create table sdel_private.v3_personal_invites (
 id uuid primary key default gen_random_uuid(),
 crew_id uuid not null references public.crews,
 token_hash bytea not null unique,
 name text not null check(char_length(btrim(name)) between 1 and 80),
 issuer_id uuid not null references auth.users,
 created_at timestamptz not null default now(),
 expires_at timestamptz not null,
 claimed_at timestamptz,
 claimed_by uuid references auth.users,
 cancelled_at timestamptz,
 check((claimed_at is null)=(claimed_by is null))
);
create index v3_invites_crew on sdel_private.v3_personal_invites(crew_id,created_at desc);
create table sdel_private.v3_secret_attempts(
 user_id uuid primary key references auth.users,
 window_start timestamptz not null,
 attempts smallint not null check(attempts between 1 and 9)
);
create table sdel_private.v3_recovery_keys(
 crew_id uuid not null references public.crews,
 user_id uuid not null references auth.users,
 token_hash bytea not null unique,
 expires_at timestamptz not null,
 used_at timestamptz,
 used_by uuid references auth.users,
 primary key(crew_id,user_id),
 check((used_at is null)=(used_by is null))
);
create table sdel_private.v3_recovery_transfers(
 id uuid primary key default gen_random_uuid(),
 crew_id uuid not null references public.crews,
 old_user_id uuid not null references auth.users,
 new_user_id uuid not null references auth.users,
 created_at timestamptz not null default now(),
 unique(crew_id,old_user_id),
 unique(crew_id,new_user_id),
 check(old_user_id<>new_user_id)
);
create table sdel_private.v3_company_audit(
 id uuid primary key default gen_random_uuid(),
 crew_id uuid not null references public.crews,
 actor_id uuid not null references auth.users,
 action text not null check(char_length(action)<=80),
 target_id uuid,
 previous jsonb not null default '{}'::jsonb,
 next jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now()
);
create index v3_company_audit_crew on sdel_private.v3_company_audit(crew_id,created_at desc);
alter table sdel_private.v3_catalog enable row level security;
alter table sdel_private.v3_personal_invites enable row level security;
alter table sdel_private.v3_secret_attempts enable row level security;
alter table sdel_private.v3_recovery_keys enable row level security;
alter table sdel_private.v3_recovery_transfers enable row level security;
alter table sdel_private.v3_company_audit enable row level security;
revoke all on sdel_private.v3_catalog,sdel_private.v3_personal_invites,sdel_private.v3_secret_attempts,
 sdel_private.v3_recovery_keys,sdel_private.v3_recovery_transfers,sdel_private.v3_company_audit from public,anon,authenticated;

create function sdel_private.v3_audit(p_crew uuid,p_action text,p_target uuid,p_old jsonb,p_new jsonb) returns void
language sql set search_path='' as $$
 insert into sdel_private.v3_company_audit(crew_id,actor_id,action,target_id,previous,next)
 values(p_crew,auth.uid(),p_action,p_target,coalesce(p_old,'{}'::jsonb),coalesce(p_new,'{}'::jsonb));
$$;
create function sdel_private.v3_secret_allowed(p_actor uuid) returns boolean
language plpgsql set search_path='' as $$
declare n int;
begin
 insert into sdel_private.v3_secret_attempts as a values(p_actor,statement_timestamp(),1)
 on conflict(user_id) do update set
 attempts=case when a.window_start<=statement_timestamp()-interval '15 minutes' then 1 else least(a.attempts+1,9) end,
 window_start=case when a.window_start<=statement_timestamp()-interval '15 minutes' then statement_timestamp() else a.window_start end
 returning attempts into n;
 return n<=8;
end; $$;
create function sdel_private.v3_anon_actor(p_actor uuid) returns boolean
language sql stable set search_path='' as $$
 -- Real Supabase auth.users carries the server-owned is_anonymous flag.
 -- The email fallback supports the repository's minimal isolated auth fixture.
 select p_actor is not null and exists(select 1 from auth.users u where u.id=p_actor
 and coalesce((to_jsonb(u)->>'is_anonymous')::boolean,nullif(u.email,'') is null));
$$;
-- Lock active membership for the duration of crew writes. This serializes a
-- recovery transfer with old-device writes. Existing audited authors and
-- inactive historical participants are not changed merely by revocation.
create function sdel_private.v3_assert_active_member(p_crew uuid,p_actor uuid) returns void
language plpgsql set search_path='' as $$
begin
 if p_actor is null then raise insufficient_privilege; end if;
 perform 1 from public.crew_members where crew_id=p_crew and user_id=p_actor and active for share;
 if not found then raise insufficient_privilege; end if;
end; $$;

create function public.v3_company_state(p_crew uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); member_role public.crew_role;
begin
 select role into member_role from public.crew_members where crew_id=p_crew and user_id=actor and active;
 if not found then raise insufficient_privilege; end if;
 return jsonb_build_object(
 'crew_id',p_crew,
 'company_name',(select name from public.crews where id=p_crew),
 'catalog',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'unit',c.unit,'rate_kopecks',c.rate_kopecks,'active',c.active)
  order by c.kind,c.unit) from sdel_private.v3_catalog c where c.crew_id=p_crew),'[]'::jsonb),
 'invites',case when member_role='lead' then coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,
  'expires_at',i.expires_at,'claimed_at',i.claimed_at,'cancelled_at',i.cancelled_at,'claimed_by',i.claimed_by)
  order by i.created_at desc,i.id) from sdel_private.v3_personal_invites i where i.crew_id=p_crew),'[]'::jsonb) else '[]'::jsonb end,
 'has_recovery',member_role<>'lead' and exists(select 1 from sdel_private.v3_recovery_keys k where k.crew_id=p_crew and k.user_id=actor and k.expires_at>statement_timestamp() and k.used_at is null),
 'merged_objects',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'target_id',o.merged_into) order by o.id)
   from public.work_objects o where o.crew_id=p_crew and o.merged_into is not null),'[]'::jsonb),
 'object_audit',case when member_role='lead' then coalesce((select jsonb_agg(to_jsonb(a)-'crew_id' order by a.created_at desc,a.id)
   from sdel_private.v3_company_audit a where a.crew_id=p_crew and a.action in ('object_create','object_rename','object_merge','object_archive','catalog_upsert','invite_issue','invite_cancel','recovery')),'[]'::jsonb)
   else '[]'::jsonb end
 );
end; $$;

create function public.v3_catalog_upsert(p_crew uuid,p_kind text,p_unit text,p_rate_kopecks bigint,p_active boolean default true) returns uuid
language plpgsql security definer set search_path='' as $$
declare prior sdel_private.v3_catalog%rowtype; saved sdel_private.v3_catalog%rowtype; k text:=btrim(p_kind); u text:=btrim(p_unit);
begin
 if not sdel_private.has_crew(p_crew,true) then raise insufficient_privilege; end if;
 perform sdel_private.v3_assert_active_member(p_crew,auth.uid());
 if k is null or char_length(k) not between 1 and 100 or u is null or char_length(u) not between 1 and 20
 or (p_rate_kopecks is not null and p_rate_kopecks not between 0 and 1000000000) or p_active is null then raise invalid_parameter_value; end if;
 -- Serialize same-crew catalog changes so the audit's previous value is exact.
 perform 1 from public.crews where id=p_crew for update;
 select * into prior from sdel_private.v3_catalog where crew_id=p_crew and kind=k and unit=u;
 if found and prior.rate_kopecks is not distinct from p_rate_kopecks and prior.active=p_active then return prior.id; end if;
 insert into sdel_private.v3_catalog(crew_id,kind,unit,rate_kopecks,active)
 values(p_crew,k,u,p_rate_kopecks,p_active)
 on conflict(crew_id,kind,unit) do update set rate_kopecks=excluded.rate_kopecks,active=excluded.active,updated_at=now()
 returning * into saved;
 perform sdel_private.v3_audit(p_crew,'catalog_upsert',saved.id,to_jsonb(prior),to_jsonb(saved));
 return saved.id;
end; $$;

create function public.v3_issue_invite(p_crew uuid,p_name text) returns text
language plpgsql security definer set search_path='' as $$
declare token text; n text:=btrim(p_name); i uuid;
begin
 if not sdel_private.has_crew(p_crew,true) then raise insufficient_privilege; end if;
 perform sdel_private.v3_assert_active_member(p_crew,auth.uid());
 if n is null or char_length(n) not between 1 and 80 then raise invalid_parameter_value; end if;
 token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 insert into sdel_private.v3_personal_invites(crew_id,token_hash,name,issuer_id,expires_at)
 values(p_crew,sha256(convert_to(token,'UTF8')),n,auth.uid(),now()+interval '24 hours') returning id into i;
 perform sdel_private.v3_audit(p_crew,'invite_issue',i,'{}',jsonb_build_object('name',n));
 return token;
end; $$;
create function public.v3_cancel_invite(p_invite uuid) returns void
language plpgsql security definer set search_path='' as $$
declare i sdel_private.v3_personal_invites%rowtype;
begin
 select * into i from sdel_private.v3_personal_invites where id=p_invite for update;
 if not found or not sdel_private.has_crew(i.crew_id,true) then raise insufficient_privilege; end if;
 if i.claimed_at is not null then raise invalid_parameter_value using message='Invitation already claimed'; end if;
 if i.cancelled_at is not null then return; end if;
 update sdel_private.v3_personal_invites set cancelled_at=now() where id=i.id;
 perform sdel_private.v3_audit(i.crew_id,'invite_cancel',i.id,'{}','{}');
end; $$;
create function public.v3_claim_invite(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); i sdel_private.v3_personal_invites%rowtype; t text:=btrim(p_token);
begin
 if not sdel_private.v3_anon_actor(actor) then raise insufficient_privilege; end if;
 if t is null or t !~ '^[a-f0-9]{64}$' then return jsonb_build_object('status','invalid'); end if;
 if not sdel_private.v3_secret_allowed(actor) then return jsonb_build_object('status','limited'); end if;
 -- An exclusive per-auth-identity lock also serializes claim and recovery.
 perform 1 from auth.users where id=actor for update;
 select * into i from sdel_private.v3_personal_invites where token_hash=sha256(convert_to(t,'UTF8')) for update;
 if not found then return jsonb_build_object('status','invalid'); end if;
 if i.claimed_by=actor and exists(select 1 from public.crew_members where crew_id=i.crew_id and user_id=actor and active)
 then return jsonb_build_object('status','already_member','crew_id',i.crew_id,'name',i.name); end if;
 if i.claimed_at is not null or i.cancelled_at is not null or i.expires_at<=statement_timestamp() or
 not exists(select 1 from public.crew_members where crew_id=i.crew_id and user_id=i.issuer_id and active and role='lead') then
 return jsonb_build_object('status','invalid'); end if;
 -- Do not restore an inactive/recovered identity via a new invitation.
 if exists(select 1 from public.crew_members where crew_id=i.crew_id and user_id=actor) then
 if exists(select 1 from public.crew_members where crew_id=i.crew_id and user_id=actor and active) then
  return jsonb_build_object('status','already_member','crew_id',i.crew_id,'name',i.name); end if;
 return jsonb_build_object('status','invalid'); end if;
 insert into public.profiles(id,name) values(actor,i.name) on conflict(id) do nothing;
 insert into public.crew_members(crew_id,user_id,role) values(i.crew_id,actor,'master');
 update sdel_private.v3_personal_invites set claimed_at=now(),claimed_by=actor where id=i.id;
 update sdel_private.v3_secret_attempts set window_start='-infinity',attempts=1 where user_id=actor;
 return jsonb_build_object('status','joined','crew_id',i.crew_id,'name',i.name);
end; $$;

create function public.v3_create_object(p_crew uuid,p_name text) returns uuid
language plpgsql security definer set search_path='' as $$
declare n text:=btrim(p_name); id_saved uuid;
begin
 perform sdel_private.v3_assert_active_member(p_crew,auth.uid());
 if n is null or char_length(n) not between 1 and 120 then raise invalid_parameter_value; end if;
 insert into public.work_objects(crew_id,name) values(p_crew,n) returning id into id_saved;
 perform sdel_private.v3_audit(p_crew,'object_create',id_saved,'{}',jsonb_build_object('name',n));
 return id_saved;
end; $$;
create function public.v3_rename_object(p_object uuid,p_name text) returns void
language plpgsql security definer set search_path='' as $$
declare o public.work_objects%rowtype; n text:=btrim(p_name);
begin
 select * into o from public.work_objects where id=p_object for update;
 if not found or not sdel_private.has_crew(o.crew_id,true) then raise insufficient_privilege; end if;
 if n is null or char_length(n) not between 1 and 120 or o.merged_into is not null then raise invalid_parameter_value; end if;
 if o.name=n then return; end if;
 update public.work_objects set name=n where id=o.id;
 perform sdel_private.v3_audit(o.crew_id,'object_rename',o.id,jsonb_build_object('name',o.name),jsonb_build_object('name',n));
end; $$;
create or replace function public.set_object_archive(p_object uuid,p_archive boolean) returns void
language plpgsql security definer set search_path='' as $$
declare o public.work_objects%rowtype; archived timestamptz;
begin
 if p_archive is null then raise invalid_parameter_value; end if;
 select * into o from public.work_objects where id=p_object for update;
 if not found or not sdel_private.has_crew(o.crew_id,true) then raise insufficient_privilege; end if;
 if o.merged_into is not null and not p_archive then raise invalid_parameter_value using message='Merged object cannot be restored'; end if;
 archived:=case when p_archive then coalesce(o.archived_at,now()) else null end;
 if archived is not distinct from o.archived_at then return; end if;
 update public.work_objects set archived_at=archived where id=p_object;
 perform sdel_private.v3_audit(o.crew_id,'object_archive',o.id,jsonb_build_object('archived_at',o.archived_at),jsonb_build_object('archived_at',archived));
end; $$;
create function public.v3_merge_objects(p_source uuid,p_target uuid) returns void
language plpgsql security definer set search_path='' as $$
declare a public.work_objects%rowtype; b public.work_objects%rowtype; old_plans jsonb; new_plans jsonb;
begin
 if p_source is null or p_target is null or p_source=p_target then raise invalid_parameter_value; end if;
 -- Stable lock order; the existing report/plan APIs also lock rows
 -- when checking object availability. Keep source ID and historical snapshots.
 perform 1 from public.work_objects where id in(p_source,p_target) order by id for update;
 select * into a from public.work_objects where id=p_source;
 if not found or not sdel_private.has_crew(a.crew_id,true) then raise insufficient_privilege; end if;
 select * into b from public.work_objects where id=p_target;
 if not found or a.crew_id<>b.crew_id then raise insufficient_privilege; end if;
 if a.merged_into=b.id then return; end if;
 if a.merged_into is not null or b.merged_into is not null or b.archived_at is not null then raise invalid_parameter_value using message='Merge target must be active and original'; end if;
 select coalesce(jsonb_agg(to_jsonb(p) order by object_id,kind,unit),'[]') into old_plans from sdel_private.crew_plans p where object_id in(a.id,b.id);
 if exists(select 1 from sdel_private.crew_plans x join sdel_private.crew_plans y using(kind,unit)
  where x.object_id=a.id and y.object_id=b.id and x.active and y.active and x.quantity+y.quantity>1000000000)
 then raise invalid_parameter_value using message='Merged plan exceeds numeric limit'; end if;
 update sdel_private.crew_reports set object_id=b.id where object_id=a.id;
 update public.work_entries set object_id=b.id where object_id=a.id;
 update sdel_private.crew_comments set object_id=b.id where object_id=a.id;
 insert into sdel_private.crew_plans as p(object_id,kind,quantity,unit,active)
 select b.id,kind,quantity,unit,true from sdel_private.crew_plans where object_id=a.id and active
 on conflict(object_id,kind,unit) do update set quantity=case when p.active then p.quantity+excluded.quantity else excluded.quantity end,active=true;
 update sdel_private.crew_plans set active=false where object_id=a.id and active;
 -- Flatten prior links so a published old object URL still resolves after repeated merges.
 update public.work_objects set merged_into=b.id where merged_into=a.id;
 update public.work_objects set archived_at=coalesce(archived_at,now()),merged_into=b.id where id=a.id;
 select coalesce(jsonb_agg(to_jsonb(p) order by object_id,kind,unit),'[]') into new_plans from sdel_private.crew_plans p where object_id in(a.id,b.id);
 perform sdel_private.v3_audit(a.crew_id,'object_merge',a.id,jsonb_build_object('source',to_jsonb(a),'target',to_jsonb(b),'plans',old_plans),
 jsonb_build_object('target_id',b.id,'plans',new_plans));
end; $$;

-- Recovery is scoped to a single company, never a shared password or
-- leader-controlled impersonation. The worker alone holds the random secret.
-- A replacement device receives a fresh Supabase anonymous identity; old
-- membership is revoked, audit actors and snapshots are preserved.
create function public.v3_issue_recovery(p_crew uuid) returns text
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); token text;
begin
 if not sdel_private.v3_anon_actor(actor) or not exists(select 1 from public.crew_members
  where crew_id=p_crew and user_id=actor and active and role in ('master','assistant')) then raise insufficient_privilege; end if;
 perform sdel_private.v3_assert_active_member(p_crew,actor);
 token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 insert into sdel_private.v3_recovery_keys(crew_id,user_id,token_hash,expires_at)
 values(p_crew,actor,sha256(convert_to(token,'UTF8')),now()+interval '180 days')
 on conflict(crew_id,user_id) do update set token_hash=excluded.token_hash,expires_at=excluded.expires_at,used_at=null,used_by=null;
 return token;
end; $$;
create function public.v3_recover(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); t text:=btrim(p_token); k sdel_private.v3_recovery_keys%rowtype; role_prior public.crew_role; n text;
begin
 if not sdel_private.v3_anon_actor(actor) then raise insufficient_privilege; end if;
 if t is null or t !~ '^[a-f0-9]{64}$' then return jsonb_build_object('status','invalid'); end if;
 if not sdel_private.v3_secret_allowed(actor) then return jsonb_build_object('status','limited'); end if;
 perform 1 from auth.users where id=actor for update;
 select * into k from sdel_private.v3_recovery_keys where token_hash=sha256(convert_to(t,'UTF8')) for update;
 if not found then return jsonb_build_object('status','invalid'); end if;
 if k.used_by=actor and exists(select 1 from public.crew_members where crew_id=k.crew_id and user_id=actor and active)
 then return jsonb_build_object('status','recovered','crew_id',k.crew_id); end if;
 if k.user_id=actor or k.used_at is not null or k.expires_at<=statement_timestamp() then return jsonb_build_object('status','invalid'); end if;
 if exists(select 1 from public.crew_members where user_id=actor) then return jsonb_build_object('status','already_member'); end if;
 select role into role_prior from public.crew_members where crew_id=k.crew_id and user_id=k.user_id and active for update;
 if not found or role_prior not in ('master','assistant') then return jsonb_build_object('status','invalid'); end if;
 select name into n from public.profiles where id=k.user_id;
 if n is null then return jsonb_build_object('status','invalid'); end if;
 insert into public.profiles(id,name) values(actor,n);
 insert into public.crew_members(crew_id,user_id,role) values(k.crew_id,actor,role_prior);
 update public.crew_members set active=false where crew_id=k.crew_id and user_id=k.user_id;
 update sdel_private.crew_reports set owner_id=actor where crew_id=k.crew_id and owner_id=k.user_id;
 update sdel_private.crew_report_people p set user_id=actor from sdel_private.crew_reports r
 where r.id=p.report_id and r.crew_id=k.crew_id and p.user_id=k.user_id;
 update sdel_private.crew_proposals p set proposer_id=actor from sdel_private.crew_reports r
 where r.id=p.report_id and r.crew_id=k.crew_id and p.proposer_id=k.user_id;
 update sdel_private.crew_notifications n set recipient_id=actor from sdel_private.crew_reports r
 where r.id=n.report_id and r.crew_id=k.crew_id and n.recipient_id=k.user_id;
 update public.work_entries e set owner_id=actor from public.work_objects o
 where o.id=e.object_id and o.crew_id=k.crew_id and e.owner_id=k.user_id;
 update public.work_history h set owner_id=actor from public.work_entries e join public.work_objects o on o.id=e.object_id
 where h.entry_id=e.id and o.crew_id=k.crew_id and h.owner_id=k.user_id and e.owner_id=actor;
 update sdel_private.v3_recovery_keys set used_at=now(),used_by=actor where crew_id=k.crew_id and user_id=k.user_id;
 insert into sdel_private.v3_recovery_transfers(crew_id,old_user_id,new_user_id) values(k.crew_id,k.user_id,actor);
 perform sdel_private.v3_audit(k.crew_id,'recovery',actor,jsonb_build_object('user_id',k.user_id),jsonb_build_object('user_id',actor));
 update sdel_private.v3_secret_attempts set window_start='-infinity',attempts=1 where user_id=actor;
 return jsonb_build_object('status','recovered','crew_id',k.crew_id);
end; $$;

-- Do not let old recovered identities reactivate themselves with the legacy
-- invitation endpoints. A new user can still join by either 2.0 or 3.0.
create function sdel_private.v3_block_recovered_membership() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.active and exists(select 1 from sdel_private.v3_recovery_transfers r where r.crew_id=new.crew_id and r.old_user_id=new.user_id)
 then raise insufficient_privilege using message='Recovered identity cannot rejoin this company'; end if;
 return new;
end; $$;
create trigger v3_block_recovered_membership before insert or update on public.crew_members
for each row execute function sdel_private.v3_block_recovered_membership();

-- Scope these guards to the existing crew-linked writes. They close a race:
-- old device checks membership, then another device recovers before write.
-- Never block an administrative migration lacking a JWT.
create function sdel_private.v3_guard_crew_write() returns trigger
language plpgsql set search_path='' as $$
declare actor uuid:=auth.uid(); c uuid; o public.work_objects%rowtype;
begin
 if actor is null then return new; end if;
 if tg_table_name='crew_reports' then
  c:=new.crew_id;
  if tg_op='INSERT' or new.object_id is distinct from old.object_id then
   select * into o from public.work_objects where id=new.object_id and crew_id=c for share;
   if not found or o.archived_at is not null or o.merged_into is not null then raise insufficient_privilege; end if;
  end if;
 elsif tg_table_name in ('work_entries','crew_comments','crew_plans') then
  if new.object_id is null then return new; end if;
  select * into o from public.work_objects where id=new.object_id for share;
  if not found then raise insufficient_privilege; end if;
  c:=o.crew_id;
  if tg_table_name='work_entries' and (tg_op='INSERT' or new.object_id is distinct from old.object_id) and o.archived_at is not null then raise insufficient_privilege; end if;
  if tg_table_name='crew_comments' and o.merged_into is not null then raise insufficient_privilege; end if;
 else
  select crew_id into c from sdel_private.crew_reports where id=new.report_id;
 end if;
 if c is null then raise insufficient_privilege; end if;
 perform sdel_private.v3_assert_active_member(c,actor);
 if tg_table_name='crew_report_people' and tg_op='INSERT' then
  perform sdel_private.v3_assert_active_member(c,new.user_id);
 end if;
 return new;
end; $$;
create trigger v3_guard_reports before insert or update on sdel_private.crew_reports for each row execute function sdel_private.v3_guard_crew_write();
create trigger v3_guard_people before insert or update on sdel_private.crew_report_people for each row execute function sdel_private.v3_guard_crew_write();
create trigger v3_guard_proposals before insert or update on sdel_private.crew_proposals for each row execute function sdel_private.v3_guard_crew_write();
create trigger v3_guard_notifications before insert or update on sdel_private.crew_notifications for each row execute function sdel_private.v3_guard_crew_write();
create trigger v3_guard_legacy before insert or update on public.work_entries for each row execute function sdel_private.v3_guard_crew_write();
create trigger v3_guard_comments before insert or update on sdel_private.crew_comments for each row execute function sdel_private.v3_guard_crew_write();
create trigger v3_guard_plans before insert or update on sdel_private.crew_plans for each row execute function sdel_private.v3_guard_crew_write();

revoke execute on function sdel_private.v3_audit(uuid,text,uuid,jsonb,jsonb),sdel_private.v3_secret_allowed(uuid),
 sdel_private.v3_anon_actor(uuid),sdel_private.v3_assert_active_member(uuid,uuid),sdel_private.v3_block_recovered_membership(),sdel_private.v3_guard_crew_write()
 from public,anon,authenticated;
revoke execute on function public.v3_company_state(uuid),public.v3_catalog_upsert(uuid,text,text,bigint,boolean),
 public.v3_issue_invite(uuid,text),public.v3_cancel_invite(uuid),public.v3_claim_invite(text),
 public.v3_create_object(uuid,text),public.v3_rename_object(uuid,text),public.v3_merge_objects(uuid,uuid),
 public.v3_issue_recovery(uuid),public.v3_recover(text) from public,anon,authenticated;
grant execute on function public.v3_company_state(uuid),public.v3_catalog_upsert(uuid,text,text,bigint,boolean),
 public.v3_issue_invite(uuid,text),public.v3_cancel_invite(uuid),public.v3_claim_invite(text),
 public.v3_create_object(uuid,text),public.v3_rename_object(uuid,text),public.v3_merge_objects(uuid,uuid),
 public.v3_issue_recovery(uuid),public.v3_recover(text) to authenticated;
commit;
