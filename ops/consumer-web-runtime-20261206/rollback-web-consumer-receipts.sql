\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=pg_catalog,pg_temp;
SELECT set_config('ido.receipts_db',:'expected_db',true),set_config('ido.receipts_web',:'web_role',true) \gset
DO $remove$
BEGIN
 IF current_database()<>current_setting('ido.receipts_db') OR session_user<>current_user THEN RAISE EXCEPTION 'Wrong consumer receipts target'; END IF;
 IF to_regnamespace('ido_consumer_receipts') IS NULL THEN RETURN; END IF;
 IF NOT EXISTS(SELECT FROM pg_namespace n JOIN pg_roles w ON w.rolname=current_setting('ido.receipts_web')
   WHERE n.oid='ido_consumer_receipts'::regnamespace AND n.nspowner=current_user::regrole AND obj_description(n.oid,'pg_namespace')='ido-consumer-receipts-v1:'||w.oid)
 THEN RAISE EXCEPTION 'Incorrect receipt binding'; END IF;
 DROP VIEW ido_consumer_receipts.notifications;
 DROP FUNCTION ido_consumer_receipts.confirm(uuid,uuid,text),ido_consumer_receipts.mark_read(uuid[],uuid,text),ido_consumer_receipts.actor();
 DROP SCHEMA ido_consumer_receipts;
END $remove$;
COMMIT;
