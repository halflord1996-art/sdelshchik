begin;

-- Deliberately separate namespace; hosted projects should not expose it through PostgREST.
create schema sdel_feedback_private;
revoke all on schema sdel_feedback_private from public, anon, authenticated;

create table sdel_feedback_private.admins (
 user_id uuid primary key references auth.users(id) on delete cascade
);
create table sdel_feedback_private.bot_readers (
 user_id uuid primary key references auth.users(id) on delete cascade
);
create table sdel_feedback_private.feedback (
 id uuid primary key default gen_random_uuid(),
 user_id uuid references auth.users(id) on delete set null,
 category text not null check(category in ('bug','improvement','profession','review')),
 message text not null check(char_length(btrim(message)) between 1 and 2000),
 app_version text not null check(char_length(btrim(app_version)) between 1 and 64),
 screenshot_path text unique,
 status text not null default 'new' check(status in ('new','reviewing','in_progress','fixed','rejected')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index app_feedback_by_user on sdel_feedback_private.feedback(user_id,created_at desc);
create index app_feedback_queue on sdel_feedback_private.feedback(created_at desc,id desc);
create index app_feedback_queue_by_status on sdel_feedback_private.feedback(status,created_at desc,id desc);
create table sdel_feedback_private.status_history (
 feedback_id uuid not null references sdel_feedback_private.feedback(id),
 changed_by uuid references auth.users(id) on delete set null,
 old_status text not null, new_status text not null,
 created_at timestamptz not null default now()
);
alter table sdel_feedback_private.admins enable row level security;
alter table sdel_feedback_private.bot_readers enable row level security;
alter table sdel_feedback_private.feedback enable row level security;
alter table sdel_feedback_private.status_history enable row level security;
revoke all on all tables in schema sdel_feedback_private from public, anon, authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('app-feedback-screenshots','app-feedback-screenshots',false,5242880,
 array['image/png','image/jpeg','image/webp']);

-- Explicitly allow only non-anonymous, individually provisioned accounts for privileged roles.
create function public.app_feedback_is_admin() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from sdel_feedback_private.admins a join auth.users u on u.id=a.user_id
 where a.user_id=(select auth.uid()) and not u.is_anonymous);
$$;

create function sdel_feedback_private.valid_path(p_path text,p_user uuid) returns boolean
language sql immutable set search_path='' as $$
 select coalesce(split_part(p_path,'/',1)=p_user::text and p_path ~
 '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](png|jpg|jpeg|webp)$',false);
$$;
create function sdel_feedback_private.can_upload(p_path text,p_owner text) returns boolean
language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
 if actor is null or p_owner is distinct from actor::text or not sdel_feedback_private.valid_path(p_path,actor) then return false; end if;
 perform pg_advisory_xact_lock(hashtextextended('app-feedback-upload:'||actor::text,0));
 return (select count(*)<8 from storage.objects where bucket_id='app-feedback-screenshots'
  and owner_id=actor::text and created_at>=now()-interval '1 day');
end; $$;
create function sdel_feedback_private.can_read_screenshot(p_path text) returns boolean
language sql stable security definer set search_path='' as $$
 select public.app_feedback_is_admin() and exists(select 1 from sdel_feedback_private.feedback where screenshot_path=p_path);
$$;
revoke all on all functions in schema sdel_feedback_private from public, anon, authenticated;
grant usage on schema sdel_feedback_private to authenticated;
grant execute on function sdel_feedback_private.can_upload(text,text),sdel_feedback_private.can_read_screenshot(text) to authenticated;
-- Both permissive and scoped restrictive rules: existing generic policies cannot open this bucket.
create policy app_feedback_upload on storage.objects for insert to authenticated
 with check(bucket_id='app-feedback-screenshots' and sdel_feedback_private.can_upload(name,owner_id));
create policy app_feedback_upload_guard on storage.objects as restrictive for insert to authenticated
 with check(case when bucket_id='app-feedback-screenshots' then sdel_feedback_private.can_upload(name,owner_id) else true end);
create policy app_feedback_read on storage.objects for select to authenticated
 using(bucket_id='app-feedback-screenshots' and sdel_feedback_private.can_read_screenshot(name));
create policy app_feedback_read_guard on storage.objects as restrictive for select to authenticated
 using(case when bucket_id='app-feedback-screenshots' then sdel_feedback_private.can_read_screenshot(name) else true end);
create policy app_feedback_no_client_update on storage.objects as restrictive for update to authenticated,anon
 using(bucket_id<>'app-feedback-screenshots') with check(bucket_id<>'app-feedback-screenshots');
create policy app_feedback_no_client_delete on storage.objects as restrictive for delete to authenticated,anon
 using(bucket_id<>'app-feedback-screenshots');
create policy app_feedback_no_unauthenticated_upload on storage.objects as restrictive for insert to anon
 with check(bucket_id<>'app-feedback-screenshots');
create policy app_feedback_no_unauthenticated_read on storage.objects as restrictive for select to anon
 using(bucket_id<>'app-feedback-screenshots');

create function public.submit_app_feedback(p_category text,p_message text,p_app_version text,p_screenshot_path text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); feedback_id uuid; msg text:=btrim(p_message); ver text:=btrim(p_app_version);
        expected_mime text;
begin
 if actor is null or not exists(select 1 from auth.users where id=actor) then raise insufficient_privilege; end if;
 if p_category is null or p_category not in ('bug','improvement','profession','review')
   or msg is null or char_length(msg) not between 1 and 2000 or msg !~ '[^[:space:]]'
   or ver is null or char_length(ver) not between 1 and 64 or ver ~ '[[:cntrl:]]'
 then raise invalid_parameter_value using message='Invalid feedback'; end if;
 perform pg_advisory_xact_lock(hashtextextended('app-feedback-submit:'||actor::text,0));
 if p_screenshot_path is not null then
  if not sdel_feedback_private.valid_path(p_screenshot_path,actor) then raise insufficient_privilege; end if;
  select f.id into feedback_id from sdel_feedback_private.feedback f where f.screenshot_path=p_screenshot_path
   and f.user_id=actor and f.category=p_category and f.message=msg and f.app_version=ver;
  if found then return feedback_id; end if;
  expected_mime:=case when p_screenshot_path like '%.png' then 'image/png'
   when p_screenshot_path like '%.webp' then 'image/webp' else 'image/jpeg' end;
  if not exists(select 1 from storage.objects o where o.bucket_id='app-feedback-screenshots'
   and o.name=p_screenshot_path and o.owner_id=actor::text and o.metadata->>'mimetype'=expected_mime
   and case when o.metadata->>'size' ~ '^[0-9]{1,10}$' then (o.metadata->>'size')::bigint between 1 and 5242880 else false end)
  then raise invalid_parameter_value using message='Screenshot was not uploaded'; end if;
 else
  select f.id into feedback_id from sdel_feedback_private.feedback f where f.user_id=actor and f.screenshot_path is null
   and f.category=p_category and f.message=msg and f.app_version=ver and f.created_at>=now()-interval '2 minutes'
   order by f.created_at desc limit 1;
  if found then return feedback_id; end if;
 end if;
 if (select count(*) from sdel_feedback_private.feedback where user_id=actor and created_at>=now()-interval '1 hour')>=5
 or (select count(*) from sdel_feedback_private.feedback where user_id=actor and created_at>=now()-interval '1 day')>=20
 then raise sqlstate 'PT429' using message='Feedback rate limit reached'; end if;
 insert into sdel_feedback_private.feedback(user_id,category,message,app_version,screenshot_path)
 values(actor,p_category,msg,ver,p_screenshot_path) returning id into feedback_id;
 return feedback_id;
end; $$;

create function public.list_app_feedback(p_status text default null,p_limit int default 50,p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.app_feedback_is_admin() then raise insufficient_privilege; end if;
 if (p_status is not null and p_status not in ('new','reviewing','in_progress','fixed','rejected'))
   or p_limit is null or p_limit not between 1 and 100 or p_offset is null or p_offset<0 then raise invalid_parameter_value; end if;
 return coalesce((select jsonb_agg(to_jsonb(f) order by f.created_at desc,f.id desc)
  from (select * from sdel_feedback_private.feedback where p_status is null or status=p_status
    order by created_at desc,id desc limit p_limit offset p_offset) f),'[]'::jsonb);
end; $$;

create function public.update_app_feedback_status(p_id uuid,p_status text)
returns void language plpgsql security definer set search_path='' as $$
declare prev text;
begin
 if not public.app_feedback_is_admin() then raise insufficient_privilege; end if;
 if p_status is null or p_status not in ('new','reviewing','in_progress','fixed','rejected') then raise invalid_parameter_value; end if;
 select status into prev from sdel_feedback_private.feedback where id=p_id for update;
 if not found then raise no_data_found; end if;
 if prev=p_status then return; end if;
 update sdel_feedback_private.feedback set status=p_status,updated_at=now() where id=p_id;
 insert into sdel_feedback_private.status_history(feedback_id,changed_by,old_status,new_status)
 values(p_id,auth.uid(),prev,p_status);
end; $$;

-- Optional no-secret-in-browser route for a dedicated Supabase Auth bot identity.
-- Excludes author identity and screenshot metadata; cannot update status or view storage.
create function public.list_app_feedback_for_bot(p_status text default 'new',p_limit int default 50,p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not exists(select 1 from sdel_feedback_private.bot_readers a join auth.users u on u.id=a.user_id
  where a.user_id=auth.uid() and not u.is_anonymous) then raise insufficient_privilege; end if;
 if (p_status is not null and p_status not in ('new','reviewing','in_progress','fixed','rejected'))
   or p_limit is null or p_limit not between 1 and 100 or p_offset is null or p_offset<0 then raise invalid_parameter_value; end if;
 return coalesce((select jsonb_agg(to_jsonb(f) order by f.created_at desc,f.id desc)
  from (select id,category,message,app_version,status,created_at,updated_at from sdel_feedback_private.feedback
    where p_status is null or status=p_status order by created_at desc,id desc limit p_limit offset p_offset) f),'[]'::jsonb);
end; $$;

revoke execute on function public.app_feedback_is_admin(), public.submit_app_feedback(text,text,text,text),
 public.list_app_feedback(text,int,int),public.update_app_feedback_status(uuid,text),
 public.list_app_feedback_for_bot(text,int,int) from public,anon,authenticated;
grant execute on function public.app_feedback_is_admin(),public.submit_app_feedback(text,text,text,text),
 public.list_app_feedback(text,int,int),public.update_app_feedback_status(uuid,text),
 public.list_app_feedback_for_bot(text,int,int) to authenticated;
commit;

