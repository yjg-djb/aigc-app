\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.front_db',:'expected_db',true),set_config('ido.front_web',:'web_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.front_db') OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_designer_web'
 AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')='IDO authenticated consumer designer v1')
 OR NOT has_function_privilege(current_setting('ido.front_web'),'ido_designer_web.open_session(uuid,text,jsonb,jsonb)','EXECUTE')
 THEN RAISE EXCEPTION 'Unexpected designer consumer installation target'; END IF;
END $guard$;
DROP VIEW ido_designer_web.sessions,ido_designer_web.turns,ido_designer_web.generations,ido_designer_web.intents RESTRICT;
DROP FUNCTION ido_designer_web.open_session(uuid,text,jsonb,jsonb),ido_designer_web.retry_time(uuid) RESTRICT;
DROP FUNCTION ido_designer_web.actor() RESTRICT;
DROP SCHEMA ido_designer_web RESTRICT;
COMMIT;
