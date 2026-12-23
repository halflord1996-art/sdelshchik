begin;
-- Company notices are explicit snapshots of physical work, not of private
-- accounting. Whitelist the three fields even if a future item has more data.
create function sdel_private.v3_notice_report_snapshot(p_items jsonb,p_day date,p_note text) returns jsonb
language sql immutable set search_path='' as $$
 select jsonb_build_object('items',coalesce(
   (select jsonb_agg(jsonb_build_object('kind',x->'kind','unit',x->'unit','quantity',x->'quantity') order by ord)
    from jsonb_array_elements(p_items) with ordinality as a(x,ord)),'[]'::jsonb),
   'work_date',p_day,'note',coalesce(p_note,''))
$$;
revoke execute on function sdel_private.v3_notice_report_snapshot(jsonb,date,text)
 from public,anon,authenticated;

-- Lock and update exactly as before. Only the author may edit. Preserve
-- participant reconfirmation on a material edit and route the lead's richer
-- notice in place of its duplicate participant bell item.
create or replace function public.crew_update_report(p_report uuid,p_version int,p_items jsonb,p_note text,p_day date) returns int
language plpgsql security definer set search_path='' as $$
declare r sdel_private.crew_reports%rowtype; i jsonb; material boolean; linked_company boolean;
begin
 select * into r from sdel_private.crew_reports where id=p_report and owner_id=auth.uid() for update;
 if not found or not sdel_private.has_crew(r.crew_id,false) then raise insufficient_privilege; end if;
 if r.version is distinct from p_version then raise serialization_failure using message='Report version changed'; end if;
 if p_day is null or not isfinite(p_day) or char_length(coalesce(p_note,''))>280 then raise invalid_parameter_value; end if;
 linked_company:=exists(select 1 from sdel_private.v3_company_reports where report_id=p_report);
 i:=sdel_private.crew_clean_items(p_items,not linked_company);
 if linked_company then
  -- Order of physically identical work rows is not a correction. Compare
  -- canonical sorted physical values; no phantom notice/reconfirmation.
  material:=(select jsonb_agg(x order by x->>'kind',x->>'unit') from jsonb_array_elements(i) x)
    is distinct from (select jsonb_agg(x order by x->>'kind',x->>'unit') from
      jsonb_array_elements(sdel_private.crew_public_items(r.items)) x) or p_day<>r.work_date;
  if not material and coalesce(p_note,'')=r.note then return r.version; end if;
 else
  if i=r.items and p_day=r.work_date and coalesce(p_note,'')=r.note then return r.version; end if;
  material:=i<>r.items or p_day<>r.work_date;
 end if;
 update sdel_private.crew_reports set items=i,note=coalesce(p_note,''),work_date=p_day,version=version+1 where id=p_report;
 update sdel_private.crew_proposals set status='superseded',resolved_at=now() where report_id=p_report and status='pending';
 if material then
  update sdel_private.crew_report_people set status='pending' where report_id=p_report and user_id<>auth.uid();
  if linked_company then
   insert into sdel_private.crew_notifications(report_id,proposal_id,recipient_id,actor_id,kind)
    select p_report,null,p.user_id,auth.uid(),'report_changed' from sdel_private.crew_report_people p
    where p.report_id=p_report and p.user_id<>auth.uid() and not exists(
      select 1 from public.crew_members m where m.crew_id=r.crew_id and m.user_id=p.user_id and m.role='lead' and m.active);
  else
   perform sdel_private.crew_notify(p_report,null,'report_changed');
  end if;
 end if;
 perform sdel_private.crew_take_snapshot(p_report);
 if linked_company then
  insert into sdel_private.v3_notices(crew_id,recipient_id,actor_id,kind,payload)
   select r.crew_id,m.user_id,auth.uid(),'report_edited',jsonb_build_object(
    'report_id',r.id,'object_id',r.object_id,'base_version',r.version,'version',r.version+1,
    'before',sdel_private.v3_notice_report_snapshot(r.items,r.work_date,r.note),
    'after',sdel_private.v3_notice_report_snapshot(i,p_day,p_note))
   from public.crew_members m where m.crew_id=r.crew_id and m.role='lead' and m.active and m.user_id<>auth.uid();
 end if;
 return r.version+1;
