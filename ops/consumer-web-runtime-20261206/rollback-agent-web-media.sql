\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.specialist_db', :'expected_db', true),set_config('ido.specialist_web', :'web_role', true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.specialist_db') OR NOT EXISTS (SELECT FROM ido_agent_runtime.binding
   WHERE web_role=current_setting('ido.specialist_web')::name) OR NOT EXISTS (SELECT FROM pg_namespace
   WHERE oid='ido_agent_runtime'::regnamespace AND nspowner=current_user::regrole) THEN RAISE EXCEPTION 'Wrong Web deployment'; END IF;
END $guard$;
DROP FUNCTION IF EXISTS ido_agent_runtime.source_members(text,uuid),ido_agent_runtime.saved_display_source(uuid,text),ido_agent_runtime.owned_catalog_source(text,uuid);
DROP FUNCTION IF EXISTS ido_agent_runtime.owned_material(uuid);
DROP FUNCTION IF EXISTS ido_agent_runtime.viewer_active();
COMMIT;
