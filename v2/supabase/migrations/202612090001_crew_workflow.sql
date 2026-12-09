begin;
-- Work reports are canonical crew records; no direct API access to rates or history.
create table sdel_private.crew_reports (
 id uuid primary key default gen_random_uuid(), crew_id uuid not null references public.crews,
 object_id uuid not null, owner_id uuid not null references auth.users,
 work_date date not null, note text not null, items jsonb not null, version int not null default 1,
 client_key uuid not null, created_at timestamptz not null default now(),
 foreign key(object_id,crew_id) references public.work_objects(id,crew_id),
 unique(crew_id,owner_id,client_key)
);
create index crew_reports_feed on sdel_private.crew_reports(crew_id,work_date desc,id);
create table sdel_private.crew_report_people (
 report_id uuid not null references sdel_private.crew_reports,
 user_id uuid not null references auth.users,
 status text not null check(status in ('pending','confirmed')),
 primary key(report_id,user_id)
);
create table sdel_private.crew_report_history (
 report_id uuid not null references sdel_private.crew_reports,
 version int not null, actor_id uuid not null references auth.users,
 snapshot jsonb not null, created_at timestamptz not null default now(),
 primary key(report_id,version)
);
create table sdel_private.crew_proposals (
 id uuid primary key default gen_random_uuid(),
 report_id uuid not null references sdel_private.crew_reports,
 proposer_id uuid not null references auth.users,
 base_version int not null, items jsonb not null, note text not null, client_key uuid not null,
 status text not null default 'pending' check(status in ('pending','accepted','rejected','superseded')),
 created_at timestamptz not null default now(), resolved_at timestamptz,
 unique(report_id,proposer_id,client_key)
);
create unique index crew_one_pending_proposal
 on sdel_private.crew_proposals(report_id,proposer_id) where status='pending';
create table sdel_private.crew_notifications (
 id uuid primary key default gen_random_uuid(),
 report_id uuid not null references sdel_private.crew_reports,
 proposal_id uuid references sdel_private.crew_proposals,
 recipient_id uuid not null references auth.users, actor_id uuid not null references auth.users,
 kind text not null, created_at timestamptz not null default now(), read_at timestamptz
);
create index crew_notifications_inbox on sdel_private.crew_notifications(recipient_id,created_at desc);
create table sdel_private.crew_plans (
 object_id uuid not null references public.work_objects,
 kind text not null, quantity numeric not null, unit text not null, active boolean not null default true,
 primary key(object_id,kind,unit)
);
create table sdel_private.crew_comments (
 id uuid primary key default gen_random_uuid(), object_id uuid not null references public.work_objects,
 author_id uuid not null references auth.users, body text not null, created_at timestamptz not null default now()
);
create index crew_comments_object on sdel_private.crew_comments(object_id,created_at);
alter table sdel_private.crew_reports enable row level security;
alter table sdel_private.crew_report_people enable row level security;
alter table sdel_private.crew_report_history enable row level security;
alter table sdel_private.crew_proposals enable row level security;
alter table sdel_private.crew_notifications enable row level security;
alter table sdel_private.crew_plans enable row level security;
alter table sdel_private.crew_comments enable row level security;
revoke all on sdel_private.crew_reports,sdel_private.crew_report_people,sdel_private.crew_report_history,
 sdel_private.crew_proposals,sdel_private.crew_notifications,sdel_private.crew_plans,sdel_private.crew_comments
 from public,anon,authenticated;

create function sdel_private.crew_clean_items(p_items jsonb,p_prices boolean) returns jsonb
language plpgsql immutable set search_path='' as $$
declare x jsonb; out_items jsonb:='[]'; k text; u text; q numeric; price numeric;
begin
 if jsonb_typeof(p_items) is distinct from 'array' then raise invalid_parameter_value; end if;
 if jsonb_array_length(p_items) not between 1 and 50 then raise invalid_parameter_value; end if;
 for x in select value from jsonb_array_elements(p_items) loop
  if jsonb_typeof(x->'kind') is distinct from 'string' or jsonb_typeof(x->'unit') is distinct from 'string'
   or jsonb_typeof(x->'quantity') is distinct from 'number' then raise invalid_parameter_value; end if;
  k:=btrim(x->>'kind'); u:=btrim(x->>'unit'); q:=(x->>'quantity')::numeric; price:=null;
  if char_length(k) not between 1 and 100 or char_length(u) not between 1 and 20 or q<=0 or q>100000
   or q<>round(q,3) then raise invalid_parameter_value; end if;
  if exists(select 1 from jsonb_array_elements(out_items) y where y->>'kind'=k and y->>'unit'=u)
   then raise invalid_parameter_value using message='Duplicate work item'; end if;
  if p_prices and x->>'rate_kopecks' is not null then
   if jsonb_typeof(x->'rate_kopecks') is distinct from 'number' then raise invalid_parameter_value; end if;
   price:=(x->>'rate_kopecks')::numeric;
   if price<0 or price>1000000000 or price<>trunc(price) then raise invalid_parameter_value; end if;
  end if;
  out_items:=out_items||jsonb_build_array(jsonb_build_object('kind',k,'unit',u,'quantity',q)
   ||case when p_prices then jsonb_build_object('rate_kopecks',price) else '{}'::jsonb end);
 end loop;
 return out_items;
