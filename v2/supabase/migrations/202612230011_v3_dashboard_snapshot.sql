-- Consistent company dashboard and exports. All underlying STABLE functions
-- share the transaction snapshot of this read; their existing authorization
-- gates remain the authority. No grants on tables or elevation of privileges.
create function public.v3_dashboard_state(p_crew uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
  'state',public.crew_app_state(p_crew),
  'company',public.v3_company_state(p_crew),
  'finance',public.v3_finance_state(p_crew),
  'notifications',public.v3_notifications(p_crew)
 );
$$;
revoke execute on function public.v3_dashboard_state(uuid) from public,anon,authenticated;
grant execute on function public.v3_dashboard_state(uuid) to authenticated;
