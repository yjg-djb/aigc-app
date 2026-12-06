\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.admission_web',:'web_role',true),set_config('ido.admission_db',:'expected_db',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.admission_db') OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE web_role=current_setting('ido.admission_web'))
 OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_agent_runtime' AND nspowner=current_user::regrole)
 THEN RAISE EXCEPTION 'Unexpected specialist admission rollback target'; END IF;
END $guard$;
DROP FUNCTION IF EXISTS ido_agent_runtime.specialist_admit(uuid,text,text,text[],jsonb,boolean,jsonb),ido_agent_runtime.specialist_exists(uuid);
DROP FUNCTION IF EXISTS ido_agent_runtime.specialist_intent(uuid,text),ido_agent_runtime.specialist_model(uuid),ido_agent_runtime.specialist_models(uuid),ido_agent_runtime.specialist_model_grant(uuid,text,text,timestamptz),ido_agent_runtime.specialist_photo(uuid,uuid,jsonb,text,timestamptz),ido_agent_runtime.specialist_photo_grant(text);
DROP FUNCTION IF EXISTS ido_agent_runtime.specialist_parent(uuid,uuid,text,text,text,integer,uuid);
DROP FUNCTION IF EXISTS ido_agent_runtime.specialist_inputs(uuid,uuid,text,text,text,integer);
DROP TABLE IF EXISTS ido_agent_runtime.specialist_quote;
COMMIT;
