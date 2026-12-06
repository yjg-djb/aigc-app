\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.pub_db',:'expected_db',true),set_config('ido.pub_role',:'ai_worker_role',true) \gset
DO $guard$ DECLARE f record; BEGIN
 IF current_database()<>current_setting('ido.pub_db') OR NOT pg_try_advisory_xact_lock(6296,14901)
 OR obj_description(to_regnamespace('ido_agent_output'),'pg_namespace') IS DISTINCT FROM 'IDO verified agent publication 0149'
 OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE worker_role=current_setting('ido.pub_role')) THEN RAISE EXCEPTION 'Stop original AI owner first';END IF;
 FOR f IN SELECT p.oid::regprocedure name FROM pg_proc p WHERE p.pronamespace='ido_agent_output'::regnamespace LOOP EXECUTE format('DROP FUNCTION %s RESTRICT',f.name);END LOOP;
END $guard$;
DROP TABLE ido_agent_output.config RESTRICT;
DROP SCHEMA ido_agent_output RESTRICT;
COMMIT;
