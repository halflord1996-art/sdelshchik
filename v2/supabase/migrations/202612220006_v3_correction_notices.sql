begin;
-- Additive patch: the prior migration chain already exists in the test database.
-- A non-participating leader must be aware of a correction proposal without
-- gaining the right to accept or overwrite a master's work.
create function sdel_private.v3_lead_proposal_notice_trigger() returns trigger
language plpgsql set search_path='' as $$
declare r sdel_private.crew_reports%rowtype;
begin
 if not exists(select 1 from sdel_private.v3_company_reports where report_id=new.report_id) then return new; end if;
 select * into r from sdel_private.crew_reports where id=new.report_id;
 if not found then return new; end if;
 -- Ordinary report notifications already notify the report owner. A leader
 -- proposing an adjustment must not receive a self-notification. The trigger
 -- only runs for a genuinely inserted row, not an idempotent request retry.
 insert into sdel_private.v3_notices(crew_id,recipient_id,actor_id,kind,payload)
 select r.crew_id,m.user_id,new.proposer_id,'proposal_created',jsonb_build_object(
  'report_id',r.id,'proposal_id',new.id,'object_id',r.object_id,
  'base_version',new.base_version,'items',sdel_private.crew_public_items(new.items))
 from public.crew_members m where m.crew_id=r.crew_id and m.role='lead' and m.active
 and m.user_id<>new.proposer_id and m.user_id<>r.owner_id;
 return new;
end; $$;
create trigger v3_lead_proposal_notice_after_insert after insert on sdel_private.crew_proposals
 for each row execute function sdel_private.v3_lead_proposal_notice_trigger();
revoke execute on function sdel_private.v3_lead_proposal_notice_trigger() from public,anon,authenticated;

-- Preserve the legacy owner/proposer filter for private reports. For company
-- reports only, extend a verified leader's own company's list with all
-- proposals and their history/status (physical quantities, never prices).
alter function public.crew_app_state(uuid) set schema sdel_private;
alter function sdel_private.crew_app_state(uuid) rename to crew_app_state_v3_metadata;
revoke execute on function sdel_private.crew_app_state_v3_metadata(uuid) from public,anon,authenticated;
create function public.crew_app_state(p_crew uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare j jsonb; proposals jsonb;
begin
 if not sdel_private.has_crew(p_crew,false) then raise insufficient_privilege; end if;
 j:=sdel_private.crew_app_state_v3_metadata(p_crew);
 if not sdel_private.has_crew(p_crew,true) then return j; end if;
 select coalesce(jsonb_agg(rows.entry order by rows.created_at desc,rows.id),'[]'::jsonb)
 into proposals
 from (
  select jsonb_build_object('id',p.id,'report_id',p.report_id,'proposer_id',p.proposer_id,
   'proposer_name',pr.name,'base_version',p.base_version,
   'items',sdel_private.crew_public_items(p.items),'note',p.note,'status',p.status,
   'created_at',p.created_at,'resolved_at',p.resolved_at) as entry,p.created_at,p.id
  from sdel_private.crew_proposals p
  join sdel_private.crew_reports r on r.id=p.report_id
  join sdel_private.v3_company_reports v on v.report_id=r.id
  left join public.profiles pr on pr.id=p.proposer_id
  where r.crew_id=p_crew
  union all
  select old.item,(old.item->>'created_at')::timestamptz,(old.item->>'id')::uuid
  from jsonb_array_elements(j->'proposals') old(item)
  where not exists(select 1 from sdel_private.v3_company_reports v
   where v.report_id=(old.item->>'report_id')::uuid)
 ) rows;
 return j||jsonb_build_object('proposals',proposals);
end; $$;
revoke execute on function public.crew_app_state(uuid) from public,anon,authenticated;
grant execute on function public.crew_app_state(uuid) to authenticated;
commit;
