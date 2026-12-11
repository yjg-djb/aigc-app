\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
 IF EXISTS (SELECT FROM pg_namespace WHERE nspname='ido_after_sale' AND
     (nspowner<>current_user::regrole OR obj_description(oid,'pg_namespace') IS DISTINCT FROM 'IDO restricted after-sale review v1'))
 OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('ido_consumer_web','ido_management_operations')
     AND rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication))<>2
 OR EXISTS(SELECT 1 FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
     WHERE n.nspname='public' AND a.privilege_type='CREATE' AND a.grantee<>n.nspowner
       AND a.grantee<>(SELECT datdba FROM pg_database WHERE datname=current_database())
       AND NOT EXISTS(SELECT 1 FROM pg_roles r WHERE r.oid=a.grantee AND r.rolsuper)) THEN
   RAISE EXCEPTION 'Unexpected after-sale schema or service roles';
 END IF;
END $guard$;
CREATE SCHEMA IF NOT EXISTS ido_after_sale;
COMMENT ON SCHEMA ido_after_sale IS 'IDO restricted after-sale review v1';
REVOKE ALL ON SCHEMA ido_after_sale FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_after_sale TO ido_consumer_web,ido_management_operations;

-- Additive short-lived staged buyer evidence table (24h TTL) consumed atomically on after-sale creation.
-- Preserves frozen public.after_sale_evidence / after_sale_evidence_schema_version untouched.
CREATE TABLE IF NOT EXISTS public.after_sale_staged_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  fulfillment_id uuid NOT NULL REFERENCES public.order_fulfillments(id) ON DELETE RESTRICT,
  file_name text NOT NULL,
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg','image/png','image/webp')),
  byte_length integer NOT NULL CHECK (byte_length BETWEEN 16 AND 8388608),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  bytes bytea NOT NULL CHECK (octet_length(bytes) = byte_length),
  source_event_key text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, fulfillment_id, sha256)
);
CREATE INDEX IF NOT EXISTS after_sale_staged_evidence_owner_fulfillment_idx
  ON public.after_sale_staged_evidence (owner_id, fulfillment_id, created_at ASC, id ASC);
CREATE INDEX IF NOT EXISTS after_sale_staged_evidence_expires_idx
  ON public.after_sale_staged_evidence (expires_at);
ALTER TABLE public.after_sale_staged_evidence ENABLE ROW LEVEL SECURITY;
DO $staged_policy$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'after_sale_staged_evidence' AND policyname = 'after_sale_staged_evidence_owner'
  ) THEN
    CREATE POLICY after_sale_staged_evidence_owner ON public.after_sale_staged_evidence
      FOR SELECT
      USING (owner_id = nullif(current_setting('app.account_id', true), '')::uuid);
  END IF;
END $staged_policy$;
REVOKE ALL ON TABLE public.after_sale_staged_evidence FROM PUBLIC;
CREATE OR REPLACE VIEW ido_after_sale.buyer_cases WITH (security_barrier=true) AS
 SELECT a.id,a.request_no,a.order_id,a.fulfillment_id,a.store_id,a.user_id,a.request_type,a.status,a.reason_code,a.reason,
   a.requested_amount,a.approved_amount,a.version,a.created_at,a.updated_at,a.response_due_at,a.return_due_at,
   a.refund_due_at,a.refund_confirmed_at,a.resolved_at,f.store_name,f.status fulfillment_status,
   a.return_tracking_carrier,a.return_tracking_no,a.return_received_at,a.inspected_at,a.merchant_response,a.platform_decision,a.return_address,
   a.inspection_note,a.replacement_tracking_carrier,a.replacement_tracking_no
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

-- Strict integer-fen parser for merchant direct auto-refund limit (fail-closed on any invalid or out-of-range value).
-- Unset/empty -> 200000 fen (¥2,000 default); explicit '0'/'0.00' -> 0 fen (disabled); valid 0.01..50000.00 -> exact fen; invalid/negative/>50000 -> 0 fen (fail-closed).
CREATE OR REPLACE FUNCTION ido_after_sale.parse_auto_refund_limit_fen(raw_text text)
RETURNS bigint LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE trimmed text := btrim(coalesce(raw_text, '')); fen bigint;
BEGIN
 IF trimmed = '' THEN RETURN 200000::bigint; END IF;
 IF trimmed !~ '^(0|[1-9][0-9]*)(\.[0-9]{1,2})?$' THEN RETURN 0::bigint; END IF;
 fen := round(trimmed::numeric * 100)::bigint;
 IF fen < 0 OR fen > 5000000 THEN RETURN 0::bigint; END IF;
 RETURN fen;
END $fn$;
REVOKE ALL ON FUNCTION ido_after_sale.parse_auto_refund_limit_fen(text) FROM PUBLIC;

-- Remove any prior 6-arg / 7-arg / 8-arg overloads before defining a non-default 8-arg implementation plus 7-arg & 6-arg wrappers (zero 42725 ambiguity).
DROP FUNCTION IF EXISTS ido_after_sale.request_refund(uuid,text,text,jsonb,uuid,text);
DROP FUNCTION IF EXISTS ido_after_sale.request_refund(uuid,text,text,jsonb,uuid,text,text);
DROP FUNCTION IF EXISTS ido_after_sale.request_refund(uuid,text,text,jsonb,uuid,text,text,uuid[]);
CREATE FUNCTION ido_after_sale.request_refund(target uuid,category text,note text,proof jsonb,idem uuid,fp text,req_type text,staged_ids uuid[])
RETURNS TABLE(case_id uuid,outcome text) LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE buyer uuid:=ido_designer_web.actor(); bill record; prior public.after_sale_idempotency%ROWTYPE;
 owned public.order_fulfillments%ROWTYPE; sale_id uuid; req_no text; req_amount numeric; req_amount_fen bigint;
 is_settled boolean; auto_limit_fen_text text; auto_limit_fen bigint; auto_limit numeric; preprod_cancel boolean; auto_approved boolean; auto_escalated boolean; initial_status text; buyer_risk_restricted boolean:=false; risk_row record;
 staged_explicit boolean:=(staged_ids IS NOT NULL); legacy_awaiting_evidence boolean:=false; clean_proof jsonb:='{}'::jsonb; stored_proof jsonb:='{}'::jsonb;
 clean_staged_ids uuid[]:=coalesce(staged_ids, ARRAY[]::uuid[]); staged_count integer:=0; distinct_staged_count integer:=0; owned_staged_count integer:=0; expired_staged_count integer:=0;
