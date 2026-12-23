begin;
-- Create an object and its initial optional plan in one transaction. Keep an
-- actor/crew/request-scoped idempotency record, so even an ambiguous network
-- failure cannot create a duplicate object or duplicate its initial audit.
create table sdel_private.v3_object_create_requests (
 crew_id uuid not null references public.crews,
 actor_id uuid not null references auth.users,
 client_key uuid not null,
 request_payload jsonb not null,
 object_id uuid,
 created_at timestamptz not null default now(),
 primary key (crew_id,actor_id,client_key),
 foreign key (object_id,crew_id) references public.work_objects(id,crew_id)
);
alter table sdel_private.v3_object_create_requests enable row level security;
revoke all on sdel_private.v3_object_create_requests from public,anon,authenticated;

create function public.v3_create_object_with_plan(p_crew uuid,p_name text,p_plans jsonb,p_key uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); n text:=btrim(p_name); item jsonb; k text; u text; q numeric;
 canonical jsonb:='[]'::jsonb; payload jsonb; prior sdel_private.v3_object_create_requests%rowtype;
 result_id uuid;
begin
 perform sdel_private.v3_assert_active_member(p_crew,actor);
 if n is null or char_length(n) not between 1 and 120 or p_key is null
 or p_plans is null or jsonb_typeof(p_plans)<>'array' then raise invalid_parameter_value; end if;
 if jsonb_array_length(p_plans)>50 then raise invalid_parameter_value; end if;
 -- An ordinary member may add a missing object, never set its plan.
 if jsonb_array_length(p_plans)>0 and not sdel_private.has_crew(p_crew,true) then raise insufficient_privilege; end if;
 for item in select value from jsonb_array_elements(p_plans) loop
  if jsonb_typeof(item)<>'object'
  or jsonb_typeof(item->'kind') is distinct from 'string'
  or jsonb_typeof(item->'unit') is distinct from 'string'
  or jsonb_typeof(item->'quantity') is distinct from 'number' then raise invalid_parameter_value; end if;
  k:=btrim(item->>'kind'); u:=btrim(item->>'unit'); q:=(item->>'quantity')::numeric;
  if char_length(k) not between 1 and 100 or char_length(u) not between 1 and 20
  or q<=0 or q>1000000000 or q<>round(q,3) then raise invalid_parameter_value; end if;
  if exists(select 1 from jsonb_array_elements(canonical) x where x->>'kind'=k and x->>'unit'=u)
  then raise invalid_parameter_value using message='Duplicate plan kind/unit'; end if;
  canonical:=canonical||jsonb_build_array(jsonb_build_object('kind',k,'unit',u,'quantity',q));
 end loop;
 select coalesce(jsonb_agg(x order by x->>'kind',x->>'unit'),'[]'::jsonb) into canonical
 from jsonb_array_elements(canonical) x;
 payload:=jsonb_build_object('name',n,'plans',canonical);
 insert into sdel_private.v3_object_create_requests(crew_id,actor_id,client_key,request_payload)
 values(p_crew,actor,p_key,payload) on conflict do nothing;
 if not found then
  -- Enforce exact request replay rather than silently accepting changed data.
  select * into prior from sdel_private.v3_object_create_requests
   where crew_id=p_crew and actor_id=actor and client_key=p_key for update;
  if prior.request_payload is distinct from payload then raise serialization_failure using message='Object request key already used for different data'; end if;
  if prior.object_id is null then raise serialization_failure using message='Object request incomplete'; end if;
  return prior.object_id;
 end if;
 -- Reuse the audited, membership-checked APIs. Any failure rolls back the
 -- reservation, new object, plan rows, notifications and audit together.
 result_id:=public.v3_create_object(p_crew,n);
 for item in select value from jsonb_array_elements(canonical) loop
  perform public.crew_set_plan(result_id,item->>'kind',(item->>'quantity')::numeric,item->>'unit');
 end loop;
 update sdel_private.v3_object_create_requests set object_id=result_id
 where crew_id=p_crew and actor_id=actor and client_key=p_key;
 return result_id;
end; $$;
revoke execute on function public.v3_create_object_with_plan(uuid,text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.v3_create_object_with_plan(uuid,text,jsonb,uuid) to authenticated;
commit;