end; $$;
create function sdel_private.crew_public_items(p_items jsonb) returns jsonb
language sql immutable set search_path='' as $$
 select coalesce(jsonb_agg(x-'rate_kopecks' order by ord),'[]'::jsonb)
 from jsonb_array_elements(p_items) with ordinality as a(x,ord);
$$;
create function sdel_private.crew_take_snapshot(p_report uuid) returns void
language sql set search_path='' as $$
 insert into sdel_private.crew_report_history(report_id,version,actor_id,snapshot)
 select id,version,auth.uid(),jsonb_build_object('items',items,'note',note,'work_date',work_date,
 'participants',(select jsonb_agg(jsonb_build_object('user_id',user_id,'status',status) order by user_id)
 from sdel_private.crew_report_people where report_id=r.id))
 from sdel_private.crew_reports r where id=p_report;
$$;
create function sdel_private.crew_notify(p_report uuid,p_proposal uuid,p_kind text,p_only uuid default null) returns void
language sql set search_path='' as $$
 insert into sdel_private.crew_notifications(report_id,proposal_id,recipient_id,actor_id,kind)
 select p_report,p_proposal,p.user_id,auth.uid(),p_kind from sdel_private.crew_report_people p
 where p.report_id=p_report and p.user_id<>auth.uid() and (p_only is null or p.user_id=p_only);
$$;
revoke execute on function sdel_private.crew_clean_items(jsonb,boolean),sdel_private.crew_public_items(jsonb),
 sdel_private.crew_take_snapshot(uuid),sdel_private.crew_notify(uuid,uuid,text,uuid)
 from public,anon,authenticated;

create function public.crew_save_report(p_crew uuid,p_object uuid,p_day date,p_items jsonb,p_participants uuid[],p_note text,p_key uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); rid uuid; people uuid[]; items_clean jsonb;
begin
 if not sdel_private.has_crew(p_crew,false) then raise insufficient_privilege; end if;
 select id into rid from sdel_private.crew_reports where crew_id=p_crew and owner_id=actor and client_key=p_key;
 if found then return rid; end if;
 if p_key is null or p_day is null or not isfinite(p_day) or char_length(coalesce(p_note,''))>280
    or cardinality(coalesce(p_participants,'{}'::uuid[]))>4 then raise invalid_parameter_value; end if;
 if not exists(select 1 from public.work_objects where id=p_object and crew_id=p_crew and archived_at is null for share)
 then raise insufficient_privilege; end if;
 select array_agg(distinct member order by member) into people
 from unnest(array_append(coalesce(p_participants,'{}'::uuid[]),actor)) member;
 if cardinality(people) not between 1 and 4 or array_position(people,null) is not null then raise invalid_parameter_value; end if;
 if exists(select 1 from unnest(people) member where not exists(
  select 1 from public.crew_members m where m.crew_id=p_crew and m.user_id=member and m.active))
 then raise insufficient_privilege; end if;
 items_clean:=sdel_private.crew_clean_items(p_items,true);
 insert into sdel_private.crew_reports(crew_id,object_id,owner_id,work_date,note,items,client_key)
 values(p_crew,p_object,actor,p_day,coalesce(p_note,''),items_clean,p_key)
 on conflict(crew_id,owner_id,client_key) do nothing returning id into rid;
 if not found then
  select id into rid from sdel_private.crew_reports where crew_id=p_crew and owner_id=actor and client_key=p_key;
  return rid;
 end if;
 insert into sdel_private.crew_report_people select rid,member,case when member=actor then 'confirmed' else 'pending' end from unnest(people) member;
 perform sdel_private.crew_take_snapshot(rid);
 perform sdel_private.crew_notify(rid,null,'report_created');
 return rid;
