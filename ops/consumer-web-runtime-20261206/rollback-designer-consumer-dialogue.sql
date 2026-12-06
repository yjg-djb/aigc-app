\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.front_db',:'expected_db',true),set_config('ido.front_web',:'web_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.front_db') OR NOT has_function_privilege(current_setting('ido.front_web'),'ido_consumer_identity.login_allowed()','EXECUTE')
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_setting('ido.front_web') AND rolcanlogin AND NOT(rolsuper OR rolcreaterole OR rolbypassrls))
 OR (to_regnamespace('ido_designer_web') IS NOT NULL AND NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_designer_web'
 AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')='IDO authenticated consumer designer v1'))
 THEN RAISE EXCEPTION 'Unexpected designer consumer installation target'; END IF;
END $guard$;
DROP FUNCTION ido_designer_web.queue_turn(uuid,uuid,integer,text,text,jsonb,uuid[],boolean,text,text,text,text,text,jsonb) RESTRICT;
DROP FUNCTION ido_designer_web.prepare_turn(uuid,uuid,integer,text,uuid[]) RESTRICT;
COMMIT;