BEGIN
 IF buyer IS NULL OR idem IS NULL OR fp IS NULL OR fp !~ '^[0-9a-f]{64}$' OR category IS NULL OR length(category) NOT BETWEEN 1 AND 80
    OR note IS NULL OR length(trim(note)) NOT BETWEEN 4 AND 1000 OR jsonb_typeof(proof) IS DISTINCT FROM 'object'
    OR req_type IS NULL OR req_type NOT IN ('refund_only','cancel_refund','return_refund','exchange','reship') THEN
   RAISE invalid_parameter_value;
 END IF;
 clean_proof:=proof - '_awaiting_initial_evidence';
 stored_proof:=clean_proof;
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
    OR (req_type='cancel_refund' AND bill.status NOT IN ('paid','processing'))
    OR (req_type IN ('return_refund','exchange','reship') AND bill.status NOT IN ('shipped','completed')) THEN
   RETURN QUERY SELECT NULL::uuid,'AFTER_SALE_INELIGIBLE'::text; RETURN;
 ELSIF bill.active_request_id IS NOT NULL THEN RETURN QUERY SELECT NULL::uuid,'AFTER_SALE_ALREADY_ACTIVE'::text; RETURN;
 ELSIF req_type IN ('refund_only','cancel_refund','return_refund') AND (bill.source_count<>1 OR NOT bill.consistent OR bill.available_amount::numeric<=0) THEN
   RETURN QUERY SELECT NULL::uuid,CASE WHEN bill.source_count=0 THEN 'PAYMENT_SOURCE_NOT_FOUND'
     WHEN bill.source_count>1 THEN 'REFUND_PAYMENT_AMBIGUOUS' WHEN NOT bill.consistent THEN 'REFUND_FULFILLMENT_BINDING_CONFLICT'
     ELSE 'AFTER_SALE_NO_REFUNDABLE_AMOUNT' END; RETURN;
 END IF;
 staged_count:=coalesce(array_length(clean_staged_ids, 1), 0);
 IF staged_count > 3 THEN
   RETURN QUERY SELECT NULL::uuid,'AFTER_SALE_EVIDENCE_LIMIT_EXCEEDED'::text; RETURN;
 END IF;
 IF staged_count > 0 THEN
   SELECT count(DISTINCT x)::integer INTO distinct_staged_count FROM unnest(clean_staged_ids) AS x WHERE x IS NOT NULL;
   IF distinct_staged_count <> staged_count THEN
     RETURN QUERY SELECT NULL::uuid,'AFTER_SALE_EVIDENCE_INVALID'::text; RETURN;
   END IF;
 END IF;
 IF bill.status IN ('shipped','completed') AND staged_count < 1 THEN
   IF staged_explicit THEN
     RETURN QUERY SELECT NULL::uuid,'AFTER_SALE_EVIDENCE_REQUIRED'::text; RETURN;
   END IF;
   legacy_awaiting_evidence:=true;
   stored_proof:=clean_proof || jsonb_build_object('_awaiting_initial_evidence', true);
 END IF;
 IF staged_count > 0 THEN
   IF to_regclass('public.after_sale_evidence') IS NULL OR to_regclass('public.after_sale_staged_evidence') IS NULL THEN
     RETURN QUERY SELECT NULL::uuid,'AFTER_SALE_EVIDENCE_UNAVAILABLE'::text; RETURN;
   END IF;
   PERFORM 1 FROM public.after_sale_staged_evidence se WHERE se.id = ANY(clean_staged_ids) FOR UPDATE;
   SELECT
     count(*) FILTER (WHERE se.owner_id=buyer AND se.fulfillment_id=target)::integer,
     count(*) FILTER (WHERE se.owner_id=buyer AND se.fulfillment_id=target AND se.expires_at<=now())::integer
   INTO owned_staged_count, expired_staged_count
   FROM public.after_sale_staged_evidence se
   WHERE se.id = ANY(clean_staged_ids);
   IF owned_staged_count <> staged_count THEN
     RETURN QUERY SELECT NULL::uuid,'AFTER_SALE_STAGED_EVIDENCE_INVALID'::text; RETURN;
   END IF;
   IF expired_staged_count > 0 THEN
     RETURN QUERY SELECT NULL::uuid,'AFTER_SALE_STAGED_EVIDENCE_EXPIRED'::text; RETURN;
   END IF;
 END IF;
 req_amount:=CASE WHEN req_type IN ('refund_only','cancel_refund','return_refund') THEN bill.available_amount::numeric ELSE bill.subtotal END;
 req_amount_fen:=round(req_amount * 100)::bigint;
 SELECT EXISTS(SELECT 1 FROM public.store_settlement_entries se WHERE se.source_event_key='sale:'||target::text) INTO is_settled;
 auto_limit_fen_text:=nullif(btrim(coalesce(current_setting('ido.merchant_auto_refund_max_fen', true), '')), '');
 IF auto_limit_fen_text IS NOT NULL THEN
   auto_limit_fen:=CASE WHEN auto_limit_fen_text ~ '^(0|[1-9][0-9]*)$' AND auto_limit_fen_text::bigint BETWEEN 0 AND 5000000 THEN auto_limit_fen_text::bigint ELSE 0::bigint END;
 ELSE
   auto_limit_fen:=ido_after_sale.parse_auto_refund_limit_fen(current_setting('ido.merchant_auto_refund_max', true));
 END IF;
 auto_limit:=round(auto_limit_fen::numeric / 100, 2);
 preprod_cancel:=(req_type='cancel_refund' AND owned.status='paid');
 IF preprod_cancel AND to_regprocedure('ido_trust.evaluate_after_sale_fast_refund_risk(uuid)') IS NOT NULL THEN
   SELECT * INTO risk_row FROM ido_trust.evaluate_after_sale_fast_refund_risk(buyer);
   buyer_risk_restricted:=coalesce(risk_row.disable_fast_refund, false);
 END IF;
 auto_approved:=(preprod_cancel AND NOT is_settled AND NOT buyer_risk_restricted AND auto_limit_fen>0 AND req_amount_fen>0 AND req_amount_fen<=auto_limit_fen);
 auto_escalated:=(preprod_cancel AND NOT auto_approved);
 initial_status:=CASE WHEN legacy_awaiting_evidence THEN 'awaiting_consumer' WHEN auto_approved THEN 'approved_pending_refund' WHEN auto_escalated THEN 'pending_platform' ELSE 'pending_merchant' END;
 INSERT INTO public.after_sale_requests(request_no,order_id,fulfillment_id,user_id,store_id,request_type,reason_code,reason,
   requested_amount,approved_amount,consumer_evidence,response_due_at,refund_due_at,status)
 VALUES ('AS'||to_char(clock_timestamp(),'YYYYMMDD')||lpad(nextval('public.after_sale_number_sequence')::text,10,'0'),
   owned.order_id,target,buyer,owned.store_id,req_type,category,note,
   req_amount,CASE WHEN auto_approved THEN req_amount ELSE NULL END,
   stored_proof,now()+interval '48 hours',CASE WHEN auto_approved THEN now()+interval '48 hours' ELSE NULL END,
   initial_status)
 RETURNING id, request_no INTO sale_id, req_no;
 IF staged_count > 0 THEN
   INSERT INTO public.after_sale_evidence(request_id,owner_id,file_name,content_type,byte_length,sha256,bytes,source_event_key)
   SELECT sale_id,buyer,se.file_name,se.content_type,se.byte_length,se.sha256,se.bytes,'after-sale-staged:'||se.id::text
   FROM public.after_sale_staged_evidence se
   JOIN unnest(clean_staged_ids) WITH ORDINALITY AS ord(sid, pos) ON ord.sid=se.id
   WHERE se.owner_id=buyer AND se.fulfillment_id=target
   ORDER BY ord.pos ASC
   ON CONFLICT (request_id, sha256) DO NOTHING;
   DELETE FROM public.after_sale_staged_evidence WHERE id = ANY(clean_staged_ids) AND owner_id=buyer AND fulfillment_id=target;
 END IF;
 INSERT INTO public.after_sale_events(request_id,actor_id,actor_role,action,to_status,note,evidence,source_event_key)
 VALUES (sale_id,buyer,'consumer','create',CASE WHEN legacy_awaiting_evidence THEN 'awaiting_consumer' ELSE 'pending_merchant' END,note,clean_proof,'after-sale:create:'||buyer||':'||idem);
 IF auto_approved THEN
   INSERT INTO public.after_sale_events(request_id,actor_id,actor_role,action,from_status,to_status,note,evidence,source_event_key)
   VALUES (sale_id,NULL,'system','auto_approve','pending_merchant','approved_pending_refund','履约单尚未开始生产，取消申请自动通过','{}'::jsonb,'after-sale:auto-approve:'||sale_id);
 ELSIF auto_escalated THEN
   INSERT INTO public.after_sale_events(request_id,actor_id,actor_role,action,from_status,to_status,note,evidence,source_event_key)
   VALUES (sale_id,NULL,'system','auto_escalate','pending_merchant','pending_platform',
     '履约单尚未开始生产，因直退限额关闭/超限、已结算或触发风控复核，已跳过商家审核直接转入平台资金复核',
     jsonb_build_object('route_reason',CASE WHEN buyer_risk_restricted THEN 'buyer_risk_review' WHEN is_settled THEN 'order_already_settled' WHEN auto_limit_fen<=0 THEN 'direct_refund_disabled' ELSE 'amount_exceeds_limit' END,'direct_refund',false,'max_yuan',auto_limit,'max_fen',auto_limit_fen),
     'after-sale:auto-escalate:'||sale_id);
 END IF;
 INSERT INTO public.after_sale_idempotency(actor_id,scope,idempotency_key,request_fingerprint,response_id)
 VALUES (buyer,'create',idem,fp,sale_id);
 IF NOT legacy_awaiting_evidence THEN
   INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
   SELECT 'after-sale-created:'||sale_id,'after_sale.created','after_sale',sale_id,s.owner_id,
     jsonb_build_object(
       'type','after_sale',
       'title',CASE WHEN auto_approved THEN '售后申请已自动通过' ELSE '收到新的售后申请' END,
       'body','售后单 '||req_no||' 已提交，请及时前往售后工作台查看处理。',
       'data',jsonb_build_object('order_id',owned.order_id,'after_sale_id',sale_id,'request_no',req_no,'status',initial_status,'request_type',req_type)
     ) FROM public.stores s WHERE s.id=owned.store_id;
 END IF;
 RETURN QUERY SELECT sale_id,'created'::text;
END $fn$;
CREATE FUNCTION ido_after_sale.request_refund(target uuid,category text,note text,proof jsonb,idem uuid,fp text,req_type text)
RETURNS TABLE(case_id uuid,outcome text) LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $wrap7$
 SELECT * FROM ido_after_sale.request_refund(target,category,note,proof,idem,fp,req_type,NULL::uuid[]);
$wrap7$;
CREATE FUNCTION ido_after_sale.request_refund(target uuid,category text,note text,proof jsonb,idem uuid,fp text)
RETURNS TABLE(case_id uuid,outcome text) LANGUAGE sql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $wrap6$
 SELECT * FROM ido_after_sale.request_refund(target,category,note,proof,idem,fp,'refund_only',NULL::uuid[]);
