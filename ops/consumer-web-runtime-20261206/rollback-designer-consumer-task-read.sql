\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.front_db',:'expected_db',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.front_db') OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_designer_web'
 AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')='IDO authenticated consumer designer v1')
 THEN RAISE EXCEPTION 'Designer owned task rollback target mismatch'; END IF;
END $guard$;
DROP FUNCTION IF EXISTS ido_designer_web.task_read(uuid);
COMMIT;
