\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.designer_target',:'expected_db',true),set_config('ido.designer_worker',:'ai_worker_role',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.designer_target') OR NOT EXISTS (
  SELECT FROM ido_agent_runtime.binding WHERE worker_role=current_setting('ido.designer_worker'))
 OR NOT pg_try_advisory_xact_lock(6296,14901) THEN RAISE EXCEPTION 'Wrong or active designer worker'; END IF;
END $guard$;
DROP FUNCTION ido_agent_runtime.designer_finish(uuid,uuid,jsonb,jsonb),ido_agent_runtime.designer_fail(uuid,uuid,boolean),
 ido_agent_runtime.designer_next_intent(text,text,text,text),ido_agent_runtime.designer_claim(text,text,text,text),ido_agent_runtime.designer_recover();
DROP FUNCTION ido_agent_runtime.designer_finish_context(uuid,uuid);
COMMIT;
