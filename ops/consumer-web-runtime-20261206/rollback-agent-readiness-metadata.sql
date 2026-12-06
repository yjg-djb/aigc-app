\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.release_db',:'expected_db',true), set_config('ido.metadata_role',:'runtime_role',true),
 set_config('ido.web_role',:'web_role',true),set_config('ido.worker_role',:'ai_worker_role',true) \gset
DO $remove$
DECLARE login name:=current_setting('ido.metadata_role'); ns name;
BEGIN
 IF current_database()<>current_setting('ido.release_db') OR login NOT IN(current_setting('ido.web_role'),current_setting('ido.worker_role'))
    OR NOT EXISTS(SELECT FROM pg_roles r WHERE r.rolname=login AND r.rolconnlimit=0 AND NOT
      (r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication)
      AND NOT EXISTS(SELECT FROM pg_auth_members m WHERE m.member=r.oid OR m.roleid=r.oid))
    OR EXISTS(SELECT FROM pg_stat_activity WHERE usename=login)
 THEN RAISE EXCEPTION 'Expected a fenced release login'; END IF;
 FOREACH ns IN ARRAY ARRAY['designer_generation','creative_material_internal','output_review','ai_experience_runtime','company_asset_lifecycle','ai_operations'] LOOP
   IF to_regnamespace(ns) IS NOT NULL THEN
     EXECUTE format('REVOKE SELECT(version,checksum) ON %I.schema_version FROM %I',ns,login);
     EXECUTE format('REVOKE USAGE ON SCHEMA %I FROM %I',ns,login);
   END IF;
 END LOOP;
END $remove$;
REVOKE SELECT(guard_sha256) ON creative_material_internal.schema_version FROM :"runtime_role";
REVOKE SELECT(name,installed_sha256) ON output_review.guard_baseline FROM :"runtime_role";
REVOKE SELECT(id,checksum) ON public.app_schema_migrations FROM :"runtime_role";
REVOKE SELECT(agent,scope_hash,price_version,credits,provider,model,undelivered_policy) ON public.ai_agent_app_prices FROM :"runtime_role";
COMMIT;
