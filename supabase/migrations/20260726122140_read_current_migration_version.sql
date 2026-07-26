-- Supabase records the official remote version after a migration succeeds.
-- Reading that history avoids a hard-coded version drifting from the server's
-- assigned timestamp. SECURITY DEFINER is limited to this scalar read because
-- service_role is not granted direct access to Supabase's internal schema.
create or replace function public.get_app_schema_version()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.max(migration.version)::text
  from supabase_migrations.schema_migrations migration;
$$;

comment on function public.get_app_schema_version() is
  'Service-only current migration version used by deployment readiness checks.';

revoke all on function public.get_app_schema_version()
  from public, anon, authenticated, service_role;
grant execute on function public.get_app_schema_version()
  to service_role;
