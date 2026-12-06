\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.designer_target',:'expected_db',true),set_config('ido.designer_worker',:'ai_worker_role',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.designer_target') OR NOT EXISTS (
   SELECT FROM ido_agent_runtime.binding WHERE worker_role=current_setting('ido.designer_worker'))
 OR NOT pg_try_advisory_xact_lock(6296,14901) THEN RAISE EXCEPTION 'Wrong or active designer worker'; END IF;
END $guard$;
DROP FUNCTION ido_agent_runtime.designer_admit(uuid,uuid,uuid,text,text,jsonb,jsonb,text,text,jsonb),
 ido_agent_runtime.designer_close_intent(uuid,uuid,uuid,text,text,text,jsonb,timestamptz);
DROP FUNCTION ido_agent_runtime.designer_lock_intent(uuid,uuid,uuid,text);
DROP FUNCTION ido_agent_runtime.designer_write_generation(uuid,uuid,uuid,text,text,integer,text,jsonb,jsonb,text,text,jsonb);
DROP FUNCTION ido_agent_runtime.designer_pending(uuid,uuid,uuid,text,text);
DROP TABLE ido_agent_runtime.designer_quote;
COMMIT;
