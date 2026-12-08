\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
 IF EXISTS (SELECT FROM pg_namespace WHERE nspname='ido_after_sale' AND
     (nspowner<>current_user::regrole OR obj_description(oid,'pg_namespace') IS DISTINCT FROM 'IDO restricted after-sale review v1'))
 OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('ido_consumer_web','ido_management_operations')
     AND rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication))<>2 THEN
   RAISE EXCEPTION 'Unexpected after-sale schema or service roles';
 END IF;
END $guard$;
CREATE SCHEMA IF NOT EXISTS ido_after_sale;
COMMENT ON SCHEMA ido_after_sale IS 'IDO restricted after-sale review v1';
REVOKE ALL ON SCHEMA ido_after_sale FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_after_sale TO ido_consumer_web,ido_management_operations;
CREATE OR REPLACE VIEW ido_after_sale.buyer_cases WITH (security_barrier=true) AS
 SELECT a.id,a.request_no,a.order_id,a.fulfillment_id,a.store_id,a.user_id,a.request_type,a.status,a.reason_code,a.reason,
   a.requested_amount,a.approved_amount,a.version,a.created_at,a.updated_at,a.response_due_at,a.return_due_at,
   a.refund_due_at,a.refund_confirmed_at,a.resolved_at,f.store_name,f.status fulfillment_status
 FROM public.after_sale_requests a JOIN public.orders o ON o.id=a.order_id AND o.user_id=a.user_id
 JOIN public.order_fulfillments f ON (f.id,f.order_id,f.store_id)=(a.fulfillment_id,a.order_id,a.store_id)
 WHERE a.user_id=(SELECT ido_designer_web.actor());
GRANT SELECT ON ido_after_sale.buyer_cases TO ido_consumer_web;

