\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.agent_schema_db', :'expected_db', true),set_config('ido.agent_web_role', :'web_role', true),
       set_config('ido.agent_worker_role', :'ai_worker_role', true) \gset
DO $guard$
BEGIN
 IF NOT pg_try_advisory_xact_lock(6296,14901) THEN RAISE EXCEPTION 'Stop the AI scheduler owner before rollback'; END IF;
 IF current_database()<>current_setting('ido.agent_schema_db') OR obj_description(to_regnamespace('ido_agent_runtime'),'pg_namespace') IS DISTINCT FROM 'IDO 0149 independent AI scheduler v1'
 OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE worker_role=current_setting('ido.agent_worker_role') AND web_role=current_setting('ido.agent_web_role'))
 THEN RAISE EXCEPTION 'Wrong AI runtime rollback target'; END IF;
END $guard$;
DROP FUNCTION ido_agent_runtime.report_health(text,boolean),ido_agent_runtime.health(),
 ido_agent_runtime.review_accepted(text),ido_agent_runtime.deletion_ready(text,text);
DROP TABLE ido_agent_runtime.worker_state,ido_agent_runtime.binding;
DROP SCHEMA ido_agent_runtime RESTRICT;
COMMIT;
