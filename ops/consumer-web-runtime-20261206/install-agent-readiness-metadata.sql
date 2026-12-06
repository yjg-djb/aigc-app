\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.release_db', :'expected_db', true),set_config('ido.release_role', :'runtime_role', true) \gset
DO $check$
DECLARE r name:=current_setting('ido.release_role'); ns name;
BEGIN
 IF current_database()<>current_setting('ido.release_db') OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=r AND rolcanlogin
   AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)
   AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=pg_roles.oid))
   OR has_schema_privilege(r,'public','CREATE') OR has_database_privilege(r,current_database(),'CREATE')
 THEN RAISE EXCEPTION 'Expected ordinary database login'; END IF;
 FOREACH ns IN ARRAY ARRAY['designer_generation','creative_material_internal','output_review','ai_experience_runtime','company_asset_lifecycle','ai_operations'] LOOP
  IF to_regnamespace(ns) IS NULL THEN
   IF ns IN('designer_generation','creative_material_internal','output_review') THEN RAISE EXCEPTION 'Required release metadata missing: %',ns; END IF;
   CONTINUE;
  END IF;
  IF EXISTS(SELECT FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace WHERE n.nspname=ns AND f.prosecdef AND has_function_privilege(r,f.oid,'EXECUTE')) THEN
   RAISE EXCEPTION 'Unexpected accessible privileged routine in %',ns;
  END IF;
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO %I',ns,r);
  EXECUTE format('GRANT SELECT(version,checksum) ON %I.schema_version TO %I',ns,r);
 END LOOP;
END $check$;
GRANT SELECT(guard_sha256) ON creative_material_internal.schema_version TO :"runtime_role";
GRANT SELECT(name,installed_sha256) ON output_review.guard_baseline TO :"runtime_role";
GRANT SELECT(id,checksum) ON public.app_schema_migrations TO :"runtime_role";
GRANT SELECT(agent,scope_hash,price_version,credits,provider,model,undelivered_policy) ON public.ai_agent_app_prices TO :"runtime_role";
COMMIT;

