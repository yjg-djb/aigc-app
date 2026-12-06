\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.source_grant_db',:'expected_db',true),set_config('ido.source_grant_web',:'web_role',true),
       set_config('ido.source_grant_worker',:'ai_worker_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.source_grant_db') OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding
 WHERE web_role=current_setting('ido.source_grant_web') AND worker_role=current_setting('ido.source_grant_worker'))
 OR NOT EXISTS(SELECT FROM pg_namespace WHERE oid='ido_agent_runtime'::regnamespace AND nspowner=current_user::regrole)
 THEN RAISE EXCEPTION 'Wrong specialist media grant rollback target'; END IF;
END $guard$;
DROP FUNCTION IF EXISTS ido_agent_runtime.specialist_dispatch_grant(uuid,uuid,text,text,text,timestamptz) RESTRICT;
DROP FUNCTION IF EXISTS ido_agent_runtime.read_specialist_grant(text,text) RESTRICT;
DROP FUNCTION IF EXISTS ido_agent_runtime.lookup_specialist_grant(text,text) RESTRICT;
DROP FUNCTION IF EXISTS ido_agent_runtime.issue_specialist_grant(uuid,uuid,text,text,text,integer,text,text,text,uuid,text,text,text,timestamptz) RESTRICT;
DROP TABLE IF EXISTS ido_agent_runtime.specialist_grant_policy RESTRICT;
DROP TABLE IF EXISTS ido_agent_runtime.specialist_grant_bindings RESTRICT;
COMMIT;
