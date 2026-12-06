\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.execution_db',:'expected_db',true),set_config('ido.execution_role',:'ai_worker_role',true) \gset
DO $guard$ DECLARE f record; BEGIN
 IF current_database()<>current_setting('ido.execution_db') OR NOT pg_try_advisory_xact_lock(6296,14901)
 OR obj_description(to_regnamespace('ido_agent_execution'),'pg_namespace') IS DISTINCT FROM 'IDO 0149 leased agent execution'
 OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE worker_role=current_setting('ido.execution_role'))
 THEN RAISE EXCEPTION 'Stop and verify original scheduler first'; END IF;
 FOR f IN SELECT p.oid::regprocedure AS name FROM pg_proc p WHERE p.pronamespace='ido_agent_execution'::regnamespace
   ORDER BY p.proname='assert_lease' LOOP EXECUTE format('DROP FUNCTION %s RESTRICT',f.name); END LOOP;
END $guard$;
DROP TABLE ido_agent_execution.media_origin RESTRICT;
DROP SCHEMA ido_agent_execution RESTRICT;
COMMIT;
