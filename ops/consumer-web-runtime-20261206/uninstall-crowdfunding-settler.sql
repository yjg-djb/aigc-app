\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.crowd_database', :'expected_db', true),set_config('ido.crowd_web', :'web_role', true),
       set_config('ido.crowd_settler', :'crowdfunding_role', true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.crowd_database') OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_crowdfunding_settlement'
   AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')=format('ido-crowdfunding-settler-v1:%s:%s',to_regrole(current_setting('ido.crowd_web'))::oid,to_regrole(current_setting('ido.crowd_settler'))::oid))
 OR NOT has_function_privilege(current_setting('ido.crowd_web'),'ido_crowdfunding_settlement.health()','EXECUTE')
 OR NOT has_function_privilege(current_setting('ido.crowd_settler'),'ido_crowdfunding_settlement.tick(text)','EXECUTE')
 THEN RAISE EXCEPTION 'Unexpected crowdfunding settlement target'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('ido-crowdfunding-settlement-leader-v1',0))
 OR NOT pg_try_advisory_xact_lock(hashtextextended('ido-crowdfunding-settlement-tick-v1',0)) THEN RAISE EXCEPTION 'Stop the crowdfunding settler before removing it'; END IF;
END $guard$;
DROP FUNCTION ido_crowdfunding_settlement.health(),ido_crowdfunding_settlement.tick(text),ido_crowdfunding_settlement.stopped() RESTRICT;
DROP FUNCTION ido_crowdfunding_settlement.owns_leader(integer) RESTRICT;
DROP TABLE ido_crowdfunding_settlement.worker_state RESTRICT;
DROP SCHEMA ido_crowdfunding_settlement RESTRICT;
COMMIT;
