\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.admission_web', :'web_role', true),set_config('ido.admission_db', :'expected_db', true) \gset
SET LOCAL lock_timeout='5s';
SELECT pg_advisory_xact_lock(hashtextextended('ido-web-deletion-admission-v1',0));
DO $uninstall$
BEGIN
  IF current_database()<>current_setting('ido.admission_db') OR NOT EXISTS(SELECT 1 FROM pg_namespace n
    WHERE n.nspname='ido_web_deletion' AND n.nspowner=current_user::regrole AND
    obj_description(n.oid,'pg_namespace')='ido-deletion-admission-v1:'||current_setting('ido.admission_web'))
  THEN RAISE EXCEPTION 'Unexpected Web admission database, role or schema owner'; END IF;
END
$uninstall$;
DROP FUNCTION ido_web_deletion.cancel_request(uuid,bigint,uuid);
DROP FUNCTION ido_web_deletion.request_account_deletion(uuid);
DROP FUNCTION ido_web_deletion.transition(text,uuid,uuid,bigint);
DROP SCHEMA ido_web_deletion RESTRICT;
COMMIT;