-- Return only the totals needed for the signed-in buyer's fulfillment. Payment references never leave this function.
CREATE OR REPLACE FUNCTION ido_after_sale.buyer_balance(target uuid)
RETURNS TABLE(fulfillment_id uuid,order_id uuid,status text,subtotal numeric,currency text,payment_status text,
 as_of timestamptz,source_count integer,consistent boolean,available_amount text,refunded_amount text,pending_refund_amount text,active_request_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $balance$
with scope as (
      select f.id fulfillment_id,f.order_id,f.status,f.subtotal,o.currency,o.payment_status
      from public.order_fulfillments f join public.orders o on o.id=f.order_id where f.id=target and o.user_id=ido_designer_web.actor()
    ), sources as (
      select p.id,case when p.status='refunded' then 0 else p.amount end amount,p.currency
      from public.payments p join scope s on s.order_id=p.order_id
      where p.status in('succeeded','partially_refunded','refunded') and p.provider_payment_id is not null
      order by p.created_at,p.id limit 2
    ) select s.fulfillment_id,s.order_id,s.status::text,s.subtotal,s.currency::text,s.payment_status::text,statement_timestamp() as_of,source.count source_count,
      source.consistent and fr.consistent and pr.consistent consistent,
      greatest(0,least(s.subtotal-fr.refunded-fr.pending,source.amount-pr.reserved))::text available_amount,
      fr.refunded::text refunded_amount,fr.pending::text pending_refund_amount,active.id active_request_id
    from scope s
    cross join lateral (select count(*)::int count,coalesce(max(p.amount),0) amount,
      coalesce(bool_and(p.currency=s.currency),true) consistent from sources p) source
    cross join lateral (select
      coalesce(sum(r.amount) filter(where r.status='succeeded'),0) refunded,
      coalesce(sum(r.amount) filter(where r.status in('pending','processing')),0) pending,
      coalesce(bool_and(r.order_id=s.order_id and a.order_id=s.order_id and r.currency=s.currency),true) consistent
      from public.payment_refunds r join public.after_sale_requests a on a.id=r.after_sale_id
      where a.fulfillment_id=s.fulfillment_id and r.status in('pending','processing','succeeded')) fr
    cross join lateral (select coalesce(sum(r.amount),0) reserved,
      coalesce(bool_and(r.order_id=s.order_id and r.currency=s.currency),true) consistent
      from public.payment_refunds r where r.payment_id in(select id from sources) and r.status in('pending','processing','succeeded')) pr
    left join lateral (select a.id from public.after_sale_requests a where a.fulfillment_id=s.fulfillment_id
      and a.status not in('refund_confirmed','resolved','rejected','withdrawn') order by a.created_at,a.id limit 1) active on true
$balance$;
REVOKE ALL ON FUNCTION ido_after_sale.buyer_balance(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_after_sale.buyer_balance(uuid) TO ido_consumer_web;

CREATE OR REPLACE FUNCTION ido_after_sale.request_refund(target uuid,category text,note text,proof jsonb,idem uuid,fp text,req_type text DEFAULT 'refund_only')
RETURNS TABLE(case_id uuid,outcome text) LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE buyer uuid:=ido_designer_web.actor(); bill record; prior public.after_sale_idempotency%ROWTYPE;
 owned public.order_fulfillments%ROWTYPE; sale_id uuid;
BEGIN
 IF buyer IS NULL OR idem IS NULL OR fp IS NULL OR fp !~ '^[0-9a-f]{64}$' OR category IS NULL OR length(category) NOT BETWEEN 1 AND 80
    OR note IS NULL OR length(trim(note)) NOT BETWEEN 4 AND 1000 OR jsonb_typeof(proof) IS DISTINCT FROM 'object'
    OR req_type IS NULL OR req_type NOT IN ('refund_only','cancel_refund') THEN
   RAISE invalid_parameter_value;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('after-sale:intent:'||buyer||':'||idem,0));
 SELECT * INTO prior FROM public.after_sale_idempotency WHERE actor_id=buyer AND idempotency_key=idem;
 IF FOUND THEN
   IF prior.scope='create' AND prior.request_fingerprint=fp AND EXISTS(SELECT FROM ido_after_sale.buyer_cases
     WHERE id=prior.response_id AND fulfillment_id=target AND request_type=req_type) THEN
     RETURN QUERY SELECT prior.response_id,'replayed'::text;
   ELSE RETURN QUERY SELECT NULL::uuid,'AFTER_SALE_IDEMPOTENCY_CONFLICT'::text; END IF;
   RETURN;
 END IF;
 SELECT f.* INTO owned FROM public.order_fulfillments f JOIN public.orders o ON o.id=f.order_id AND o.user_id=buyer
 WHERE f.id=target FOR UPDATE OF f;
 IF NOT FOUND THEN RETURN QUERY SELECT NULL::uuid,'AFTER_SALE_NOT_FOUND'::text; RETURN; END IF;
 SELECT * INTO STRICT bill FROM ido_after_sale.buyer_balance(target);
 IF bill.status NOT IN ('paid','processing','shipped','completed') OR bill.payment_status NOT IN ('paid','refunding')
    OR (req_type='cancel_refund' AND bill.status NOT IN ('paid','processing')) THEN
   RETURN QUERY SELECT NULL::uuid,'AFTER_SALE_INELIGIBLE'::text; RETURN;
 ELSIF bill.active_request_id IS NOT NULL THEN RETURN QUERY SELECT NULL::uuid,'AFTER_SALE_ALREADY_ACTIVE'::text; RETURN;
 ELSIF bill.source_count<>1 OR NOT bill.consistent OR bill.available_amount::numeric<=0 THEN
   RETURN QUERY SELECT NULL::uuid,CASE WHEN bill.source_count=0 THEN 'PAYMENT_SOURCE_NOT_FOUND'
     WHEN bill.source_count>1 THEN 'REFUND_PAYMENT_AMBIGUOUS' WHEN NOT bill.consistent THEN 'REFUND_FULFILLMENT_BINDING_CONFLICT'
     ELSE 'AFTER_SALE_NO_REFUNDABLE_AMOUNT' END; RETURN;
 END IF;
 INSERT INTO public.after_sale_requests(request_no,order_id,fulfillment_id,user_id,store_id,request_type,reason_code,reason,
   requested_amount,consumer_evidence,response_due_at,status)
 VALUES ('AS'||to_char(clock_timestamp(),'YYYYMMDD')||lpad(nextval('public.after_sale_number_sequence')::text,10,'0'),
   owned.order_id,target,buyer,owned.store_id,req_type,category,note,bill.available_amount::numeric,proof,now()+interval '48 hours','pending_merchant')
 RETURNING id INTO sale_id;
 INSERT INTO public.after_sale_events(request_id,actor_id,actor_role,action,to_status,note,evidence,source_event_key)
 VALUES (sale_id,buyer,'consumer','create','pending_merchant',note,proof,'after-sale:create:'||buyer||':'||idem);
 INSERT INTO public.after_sale_idempotency(actor_id,scope,idempotency_key,request_fingerprint,response_id)
 VALUES (buyer,'create',idem,fp,sale_id);
 INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
 SELECT 'after-sale-created:'||sale_id,'after_sale.created','after_sale',sale_id,s.owner_id,
   jsonb_build_object('after_sale_id',sale_id,'status','pending_merchant') FROM public.stores s WHERE s.id=owned.store_id;
 RETURN QUERY SELECT sale_id,'created'::text;
END $fn$;
REVOKE ALL ON FUNCTION ido_after_sale.request_refund(uuid,text,text,jsonb,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_after_sale.request_refund(uuid,text,text,jsonb,uuid,text,text) TO ido_consumer_web;

-- No direct grants on cases, payments, journals, or orders. The manager can record the two review steps only.
CREATE OR REPLACE FUNCTION ido_after_sale.review_case(target uuid, action_name text, note text, proof jsonb,
 approved numeric, idem uuid, fp text, receipt_only boolean)
RETURNS TABLE(outcome text,item jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE actor uuid; shop uuid; domain_name text; permission text:=current_setting('ido.book.scope',true);
 a public.after_sale_requests%ROWTYPE; prior public.after_sale_idempotency%ROWTYPE;
 next_status text; old_status text; existing boolean; result jsonb; shop_name text; fulfillment_state text;
BEGIN
 IF permission='store.fulfillment.manage' THEN
   SELECT actor_id,store_id INTO actor,shop FROM ido_management_ops.actor(permission);
   domain_name:='merchant';
 ELSIF permission='platform.orders.manage' THEN
   SELECT actor_id INTO actor FROM ido_management_ops.platform_actor(permission);
   domain_name:='platform';
 END IF;
 IF actor IS NULL THEN RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN; END IF;
 IF NOT receipt_only AND (idem IS NULL OR fp IS NULL OR fp !~ '^[0-9a-f]{64}$' OR
   jsonb_typeof(proof) IS DISTINCT FROM 'object' OR note IS NULL OR length(note)>1000 OR
   action_name IS DISTINCT FROM (CASE domain_name WHEN 'merchant' THEN 'accept' ELSE 'approve' END) OR
   (domain_name='merchant' AND (approved IS NOT NULL OR nullif(current_setting('ido.book.auth_time',true),'') IS NULL
    OR nullif(current_setting('ido.book.auth_time',true),'')::numeric NOT BETWEEN extract(epoch from statement_timestamp())-601 AND extract(epoch from statement_timestamp())+60))) THEN
   RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN;
 END IF;
 IF NOT receipt_only THEN
   PERFORM pg_advisory_xact_lock(hashtextextended('after-sale:intent:'||actor||':'||idem,0));
   PERFORM 1 FROM public.after_sale_requests r WHERE r.id=target AND (domain_name='platform' OR r.store_id=shop) FOR UPDATE;
 END IF;
 SELECT r.* INTO a FROM public.after_sale_requests r
 JOIN public.order_fulfillments f ON (f.id,f.order_id,f.store_id)=(r.fulfillment_id,r.order_id,r.store_id)
 JOIN public.orders o ON o.id=r.order_id AND o.user_id=r.user_id
 WHERE r.id=target AND (domain_name='platform' OR r.store_id=shop);
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text,NULL::jsonb; RETURN; END IF;
 IF a.request_type NOT IN ('refund_only','cancel_refund') THEN RETURN QUERY SELECT 'unhandled'::text,NULL::jsonb; RETURN; END IF;
 SELECT * INTO prior FROM public.after_sale_idempotency WHERE actor_id=actor AND idempotency_key=idem;
 existing:=FOUND;
 IF receipt_only THEN
   SELECT jsonb_build_object('idempotency_key',idem,'request_id',target,'request_fingerprint',prior.request_fingerprint,
     'kind','transition','created_at',greatest(prior.created_at,e.created_at)) INTO result FROM public.after_sale_events e
   WHERE prior.scope='action:'||target AND prior.response_id=target AND e.request_id=target AND e.actor_id=actor AND e.actor_role=domain_name
     AND e.action=(CASE domain_name WHEN 'merchant' THEN 'accept' ELSE 'approve' END) AND e.source_event_key='after-sale:action:'||actor||':'||idem;
   RETURN QUERY SELECT CASE WHEN result IS NULL THEN 'missing' ELSE 'ok' END,result; RETURN;
 END IF;
 IF existing THEN
   IF prior.scope<>'action:'||target OR prior.response_id<>target OR prior.request_fingerprint<>fp THEN
     RETURN QUERY SELECT 'conflict'::text,NULL::jsonb; RETURN;
   END IF;
 ELSE
   old_status:=a.status;
   IF (domain_name='merchant' AND a.status<>'pending_merchant') OR
       (domain_name='platform' AND a.status<>'pending_platform') THEN RETURN QUERY SELECT 'state'::text,NULL::jsonb;RETURN; END IF;
   IF (domain_name='platform' AND approved IS NULL) OR
      (approved IS NOT NULL AND (approved<=0 OR approved>a.requested_amount OR round(approved,2)<>approved)) THEN
     RETURN QUERY SELECT 'amount'::text,NULL::jsonb;RETURN;
   END IF;
   next_status:=CASE domain_name WHEN 'merchant' THEN 'pending_platform' ELSE 'approved_pending_refund' END;
   UPDATE public.after_sale_requests SET status=next_status,version=version+1,updated_at=now(),
     approved_amount=coalesce(approved,approved_amount),merchant_response=CASE WHEN domain_name='merchant' THEN note ELSE merchant_response END,
     platform_decision=CASE WHEN domain_name='platform' THEN note ELSE platform_decision END
   WHERE id=target RETURNING * INTO a;
   INSERT INTO public.after_sale_events(request_id,actor_id,actor_role,action,from_status,to_status,note,evidence,source_event_key)
   VALUES(target,actor,domain_name,action_name,old_status,next_status,note,proof,'after-sale:action:'||actor||':'||idem);
   INSERT INTO public.after_sale_idempotency(actor_id,scope,idempotency_key,request_fingerprint,response_id)
   VALUES(actor,'action:'||target,idem,fp,target);
   INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
   VALUES('after-sale-updated:'||actor||':'||idem,'after_sale.updated','after_sale',target,a.user_id,
     jsonb_build_object('after_sale_id',target,'status',next_status));
 END IF;
 SELECT f.store_name,f.status INTO shop_name,fulfillment_state FROM public.order_fulfillments f WHERE f.id=a.fulfillment_id;
 RETURN QUERY SELECT CASE WHEN existing THEN 'replayed' ELSE 'updated' END,jsonb_build_object(
   'id',a.id,'request_no',a.request_no,'order_id',a.order_id,'fulfillment_id',a.fulfillment_id,'request_type',a.request_type,'status',a.status,
   'reason',a.reason,'reason_code',a.reason_code,'requested_amount',a.requested_amount,'approved_amount',a.approved_amount,'version',a.version,
   'created_at',a.created_at,'updated_at',a.updated_at,'response_due_at',a.response_due_at,'return_due_at',a.return_due_at,'refund_due_at',a.refund_due_at,
   'refund_confirmed_at',a.refund_confirmed_at,'resolved_at',a.resolved_at,'store_name',shop_name,'fulfillment_status',fulfillment_state);
END $fn$;
REVOKE ALL ON FUNCTION ido_after_sale.review_case(uuid,text,text,jsonb,numeric,uuid,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_after_sale.review_case(uuid,text,text,jsonb,numeric,uuid,text,boolean) TO ido_management_operations;
COMMIT;
