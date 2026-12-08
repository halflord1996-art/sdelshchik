begin;
create schema sdel_private;
revoke all on schema sdel_private from public, anon, authenticated;
grant usage on schema sdel_private to authenticated;

create type public.crew_role as enum ('master','assistant','lead');
create table public.profiles (
  id uuid primary key references auth.users(id),
  name text not null check(length(btrim(name)) between 1 and 80)
);
create table public.crews (
  id uuid primary key default gen_random_uuid(),
  name text not null check(length(btrim(name)) between 1 and 100)
);
create table public.crew_members (
  crew_id uuid references public.crews, user_id uuid references auth.users,
  role public.crew_role not null, active boolean not null default true,
  primary key (crew_id,user_id)
);
create table public.work_objects (
  id uuid primary key default gen_random_uuid(),
  crew_id uuid references public.crews not null,
  name text not null check(length(btrim(name)) between 1 and 120),
  archived_at timestamptz,
  unique (id, crew_id)
);
create table public.work_entries (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users,
  object_id uuid references public.work_objects,
  kind text not null check(length(btrim(kind)) between 1 and 100),
  quantity int not null check(quantity between 1 and 100000),
  note text not null default '' check(length(note)<=280),
  work_date date not null, version int not null default 1,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.work_history (
  entry_id uuid references public.work_entries not null,
  version int not null, owner_id uuid references auth.users not null,
  snapshot jsonb not null, changed_at timestamptz not null default now(),
  primary key(entry_id,version)
);
create table public.personal_finance (
  owner_id uuid not null references auth.users,
  item_key text not null check(length(item_key) between 1 and 120),
  amount_kopecks bigint not null check(amount_kopecks between 0 and 1000000000000),
  primary key(owner_id,item_key)
);
create table sdel_private.crew_invites (
  token_hash bytea primary key,
  crew_id uuid not null references public.crews,
  email text not null, role public.crew_role not null check(role<>'lead'),
  expires_at timestamptz not null, accepted_at timestamptz,
  issuer uuid not null references auth.users
);
create index crew_member_user on public.crew_members(user_id,crew_id) where active;
create index object_crew on public.work_objects(crew_id);
create index work_owner on public.work_entries(owner_id);
create index work_object on public.work_entries(object_id,work_date);

create function sdel_private.has_crew(c uuid, leads_only boolean default false) returns boolean
language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.crew_members m
 where m.crew_id=c and m.user_id=auth.uid() and m.active and (not leads_only or m.role='lead'));
$$;
create function sdel_private.can_read_object(o uuid) returns boolean
language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.work_objects ob where ob.id=o and sdel_private.has_crew(ob.crew_id,false));
$$;
create function sdel_private.can_write_object(o uuid) returns boolean
language sql stable security definer set search_path = '' as $$
 select o is null or exists(select 1 from public.work_objects ob where ob.id=o and ob.archived_at is null and sdel_private.has_crew(ob.crew_id,false));
$$;
create function sdel_private.same_crew(other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.crew_members m where m.user_id=other and m.active and sdel_private.has_crew(m.crew_id,false));
$$;
revoke execute on all functions in schema sdel_private from public, anon, authenticated;
grant execute on function sdel_private.has_crew(uuid,boolean), sdel_private.can_read_object(uuid), sdel_private.same_crew(uuid) to authenticated;

alter table public.profiles enable row level security;
alter table public.crews enable row level security;
alter table public.crew_members enable row level security;
alter table public.work_objects enable row level security;
alter table public.work_entries enable row level security;
alter table public.work_history enable row level security;
alter table public.personal_finance enable row level security;
alter table sdel_private.crew_invites enable row level security;

revoke all on public.profiles, public.crews, public.crew_members, public.work_objects,
 public.work_entries, public.work_history, public.personal_finance from public, anon, authenticated;
grant select on public.profiles, public.crews, public.crew_members, public.work_objects,
 public.work_entries, public.work_history, public.personal_finance to authenticated;
grant insert,update on public.profiles, public.personal_finance to authenticated;

create policy profile_read on public.profiles for select to authenticated using (id=(select auth.uid()) or sdel_private.same_crew(id));
create policy profile_add on public.profiles for insert to authenticated with check(id=(select auth.uid()));
create policy profile_edit on public.profiles for update to authenticated using(id=(select auth.uid())) with check(id=(select auth.uid()));
create policy crew_read on public.crews for select to authenticated using(sdel_private.has_crew(id,false));
create policy members_read on public.crew_members for select to authenticated using(sdel_private.has_crew(crew_id,false));
create policy objects_read on public.work_objects for select to authenticated using(sdel_private.has_crew(crew_id,false));
create policy entries_read on public.work_entries for select to authenticated using(owner_id=(select auth.uid()) or sdel_private.can_read_object(object_id));
create policy history_read on public.work_history for select to authenticated using(owner_id=(select auth.uid()));
create policy finance_owner on public.personal_finance for all to authenticated
 using(owner_id=(select auth.uid())) with check(owner_id=(select auth.uid()));