end; $$;

-- Existing owner notification has the proposal and base version and remains
-- intact, including for participants. Enrich the lead-only notification (006)
-- without creating another trigger or duplicating the owner/proposer notices.
create or replace function sdel_private.v3_lead_proposal_notice_trigger() returns trigger
language plpgsql set search_path='' as $$
declare r sdel_private.crew_reports%rowtype;
begin
 if not exists(select 1 from sdel_private.v3_company_reports where report_id=new.report_id) then return new; end if;
 select * into r from sdel_private.crew_reports where id=new.report_id;
 if not found then return new; end if;
 insert into sdel_private.v3_notices(crew_id,recipient_id,actor_id,kind,payload)
 select r.crew_id,m.user_id,new.proposer_id,'proposal_created',jsonb_build_object(
  'report_id',r.id,'proposal_id',new.id,'object_id',r.object_id,
  'base_version',new.base_version,'items',sdel_private.crew_public_items(new.items),
  'before',sdel_private.v3_notice_report_snapshot(r.items,r.work_date,r.note),
  'after',sdel_private.v3_notice_report_snapshot(new.items,r.work_date,r.note),'proposal_note',new.note)
 from public.crew_members m where m.crew_id=r.crew_id and m.role='lead' and m.active
 and m.user_id<>new.proposer_id and m.user_id<>r.owner_id;
 return new;
end; $$;

-- For accepted company proposals all leads must see the correction, even a
-- non-participating lead who was not its proposer. Legacy notices already
-- reach the participants on acceptance and the participant proposer on
-- rejection. Keep exactly one result per recipient and no new private fields.
create or replace function sdel_private.v3_proposal_result_trigger() returns trigger
language plpgsql set search_path='' as $$
declare r sdel_private.crew_reports%rowtype; b jsonb; payload jsonb;
begin
 if new.status=old.status or new.status not in ('accepted','rejected') then return new; end if;
 select * into r from sdel_private.crew_reports where id=new.report_id;
 if not exists(select 1 from sdel_private.v3_company_reports where report_id=new.report_id) then
  if not exists(select 1 from sdel_private.crew_report_people where report_id=new.report_id and user_id=new.proposer_id) then
   perform sdel_private.v3_notify(r.crew_id,new.proposer_id,'proposal_'||new.status,
    jsonb_build_object('report_id',r.id,'proposal_id',new.id));
  end if;
  return new;
 end if;
 select snapshot into b from sdel_private.crew_report_history where report_id=r.id and version=new.base_version;
 -- Pending proposals have immutable base snapshots in the normal report
 -- workflow. If imported data lacks one, don't fabricate an old value.
 payload:=jsonb_build_object('report_id',r.id,'object_id',r.object_id,'proposal_id',new.id,
   'base_version',new.base_version,'version',r.version,'proposal_note',new.note,
   'before',case when b is not null then sdel_private.v3_notice_report_snapshot(
       b->'items',(b->>'work_date')::date,b->>'note') end,
   'after',sdel_private.v3_notice_report_snapshot(new.items,r.work_date,r.note));
 insert into sdel_private.v3_notices(crew_id,recipient_id,actor_id,kind,payload)
 select r.crew_id,m.user_id,auth.uid(),'proposal_'||new.status,payload from public.crew_members m
 where m.crew_id=r.crew_id and m.active and m.user_id<>auth.uid()
  and (m.user_id=new.proposer_id or (new.status='accepted' and m.role='lead'))
  and not exists(select 1 from sdel_private.crew_report_people where report_id=r.id and user_id=m.user_id);
 return new;
end; $$;
-- Existing ACLs on the replaced functions stay in force; assert private
-- triggers and only-authenticated update API explicitly.
revoke execute on function sdel_private.v3_lead_proposal_notice_trigger(),
 sdel_private.v3_proposal_result_trigger(),public.crew_update_report(uuid,int,jsonb,text,date)
 from public,anon,authenticated;
grant execute on function public.crew_update_report(uuid,int,jsonb,text,date) to authenticated;
commit;
