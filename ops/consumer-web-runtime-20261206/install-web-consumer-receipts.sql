\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=pg_catalog,public,pg_temp;
SELECT set_config('ido.receipts_db',:'expected_db',true),set_config('ido.receipts_web',:'web_role',true) \gset
DO $guard$
DECLARE web pg_roles%ROWTYPE; mark text;
BEGIN
 SELECT * INTO STRICT web FROM pg_roles WHERE rolname=current_setting('ido.receipts_web');
 IF current_database()<>current_setting('ido.receipts_db') OR session_user<>current_user OR NOT web.rolcanlogin OR web.rolsuper OR web.rolbypassrls
 OR web.rolcreaterole OR web.rolcreatedb OR web.rolreplication OR EXISTS(SELECT FROM pg_auth_members WHERE member=web.oid OR roleid=web.oid)
 OR has_schema_privilege(web.oid,'public','CREATE') OR has_database_privilege(web.oid,current_database(),'CREATE')
 OR EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a WHERE n.nspname='public' AND a.privilege_type='CREATE'
   AND NOT EXISTS(SELECT FROM pg_roles r WHERE r.oid=a.grantee AND (r.rolsuper OR r.oid=n.nspowner OR r.rolname='pg_database_owner' OR r.oid=(SELECT datdba FROM pg_database WHERE datname=current_database()))))
 OR EXISTS(SELECT FROM pg_class c WHERE c.oid=ANY(ARRAY['public.notifications'::regclass,'public.commerce_action_idempotency'::regclass,'public.order_fulfillments'::regclass,'public.commerce_outbox'::regclass])
   AND (has_any_column_privilege(web.oid,c.oid,'INSERT,UPDATE') OR has_table_privilege(web.oid,c.oid,'DELETE,TRUNCATE')))
 THEN RAISE EXCEPTION 'Incorrect consumer receipt binding'; END IF;
 mark:='ido-consumer-receipts-v1:'||web.oid;
 IF to_regnamespace('ido_consumer_receipts') IS NULL THEN
  CREATE SCHEMA ido_consumer_receipts;
  EXECUTE format('COMMENT ON SCHEMA ido_consumer_receipts IS %L',mark);
 ELSIF NOT EXISTS(SELECT FROM pg_namespace WHERE oid='ido_consumer_receipts'::regnamespace AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')=mark) THEN
  RAISE EXCEPTION 'Existing consumer receipt binding mismatch';
 END IF;
END $guard$;
REVOKE ALL ON SCHEMA ido_consumer_receipts FROM PUBLIC;

CREATE OR REPLACE FUNCTION ido_consumer_receipts.actor() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT id FROM public.profiles WHERE id=nullif(current_setting('app.account_id',true),'')::uuid AND account_domain='consumer' AND account_status IN('active','deletion_scheduled')
$f$;
CREATE OR REPLACE VIEW ido_consumer_receipts.notifications WITH(security_barrier=true) AS
 SELECT n.id,n.user_id,n.type,n.title,n.body,n.is_read,n.created_at FROM public.notifications n WHERE n.user_id=ido_consumer_receipts.actor();

CREATE OR REPLACE FUNCTION ido_consumer_receipts.mark_read(wanted uuid[],idem uuid,fp text) RETURNS TABLE(item jsonb,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE buyer uuid:=ido_consumer_receipts.actor(); prior public.commerce_action_idempotency%ROWTYPE; ids uuid[];
BEGIN
 IF buyer IS NULL THEN RAISE EXCEPTION USING ERRCODE='P4320',MESSAGE='consumer required'; END IF;
 IF idem IS NULL OR fp IS NULL OR fp!~'^[a-f0-9]{64}$' OR wanted IS NULL OR cardinality(wanted) NOT BETWEEN 1 AND 50
 OR (SELECT count(DISTINCT a) FROM unnest(wanted) a)<>cardinality(wanted) THEN RAISE EXCEPTION USING ERRCODE='P4321',MESSAGE='invalid notification read'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('notification-read:'||buyer||':'||idem,0));
 SELECT a.* INTO prior FROM public.commerce_action_idempotency a WHERE a.actor_id=buyer AND scope='notification_mark_read' AND idempotency_key=idem;
 IF FOUND THEN
  IF prior.request_fingerprint<>fp OR prior.target_id<>buyer THEN RAISE EXCEPTION USING ERRCODE='P4322',MESSAGE='notification receipt conflict'; END IF;
  RETURN QUERY SELECT prior.response_payload,true;RETURN;
 END IF;
 WITH changed AS (UPDATE public.notifications n SET is_read=true,read_at=coalesce(n.read_at,now()) WHERE n.user_id=buyer AND n.id=ANY(wanted) AND NOT n.is_read RETURNING n.id)
 SELECT coalesce(array_agg(w.id ORDER BY w.n),ARRAY[]::uuid[]) INTO ids FROM unnest(wanted) WITH ORDINALITY w(id,n) JOIN changed c USING(id);
 item:=jsonb_build_object('ok',true,'updated_count',cardinality(ids),'notification_ids',ids);
 INSERT INTO public.commerce_action_idempotency(actor_id,scope,target_id,idempotency_key,request_fingerprint,response_payload)
 VALUES(buyer,'notification_mark_read',buyer,idem,fp,item);
 replayed:=false;RETURN NEXT;
END $f$;

CREATE OR REPLACE FUNCTION ido_consumer_receipts.confirm(wanted uuid,idem uuid,fp text) RETURNS TABLE(item jsonb,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE buyer uuid:=ido_consumer_receipts.actor(); parent public.orders%ROWTYPE; shipping public.order_fulfillments%ROWTYPE;
 prior public.commerce_action_idempotency%ROWTYPE; parent_id uuid; rolled text; t timestamptz; date_name text;
BEGIN
 IF buyer IS NULL THEN RAISE EXCEPTION USING ERRCODE='P4320',MESSAGE='consumer required'; END IF;
 IF wanted IS NULL OR idem IS NULL OR fp IS NULL OR fp!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION USING ERRCODE='P4324',MESSAGE='invalid receipt request'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('receipt-confirmation:'||buyer||':'||idem,0));
 SELECT a.* INTO prior FROM public.commerce_action_idempotency a WHERE a.actor_id=buyer AND a.scope='consumer_receipt_confirmation' AND a.idempotency_key=idem;
 IF FOUND THEN
  IF prior.request_fingerprint<>fp OR prior.target_id<>wanted THEN RAISE EXCEPTION USING ERRCODE='P4324',MESSAGE='receipt key conflict'; END IF;
  RETURN QUERY SELECT prior.response_payload,true;RETURN;
 END IF;
 SELECT f.order_id INTO parent_id FROM public.order_fulfillments f JOIN public.orders o ON o.id=f.order_id WHERE f.id=wanted AND o.user_id=buyer;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P4325',MESSAGE='fulfillment not found'; END IF;
 SELECT o.* INTO parent FROM public.orders o WHERE o.id=parent_id AND o.user_id=buyer FOR NO KEY UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P4325',MESSAGE='fulfillment not found'; END IF;
 IF parent.status IN('refunded','cancelled') OR parent.payment_status='refunded' THEN RAISE EXCEPTION USING ERRCODE='P4326',MESSAGE='order closed'; END IF;
 SELECT f.* INTO shipping FROM public.order_fulfillments f WHERE f.id=wanted AND f.order_id=parent_id FOR NO KEY UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P4325',MESSAGE='fulfillment not found'; END IF;
 IF shipping.status<>'shipped' THEN RAISE EXCEPTION USING ERRCODE='P4326',MESSAGE='fulfillment no longer shipped'; END IF;
 t:=date_trunc('milliseconds',clock_timestamp());
 UPDATE public.order_fulfillments f SET status='completed',version=f.version+1,status_updated_by=buyer,updated_at=t,completed_at=t
 WHERE f.id=wanted AND f.order_id=parent_id AND f.status='shipped' RETURNING f.* INTO STRICT shipping;
 SELECT CASE WHEN bool_and(f.status='completed') THEN 'completed' WHEN bool_and(f.status IN('shipped','completed')) THEN 'shipped'
   WHEN bool_or(f.status IN('processing','shipped','completed')) THEN 'processing' WHEN bool_or(f.status='paid') THEN 'paid' ELSE parent.status END
 INTO rolled FROM public.order_fulfillments f WHERE f.order_id=parent_id AND f.status NOT IN('refunded','cancelled');
 UPDATE public.orders o SET status=rolled,version=o.version+1,updated_at=t,completed_at=CASE WHEN rolled='completed' THEN coalesce(o.completed_at,t) ELSE o.completed_at END WHERE o.id=parent_id AND o.user_id=buyer;
 INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
 VALUES('fulfillment.status:'||wanted||':completed','notification.fulfillment.status','fulfillment',wanted,buyer,
   jsonb_build_object('type','store_fulfillment','title','已确认收货','body','订单 '||parent.order_no||' 已确认收货',
   'data',jsonb_build_object('order_id',parent_id,'fulfillment_id',wanted,'store_id',shipping.store_id,'status','completed','reason','buyer_confirmed')))
 ON CONFLICT(event_key) DO NOTHING;
 -- Match the original node-postgres bigint and JS millisecond timestamps for replay by either release.
 item:=to_jsonb(shipping)||jsonb_build_object('version',shipping.version::text);
 FOREACH date_name IN ARRAY ARRAY['created_at','updated_at','processing_at','shipped_at','completed_at','cancelled_at','refunded_at'] LOOP
  item:=item||jsonb_build_object(date_name,to_char((item->>date_name)::timestamptz AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
 END LOOP;
 INSERT INTO public.commerce_action_idempotency(actor_id,scope,target_id,idempotency_key,request_fingerprint,response_payload)
 VALUES(buyer,'consumer_receipt_confirmation',wanted,idem,fp,item);
 replayed:=false;RETURN NEXT;
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ido_consumer_receipts FROM PUBLIC;
REVOKE ALL ON ido_consumer_receipts.notifications FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_consumer_receipts TO :"web_role";
GRANT SELECT ON ido_consumer_receipts.notifications TO :"web_role";
GRANT EXECUTE ON FUNCTION ido_consumer_receipts.actor(),ido_consumer_receipts.mark_read(uuid[],uuid,text),ido_consumer_receipts.confirm(uuid,uuid,text) TO :"web_role";
COMMIT;
