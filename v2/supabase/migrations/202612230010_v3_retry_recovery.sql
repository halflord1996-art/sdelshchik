begin;
-- Retain existing data. New requests save the original canonical submission,
-- not mutable report state, so a loss/retry cannot silently acknowledge different work.
alter table sdel_private.v3_company_reports add column submission_payload jsonb;
create function sdel_private.v3_assert_report_retry(p_report uuid,p_payload jsonb) returns void
language plpgsql set search_path='' as $$
declare original jsonb; prior jsonb; obj uuid; target uuid; old_people jsonb;
begin
 select submission_payload into prior from sdel_private.v3_company_reports where report_id=p_report;
 if not found then raise invalid_parameter_value using message='Client key belongs to a legacy report'; end if;
 if prior is null then
  -- For reports submitted before this migration, compare the immutable v1
  -- physical snapshot. The object merge alias may have changed since creation.
  select snapshot into original from sdel_private.crew_report_history where report_id=p_report and version=1;
  select object_id into target from sdel_private.crew_reports where id=p_report;
  select coalesce(merged_into,id) into obj from public.work_objects where id=(p_payload->>'object_id')::uuid;
  select coalesce(jsonb_agg(x->'user_id' order by x->>'user_id'),'[]'::jsonb) into old_people
  from jsonb_array_elements(original->'participants') x;
  if original is null or obj is distinct from target
    or original->'items' is distinct from p_payload->'items'
    or original->'note' is distinct from p_payload->'note'
    or original->'work_date' is distinct from p_payload->'work_date'
    or old_people is distinct from p_payload->'participants' then
   raise invalid_parameter_value using message='Report request key already used for different data';
  end if;
 elsif prior is distinct from p_payload then
  raise invalid_parameter_value using message='Report request key already used for different data';
 end if;
end; $$;
revoke execute on function sdel_private.v3_assert_report_retry(uuid,jsonb) from public,anon,authenticated;
create or replace function public.v3_save_report(p_crew uuid,p_object uuid,p_day date,p_items jsonb,p_participants uuid[],p_note text,p_key uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); rid uuid; people uuid[]; actual_items jsonb; payload jsonb;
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
 select rid,x->>'kind',x->>'unit',c.rate_kopecks,actor from jsonb_array_elements(actual_items) x
 left join sdel_private.v3_catalog c on c.crew_id=p_crew and c.kind=x->>'kind' and c.unit=x->>'unit' and c.active;
 perform sdel_private.crew_take_snapshot(rid);
 perform sdel_private.crew_notify(rid,null,'report_created');
 return rid;
end; $$;

create or replace function public.v3_recover(p_token text) returns jsonb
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
 -- A fresh anonymous identity may already have a local/personal profile.
 -- No crew identity may be overwritten: the membership check above still applies.
 insert into public.profiles(id,name) values(actor,n)
 on conflict(id) do update set name=excluded.name;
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

revoke execute on function public.v3_save_report(uuid,uuid,date,jsonb,uuid[],text,uuid),public.v3_recover(text) from public,anon,authenticated;
grant execute on function public.v3_save_report(uuid,uuid,date,jsonb,uuid[],text,uuid),public.v3_recover(text) to authenticated;
commit;
