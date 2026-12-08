begin;
create table sdel_private.device_invites (
 crew_id uuid primary key references public.crews,
 code_hash bytea unique not null,
 role public.crew_role not null check(role in ('master','assistant')),
 expires_at timestamptz not null,
 issuer uuid not null references auth.users,
 used_at timestamptz
);
create table sdel_private.device_invite_attempts (
 user_id uuid primary key references auth.users,
 window_start timestamptz not null,
 attempts int not null check(attempts between 1 and 9)
);
alter table sdel_private.device_invites enable row level security;
alter table sdel_private.device_invite_attempts enable row level security;
revoke all on sdel_private.device_invites, sdel_private.device_invite_attempts from public, anon, authenticated;

-- An anonymous device can join, but only a verified organizer can create a crew.
create or replace function public.create_crew(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare actor uuid:=auth.uid(); c uuid;
begin
 if not exists(select 1 from auth.users u where u.id=actor and u.email_confirmed_at is not null and u.email is not null)
 then raise insufficient_privilege; end if;
 insert into public.crews(name) values(btrim(p_name)) returning id into c;
 insert into public.crew_members(crew_id,user_id,role) values(c,actor,'lead');
 return c;
end; $$;

create function sdel_private.device_workspace_allowed() returns boolean
language sql stable security definer set search_path = '' as $$
 select exists(select 1 from auth.users u where u.id=auth.uid() and u.email_confirmed_at is not null and u.email is not null)
 or exists(select 1 from public.crew_members m where m.user_id=auth.uid() and m.active);
$$;
revoke execute on function sdel_private.device_workspace_allowed() from public, anon, authenticated;
grant execute on function sdel_private.device_workspace_allowed() to authenticated;
create policy device_profile_insert on public.profiles as restrictive for insert to authenticated
 with check((select sdel_private.device_workspace_allowed()));
create policy device_profile_update on public.profiles as restrictive for update to authenticated
 using((select sdel_private.device_workspace_allowed())) with check((select sdel_private.device_workspace_allowed()));
create policy device_finance_insert on public.personal_finance as restrictive for insert to authenticated
 with check((select sdel_private.device_workspace_allowed()));
create policy device_finance_update on public.personal_finance as restrictive for update to authenticated
 using((select sdel_private.device_workspace_allowed())) with check((select sdel_private.device_workspace_allowed()));
create or replace function sdel_private.can_write_object(o uuid) returns boolean
language sql stable security definer set search_path = '' as $$
 select case when o is null then sdel_private.device_workspace_allowed()
 else exists(select 1 from public.work_objects ob where ob.id=o and ob.archived_at is null and sdel_private.has_crew(ob.crew_id,false)) end;
$$;

create function public.rotate_crew_device_code(p_crew uuid,p_role public.crew_role) returns text
language plpgsql security definer set search_path = '' as $$
declare token text; alphabet constant text:='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; payload bigint; source bytea; i int;
begin
 if not sdel_private.has_crew(p_crew,true) or p_role is null or p_role not in ('master','assistant')
 then raise insufficient_privilege; end if;
 -- Serialize changes for this crew; do not keep plaintext codes in the database.
 perform 1 from public.crews where id=p_crew for update;
 loop
  source:=uuid_send(gen_random_uuid()); payload:=0; token:='';
  for i in 0..4 loop payload:=(payload<<8) | get_byte(source,i); end loop;
  for i in 0..7 loop token:=substr(alphabet,((payload>>(35-5*i)) & 31)::int+1,1)||token; end loop;
  begin
   insert into sdel_private.device_invites as d(crew_id,code_hash,role,expires_at,issuer)
   values(p_crew,sha256(convert_to(token,'UTF8')),p_role,now()+interval '24 hours',auth.uid())
   on conflict(crew_id) do update set code_hash=excluded.code_hash, role=excluded.role,
      expires_at=excluded.expires_at, issuer=excluded.issuer, used_at=null;
   return token;
  exception when unique_violation then null;
  end;
 end loop;
end; $$;

create function public.cancel_crew_device_code(p_crew uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
 if not sdel_private.has_crew(p_crew,true) then raise insufficient_privilege; end if;
 perform 1 from public.crews where id=p_crew for update;
 update sdel_private.device_invites set used_at=now() where crew_id=p_crew and used_at is null;
end; $$;

create function public.join_crew_device_code(p_code text,p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid:=auth.uid(); code text:=upper(btrim(p_code)); i sdel_private.device_invites%rowtype;
        name text:=btrim(p_name); n int;
begin
 if actor is null then raise insufficient_privilege; end if;
 if code is null or code !~ '^[A-HJ-NP-Z2-9]{8}$' or name is null or char_length(name) not between 1 and 80
 then return jsonb_build_object('status','invalid'); end if;
 insert into sdel_private.device_invite_attempts as a values(actor,statement_timestamp(),1)
 on conflict(user_id) do update set
 attempts=case when a.window_start<=statement_timestamp()-interval '15 minutes' then 1 else least(a.attempts+1,9) end,
 window_start=case when a.window_start<=statement_timestamp()-interval '15 minutes' then statement_timestamp() else a.window_start end
 returning attempts into n;
 if n>8 then return jsonb_build_object('status','limited'); end if;
 select * into i from sdel_private.device_invites
  where code_hash=sha256(convert_to(code,'UTF8')) and expires_at>statement_timestamp() and used_at is null for update;
 if not found or not exists(select 1 from public.crew_members m
   where m.crew_id=i.crew_id and m.user_id=i.issuer and m.role='lead' and m.active)
 then return jsonb_build_object('status','invalid'); end if;
 if exists(select 1 from public.crew_members m where m.crew_id=i.crew_id and m.user_id=actor and m.active)
 then return jsonb_build_object('status','already_member','crew_id',i.crew_id); end if;
 insert into public.profiles(id,name) values(actor,name) on conflict(id) do nothing;
 insert into public.crew_members as m(crew_id,user_id,role) values(i.crew_id,actor,i.role)
 on conflict(crew_id,user_id) do update set active=true,role=excluded.role where not m.active and m.role<>'lead';
 if not found then return jsonb_build_object('status','invalid'); end if;
 update sdel_private.device_invites set used_at=now() where crew_id=i.crew_id;
 update sdel_private.device_invite_attempts set window_start='-infinity',attempts=1 where user_id=actor;
 return jsonb_build_object('status','joined','crew_id',i.crew_id);
end; $$;

revoke execute on function public.rotate_crew_device_code(uuid,public.crew_role), public.cancel_crew_device_code(uuid),
 public.join_crew_device_code(text,text) from public, anon, authenticated;
grant execute on function public.rotate_crew_device_code(uuid,public.crew_role), public.cancel_crew_device_code(uuid),
 public.join_crew_device_code(text,text) to authenticated;
commit;