end; $$;

create function public.crew_update_report(p_report uuid,p_version int,p_items jsonb,p_note text,p_day date) returns int
language plpgsql security definer set search_path='' as $$
declare r sdel_private.crew_reports%rowtype; i jsonb; material boolean;
begin
 select * into r from sdel_private.crew_reports where id=p_report and owner_id=auth.uid() for update;
 if not found or not sdel_private.has_crew(r.crew_id,false) then raise insufficient_privilege; end if;
 if r.version is distinct from p_version then raise serialization_failure using message='Report version changed'; end if;
 if p_day is null or not isfinite(p_day) or char_length(coalesce(p_note,''))>280 then raise invalid_parameter_value; end if;
 i:=sdel_private.crew_clean_items(p_items,true);
 if i=r.items and p_day=r.work_date and coalesce(p_note,'')=r.note then return r.version; end if;
 material:=i<>r.items or p_day<>r.work_date;
 update sdel_private.crew_reports set items=i,note=coalesce(p_note,''),work_date=p_day,version=version+1 where id=p_report;
 update sdel_private.crew_proposals set status='superseded',resolved_at=now() where report_id=p_report and status='pending';
 if material then
  update sdel_private.crew_report_people set status='pending' where report_id=p_report and user_id<>auth.uid();
  perform sdel_private.crew_notify(p_report,null,'report_changed');
 end if;
 perform sdel_private.crew_take_snapshot(p_report);
 return r.version+1;
end; $$;

create function public.crew_review_report(p_report uuid,p_version int) returns void
language plpgsql security definer set search_path='' as $$
declare r sdel_private.crew_reports%rowtype;
begin
 select * into r from sdel_private.crew_reports where id=p_report for update;
 if not found or not sdel_private.has_crew(r.crew_id,false)
 or not exists(select 1 from sdel_private.crew_report_people where report_id=p_report and user_id=auth.uid())
 then raise insufficient_privilege; end if;
 if r.version is distinct from p_version then raise serialization_failure using message='Report version changed'; end if;
 update sdel_private.crew_report_people set status='confirmed' where report_id=p_report and user_id=auth.uid() and status='pending';
 if found then perform sdel_private.crew_notify(p_report,null,'report_confirmed',r.owner_id); end if;
