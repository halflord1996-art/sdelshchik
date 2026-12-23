begin;
-- QA2: authoritative per-item rate quote; no existing data changed.
create or replace function public.v3_save_report(p_crew uuid,p_object uuid,p_day date,p_items jsonb,p_participants uuid[],p_note text,p_key uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); rid uuid; people uuid[]; actual_items jsonb; payload jsonb; price_snapshot jsonb; mismatch boolean;
begin
 if not sdel_private.has_crew(p_crew,false) then raise insufficient_privilege; end if;
 perform sdel_private.v3_assert_active_member(p_crew,actor);
 perform 1 from public.crews where id=p_crew for share;
 if not exists(select 1 from sdel_private.v3_companies where crew_id=p_crew) then
  raise insufficient_privilege using message='Leader must enable company V3 accounting'; end if;
 if p_key is null or p_day is null or not isfinite(p_day) or char_length(coalesce(p_note,''))>280
 or cardinality(coalesce(p_participants,'{}'::uuid[]))>4 then raise invalid_parameter_value; end if;
 select array_agg(distinct member order by member) into people
 from unnest(array_append(coalesce(p_participants,'{}'::uuid[]),actor)) member;
 if cardinality(people) not between 1 and 4 or array_position(people,null) is not null then raise invalid_parameter_value; end if;
 actual_items:=sdel_private.crew_clean_items(p_items,false); -- unauthoritative client rates discarded
 payload:=jsonb_build_object('object_id',p_object,'work_date',p_day,'note',coalesce(p_note,''),
 'items',actual_items,'participants',to_jsonb(people));
 select id into rid from sdel_private.crew_reports where crew_id=p_crew and owner_id=actor and client_key=p_key;
 if found then
  perform sdel_private.v3_assert_report_retry(rid,payload);
  return rid;
 end if;
 if not exists(select 1 from public.work_objects where id=p_object and crew_id=p_crew and archived_at is null for share)
 then raise insufficient_privilege; end if;
 if exists(select 1 from unnest(people) member where not exists(
 select 1 from public.crew_members m where m.crew_id=p_crew and m.user_id=member and m.active)) then raise insufficient_privilege; end if;
 -- Existing exact retries above never reprice. All NEW records need a quote
 -- for every item; null explicitly confirms unscheduled price. The shared
 -- crew lock above blocks the catalog writer's FOR UPDATE through commit.
 if exists(select 1 from jsonb_array_elements(p_items) x where not (x ? 'expected_rate_kopecks')
    or (jsonb_typeof(x->'expected_rate_kopecks') not in ('number','null'))
    or (jsonb_typeof(x->'expected_rate_kopecks')='number' and
       ((x->>'expected_rate_kopecks')::numeric not between 0 and 1000000000
        or (x->>'expected_rate_kopecks')::numeric<>trunc((x->>'expected_rate_kopecks')::numeric))))
 then raise invalid_parameter_value using message='Confirm current company prices before saving'; end if;
 select coalesce(jsonb_agg(z.item||jsonb_build_object('expected_rate_kopecks',x.item->'expected_rate_kopecks','rate_kopecks',c.rate_kopecks) order by z.ord),'[]'::jsonb),
        coalesce(bool_or(x.item->'expected_rate_kopecks' is distinct from coalesce(to_jsonb(c.rate_kopecks),'null'::jsonb)),false)
 into price_snapshot,mismatch
 from jsonb_array_elements(actual_items) with ordinality z(item,ord)
 join jsonb_array_elements(p_items) with ordinality x(item,ord) using(ord)
 left join sdel_private.v3_catalog c on c.crew_id=p_crew and c.kind=z.item->>'kind' and c.unit=z.item->>'unit' and c.active;
 if mismatch then raise exception using errcode='P0001',message='Company prices changed',detail=price_snapshot::text; end if;
 insert into sdel_private.crew_reports(crew_id,object_id,owner_id,work_date,note,items,client_key)
 values(p_crew,p_object,actor,p_day,coalesce(p_note,''),actual_items,p_key)
 on conflict(crew_id,owner_id,client_key) do nothing returning id into rid;
 if not found then
  select id into rid from sdel_private.crew_reports where crew_id=p_crew and owner_id=actor and client_key=p_key;
  perform sdel_private.v3_assert_report_retry(rid,payload);
  return rid;
 end if;
 insert into sdel_private.v3_company_reports(report_id,submission_payload) values(rid,payload);
 insert into sdel_private.crew_report_people select rid,member,case when member=actor then 'confirmed' else 'pending' end from unnest(people) member;
 insert into sdel_private.v3_report_payees(report_id,user_id,original_user_id,slot)
 select rid,m.member,m.member,(m.ord-1)::smallint from unnest(people) with ordinality m(member,ord);
 insert into sdel_private.v3_report_rates(report_id,kind,unit,rate_kopecks,actor_id)
 select rid,x->>'kind',x->>'unit',(x->>'rate_kopecks')::bigint,actor from jsonb_array_elements(price_snapshot) x;
 perform sdel_private.crew_take_snapshot(rid);
 perform sdel_private.crew_notify(rid,null,'report_created');
 return rid;
end; $$;

revoke execute on function public.v3_save_report(uuid,uuid,date,jsonb,uuid[],text,uuid) from public,anon,authenticated;
grant execute on function public.v3_save_report(uuid,uuid,date,jsonb,uuid[],text,uuid) to authenticated;
commit;
