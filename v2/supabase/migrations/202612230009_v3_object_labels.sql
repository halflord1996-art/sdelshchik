begin;
-- Pure response enrichment. No existing report, membership, profile, object or
-- financial row is changed. Reuse the existing active-membership check and
-- scoped response instead of exposing the private company audit table.
alter function public.crew_app_state(uuid) set schema sdel_private;
alter function sdel_private.crew_app_state(uuid) rename to crew_app_state_before_labels;
revoke execute on function sdel_private.crew_app_state_before_labels(uuid) from public,anon,authenticated;

create function public.crew_app_state(p_crew uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare j jsonb; objects jsonb; notices jsonb;
begin
 if not sdel_private.has_crew(p_crew,false) then raise insufficient_privilege; end if;
 j:=sdel_private.crew_app_state_before_labels(p_crew);
 select coalesce(jsonb_agg(base.item||jsonb_strip_nulls(jsonb_build_object(
  'created_at',creation.created_at,'created_by_name',pr.name)) order by base.ord),'[]'::jsonb) into objects
 from jsonb_array_elements(j->'objects') with ordinality base(item,ord)
 left join lateral (
  select a.created_at,a.actor_id from sdel_private.v3_company_audit a
   where a.crew_id=p_crew and a.action='object_create' and a.target_id=(base.item->>'id')::uuid
   order by a.created_at,a.id limit 1
 ) creation on true
 left join public.profiles pr on pr.id=creation.actor_id;
 select coalesce(jsonb_agg(base.item||jsonb_build_object('actor_id',n.actor_id) order by base.ord),'[]'::jsonb) into notices
 from jsonb_array_elements(j->'notifications') with ordinality base(item,ord)
 join sdel_private.crew_notifications n on n.id=(base.item->>'id')::uuid and n.recipient_id=auth.uid()
 join sdel_private.crew_reports r on r.id=n.report_id and r.crew_id=p_crew;
 return j||jsonb_build_object('objects',objects,'notifications',notices);
end; $$;
revoke execute on function public.crew_app_state(uuid) from public,anon,authenticated;
grant execute on function public.crew_app_state(uuid) to authenticated;
commit;
