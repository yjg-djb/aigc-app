\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.designer_target',:'expected_db',true),set_config('ido.designer_worker',:'ai_worker_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.designer_target') OR NOT EXISTS (
    SELECT FROM ido_agent_runtime.binding b JOIN pg_namespace n ON n.nspname='ido_agent_runtime'
    WHERE b.worker_role=current_setting('ido.designer_worker') AND n.nspowner=current_user::regrole
    AND obj_description(n.oid,'pg_namespace')='IDO 0149 independent AI scheduler v1')
 THEN RAISE EXCEPTION 'Wrong designer input installation target'; END IF;
END $guard$;
DO $stop$ BEGIN IF NOT pg_try_advisory_xact_lock(6296,14901) THEN RAISE EXCEPTION 'Stop the AI scheduler first'; END IF; END $stop$;
DROP FUNCTION ido_agent_runtime.designer_input(uuid,uuid,uuid,integer,text,text) RESTRICT;
DROP FUNCTION ido_agent_runtime.designer_source(uuid,uuid,uuid,integer) RESTRICT;
COMMIT;
