\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.designer_target',:'expected_db',true),set_config('ido.designer_worker',:'ai_worker_role',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.designer_target') OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding b JOIN pg_namespace n ON n.nspname='ido_agent_runtime'
   WHERE b.worker_role=current_setting('ido.designer_worker') AND n.nspowner=current_user::regrole)
   OR NOT pg_try_advisory_xact_lock(6296,14901) THEN RAISE EXCEPTION 'Wrong or active designer funding runtime'; END IF;
END $guard$;
DROP FUNCTION ido_agent_runtime.designer_reserve_funding(uuid,uuid,integer);
DROP FUNCTION ido_agent_runtime.reserve_generation_funding(uuid,uuid,integer,text);
COMMIT;