create function public.create_crew(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare actor uuid:=auth.uid(); c uuid;
begin
 if actor is null then raise insufficient_privilege; end if;
 insert into public.crews(name) values(btrim(p_name)) returning id into c;
 insert into public.crew_members(crew_id,user_id,role) values(c,actor,'lead');
 return c;
end; $$;

create function public.invite_crew_member(p_crew uuid,p_email text,p_role public.crew_role) returns text
language plpgsql security definer set search_path = '' as $$
declare token text; email_normal text:=lower(btrim(p_email));
begin
 if not sdel_private.has_crew(p_crew,true) or p_role is null or p_role='lead' then raise insufficient_privilege; end if;
 if email_normal is null or length(email_normal)>254 or email_normal !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
   raise invalid_parameter_value;
 end if;
 token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 insert into sdel_private.crew_invites values(sha256(convert_to(token,'UTF8')),p_crew,email_normal,p_role,now()+interval '72 hours',null,auth.uid());
 return token;
end; $$;

create function public.accept_crew_invite(p_token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare actor uuid:=auth.uid(); e text; i sdel_private.crew_invites%rowtype;
begin
 if actor is null or p_token is null or p_token !~ '^[a-f0-9]{64}$' then raise insufficient_privilege; end if;
 select lower(btrim(u.email)) into e from auth.users u where u.id=actor and u.email_confirmed_at is not null;
 select * into i from sdel_private.crew_invites t
   where t.token_hash=sha256(convert_to(p_token,'UTF8')) and t.accepted_at is null and t.expires_at>now() for update;
 if not found or e is null or e<>i.email or not exists(
   select 1 from public.crew_members m where m.crew_id=i.crew_id and m.user_id=i.issuer and m.active and m.role='lead'
 ) then raise insufficient_privilege; end if;
 insert into public.crew_members as m(crew_id,user_id,role) values(i.crew_id,actor,i.role)
 on conflict (crew_id,user_id) do update set active=true,role=excluded.role where not m.active;
 update sdel_private.crew_invites set accepted_at=now() where token_hash=i.token_hash;
 return i.crew_id;
end; $$;

create function public.revoke_crew_member(p_crew uuid,p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
 if not sdel_private.has_crew(p_crew,true) or p_user is not distinct from auth.uid() then raise insufficient_privilege; end if;
 update public.crew_members set active=false where crew_id=p_crew and user_id=p_user and role<>'lead';
 update sdel_private.crew_invites i set accepted_at=now() from auth.users u
   where i.crew_id=p_crew and u.id=p_user and lower(btrim(u.email))=i.email and i.accepted_at is null;
end; $$;

create function public.create_work_object(p_crew uuid,p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare o uuid;
begin
 if not sdel_private.has_crew(p_crew,true) then raise insufficient_privilege; end if;
 insert into public.work_objects(crew_id,name) values(p_crew,btrim(p_name)) returning id into o;
 return o;
end; $$;

create function public.set_object_archive(p_object uuid,p_archive boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
 if p_archive is null then raise invalid_parameter_value; end if;
 update public.work_objects set archived_at=case when p_archive then coalesce(archived_at,now()) else null end
 where id=p_object and sdel_private.has_crew(crew_id,true);
 if not found then raise insufficient_privilege; end if;
end; $$;

create function public.add_work_entry(p_object uuid,p_kind text,p_quantity int,p_note text,p_day date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare row_saved public.work_entries%rowtype;
begin
 if auth.uid() is null or not sdel_private.can_write_object(p_object) then raise insufficient_privilege; end if;
 insert into public.work_entries(owner_id,object_id,kind,quantity,note,work_date)
 values(auth.uid(),p_object,btrim(p_kind),p_quantity,coalesce(btrim(p_note),''),p_day) returning * into row_saved;
 insert into public.work_history(entry_id,version,owner_id,snapshot) values(row_saved.id,1,auth.uid(),to_jsonb(row_saved));
 return row_saved.id;
end; $$;

create function public.revise_work_entry(p_id uuid,p_expected_version int,p_quantity int,p_note text) returns int
language plpgsql security definer set search_path = '' as $$
declare row_saved public.work_entries%rowtype;
begin
 select * into row_saved from public.work_entries where id=p_id and owner_id=auth.uid() for update;
 if not found or not sdel_private.can_write_object(row_saved.object_id) then raise insufficient_privilege; end if;
 if row_saved.version is distinct from p_expected_version then raise serialization_failure; end if;
 update public.work_entries set quantity=p_quantity,note=coalesce(btrim(p_note),''),version=version+1,updated_at=now()
 where id=row_saved.id returning * into row_saved;
 insert into public.work_history(entry_id,version,owner_id,snapshot) values(row_saved.id,row_saved.version,auth.uid(),to_jsonb(row_saved));
 return row_saved.version;
end; $$;

revoke execute on function public.create_crew(text), public.invite_crew_member(uuid,text,public.crew_role),
 public.accept_crew_invite(text), public.revoke_crew_member(uuid,uuid), public.create_work_object(uuid,text),
 public.set_object_archive(uuid,boolean), public.add_work_entry(uuid,text,int,text,date), public.revise_work_entry(uuid,int,int,text)
 from public, anon, authenticated;
grant execute on function public.create_crew(text), public.invite_crew_member(uuid,text,public.crew_role),
 public.accept_crew_invite(text), public.revoke_crew_member(uuid,uuid), public.create_work_object(uuid,text),
 public.set_object_archive(uuid,boolean), public.add_work_entry(uuid,text,int,text,date), public.revise_work_entry(uuid,int,int,text)
 to authenticated;

commit;
