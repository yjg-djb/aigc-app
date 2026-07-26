-- The API readiness probe uses this service-only marker to reject a release
-- whose code expects a migration that has not reached the database yet.
create or replace function public.get_app_schema_version()
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select '20260726121954'::text;
$$;

comment on function public.get_app_schema_version() is
  'Service-only release marker used by deployment readiness checks.';

revoke all on function public.get_app_schema_version()
  from public, anon, authenticated, service_role;
grant execute on function public.get_app_schema_version()
  to service_role;