$wrap6$;
REVOKE ALL ON FUNCTION
 ido_after_sale.request_refund(uuid,text,text,jsonb,uuid,text),
 ido_after_sale.request_refund(uuid,text,text,jsonb,uuid,text,text),
 ido_after_sale.request_refund(uuid,text,text,jsonb,uuid,text,text,uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
 ido_after_sale.request_refund(uuid,text,text,jsonb,uuid,text),
 ido_after_sale.request_refund(uuid,text,text,jsonb,uuid,text,text),
 ido_after_sale.request_refund(uuid,text,text,jsonb,uuid,text,text,uuid[]) TO ido_consumer_web;

-- No direct grants on cases, payments, journals, or orders. Supports Rule 1 direct refund (<= auto_refund_max & unsettled) and full 5-type merchant/platform transitions.
DROP FUNCTION IF EXISTS ido_after_sale.review_case(uuid,text,text,jsonb,numeric,uuid,text,boolean);
CREATE OR REPLACE FUNCTION ido_after_sale.review_case(target uuid, action_name text, note text, proof jsonb,
 approved numeric, idem uuid, fp text, receipt_only boolean, logistics jsonb DEFAULT '{}'::jsonb, auto_refund_max numeric DEFAULT 2000)
RETURNS TABLE(outcome text,item jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE actor uuid; shop uuid; domain_name text; permission text:=current_setting('ido.book.scope',true);
 a public.after_sale_requests%ROWTYPE; prior public.after_sale_idempotency%ROWTYPE;
 next_status text; old_status text; existing boolean; result jsonb; shop_name text; fulfillment_state text;
 order_no_text text; buyer_name_text text; is_settled boolean; direct_refund boolean:=false;
 route_reason text:=null; carrier_text text; tracking_text text; ret_addr jsonb; evt_proof jsonb; buyer_risk_restricted boolean:=false; risk_row record;
 auto_limit_fen bigint; req_amount_fen bigint;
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
   jsonb_typeof(proof) IS DISTINCT FROM 'object' OR jsonb_typeof(coalesce(logistics,'{}'::jsonb)) IS DISTINCT FROM 'object' OR note IS NULL OR length(note)>1000 OR
   (domain_name='merchant' AND action_name NOT IN ('accept','reject','request_evidence','receive_return','approve_inspection','reject_inspection','ship_replacement','complete')) OR
   (domain_name='platform' AND action_name NOT IN ('approve','reject')) OR
   (domain_name='merchant' AND approved IS NOT NULL) OR
   (domain_name='merchant' AND action_name IN ('accept','approve_inspection') AND (nullif(current_setting('ido.book.auth_time',true),'') IS NULL
    OR nullif(current_setting('ido.book.auth_time',true),'')::numeric NOT BETWEEN extract(epoch from statement_timestamp())-601 AND extract(epoch from statement_timestamp())+60))) THEN
   RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN;
 END IF;
 IF NOT receipt_only THEN
   PERFORM pg_advisory_xact_lock(hashtextextended('after-sale:intent:'||actor||':'||idem,0));
   PERFORM 1 FROM public.after_sale_requests r WHERE r.id=target AND (domain_name='platform' OR r.store_id=shop) AND coalesce(r.consumer_evidence->>'_awaiting_initial_evidence','false')<>'true' FOR UPDATE;
 END IF;
 SELECT r.* INTO a FROM public.after_sale_requests r
 JOIN public.order_fulfillments f ON (f.id,f.order_id,f.store_id)=(r.fulfillment_id,r.order_id,r.store_id)
 JOIN public.orders o ON o.id=r.order_id AND o.user_id=r.user_id
 WHERE r.id=target AND (domain_name='platform' OR r.store_id=shop) AND coalesce(r.consumer_evidence->>'_awaiting_initial_evidence','false')<>'true';
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text,NULL::jsonb; RETURN; END IF;
 SELECT * INTO prior FROM public.after_sale_idempotency WHERE actor_id=actor AND idempotency_key=idem;
 existing:=FOUND;
 IF receipt_only THEN
   SELECT jsonb_build_object('idempotency_key',idem,'request_id',target,'request_fingerprint',prior.request_fingerprint,
     'kind','transition','created_at',greatest(prior.created_at,e.created_at)) INTO result FROM public.after_sale_events e
   WHERE prior.scope='action:'||target AND prior.response_id=target AND e.request_id=target AND e.actor_id=actor AND e.actor_role=domain_name
     AND e.source_event_key='after-sale:action:'||actor||':'||idem LIMIT 1;
   RETURN QUERY SELECT CASE WHEN result IS NULL THEN 'missing' ELSE 'ok' END,result; RETURN;
 END IF;
 IF existing THEN
   IF prior.scope<>'action:'||target OR prior.response_id<>target OR prior.request_fingerprint<>fp THEN
     RETURN QUERY SELECT 'conflict'::text,NULL::jsonb; RETURN;
   END IF;
 ELSE
   old_status:=a.status;
   IF action_name IN ('reject','request_evidence','reject_inspection') AND length(trim(note))<4 THEN
     RETURN QUERY SELECT 'note'::text,NULL::jsonb; RETURN;
   END IF;
   carrier_text:=trim(coalesce(logistics->>'carrier',logistics->>'tracking_carrier',''));
   tracking_text:=trim(coalesce(logistics->>'trackingNo',logistics->>'tracking_no',''));
   IF action_name='ship_replacement' AND (carrier_text='' OR length(tracking_text)<5) THEN
     RETURN QUERY SELECT 'logistics'::text,NULL::jsonb; RETURN;
   END IF;
   SELECT EXISTS(SELECT 1 FROM public.store_settlement_entries se WHERE se.source_event_key='sale:'||a.fulfillment_id::text) INTO is_settled;
   auto_limit_fen:=CASE WHEN auto_refund_max IS NULL OR auto_refund_max<=0 OR auto_refund_max>50000 OR round(auto_refund_max,2)<>auto_refund_max THEN 0::bigint ELSE round(auto_refund_max*100)::bigint END;
   req_amount_fen:=round(a.requested_amount*100)::bigint;
   IF domain_name='merchant' AND action_name IN ('accept','approve_inspection') AND to_regprocedure('ido_trust.evaluate_after_sale_fast_refund_risk(uuid)') IS NOT NULL THEN
     SELECT * INTO risk_row FROM ido_trust.evaluate_after_sale_fast_refund_risk(a.user_id);
     buyer_risk_restricted:=coalesce(risk_row.disable_fast_refund, false);
   END IF;
   IF domain_name='merchant' THEN
     IF action_name='accept' AND a.status='pending_merchant' THEN
       IF a.request_type IN ('exchange','reship') THEN next_status:='replacement_pending'; route_reason:='replacement_flow';
       ELSIF a.request_type='return_refund' THEN next_status:='awaiting_consumer_return'; route_reason:='return_required';
       ELSIF NOT is_settled AND NOT buyer_risk_restricted AND auto_limit_fen>0 AND req_amount_fen>0 AND req_amount_fen<=auto_limit_fen THEN
         next_status:='approved_pending_refund'; direct_refund:=true; route_reason:='merchant_direct_auto_refund';
       ELSE
         next_status:='pending_platform'; route_reason:=CASE WHEN buyer_risk_restricted THEN 'buyer_risk_review' WHEN is_settled THEN 'order_already_settled' WHEN auto_limit_fen<=0 THEN 'direct_refund_disabled' ELSE 'amount_exceeds_limit' END;
       END IF;
     ELSIF action_name='reject' AND a.status='pending_merchant' THEN next_status:='merchant_rejected';
     ELSIF action_name='request_evidence' AND a.status='pending_merchant' THEN next_status:='awaiting_consumer';
     ELSIF action_name='receive_return' AND a.status='return_in_transit' THEN next_status:='inspecting_return';
     ELSIF action_name='approve_inspection' AND a.status='inspecting_return' THEN
       IF NOT is_settled AND NOT buyer_risk_restricted AND auto_limit_fen>0 AND req_amount_fen>0 AND req_amount_fen<=auto_limit_fen THEN
         next_status:='approved_pending_refund'; direct_refund:=true; route_reason:='merchant_direct_auto_refund';
       ELSE
         next_status:='pending_platform'; route_reason:=CASE WHEN buyer_risk_restricted THEN 'buyer_risk_review' WHEN is_settled THEN 'order_already_settled' WHEN auto_limit_fen<=0 THEN 'direct_refund_disabled' ELSE 'amount_exceeds_limit' END;
       END IF;
     ELSIF action_name='reject_inspection' AND a.status='inspecting_return' THEN next_status:='pending_platform';
     ELSIF action_name='ship_replacement' AND a.status='replacement_pending' THEN next_status:='replacement_shipped';
     ELSIF action_name='complete' AND a.status='replacement_shipped' THEN next_status:='resolved';
     ELSE RETURN QUERY SELECT 'state'::text,NULL::jsonb; RETURN;
     END IF;
   ELSE
     IF a.status<>'pending_platform' THEN RETURN QUERY SELECT 'state'::text,NULL::jsonb; RETURN; END IF;
     IF action_name='approve' THEN
       IF approved IS NULL OR approved<=0 OR approved>a.requested_amount OR round(approved,2)<>approved THEN
         RETURN QUERY SELECT 'amount'::text,NULL::jsonb; RETURN;
       END IF;
       next_status:=CASE
         WHEN a.request_type='return_refund' AND a.return_received_at IS NULL THEN 'awaiting_consumer_return'
         WHEN a.request_type IN ('cancel_refund','refund_only','return_refund') THEN 'approved_pending_refund'
         ELSE 'replacement_pending' END;
     ELSIF action_name='reject' THEN next_status:='rejected';
     ELSE RETURN QUERY SELECT 'state'::text,NULL::jsonb; RETURN;
     END IF;
   END IF;
   IF next_status='awaiting_consumer_return' THEN
     ret_addr:=CASE WHEN jsonb_typeof(proof->'return_address')='object' AND proof->'return_address'<>'{}'::jsonb THEN proof->'return_address'
       ELSE (SELECT s.application->'return_address' FROM public.stores s WHERE s.id=a.store_id) END;
     IF domain_name='merchant' AND (
       ret_addr IS NULL OR jsonb_typeof(ret_addr)<>'object'
       OR length(trim(coalesce(ret_addr->>'detail',ret_addr->>'address','')))<3
       OR length(trim(coalesce(ret_addr->>'recipient',ret_addr->>'name','')))<1
     ) THEN
       RETURN QUERY SELECT 'return_address_required'::text,NULL::jsonb; RETURN;
     END IF;
   END IF;
   UPDATE public.after_sale_requests SET
     status=next_status, version=version+1, updated_at=now(),
     approved_amount=CASE WHEN approved IS NOT NULL THEN approved WHEN direct_refund THEN coalesce(approved_amount,a.requested_amount) ELSE approved_amount END,
     merchant_response=CASE WHEN domain_name='merchant' THEN note ELSE merchant_response END,
     platform_decision=CASE WHEN domain_name='platform' THEN note ELSE platform_decision END,
     return_address=CASE WHEN next_status='awaiting_consumer_return' AND ret_addr IS NOT NULL THEN ret_addr ELSE return_address END,
     return_due_at=CASE WHEN next_status='awaiting_consumer_return' THEN now()+interval '7 days' ELSE return_due_at END,
     refund_due_at=CASE WHEN next_status='approved_pending_refund' THEN coalesce(refund_due_at,now()+interval '48 hours') ELSE refund_due_at END,
     return_received_at=CASE WHEN action_name='receive_return' THEN now() ELSE return_received_at END,
     inspection_note=CASE WHEN action_name IN ('approve_inspection','reject_inspection') THEN note ELSE inspection_note END,
     inspected_at=CASE WHEN action_name IN ('approve_inspection','reject_inspection') THEN now() ELSE inspected_at END,
     replacement_tracking_carrier=CASE WHEN action_name='ship_replacement' THEN carrier_text ELSE replacement_tracking_carrier END,
     replacement_tracking_no=CASE WHEN action_name='ship_replacement' THEN tracking_text ELSE replacement_tracking_no END,
     replacement_shipped_at=CASE WHEN action_name='ship_replacement' THEN now() ELSE replacement_shipped_at END,
     resolved_at=CASE WHEN next_status IN ('resolved','rejected') THEN now() ELSE resolved_at END
   WHERE id=target RETURNING * INTO a;
   evt_proof:=CASE WHEN route_reason IS NOT NULL THEN proof || jsonb_build_object('route_reason',route_reason,'direct_refund',direct_refund) ELSE proof END;
   INSERT INTO public.after_sale_events(request_id,actor_id,actor_role,action,from_status,to_status,note,evidence,source_event_key)
   VALUES(target,actor,domain_name,action_name,old_status,next_status,note,evt_proof,'after-sale:action:'||actor||':'||idem);
   INSERT INTO public.after_sale_idempotency(actor_id,scope,idempotency_key,request_fingerprint,response_id)
   VALUES(actor,'action:'||target,idem,fp,target);
   SELECT o.order_no INTO order_no_text FROM public.orders o WHERE o.id=a.order_id;
   INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
   VALUES('after-sale-updated:'||actor||':'||idem,'after_sale.updated','after_sale',target,a.user_id,
     jsonb_build_object(
       'type','after_sale',
       'title',CASE next_status
         WHEN 'awaiting_consumer' THEN '售后需补充信息'
         WHEN 'awaiting_consumer_return' THEN CASE WHEN domain_name='platform' THEN '平台已批准退货' ELSE '商家已同意退货' END
         WHEN 'merchant_rejected' THEN '售后申请未通过'
         WHEN 'replacement_shipped' THEN CASE WHEN a.request_type='reship' THEN '补发商品已寄出' ELSE '换货商品已寄出' END
         WHEN 'approved_pending_refund' THEN CASE WHEN domain_name='platform' THEN '平台已批准退款' ELSE '商家已同意退款' END
         WHEN 'refund_processing' THEN '退款处理中'
         WHEN 'refund_confirmed' THEN '退款已到账'
         WHEN 'refund_failed' THEN '退款处理失败'
         WHEN 'resolved' THEN '售后已完成'
         WHEN 'rejected' THEN '售后申请未通过'
         WHEN 'pending_platform' THEN '售后已转平台核实'
         ELSE '售后进度已更新'
       END,
       'body',CASE next_status
         WHEN 'awaiting_consumer' THEN '商家需要您补充照片或说明，请及时处理'
         WHEN 'awaiting_consumer_return' THEN '请按退货地址寄回商品并填写物流单号'
         WHEN 'merchant_rejected' THEN '商家未同意本次售后，可查看原因或申请平台介入'
         WHEN 'replacement_shipped' THEN CASE WHEN a.request_type='reship' THEN '商家已为您寄出补发商品，请注意查收确认' ELSE '商家已为您寄出换货商品，请注意查收确认' END
         WHEN 'approved_pending_refund' THEN CASE WHEN domain_name='platform' THEN '平台已批准您的退款申请，正在为您安排退款' ELSE '商家已同意您的退款申请，正在为您安排退款' END
         WHEN 'refund_processing' THEN '正在为您办理原路退款，预计 1–3 个工作日到账'
         WHEN 'refund_confirmed' THEN '退款已原路退回您的支付账户，请注意查收'
         WHEN 'refund_failed' THEN '退款未能原路退回，我们正在人工核实处理'
         WHEN 'resolved' THEN '您的售后申请已处理完成'
         WHEN 'rejected' THEN '平台已审结本次售后，可打开详情查看说明'
         WHEN 'pending_platform' THEN '平台正在核实处理您的售后申请，请耐心等待'
         ELSE '请打开售后详情查看最新进度'
       END,
       'data',jsonb_build_object(
         'after_sale_id',target,
         'order_id',a.order_id,
         'order_no',order_no_text,
         'request_no',a.request_no,
         'status',next_status,
         'approved_amount',coalesce(a.approved_amount,a.requested_amount)
       )
     ));
 END IF;
 SELECT f.store_name,f.status,o.order_no,bp.display_name INTO shop_name,fulfillment_state,order_no_text,buyer_name_text
 FROM public.order_fulfillments f JOIN public.orders o ON o.id=f.order_id LEFT JOIN public.profiles bp ON bp.id=a.user_id WHERE f.id=a.fulfillment_id;
 SELECT EXISTS(SELECT 1 FROM public.store_settlement_entries se WHERE se.source_event_key='sale:'||a.fulfillment_id::text) INTO is_settled;
 RETURN QUERY SELECT CASE WHEN existing THEN 'replayed' ELSE 'updated' END,jsonb_build_object(
   'id',a.id,'request_no',a.request_no,'order_id',a.order_id,'order_no',order_no_text,'fulfillment_id',a.fulfillment_id,'request_type',a.request_type,'status',a.status,
   'reason',a.reason,'reason_code',a.reason_code,'requested_amount',a.requested_amount::double precision,'approved_amount',a.approved_amount::double precision,'version',a.version,
   'created_at',a.created_at,'updated_at',a.updated_at,'response_due_at',a.response_due_at,'return_due_at',a.return_due_at,'refund_due_at',a.refund_due_at,
   'refund_confirmed_at',a.refund_confirmed_at,'resolved_at',a.resolved_at,'store_name',shop_name,'fulfillment_status',fulfillment_state,
   'buyer_name',buyer_name_text,'return_tracking_carrier',a.return_tracking_carrier,'return_tracking_no',a.return_tracking_no,
   'return_received_at',a.return_received_at,'inspected_at',a.inspected_at,'inspection_note',a.inspection_note,
   'replacement_tracking_carrier',a.replacement_tracking_carrier,'replacement_tracking_no',a.replacement_tracking_no,
   'merchant_response',a.merchant_response,'platform_decision',a.platform_decision,'return_address',a.return_address,'is_settled',is_settled);
END $fn$;
REVOKE ALL ON FUNCTION ido_after_sale.review_case(uuid,text,text,jsonb,numeric,uuid,text,boolean,jsonb,numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_after_sale.review_case(uuid,text,text,jsonb,numeric,uuid,text,boolean,jsonb,numeric) TO ido_management_operations;

-- Scoped after-sale messages & evidence helpers for merchant & platform operations consoles.
DROP FUNCTION IF EXISTS ido_after_sale.list_messages(uuid,integer);
CREATE OR REPLACE FUNCTION ido_after_sale.list_messages(target uuid, lim integer DEFAULT 20, before_at timestamptz DEFAULT NULL, before_id uuid DEFAULT NULL)
RETURNS TABLE(id uuid, request_id uuid, sender_role text, audience text, body text, attachments jsonb, created_at timestamptz, cursor_created_at text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE actor uuid; shop uuid; domain_name text; permission text:=current_setting('ido.book.scope',true);
BEGIN
 IF permission='store.fulfillment.manage' THEN SELECT actor_id,store_id INTO actor,shop FROM ido_management_ops.actor(permission); domain_name:='merchant';
 ELSIF permission IN ('platform.orders.manage','platform.after_sales.read') THEN SELECT actor_id INTO actor FROM ido_management_ops.platform_actor(permission); domain_name:='platform';
 END IF;
 IF actor IS NULL THEN RAISE EXCEPTION 'AFTER_SALE_FORBIDDEN' USING ERRCODE='P4303'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.after_sale_requests r WHERE r.id=target AND (domain_name='platform' OR r.store_id=shop) AND coalesce(r.consumer_evidence->>'_awaiting_initial_evidence','false')<>'true') THEN
   RAISE EXCEPTION 'AFTER_SALE_NOT_FOUND' USING ERRCODE='P4304';
 END IF;
 RETURN QUERY SELECT m.id,m.request_id,m.sender_role::text,m.audience::text,m.body,
   coalesce(CASE WHEN jsonb_typeof(m.attachments)='array' THEN m.attachments ELSE '[]'::jsonb END,'[]'::jsonb),
   m.created_at,to_char(m.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
 FROM public.after_sale_messages m
 WHERE m.request_id=target AND (domain_name='platform' OR m.audience IN ('participants','merchant_platform'))
   AND (before_at IS NULL OR (m.created_at,m.id)<(before_at,before_id))
 ORDER BY m.created_at DESC, m.id DESC LIMIT greatest(1, least(coalesce(lim,20), 51));
END $fn$;

DROP FUNCTION IF EXISTS ido_after_sale.post_message(uuid,text,text,uuid,text);
CREATE OR REPLACE FUNCTION ido_after_sale.post_message(target uuid, aud text, msg_body text, idem uuid, fp text, msg_attachments jsonb DEFAULT '[]'::jsonb)
RETURNS TABLE(outcome text, item jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE actor uuid; shop uuid; domain_name text; permission text:=current_setting('ido.book.scope',true);
 a public.after_sale_requests%ROWTYPE; prior public.after_sale_idempotency%ROWTYPE; row_rec public.after_sale_messages%ROWTYPE; recent_cnt integer;
 safe_attachments jsonb:=coalesce(msg_attachments,'[]'::jsonb);
BEGIN
 IF permission='store.fulfillment.manage' THEN SELECT actor_id,store_id INTO actor,shop FROM ido_management_ops.actor(permission); domain_name:='merchant';
 ELSIF permission='platform.orders.manage' THEN SELECT actor_id INTO actor FROM ido_management_ops.platform_actor(permission); domain_name:='platform';
 END IF;
 IF actor IS NULL OR idem IS NULL OR fp IS NULL OR fp !~ '^[0-9a-f]{64}$' OR length(trim(coalesce(msg_body,''))) NOT BETWEEN 1 AND 1000
    OR jsonb_typeof(safe_attachments) IS DISTINCT FROM 'array'
    OR aud NOT IN ('participants','merchant_platform','platform_internal') OR (domain_name='merchant' AND aud='platform_internal') THEN
   RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('after-sale:intent:'||actor||':'||idem,0));
 SELECT * INTO a FROM public.after_sale_requests r WHERE r.id=target AND (domain_name='platform' OR r.store_id=shop) AND coalesce(r.consumer_evidence->>'_awaiting_initial_evidence','false')<>'true';
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text,NULL::jsonb; RETURN; END IF;
 SELECT * INTO prior FROM public.after_sale_idempotency WHERE actor_id=actor AND idempotency_key=idem;
 IF FOUND THEN
   IF prior.scope<>'message:'||target OR prior.request_fingerprint<>fp THEN RETURN QUERY SELECT 'conflict'::text,NULL::jsonb; RETURN; END IF;
   SELECT * INTO row_rec FROM public.after_sale_messages WHERE id=prior.response_id AND request_id=target;
   IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text,NULL::jsonb; RETURN; END IF;
   RETURN QUERY SELECT 'replayed'::text, jsonb_build_object('id',row_rec.id,'request_id',row_rec.request_id,'sender_role',row_rec.sender_role,'audience',row_rec.audience,'body',row_rec.body,'attachments',coalesce(row_rec.attachments,'[]'::jsonb),'created_at',row_rec.created_at); RETURN;
 END IF;
 SELECT count(*)::integer INTO recent_cnt FROM public.after_sale_messages WHERE sender_id=actor AND created_at>now()-interval '1 minute';
 IF recent_cnt>=8 THEN RETURN QUERY SELECT 'rate_limited'::text,NULL::jsonb; RETURN; END IF;
 INSERT INTO public.after_sale_messages(request_id,sender_id,sender_role,audience,body,attachments,source_event_key)
 VALUES(target,actor,domain_name,aud,trim(msg_body),safe_attachments,'after-sale-message:'||actor||':'||idem) RETURNING * INTO row_rec;
 INSERT INTO public.after_sale_idempotency(actor_id,scope,idempotency_key,request_fingerprint,response_id)
 VALUES(actor,'message:'||target,idem,fp,row_rec.id);
 IF aud='participants' THEN
   INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
   VALUES('after-sale-msg:'||row_rec.id,'after_sale.message','after_sale',target,a.user_id,
     jsonb_build_object('type','after_sale','title','售后沟通有新回复','body','请打开售后详情查看并回复',
       'data',jsonb_build_object('after_sale_id',target,'order_id',a.order_id,'request_no',a.request_no,'after_sale_message_id',row_rec.id)))
   ON CONFLICT(event_key) DO NOTHING;
 END IF;
 RETURN QUERY SELECT 'created'::text, jsonb_build_object('id',row_rec.id,'request_id',row_rec.request_id,'sender_role',row_rec.sender_role,'audience',row_rec.audience,'body',row_rec.body,'attachments',coalesce(row_rec.attachments,'[]'::jsonb),'created_at',row_rec.created_at);
END $fn$;

CREATE OR REPLACE FUNCTION ido_after_sale.list_evidence(target uuid)
RETURNS TABLE(id uuid, request_id uuid, file_name text, content_type text, byte_length integer, sha256 text, created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE actor uuid; shop uuid; domain_name text; permission text:=current_setting('ido.book.scope',true);
BEGIN
 IF permission='store.fulfillment.manage' THEN SELECT actor_id,store_id INTO actor,shop FROM ido_management_ops.actor(permission); domain_name:='merchant';
 ELSIF permission IN ('platform.orders.manage','platform.after_sales.read') THEN SELECT actor_id INTO actor FROM ido_management_ops.platform_actor(permission); domain_name:='platform';
 END IF;
 IF actor IS NULL THEN RAISE EXCEPTION 'AFTER_SALE_FORBIDDEN' USING ERRCODE='P4303'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.after_sale_requests r WHERE r.id=target AND (domain_name='platform' OR r.store_id=shop) AND coalesce(r.consumer_evidence->>'_awaiting_initial_evidence','false')<>'true') THEN
   RAISE EXCEPTION 'AFTER_SALE_NOT_FOUND' USING ERRCODE='P4304';
 END IF;
 IF to_regclass('public.after_sale_evidence') IS NULL THEN RETURN; END IF;
 RETURN QUERY SELECT e.id,e.request_id,e.file_name,e.content_type,e.byte_length::integer,e.sha256,e.created_at
 FROM public.after_sale_evidence e WHERE e.request_id=target ORDER BY e.created_at ASC, e.id ASC;
END $fn$;

CREATE OR REPLACE FUNCTION ido_after_sale.read_evidence(target uuid, eid uuid)
RETURNS TABLE(content_type text, byte_length integer, bytes bytea)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE actor uuid; shop uuid; domain_name text; permission text:=current_setting('ido.book.scope',true);
BEGIN
 IF permission='store.fulfillment.manage' THEN SELECT actor_id,store_id INTO actor,shop FROM ido_management_ops.actor(permission); domain_name:='merchant';
 ELSIF permission IN ('platform.orders.manage','platform.after_sales.read') THEN SELECT actor_id INTO actor FROM ido_management_ops.platform_actor(permission); domain_name:='platform';
 END IF;
 IF actor IS NULL OR to_regclass('public.after_sale_evidence') IS NULL THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.after_sale_requests r WHERE r.id=target AND (domain_name='platform' OR r.store_id=shop) AND coalesce(r.consumer_evidence->>'_awaiting_initial_evidence','false')<>'true') THEN RETURN; END IF;
 RETURN QUERY SELECT e.content_type,e.byte_length::integer,e.bytes FROM public.after_sale_evidence e WHERE e.request_id=target AND e.id=eid;
END $fn$;

-- Narrow owner-bound buyer after-sale transition, message, read-state & evidence functions (no raw table grants to web role).
CREATE OR REPLACE FUNCTION ido_after_sale.buyer_action(target uuid, action_name text, note text, proof jsonb, logistics jsonb, idem uuid, fp text)
RETURNS TABLE(outcome text, case_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE buyer uuid:=ido_designer_web.actor(); a public.after_sale_requests%ROWTYPE; prior public.after_sale_idempotency%ROWTYPE;
 next_status text; carrier_text text; tracking_text text; store_owner uuid;
BEGIN
 IF buyer IS NULL OR target IS NULL OR idem IS NULL OR fp IS NULL OR fp !~ '^[0-9a-f]{64}$'
    OR action_name NOT IN ('withdraw','supplement','escalate','submit_return','confirm_resolution')
    OR note IS NULL OR length(note)>1000 OR jsonb_typeof(coalesce(proof,'{}'::jsonb)) IS DISTINCT FROM 'object'
    OR jsonb_typeof(coalesce(logistics,'{}'::jsonb)) IS DISTINCT FROM 'object' THEN
   RETURN QUERY SELECT 'input'::text,NULL::uuid; RETURN;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('after-sale:intent:'||buyer||':'||idem,0));
 SELECT * INTO prior FROM public.after_sale_idempotency WHERE actor_id=buyer AND idempotency_key=idem;
 IF FOUND THEN
   IF prior.scope='action:'||target AND prior.response_id=target AND prior.request_fingerprint=fp
      AND EXISTS(SELECT 1 FROM public.after_sale_requests r WHERE r.id=target AND r.user_id=buyer) THEN
     RETURN QUERY SELECT 'replayed'::text,target; RETURN;
   END IF;
   RETURN QUERY SELECT 'conflict'::text,NULL::uuid; RETURN;
 END IF;
 SELECT r.* INTO a FROM public.after_sale_requests r WHERE r.id=target AND r.user_id=buyer FOR UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text,NULL::uuid; RETURN; END IF;
 IF action_name='escalate' AND length(trim(note))<4 THEN RETURN QUERY SELECT 'note'::text,NULL::uuid; RETURN; END IF;
 carrier_text:=trim(coalesce(logistics->>'carrier',logistics->>'tracking_carrier',''));
 tracking_text:=trim(coalesce(logistics->>'trackingNo',logistics->>'tracking_no',''));
 IF action_name='submit_return' AND (carrier_text='' OR length(tracking_text)<5) THEN RETURN QUERY SELECT 'logistics'::text,NULL::uuid; RETURN; END IF;
 IF action_name='withdraw' AND a.status IN ('pending_merchant','awaiting_consumer','merchant_rejected','pending_platform') THEN next_status:='withdrawn';
 ELSIF action_name='supplement' AND a.status='awaiting_consumer' THEN
   IF coalesce(a.consumer_evidence->>'_awaiting_initial_evidence','false')='true' THEN
     RETURN QUERY SELECT 'evidence_required'::text,NULL::uuid; RETURN;
   END IF;
   next_status:='pending_merchant';
 ELSIF action_name='escalate' AND a.status='merchant_rejected' THEN next_status:='pending_platform';
 ELSIF action_name='submit_return' AND a.status='awaiting_consumer_return' THEN next_status:='return_in_transit';
 ELSIF action_name='confirm_resolution' AND a.status='replacement_shipped' THEN next_status:='resolved';
 ELSE RETURN QUERY SELECT 'state'::text,NULL::uuid; RETURN;
 END IF;
 UPDATE public.after_sale_requests SET
   status=next_status, version=version+1, updated_at=now(),
   return_tracking_carrier=CASE WHEN action_name='submit_return' THEN carrier_text ELSE return_tracking_carrier END,
   return_tracking_no=CASE WHEN action_name='submit_return' THEN tracking_text ELSE return_tracking_no END,
   return_shipped_at=CASE WHEN action_name='submit_return' THEN now() ELSE return_shipped_at END,
   resolved_at=CASE WHEN next_status IN ('resolved','withdrawn') THEN now() ELSE resolved_at END
 WHERE id=target AND user_id=buyer;
 INSERT INTO public.after_sale_events(request_id,actor_id,actor_role,action,from_status,to_status,note,evidence,source_event_key)
 VALUES(target,buyer,'consumer',action_name,a.status,next_status,note,coalesce(proof,'{}'::jsonb),'after-sale:action:'||buyer||':'||idem);
 INSERT INTO public.after_sale_idempotency(actor_id,scope,idempotency_key,request_fingerprint,response_id)
 VALUES(buyer,'action:'||target,idem,fp,target);
 SELECT s.owner_id INTO store_owner FROM public.stores s WHERE s.id=a.store_id;
 IF store_owner IS NOT NULL AND coalesce(a.consumer_evidence->>'_awaiting_initial_evidence','false')<>'true' THEN
   INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
   VALUES('after-sale-updated:'||buyer||':'||idem,'after_sale.updated','after_sale',target,store_owner,
     jsonb_build_object(
       'type','after_sale',
       'title',CASE action_name
         WHEN 'submit_return' THEN '买家已寄回退货商品'
         WHEN 'confirm_resolution' THEN '买家已确认收到换货/补发'
         WHEN 'escalate' THEN '买家申请平台介入售后'
         WHEN 'withdraw' THEN '买家已撤销售后申请'
         ELSE '售后状态已更新' END,
       'body','售后单 '||a.request_no||' 状态已更新，请前往售后工作台查看详情。',
       'data',jsonb_build_object('order_id',a.order_id,'after_sale_id',target,'request_no',a.request_no,'status',next_status,'action',action_name)
     )) ON CONFLICT(event_key) DO NOTHING;
 END IF;
 RETURN QUERY SELECT 'updated'::text,target;
END $fn$;

CREATE OR REPLACE FUNCTION ido_after_sale.buyer_list_messages(target uuid, lim integer DEFAULT 20, before_at timestamptz DEFAULT NULL, before_id uuid DEFAULT NULL)
RETURNS TABLE(id uuid, request_id uuid, sender_role text, audience text, body text, attachments jsonb, created_at timestamptz, cursor_created_at text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE buyer uuid:=ido_designer_web.actor();
BEGIN
 IF buyer IS NULL OR NOT EXISTS(SELECT 1 FROM public.after_sale_requests r WHERE r.id=target AND r.user_id=buyer) THEN
   RAISE EXCEPTION 'AFTER_SALE_NOT_FOUND' USING ERRCODE='P4304';
 END IF;
 RETURN QUERY SELECT m.id,m.request_id,m.sender_role::text,m.audience::text,m.body,
   coalesce(CASE WHEN jsonb_typeof(m.attachments)='array' THEN m.attachments ELSE '[]'::jsonb END,'[]'::jsonb),
   m.created_at,to_char(m.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
 FROM public.after_sale_messages m
 WHERE m.request_id=target AND m.audience='participants'
   AND (before_at IS NULL OR (m.created_at,m.id)<(before_at,before_id))
 ORDER BY m.created_at DESC, m.id DESC LIMIT greatest(1, least(coalesce(lim,20), 51));
END $fn$;

CREATE OR REPLACE FUNCTION ido_after_sale.buyer_post_message(target uuid, msg_body text, idem uuid, fp text, msg_attachments jsonb DEFAULT '[]'::jsonb)
RETURNS TABLE(outcome text, item jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE buyer uuid:=ido_designer_web.actor(); a public.after_sale_requests%ROWTYPE; prior public.after_sale_idempotency%ROWTYPE;
 row_rec public.after_sale_messages%ROWTYPE; recent_cnt integer; store_owner uuid;
 safe_attachments jsonb:=coalesce(msg_attachments,'[]'::jsonb);
BEGIN
 IF buyer IS NULL OR idem IS NULL OR fp IS NULL OR fp !~ '^[0-9a-f]{64}$'
    OR length(trim(coalesce(msg_body,''))) NOT BETWEEN 1 AND 1000 OR jsonb_typeof(safe_attachments) IS DISTINCT FROM 'array' THEN
   RETURN QUERY SELECT 'input'::text,NULL::jsonb; RETURN;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('after-sale:intent:'||buyer||':'||idem,0));
 SELECT * INTO a FROM public.after_sale_requests r WHERE r.id=target AND r.user_id=buyer;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text,NULL::jsonb; RETURN; END IF;
 SELECT * INTO prior FROM public.after_sale_idempotency WHERE actor_id=buyer AND idempotency_key=idem;
 IF FOUND THEN
   IF prior.scope<>'message:'||target OR prior.request_fingerprint<>fp THEN RETURN QUERY SELECT 'conflict'::text,NULL::jsonb; RETURN; END IF;
   SELECT * INTO row_rec FROM public.after_sale_messages WHERE id=prior.response_id AND request_id=target AND audience='participants';
   IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text,NULL::jsonb; RETURN; END IF;
   RETURN QUERY SELECT 'replayed'::text, jsonb_build_object('id',row_rec.id,'request_id',row_rec.request_id,'sender_role',row_rec.sender_role,'audience',row_rec.audience,'body',row_rec.body,'attachments',coalesce(row_rec.attachments,'[]'::jsonb),'created_at',row_rec.created_at); RETURN;
 END IF;
 SELECT count(*)::integer INTO recent_cnt FROM public.after_sale_messages WHERE sender_id=buyer AND created_at>now()-interval '1 minute';
 IF recent_cnt>=8 THEN RETURN QUERY SELECT 'rate_limited'::text,NULL::jsonb; RETURN; END IF;
 INSERT INTO public.after_sale_messages(request_id,sender_id,sender_role,audience,body,attachments,source_event_key)
 VALUES(target,buyer,'consumer','participants',trim(msg_body),safe_attachments,'after-sale-message:'||buyer||':'||idem) RETURNING * INTO row_rec;
 INSERT INTO public.after_sale_idempotency(actor_id,scope,idempotency_key,request_fingerprint,response_id)
 VALUES(buyer,'message:'||target,idem,fp,row_rec.id);
 SELECT s.owner_id INTO store_owner FROM public.stores s WHERE s.id=a.store_id;
 IF store_owner IS NOT NULL AND coalesce(a.consumer_evidence->>'_awaiting_initial_evidence','false')<>'true' THEN
   INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
   VALUES('after-sale-msg:'||row_rec.id,'after_sale.message','after_sale',target,store_owner,
     jsonb_build_object(
       'type','after_sale',
       'title','收到新的售后沟通消息',
       'body','售后单 '||a.request_no||' 收到买家留言：'||left(trim(msg_body), 80),
       'data',jsonb_build_object('order_id',a.order_id,'after_sale_id',target,'request_no',a.request_no,'after_sale_message_id',row_rec.id,'status',a.status)
     )) ON CONFLICT(event_key) DO NOTHING;
 END IF;
 RETURN QUERY SELECT 'created'::text, jsonb_build_object('id',row_rec.id,'request_id',row_rec.request_id,'sender_role',row_rec.sender_role,'audience',row_rec.audience,'body',row_rec.body,'attachments',coalesce(row_rec.attachments,'[]'::jsonb),'created_at',row_rec.created_at);
END $fn$;

CREATE OR REPLACE FUNCTION ido_after_sale.buyer_list_evidence(target uuid)
RETURNS TABLE(id uuid, request_id uuid, file_name text, content_type text, byte_length integer, sha256 text, created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE buyer uuid:=ido_designer_web.actor();
BEGIN
 IF buyer IS NULL OR NOT EXISTS(SELECT 1 FROM public.after_sale_requests r WHERE r.id=target AND r.user_id=buyer) THEN
   RAISE EXCEPTION 'AFTER_SALE_NOT_FOUND' USING ERRCODE='P4304';
 END IF;
 IF to_regclass('public.after_sale_evidence') IS NULL THEN RETURN; END IF;
 RETURN QUERY SELECT e.id,e.request_id,e.file_name,e.content_type,e.byte_length::integer,e.sha256,e.created_at
 FROM public.after_sale_evidence e WHERE e.request_id=target ORDER BY e.created_at ASC, e.id ASC;
END $fn$;

CREATE OR REPLACE FUNCTION ido_after_sale.buyer_read_evidence(target uuid, eid uuid)
RETURNS TABLE(id uuid, request_id uuid, file_name text, content_type text, byte_length integer, sha256 text, created_at timestamptz, bytes bytea)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE buyer uuid:=ido_designer_web.actor();
BEGIN
 IF buyer IS NULL OR to_regclass('public.after_sale_evidence') IS NULL THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.after_sale_requests r WHERE r.id=target AND r.user_id=buyer) THEN RETURN; END IF;
 RETURN QUERY SELECT e.id,e.request_id,e.file_name,e.content_type,e.byte_length::integer,e.sha256,e.created_at,e.bytes
 FROM public.after_sale_evidence e WHERE e.request_id=target AND e.id=eid;
END $fn$;

CREATE OR REPLACE FUNCTION ido_after_sale.buyer_upload_evidence(target uuid, fname text, ctype text, blen integer, digest text, raw_bytes bytea, idem uuid, fp text)
RETURNS TABLE(outcome text, item jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE buyer uuid:=ido_designer_web.actor(); prior public.after_sale_idempotency%ROWTYPE; rec record; case_rec public.after_sale_requests%ROWTYPE;
BEGIN
 IF buyer IS NULL OR idem IS NULL OR fp IS NULL OR fp !~ '^[0-9a-f]{64}$' OR to_regclass('public.after_sale_evidence') IS NULL THEN
   RETURN QUERY SELECT 'missing'::text,NULL::jsonb; RETURN;
 END IF;
 SELECT r.* INTO case_rec FROM public.after_sale_requests r WHERE r.id=target AND r.user_id=buyer FOR UPDATE;
 IF NOT FOUND THEN
   RETURN QUERY SELECT 'missing'::text,NULL::jsonb; RETURN;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('after-sale:intent:'||buyer||':'||idem,0));
 SELECT * INTO prior FROM public.after_sale_idempotency WHERE actor_id=buyer AND idempotency_key=idem;
 IF FOUND THEN
   IF prior.scope<>'evidence:'||target OR prior.request_fingerprint<>fp THEN RETURN QUERY SELECT 'conflict'::text,NULL::jsonb; RETURN; END IF;
   SELECT e.id,e.request_id,e.file_name,e.content_type,e.byte_length,e.sha256,e.created_at INTO rec
   FROM public.after_sale_evidence e WHERE e.id=prior.response_id AND e.request_id=target;
   IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text,NULL::jsonb; RETURN; END IF;
   IF case_rec.status='awaiting_consumer' AND coalesce(case_rec.consumer_evidence->>'_awaiting_initial_evidence','false')='true' THEN
     UPDATE public.after_sale_requests
       SET status='pending_merchant', consumer_evidence=coalesce(consumer_evidence,'{}'::jsonb)-'_awaiting_initial_evidence',
           response_due_at=now()+interval '48 hours', version=version+1, updated_at=now()
     WHERE id=target AND status='awaiting_consumer';
     INSERT INTO public.after_sale_events(request_id,actor_id,actor_role,action,from_status,to_status,note,evidence,source_event_key)
     VALUES(target,buyer,'consumer','evidence_completed','awaiting_consumer','pending_merchant','图片凭证已补齐，已正式提交商家审核','{}'::jsonb,'after-sale:evidence-completed:'||target)
     ON CONFLICT(source_event_key) DO NOTHING;
     INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
     SELECT 'after-sale-created:'||target,'after_sale.created','after_sale',target,s.owner_id,
       jsonb_build_object('type','after_sale','title','收到新的售后申请','body','售后单 '||case_rec.request_no||' 已提交，请及时前往售后工作台查看处理。',
         'data',jsonb_build_object('order_id',case_rec.order_id,'after_sale_id',target,'request_no',case_rec.request_no,'status','pending_merchant','request_type',case_rec.request_type))
     FROM public.stores s WHERE s.id=case_rec.store_id ON CONFLICT(event_key) DO NOTHING;
   END IF;
   RETURN QUERY SELECT 'replayed'::text, to_jsonb(rec); RETURN;
 END IF;
 IF case_rec.status IN ('refund_processing','refund_confirmed','resolved','rejected','withdrawn') THEN
   RETURN QUERY SELECT 'closed'::text,NULL::jsonb; RETURN;
 END IF;
 SELECT e.id,e.request_id,e.file_name,e.content_type,e.byte_length,e.sha256,e.created_at INTO rec
 FROM public.after_sale_evidence e WHERE e.request_id=target AND e.sha256=digest;
 IF FOUND THEN
   IF case_rec.status='awaiting_consumer' AND coalesce(case_rec.consumer_evidence->>'_awaiting_initial_evidence','false')='true' THEN
     UPDATE public.after_sale_requests
       SET status='pending_merchant', consumer_evidence=coalesce(consumer_evidence,'{}'::jsonb)-'_awaiting_initial_evidence',
           response_due_at=now()+interval '48 hours', version=version+1, updated_at=now()
     WHERE id=target AND status='awaiting_consumer';
     INSERT INTO public.after_sale_events(request_id,actor_id,actor_role,action,from_status,to_status,note,evidence,source_event_key)
     VALUES(target,buyer,'consumer','evidence_completed','awaiting_consumer','pending_merchant','图片凭证已补齐，已正式提交商家审核','{}'::jsonb,'after-sale:evidence-completed:'||target)
     ON CONFLICT(source_event_key) DO NOTHING;
     INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
     SELECT 'after-sale-created:'||target,'after_sale.created','after_sale',target,s.owner_id,
       jsonb_build_object('type','after_sale','title','收到新的售后申请','body','售后单 '||case_rec.request_no||' 已提交，请及时前往售后工作台查看处理。',
         'data',jsonb_build_object('order_id',case_rec.order_id,'after_sale_id',target,'request_no',case_rec.request_no,'status','pending_merchant','request_type',case_rec.request_type))
     FROM public.stores s WHERE s.id=case_rec.store_id ON CONFLICT(event_key) DO NOTHING;
   END IF;
   INSERT INTO public.after_sale_idempotency(actor_id,scope,idempotency_key,request_fingerprint,response_id)
   VALUES(buyer,'evidence:'||target,idem,fp,rec.id);
   RETURN QUERY SELECT 'replayed'::text, to_jsonb(rec); RETURN;
 END IF;
 INSERT INTO public.after_sale_evidence(request_id,owner_id,file_name,content_type,byte_length,sha256,bytes,source_event_key)
 VALUES(target,buyer,fname,ctype,blen,digest,raw_bytes,'after-sale-evidence:'||buyer||':'||idem)
 RETURNING id,request_id,file_name,content_type,byte_length,sha256,created_at INTO rec;
 IF case_rec.status='awaiting_consumer' AND coalesce(case_rec.consumer_evidence->>'_awaiting_initial_evidence','false')='true' THEN
   UPDATE public.after_sale_requests
     SET status='pending_merchant', consumer_evidence=coalesce(consumer_evidence,'{}'::jsonb)-'_awaiting_initial_evidence',
         response_due_at=now()+interval '48 hours', version=version+1, updated_at=now()
   WHERE id=target AND status='awaiting_consumer';
   INSERT INTO public.after_sale_events(request_id,actor_id,actor_role,action,from_status,to_status,note,evidence,source_event_key)
   VALUES(target,buyer,'consumer','evidence_completed','awaiting_consumer','pending_merchant','图片凭证已补齐，已正式提交商家审核','{}'::jsonb,'after-sale:evidence-completed:'||target)
   ON CONFLICT(source_event_key) DO NOTHING;
   INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
   SELECT 'after-sale-created:'||target,'after_sale.created','after_sale',target,s.owner_id,
     jsonb_build_object('type','after_sale','title','收到新的售后申请','body','售后单 '||case_rec.request_no||' 已提交，请及时前往售后工作台查看处理。',
       'data',jsonb_build_object('order_id',case_rec.order_id,'after_sale_id',target,'request_no',case_rec.request_no,'status','pending_merchant','request_type',case_rec.request_type))
   FROM public.stores s WHERE s.id=case_rec.store_id ON CONFLICT(event_key) DO NOTHING;
 END IF;
 INSERT INTO public.after_sale_idempotency(actor_id,scope,idempotency_key,request_fingerprint,response_id)
 VALUES(buyer,'evidence:'||target,idem,fp,rec.id);
 RETURN QUERY SELECT 'created'::text, to_jsonb(rec);
END $fn$;

CREATE OR REPLACE FUNCTION ido_after_sale.buyer_get_read_state(target uuid)
RETURNS TABLE(last_read_message_id uuid, last_read_message_created_at text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE buyer uuid:=ido_designer_web.actor();
BEGIN
 IF buyer IS NULL OR NOT EXISTS(SELECT 1 FROM public.after_sale_requests r WHERE r.id=target AND r.user_id=buyer) THEN
   RAISE EXCEPTION 'AFTER_SALE_NOT_FOUND' USING ERRCODE='P4304';
 END IF;
 RETURN QUERY SELECT visible.id,to_char(visible.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
 FROM public.after_sale_message_read_authority r
 JOIN LATERAL (SELECT m.id,m.created_at FROM public.after_sale_messages m
   WHERE m.request_id=r.request_id AND m.audience='participants' AND (m.created_at,m.id)<=(r.last_read_message_created_at,r.last_read_message_id)
   ORDER BY m.created_at DESC,m.id DESC LIMIT 1) visible ON true
 WHERE r.request_id=target AND r.user_id=buyer AND r.reader_role='consumer';
END $fn$;

CREATE OR REPLACE FUNCTION ido_after_sale.buyer_mark_read(target uuid, msg_id uuid, idem uuid, fp text)
RETURNS TABLE(outcome text, last_read_message_id uuid, last_read_message_created_at text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE buyer uuid:=ido_designer_web.actor(); prior public.after_sale_idempotency%ROWTYPE;
 msg_rec record; state_rec record;
BEGIN
 IF buyer IS NULL OR idem IS NULL OR fp IS NULL OR fp !~ '^[0-9a-f]{64}$' THEN
   RETURN QUERY SELECT 'missing'::text,NULL::uuid,NULL::text; RETURN;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.after_sale_requests r WHERE r.id=target AND r.user_id=buyer) THEN
   RETURN QUERY SELECT 'missing'::text,NULL::uuid,NULL::text; RETURN;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('after-sale:intent:'||buyer||':'||idem,0));
 SELECT * INTO prior FROM public.after_sale_idempotency WHERE actor_id=buyer AND idempotency_key=idem;
 IF FOUND THEN
   IF prior.scope<>'message-read:'||target||':consumer' OR prior.request_fingerprint<>fp THEN
     RETURN QUERY SELECT 'conflict'::text,NULL::uuid,NULL::text; RETURN;
   END IF;
   SELECT m.id,to_char(m.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_text INTO msg_rec
   FROM public.after_sale_messages m WHERE m.id=prior.response_id AND m.request_id=target AND m.audience='participants';
   IF NOT FOUND THEN RETURN QUERY SELECT 'target_missing'::text,NULL::uuid,NULL::text; RETURN; END IF;
   RETURN QUERY SELECT 'replayed'::text,msg_rec.id,msg_rec.created_text; RETURN;
 END IF;
 SELECT m.id,m.created_at INTO msg_rec FROM public.after_sale_messages m WHERE m.id=msg_id AND m.request_id=target AND m.audience='participants';
 IF NOT FOUND THEN RETURN QUERY SELECT 'target_missing'::text,NULL::uuid,NULL::text; RETURN; END IF;
 INSERT INTO public.after_sale_message_read_authority(request_id,user_id,reader_role,last_read_message_id,last_read_message_created_at,updated_at)
 VALUES(target,buyer,'consumer',msg_rec.id,msg_rec.created_at,now())
 ON CONFLICT(request_id,user_id,reader_role) DO UPDATE
   SET last_read_message_id=excluded.last_read_message_id,last_read_message_created_at=excluded.last_read_message_created_at,updated_at=now()
   WHERE (public.after_sale_message_read_authority.last_read_message_created_at,public.after_sale_message_read_authority.last_read_message_id)<(excluded.last_read_message_created_at,excluded.last_read_message_id);
 SELECT * INTO state_rec FROM ido_after_sale.buyer_get_read_state(target) LIMIT 1;
 IF state_rec.last_read_message_id IS NULL THEN RETURN QUERY SELECT 'target_missing'::text,NULL::uuid,NULL::text; RETURN; END IF;
 INSERT INTO public.after_sale_idempotency(actor_id,scope,idempotency_key,request_fingerprint,response_id)
 VALUES(buyer,'message-read:'||target||':consumer',idem,fp,state_rec.last_read_message_id);
 RETURN QUERY SELECT 'updated'::text,state_rec.last_read_message_id,state_rec.last_read_message_created_at;
END $fn$;

CREATE OR REPLACE FUNCTION ido_after_sale.buyer_get_message(target uuid, msg_id uuid)
RETURNS TABLE(id uuid, request_id uuid, sender_role text, audience text, body text, attachments jsonb, created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE buyer uuid:=ido_designer_web.actor();
BEGIN
 IF buyer IS NULL OR target IS NULL OR msg_id IS NULL THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.after_sale_requests r WHERE r.id=target AND r.user_id=buyer) THEN RETURN; END IF;
 RETURN QUERY SELECT m.id,m.request_id,m.sender_role::text,m.audience::text,m.body,coalesce(m.attachments,'[]'::jsonb),m.created_at
 FROM public.after_sale_messages m
 WHERE m.id=msg_id AND m.request_id=target AND m.audience='participants';
END $fn$;

REVOKE ALL ON FUNCTION
 ido_after_sale.list_messages(uuid,integer,timestamptz,uuid),
 ido_after_sale.post_message(uuid,text,text,uuid,text,jsonb),
 ido_after_sale.list_evidence(uuid),
 ido_after_sale.read_evidence(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
 ido_after_sale.list_messages(uuid,integer,timestamptz,uuid),
 ido_after_sale.post_message(uuid,text,text,uuid,text,jsonb),
 ido_after_sale.list_evidence(uuid),
 ido_after_sale.read_evidence(uuid,uuid) TO ido_management_operations;

CREATE OR REPLACE FUNCTION ido_after_sale.buyer_list_staged_evidence(target uuid)
RETURNS TABLE(id uuid, fulfillment_id uuid, file_name text, content_type text, byte_length integer, sha256 text, expires_at timestamptz, created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE buyer uuid:=ido_designer_web.actor();
BEGIN
 IF to_regclass('public.after_sale_staged_evidence') IS NULL THEN
   RAISE EXCEPTION 'AFTER_SALE_EVIDENCE_UNAVAILABLE' USING ERRCODE='P4353';
 END IF;
 IF buyer IS NULL OR NOT EXISTS(SELECT 1 FROM public.order_fulfillments f JOIN public.orders o ON o.id=f.order_id WHERE f.id=target AND o.user_id=buyer) THEN
   RAISE EXCEPTION 'AFTER_SALE_NOT_FOUND' USING ERRCODE='P4304';
 END IF;
 RETURN QUERY SELECT se.id,se.fulfillment_id,se.file_name,se.content_type,se.byte_length::integer,se.sha256,se.expires_at,se.created_at
 FROM public.after_sale_staged_evidence se
 WHERE se.owner_id=buyer AND se.fulfillment_id=target AND se.expires_at>now()
 ORDER BY se.created_at ASC, se.id ASC;
END $fn$;

CREATE OR REPLACE FUNCTION ido_after_sale.buyer_stage_evidence(target uuid, fname text, ctype text, blen integer, digest text, raw_bytes bytea, idem uuid, fp text)
RETURNS TABLE(outcome text, item jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE buyer uuid:=ido_designer_web.actor(); prior public.after_sale_idempotency%ROWTYPE; rec record; f_status text; active_cnt integer;
BEGIN
 IF to_regclass('public.after_sale_staged_evidence') IS NULL THEN
   RETURN QUERY SELECT 'unavailable'::text,NULL::jsonb; RETURN;
 END IF;
 IF buyer IS NULL OR idem IS NULL OR fp IS NULL OR fp !~ '^[0-9a-f]{64}$' THEN
   RETURN QUERY SELECT 'missing'::text,NULL::jsonb; RETURN;
 END IF;
 SELECT f.status INTO f_status FROM public.order_fulfillments f JOIN public.orders o ON o.id=f.order_id WHERE f.id=target AND o.user_id=buyer;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text,NULL::jsonb; RETURN; END IF;
 IF f_status NOT IN ('paid','processing','shipped','completed') THEN RETURN QUERY SELECT 'ineligible'::text,NULL::jsonb; RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('after-sale:intent:'||buyer||':'||idem,0));
 SELECT * INTO prior FROM public.after_sale_idempotency WHERE actor_id=buyer AND idempotency_key=idem;
 IF FOUND THEN
   IF prior.scope<>'staged-evidence:'||target OR prior.request_fingerprint<>fp THEN RETURN QUERY SELECT 'conflict'::text,NULL::jsonb; RETURN; END IF;
   SELECT se.id,se.fulfillment_id,se.file_name,se.content_type,se.byte_length,se.sha256,se.expires_at,se.created_at INTO rec
   FROM public.after_sale_staged_evidence se WHERE se.id=prior.response_id AND se.owner_id=buyer AND se.fulfillment_id=target AND se.expires_at>now();
   IF NOT FOUND THEN RETURN QUERY SELECT 'expired'::text,NULL::jsonb; RETURN; END IF;
   RETURN QUERY SELECT 'replayed'::text, to_jsonb(rec); RETURN;
 END IF;
 DELETE FROM public.after_sale_staged_evidence WHERE owner_id=buyer AND fulfillment_id=target AND expires_at<=now();
 UPDATE public.after_sale_staged_evidence
   SET expires_at=greatest(expires_at, now()+interval '24 hours')
 WHERE owner_id=buyer AND fulfillment_id=target AND sha256=digest
 RETURNING id,fulfillment_id,file_name,content_type,byte_length,sha256,expires_at,created_at INTO rec;
 IF FOUND THEN
   INSERT INTO public.after_sale_idempotency(actor_id,scope,idempotency_key,request_fingerprint,response_id)
   VALUES(buyer,'staged-evidence:'||target,idem,fp,rec.id);
   RETURN QUERY SELECT 'replayed'::text, to_jsonb(rec); RETURN;
 END IF;
 SELECT count(*)::integer INTO active_cnt FROM public.after_sale_staged_evidence WHERE owner_id=buyer AND fulfillment_id=target AND expires_at>now();
 IF active_cnt>=12 THEN RETURN QUERY SELECT 'quota'::text,NULL::jsonb; RETURN; END IF;
 INSERT INTO public.after_sale_staged_evidence(owner_id,fulfillment_id,file_name,content_type,byte_length,sha256,bytes,source_event_key)
 VALUES(buyer,target,fname,ctype,blen,digest,raw_bytes,'after-sale-staged-evidence:'||buyer||':'||idem)
 RETURNING id,fulfillment_id,file_name,content_type,byte_length,sha256,expires_at,created_at INTO rec;
 INSERT INTO public.after_sale_idempotency(actor_id,scope,idempotency_key,request_fingerprint,response_id)
 VALUES(buyer,'staged-evidence:'||target,idem,fp,rec.id);
 RETURN QUERY SELECT 'created'::text, to_jsonb(rec);
END $fn$;

REVOKE ALL ON FUNCTION
 ido_after_sale.buyer_action(uuid,text,text,jsonb,jsonb,uuid,text),
 ido_after_sale.buyer_list_messages(uuid,integer,timestamptz,uuid),
 ido_after_sale.buyer_get_message(uuid,uuid),
 ido_after_sale.buyer_post_message(uuid,text,uuid,text,jsonb),
 ido_after_sale.buyer_list_evidence(uuid),
 ido_after_sale.buyer_read_evidence(uuid,uuid),
 ido_after_sale.buyer_upload_evidence(uuid,text,text,integer,text,bytea,uuid,text),
 ido_after_sale.buyer_list_staged_evidence(uuid),
 ido_after_sale.buyer_stage_evidence(uuid,text,text,integer,text,bytea,uuid,text),
 ido_after_sale.buyer_get_read_state(uuid),
 ido_after_sale.buyer_mark_read(uuid,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
 ido_after_sale.buyer_action(uuid,text,text,jsonb,jsonb,uuid,text),
 ido_after_sale.buyer_list_messages(uuid,integer,timestamptz,uuid),
 ido_after_sale.buyer_get_message(uuid,uuid),
 ido_after_sale.buyer_post_message(uuid,text,uuid,text,jsonb),
 ido_after_sale.buyer_list_evidence(uuid),
 ido_after_sale.buyer_read_evidence(uuid,uuid),
 ido_after_sale.buyer_upload_evidence(uuid,text,text,integer,text,bytea,uuid,text),
 ido_after_sale.buyer_list_staged_evidence(uuid),
 ido_after_sale.buyer_stage_evidence(uuid,text,text,integer,text,bytea,uuid,text),
 ido_after_sale.buyer_get_read_state(uuid),
 ido_after_sale.buyer_mark_read(uuid,uuid,uuid,text) TO ido_consumer_web;
COMMIT;