end; $$;
create function public.crew_propose_report(p_report uuid,p_version int,p_items jsonb,p_note text,p_key uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare r sdel_private.crew_reports%rowtype; pid uuid; items_clean jsonb;
begin
 select * into r from sdel_private.crew_reports where id=p_report for update;
 if not found or not sdel_private.has_crew(r.crew_id,false) or r.owner_id=auth.uid()
 or not exists(select 1 from sdel_private.crew_report_people where report_id=p_report and user_id=auth.uid())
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

create function public.crew_resolve_proposal(p_proposal uuid,p_accept bool) returns void
language plpgsql security definer set search_path='' as $$
declare r sdel_private.crew_reports%rowtype; p sdel_private.crew_proposals%rowtype; i jsonb;
begin
 select * into r from sdel_private.crew_reports where id=(
  select report_id from sdel_private.crew_proposals where id=p_proposal) and owner_id=auth.uid() for update;
 if not found or not sdel_private.has_crew(r.crew_id,false) then raise insufficient_privilege; end if;
 if p_accept is null then raise invalid_parameter_value; end if;
 select * into p from sdel_private.crew_proposals where id=p_proposal;
 if (p.status='accepted' and p_accept) or (p.status='rejected' and not p_accept) then return; end if;
 if p.status<>'pending' or p.base_version<>r.version then raise serialization_failure using message='Proposal or report version changed'; end if;
 if p_accept then
  select jsonb_agg(x.item||jsonb_build_object('rate_kopecks',(select prior->'rate_kopecks'
   from jsonb_array_elements(r.items) prior where prior->>'kind'=x.item->>'kind' and prior->>'unit'=x.item->>'unit'))
   order by x.ord)
  into i from jsonb_array_elements(p.items) with ordinality as x(item,ord);
  update sdel_private.crew_reports set items=i,version=version+1 where id=r.id;
  update sdel_private.crew_proposals set status='superseded',resolved_at=now()
   where report_id=r.id and id<>p.id and status='pending';
  update sdel_private.crew_report_people set status=case when user_id=p.proposer_id then 'confirmed' else 'pending' end
   where report_id=r.id and user_id<>auth.uid();
  perform sdel_private.crew_take_snapshot(r.id);
  perform sdel_private.crew_notify(r.id,p.id,'proposal_accepted');
 else
  perform sdel_private.crew_notify(r.id,p.id,'proposal_rejected',p.proposer_id);
 end if;
 update sdel_private.crew_proposals set status=case when p_accept then 'accepted' else 'rejected' end,
 resolved_at=now() where id=p.id;
end; $$;

create function public.crew_set_plan(p_object uuid,p_kind text,p_qty numeric,p_unit text) returns void
language plpgsql security definer set search_path='' as $$
declare cid uuid; k text:=btrim(p_kind); u text:=btrim(p_unit);
begin
 select crew_id into cid from public.work_objects where id=p_object and archived_at is null for share;
 if not found or not sdel_private.has_crew(cid,true) then raise insufficient_privilege; end if;
 if k is null or char_length(k) not between 1 and 100 or u is null or char_length(u) not between 1 and 20
 or (p_qty is not null and (p_qty<=0 or p_qty>1000000000 or p_qty<>round(p_qty,3))) then raise invalid_parameter_value; end if;
 if p_qty is null then
  update sdel_private.crew_plans set active=false where object_id=p_object and kind=k and unit=u;
 else
  insert into sdel_private.crew_plans(object_id,kind,quantity,unit) values(p_object,k,p_qty,u)
   on conflict(object_id,kind,unit) do update set quantity=excluded.quantity,active=true;
 end if;
end; $$;

create function public.crew_add_comment(p_object uuid,p_body text) returns uuid
language plpgsql security definer set search_path='' as $$
declare cid uuid; comment_id uuid; body text:=btrim(p_body);
begin
 select crew_id into cid from public.work_objects where id=p_object;
 if not found or not sdel_private.has_crew(cid,false) then raise insufficient_privilege; end if;
 if body is null or char_length(body) not between 1 and 280 then raise invalid_parameter_value; end if;
 insert into sdel_private.crew_comments(object_id,author_id,body) values(p_object,auth.uid(),body) returning id into comment_id;
 return comment_id;
end; $$;

create function public.crew_mark_notification(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 update sdel_private.crew_notifications n set read_at=coalesce(n.read_at,now())
 where n.id=p_id and n.recipient_id=auth.uid() and exists(select 1 from sdel_private.crew_reports r
  where r.id=n.report_id and sdel_private.has_crew(r.crew_id,false));
 if not found then raise insufficient_privilege; end if;
end; $$;

create function public.crew_app_state(p_crew uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); actor_role public.crew_role;
begin
 select role into actor_role from public.crew_members where crew_id=p_crew and user_id=actor and active;
 if not found then raise insufficient_privilege; end if;
 return jsonb_build_object(
 'my_user_id',actor,'my_role',actor_role,
 'members',coalesce((select jsonb_agg(jsonb_build_object('id',m.user_id,'name',p.name,'role',m.role)
  order by p.name,m.user_id) from public.crew_members m left join public.profiles p on p.id=m.user_id
  where m.crew_id=p_crew and m.active),'[]'::jsonb),
 'objects',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'name',o.name,'archived_at',o.archived_at)
  order by o.name,o.id) from public.work_objects o where o.crew_id=p_crew),'[]'::jsonb),
 'reports',coalesce((select jsonb_agg(jsonb_build_object(
  'id',r.id,'object_id',r.object_id,'owner_id',r.owner_id,'work_date',r.work_date,'note',r.note,'version',r.version,
  'items',case when r.owner_id=actor then r.items else sdel_private.crew_public_items(r.items) end,
  'participants',people.list,
  'my_amount_kopecks',case when people.mine then
    totals.amount / people.n + case when people.rank < totals.amount % people.n then 1 else 0 end end,
  'my_unknown_count',case when people.mine then
    (select count(*) from jsonb_array_elements(r.items) x where x->>'rate_kopecks' is null) end,
  'history',case when r.owner_id=actor then
   (select jsonb_agg(jsonb_build_object('version',h.version,'snapshot',h.snapshot,
     'created_at',h.created_at) order by h.version) from sdel_private.crew_report_history h where h.report_id=r.id)
   else null end
  ) order by r.work_date desc,r.created_at desc,r.id) from sdel_private.crew_reports r
  cross join lateral (select jsonb_agg(jsonb_build_object('user_id',s.user_id,'name',p.name,'status',s.status)
   order by (s.user_id=r.owner_id) desc,p.name,s.user_id) as list,
   bool_or(s.user_id=actor) as mine,count(*) as n,count(*) filter(where s.user_id<actor) as rank
   from sdel_private.crew_report_people s left join public.profiles p on p.id=s.user_id where s.report_id=r.id) people
  cross join lateral (select coalesce(sum(round((x->>'rate_kopecks')::numeric*(x->>'quantity')::numeric)),0)::bigint as amount
   from jsonb_array_elements(r.items) x) totals
  where r.crew_id=p_crew),'[]'::jsonb) || coalesce((select jsonb_agg(jsonb_build_object(
   'id',e.id,'object_id',e.object_id,'owner_id',e.owner_id,'work_date',e.work_date,'note',e.note,'version',e.version,
   'items',jsonb_build_array(jsonb_build_object('kind',e.kind,'quantity',e.quantity,'unit','шт')),
   'participants',jsonb_build_array(jsonb_build_object('user_id',e.owner_id,'name',pr.name,'status','confirmed')),
   'my_amount_kopecks',null,'my_unknown_count',case when e.owner_id=actor then 1 else null end,
   'legacy',true,'history',null) order by e.work_date desc,e.created_at desc,e.id)
   from public.work_entries e join public.work_objects o on o.id=e.object_id
   left join public.profiles pr on pr.id=e.owner_id where o.crew_id=p_crew),'[]'::jsonb),
 'notifications',coalesce((select jsonb_agg(jsonb_build_object('id',n.id,'report_id',n.report_id,
   'proposal_id',n.proposal_id,'kind',n.kind,'actor_name',p.name,'created_at',n.created_at,'read_at',n.read_at)
   order by n.created_at desc,n.id) from sdel_private.crew_notifications n
   join sdel_private.crew_reports r on r.id=n.report_id left join public.profiles p on p.id=n.actor_id
   where r.crew_id=p_crew and n.recipient_id=actor),'[]'::jsonb),
 'proposals',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'report_id',s.report_id,
   'proposer_id',s.proposer_id,'proposer_name',p.name,'base_version',s.base_version,
   'items',s.items,'note',s.note,'status',s.status,'created_at',s.created_at) order by s.created_at desc,s.id)
   from sdel_private.crew_proposals s join sdel_private.crew_reports r on r.id=s.report_id
   left join public.profiles p on p.id=s.proposer_id where r.crew_id=p_crew and (r.owner_id=actor or s.proposer_id=actor)),'[]'::jsonb),
 'plans',coalesce((select jsonb_agg(to_jsonb(p)-'active' order by p.kind,p.unit) from sdel_private.crew_plans p
   join public.work_objects o on o.id=p.object_id where o.crew_id=p_crew and p.active),'[]'::jsonb),
 'comments',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'object_id',c.object_id,'author_id',c.author_id,
  'author_name',p.name,'body',c.body,'created_at',c.created_at) order by c.created_at,c.id)
   from sdel_private.crew_comments c join public.work_objects o on o.id=c.object_id
   left join public.profiles p on p.id=c.author_id where o.crew_id=p_crew),'[]'::jsonb)
 );
end; $$;
revoke execute on function public.crew_app_state(uuid),public.crew_save_report(uuid,uuid,date,jsonb,uuid[],text,uuid),
 public.crew_update_report(uuid,int,jsonb,text,date),public.crew_review_report(uuid,int),
 public.crew_propose_report(uuid,int,jsonb,text,uuid),public.crew_resolve_proposal(uuid,bool),
 public.crew_set_plan(uuid,text,numeric,text),public.crew_add_comment(uuid,text),
 public.crew_mark_notification(uuid) from public,anon,authenticated;
grant execute on function public.crew_app_state(uuid),public.crew_save_report(uuid,uuid,date,jsonb,uuid[],text,uuid),
 public.crew_update_report(uuid,int,jsonb,text,date),public.crew_review_report(uuid,int),
 public.crew_propose_report(uuid,int,jsonb,text,uuid),public.crew_resolve_proposal(uuid,bool),
 public.crew_set_plan(uuid,text,numeric,text),public.crew_add_comment(uuid,text),
 public.crew_mark_notification(uuid) to authenticated;
commit;

