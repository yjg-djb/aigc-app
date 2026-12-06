\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.crowd_role',:'web_role',true),set_config('ido.crowd_db',:'expected_db',true) \gset
SELECT pg_advisory_xact_lock(hashtextextended('ido-crowdfunding-consumer-v1',0));
DO $verify$ BEGIN
 IF current_database()<>current_setting('ido.crowd_db') OR NOT EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname='ido_crowdfunding_consumer'
    AND n.nspowner=current_user::regrole AND obj_description(n.oid,'pg_namespace')='ido-crowdfunding-consumer-v1:'||current_setting('ido.crowd_role'))
 THEN RAISE EXCEPTION 'Unrecognized crowdfunding schema or role'; END IF;
END $verify$;
DROP FUNCTION ido_crowdfunding_consumer.reserve(uuid,boolean,integer,jsonb);
DROP FUNCTION ido_crowdfunding_consumer.creator_badge(uuid);
DROP FUNCTION ido_crowdfunding_consumer.creator_page(uuid,text,timestamptz,uuid,integer,text,text,integer);
DROP VIEW ido_crowdfunding_consumer.cards;
DROP VIEW ido_crowdfunding_consumer.own_reservations;
DROP SCHEMA ido_crowdfunding_consumer RESTRICT;
COMMIT;
