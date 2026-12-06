\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.crowd_database', :'expected_db', true),set_config('ido.crowd_web', :'web_role', true),
       set_config('ido.crowd_settler', :'crowdfunding_role', true) \gset
DO $guard$
DECLARE w text:=current_setting('ido.crowd_web'); s text:=current_setting('ido.crowd_settler');
BEGIN
 IF current_database()<>current_setting('ido.crowd_database') OR w=s
 OR (SELECT count(*) FROM pg_roles r WHERE rolname IN(w,s) AND rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)
   AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=r.oid)
   AND NOT has_database_privilege(oid,current_database(),'CREATE') AND NOT has_schema_privilege(oid,'public','CREATE'))<>2
 OR NOT has_function_privilege(w,'ido_crowdfunding_consumer.reserve(uuid,boolean,integer,jsonb)','EXECUTE')
 OR has_function_privilege(s,'ido_crowdfunding_consumer.reserve(uuid,boolean,integer,jsonb)','EXECUTE')
 OR EXISTS(SELECT FROM pg_class c WHERE c.relnamespace='public'::regnamespace
   AND c.relname IN('crowdfunding_campaigns','crowdfunding_reservations','crowdfunding_events')
   AND has_any_column_privilege(s,c.oid,'SELECT,INSERT,UPDATE'))
 OR EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT LIKE 'pg_%'
   AND n.nspname<>'information_schema' AND c.relkind IN('r','p','v','m','S','f') AND pg_get_userbyid(c.relowner)=s)
 OR EXISTS(SELECT FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind IN('r','p')
   AND (has_any_column_privilege(s,c.oid,'INSERT,UPDATE') OR has_table_privilege(s,c.oid,'DELETE,TRUNCATE,TRIGGER')))
 OR EXISTS(SELECT FROM pg_class c WHERE c.relnamespace='public'::regnamespace
   AND c.relname IN('crowdfunding_campaigns','crowdfunding_reservations','crowdfunding_events') AND
   (NOT c.relrowsecurity OR has_any_column_privilege(w,c.oid,'INSERT,UPDATE') OR has_table_privilege(w,c.oid,'DELETE,TRUNCATE')))
 OR (to_regnamespace('ido_crowdfunding_settlement') IS NOT NULL AND NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_crowdfunding_settlement'
   AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')=format('ido-crowdfunding-settler-v1:%s:%s',to_regrole(w)::oid,to_regrole(s)::oid)))
 THEN RAISE EXCEPTION 'Expected distinct restricted Web/settler roles and original crowdfunding schema'; END IF;
END $guard$;
CREATE SCHEMA IF NOT EXISTS ido_crowdfunding_settlement;
DO $bind$ BEGIN
 EXECUTE format('COMMENT ON SCHEMA ido_crowdfunding_settlement IS %L',format('ido-crowdfunding-settler-v1:%s:%s',
    to_regrole(current_setting('ido.crowd_web'))::oid,to_regrole(current_setting('ido.crowd_settler'))::oid));
END $bind$;
REVOKE ALL ON SCHEMA ido_crowdfunding_settlement FROM PUBLIC;
CREATE TABLE IF NOT EXISTS ido_crowdfunding_settlement.worker_state(
 singleton boolean PRIMARY KEY CHECK(singleton), release_sha text NOT NULL CHECK(release_sha ~ '^[a-f0-9]{40}([a-f0-9]{24})?$'),
 active boolean NOT NULL, backend_pid integer NOT NULL, checked_at timestamptz NOT NULL
);
REVOKE ALL ON ido_crowdfunding_settlement.worker_state FROM PUBLIC;
-- pg_locks represents a 64-bit advisory key in classid/objid (objsubid=1).
CREATE OR REPLACE FUNCTION ido_crowdfunding_settlement.owns_leader(backend integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $fn$
 SELECT EXISTS(SELECT FROM pg_locks l CROSS JOIN (SELECT hashtextextended('ido-crowdfunding-settlement-leader-v1',0) key) v
 WHERE l.locktype='advisory' AND l.database=(SELECT oid FROM pg_database WHERE datname=current_database())
 AND l.pid=backend AND l.granted AND l.objsubid=1 AND l.classid=((v.key>>32)&4294967295)::oid AND l.objid=(v.key&4294967295)::oid)
$fn$;
REVOKE ALL ON FUNCTION ido_crowdfunding_settlement.owns_leader(integer) FROM PUBLIC;
-- The original two transitions use the campaign's snapshotted quantities and pricing window.
-- Keeping two statements lets a delayed worker also expire a newly succeeded campaign in the same transaction.
CREATE OR REPLACE FUNCTION ido_crowdfunding_settlement.tick(release_id text) RETURNS TABLE(succeeded integer,failed integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE at_time timestamptz:=statement_timestamp(); successes integer; missed integer; expired integer;
BEGIN
 IF release_id IS NULL OR release_id !~ '^[a-f0-9]{40}([a-f0-9]{24})?$' THEN RAISE EXCEPTION 'Invalid release'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ido-crowdfunding-settlement-tick-v1',0));
 WITH ended AS(
  UPDATE public.crowdfunding_campaigns c SET status=CASE WHEN c.reserved_quantity>=c.target_quantity THEN 'succeeded' ELSE 'failed' END,
   pricing_deadline=CASE WHEN c.reserved_quantity>=c.target_quantity THEN c.ends_at+make_interval(days=>(c.rules->>'pricingDays')::int) END,
   version=c.version+1,updated_at=now()
   WHERE c.status='live' AND c.ends_at<=at_time RETURNING c.id,c.status
 ), logged AS(
  INSERT INTO public.crowdfunding_events(campaign_id,actor_id,actor_role,action,from_status,to_status,note)
  SELECT e.id,NULL,'system','settle','live',e.status,NULL FROM ended e RETURNING to_status
 )
 SELECT count(*) FILTER(WHERE to_status='succeeded')::int,count(*) FILTER(WHERE to_status='failed')::int INTO successes,missed FROM logged;
 WITH timed_out AS(
   UPDATE public.crowdfunding_campaigns c SET status='failed',version=c.version+1,updated_at=now()
   WHERE c.status='succeeded' AND c.pricing_deadline<=at_time RETURNING c.id
 )
 INSERT INTO public.crowdfunding_events(campaign_id,actor_id,actor_role,action,from_status,to_status,note)
 SELECT t.id,NULL,'system','pricing_expired','succeeded','failed','店铺未在期限内定价' FROM timed_out t;
 GET DIAGNOSTICS expired=ROW_COUNT;
 INSERT INTO ido_crowdfunding_settlement.worker_state(singleton,release_sha,active,backend_pid,checked_at)
 SELECT true,release_id,true,pg_backend_pid(),clock_timestamp() WHERE ido_crowdfunding_settlement.owns_leader(pg_backend_pid()) ON CONFLICT(singleton)
 DO UPDATE SET release_sha=excluded.release_sha,active=true,backend_pid=excluded.backend_pid,checked_at=excluded.checked_at;
 RETURN QUERY SELECT successes,missed+expired;
END $fn$;
CREATE OR REPLACE FUNCTION ido_crowdfunding_settlement.stopped() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
 UPDATE ido_crowdfunding_settlement.worker_state SET active=false,checked_at=clock_timestamp()
 WHERE singleton AND backend_pid=pg_backend_pid()
$fn$;
CREATE OR REPLACE FUNCTION ido_crowdfunding_settlement.health() RETURNS TABLE(release_sha text,ready boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
 SELECT s.release_sha,s.active AND s.checked_at>=statement_timestamp()-interval '90 seconds'
   AND ido_crowdfunding_settlement.owns_leader(s.backend_pid)
   AND EXISTS(SELECT FROM pg_stat_activity a WHERE a.pid=s.backend_pid AND a.datname=current_database() AND a.backend_start<=s.checked_at)
 FROM ido_crowdfunding_settlement.worker_state s WHERE s.singleton
$fn$;
REVOKE ALL ON FUNCTION ido_crowdfunding_settlement.tick(text),ido_crowdfunding_settlement.stopped(),ido_crowdfunding_settlement.health() FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_crowdfunding_settlement TO :"web_role",:"crowdfunding_role";
GRANT EXECUTE ON FUNCTION ido_crowdfunding_settlement.health() TO :"web_role";
GRANT EXECUTE ON FUNCTION ido_crowdfunding_settlement.tick(text),ido_crowdfunding_settlement.stopped() TO :"crowdfunding_role";
COMMIT;
