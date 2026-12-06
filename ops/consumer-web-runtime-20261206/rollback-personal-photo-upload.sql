\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.photo_db',:'expected_db',true),set_config('ido.photo_web',:'web_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.photo_db') OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE web_role=current_setting('ido.photo_web'))
 OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_material_preview' AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')='IDO scoped material preview v1')
 THEN RAISE EXCEPTION 'Unexpected photo upload rollback'; END IF;
END $guard$;
DROP FUNCTION ido_material_preview.finish_photo(uuid,text),ido_material_preview.reserve_photo(uuid,text,text,integer,text,text);
COMMIT;

