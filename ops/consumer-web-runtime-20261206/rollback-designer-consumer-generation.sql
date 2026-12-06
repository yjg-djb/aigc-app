\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.front_db',:'expected_db',true),set_config('ido.front_web',:'web_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.front_db') OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_designer_web'
 AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')='IDO authenticated consumer designer v1')
 OR NOT has_function_privilege(current_setting('ido.front_web'),'ido_designer_web.generation_context(uuid,uuid,integer,text,text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'Unexpected designer generation installation target'; END IF;
END $guard$;
DROP FUNCTION ido_designer_web.confirm_generation(uuid,uuid,integer,text,text,text,jsonb,jsonb,jsonb,jsonb) RESTRICT;
DROP FUNCTION ido_designer_web.generation_context(uuid,uuid,integer,text,text,text) RESTRICT;
COMMIT;
