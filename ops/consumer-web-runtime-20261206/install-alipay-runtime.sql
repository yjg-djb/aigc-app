\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='3s';
SELECT set_config('ido.payment_login', :'payment_role', true),set_config('ido.payment_database', :'expected_db',true) \gset
SELECT pg_advisory_xact_lock(hashtextextended('ido-alipay-runtime-schema',0));
DO $check$
DECLARE principal name:=current_setting('ido.payment_login'); role_id oid;
BEGIN
 IF current_database()<>current_setting('ido.payment_database') OR length(principal)=0
 THEN RAISE EXCEPTION 'Payment database mismatch'; END IF;
 SELECT oid INTO STRICT role_id FROM pg_roles WHERE rolname=principal AND rolcanlogin AND NOT(rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication);
 IF EXISTS(SELECT 1 FROM pg_auth_members WHERE member=role_id OR roleid=role_id)
    OR has_database_privilege(principal,current_database(),'CREATE') OR has_schema_privilege(principal,'public','CREATE')
    OR EXISTS(SELECT 1 FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
       WHERE n.nspname='public' AND a.privilege_type='CREATE' AND a.grantee NOT IN (n.nspowner,current_user::regrole::oid)
       AND NOT EXISTS(SELECT 1 FROM pg_roles t WHERE t.oid=a.grantee AND t.rolsuper))
    OR EXISTS(SELECT 1 FROM pg_class WHERE relowner=role_id AND relkind IN ('r','p','S'))
    OR has_any_column_privilege(principal,'public.account_roles','UPDATE,INSERT')
    OR has_any_column_privilege(principal,'public.store_settlement_entries','UPDATE,INSERT')
    OR has_any_column_privilege(principal,'public.profiles','UPDATE,INSERT')
    OR has_table_privilege(principal,'public.store_settlement_entries','DELETE,TRUNCATE')
 THEN RAISE EXCEPTION 'Expected a separate ordinary payment login'; END IF;
 -- A fresh login must have no existing object grant, policy or ownership in any database.
 -- This prevents a Web, deletion, or identity login from being repurposed as a finance login.
 IF to_regnamespace('ido_alipay_runtime') IS NULL AND EXISTS(SELECT 1 FROM pg_shdepend
   WHERE refclassid='pg_authid'::regclass AND refobjid=role_id AND dbid<>0 AND deptype IN ('a','o','i','r'))
 THEN RAISE EXCEPTION 'First install requires an unused dedicated payment login'; END IF;
 IF to_regnamespace('ido_alipay_runtime') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_namespace WHERE nspname='ido_alipay_runtime' AND nspowner=current_user::regrole
    AND obj_description(oid,'pg_namespace')='ido-alipay-runtime-v1:'||principal)
 THEN RAISE EXCEPTION 'Unrecognized Alipay runtime installation'; END IF;
END
$check$;
CREATE SCHEMA IF NOT EXISTS ido_alipay_runtime;
SELECT format('COMMENT ON SCHEMA ido_alipay_runtime IS %L','ido-alipay-runtime-v1:'||current_setting('ido.payment_login')) \gexec
REVOKE ALL ON SCHEMA ido_alipay_runtime FROM PUBLIC;
-- The receipt identifies only grants introduced on public business relations by this installation.
CREATE TABLE IF NOT EXISTS ido_alipay_runtime.installed_grants (
  relation_name name NOT NULL, relation_oid oid NOT NULL, column_name name NOT NULL,
  privilege_name text NOT NULL, PRIMARY KEY(relation_name,column_name,privilege_name)
);
CREATE TABLE IF NOT EXISTS ido_alipay_runtime.installed_policies (
  relation_name name NOT NULL, relation_oid oid NOT NULL, policy_name name NOT NULL, rule jsonb NOT NULL,
  PRIMARY KEY(relation_name,policy_name)
);
REVOKE ALL ON TABLE ido_alipay_runtime.installed_grants,ido_alipay_runtime.installed_policies FROM PUBLIC;
CREATE TEMP VIEW ido_payment_current_grants AS
 SELECT c.relname AS relation_name,c.oid AS relation_oid,''::name AS column_name,a.privilege_type AS privilege_name
 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) a
 WHERE n.nspname='public' AND a.grantee=current_setting('ido.payment_login')::regrole AND c.relkind IN ('r','p','S')
 UNION ALL
 SELECT c.relname,c.oid,col.attname,a.privilege_type
 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 JOIN pg_catalog.pg_attribute col ON col.attrelid=c.oid AND col.attnum>0 AND NOT col.attisdropped
 CROSS JOIN LATERAL pg_catalog.aclexplode(col.attacl) a
 WHERE n.nspname='public' AND a.grantee=current_setting('ido.payment_login')::regrole AND c.relkind IN ('r','p');
CREATE TEMP TABLE ido_payment_prior_grants ON COMMIT DROP AS TABLE pg_temp.ido_payment_current_grants;

GRANT USAGE ON SCHEMA ido_alipay_runtime TO :"payment_role";
CREATE OR REPLACE FUNCTION ido_alipay_runtime.assert_payment_principal(actor uuid,issuer text,subject text,domain_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $principal$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=actor AND p.identity_issuer=issuer AND p.identity_subject=subject
    AND p.account_domain=domain_name AND (
      (domain_name='consumer' AND p.account_status IN ('active','deletion_scheduled')) OR
      (domain_name='platform' AND p.account_status='active' AND EXISTS(SELECT 1 FROM public.management_accounts a
         WHERE a.id=p.id AND a.identity_issuer=issuer AND a.identity_subject=subject AND a.status='active' AND a.account_domain='platform'))))
$principal$;
CREATE OR REPLACE FUNCTION ido_alipay_runtime.lock_active_finance_actor(actor uuid, manage boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $actor$
BEGIN
 PERFORM p.id FROM public.profiles p JOIN public.management_accounts m ON m.id=p.id AND m.account_domain=p.account_domain
   AND m.identity_issuer=p.identity_issuer AND m.identity_subject=p.identity_subject
   JOIN public.account_roles r ON r.user_id=p.id AND r.role='admin' AND r.active
   JOIN public.platform_admin_role_assignments f ON f.user_id=p.id AND f.status='active'
   WHERE p.id=actor AND p.account_domain='platform' AND m.status='active' AND p.account_status='active'
   AND (f.expires_at IS NULL OR f.expires_at>clock_timestamp())
   AND (f.role IN ('super_admin','finance_operator') OR (manage IS FALSE AND f.role='auditor'))
   ORDER BY f.role FOR SHARE OF p,m,r,f;
 RETURN FOUND;
END
$actor$;
-- The caller supplies only a refund identifier. Amount, store and commission come from the locked business records.
-- Only write refund settlement entries when this fulfillment was already credited with a sale entry (otherwise net merchant impact is 0).
-- Refund commission reversal is strictly derived from the original sale/commission ledger snapshot (capped cumulatively across partial refunds).
CREATE OR REPLACE FUNCTION ido_alipay_runtime.append_confirmed_refund_entries(target uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $entries$
DECLARE added integer; verified_fulfillment uuid; verified_store uuid; verified_order uuid; verified_amount numeric; verified_currency text;
 orig_sale numeric; orig_comm numeric; orig_rate numeric; prev_refunded numeric; prev_comm_reversed numeric; target_cum_comm numeric; comm_refund numeric;
BEGIN
 SELECT a.fulfillment_id, s.id, a.order_id, r.amount, r.currency
 INTO verified_fulfillment, verified_store, verified_order, verified_amount, verified_currency
 FROM public.payment_refunds r JOIN public.after_sale_requests a ON a.id=r.after_sale_id AND a.order_id=r.order_id
 JOIN public.payments p ON p.id=r.payment_id AND p.order_id=r.order_id AND p.provider=r.provider
 JOIN public.order_fulfillments f ON f.id=a.fulfillment_id AND f.order_id=r.order_id AND f.store_id=a.store_id
 JOIN public.stores s ON s.id=f.store_id
 WHERE r.id=target AND r.amount>0 AND a.approved_amount=r.amount AND r.currency='CNY' AND p.currency=r.currency
 AND r.provider='alipay' AND r.status='succeeded' AND a.status='refund_confirmed'
 AND EXISTS(SELECT 1 FROM public.payment_refund_events e WHERE e.refund_id=r.id AND e.after_sale_id=a.id AND e.provider='alipay'
   AND e.event_type='alipay_candidate_observation' AND e.signature_verified AND e.metadata->>'kind'='observed'
   AND e.metadata->'observation'->>'outRequestNo'=r.provider_refund_id
   AND e.metadata->'observation'->>'payloadHash'=e.payload_hash);
 IF NOT FOUND THEN RAISE EXCEPTION 'Refund ledger evidence mismatch'; END IF;
 SELECT se.amount, abs(ce.amount),
   coalesce((se.metadata->>'commission_rate')::numeric, CASE WHEN se.amount>0 THEN round(abs(ce.amount)/se.amount, 6) ELSE 0 END)
 INTO orig_sale, orig_comm, orig_rate
 FROM public.store_settlement_entries se
 JOIN public.store_settlement_entries ce ON ce.source_event_key='commission:'||verified_fulfillment::text
 WHERE se.source_event_key='sale:'||verified_fulfillment::text;
 IF NOT FOUND THEN
  RETURN 0;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('refund-settlement:'||verified_fulfillment::text, 0));
 SELECT
   coalesce(sum(abs(e.amount)) FILTER (WHERE e.entry_type='refund'), 0),
   coalesce(sum(e.amount) FILTER (WHERE e.entry_type='commission_refund'), 0)
 INTO prev_refunded, prev_comm_reversed
 FROM public.store_settlement_entries e
 WHERE e.fulfillment_id=verified_fulfillment AND e.payment_refund_id IS DISTINCT FROM target;
 target_cum_comm:=CASE
   WHEN prev_refunded + verified_amount >= orig_sale THEN orig_comm
   WHEN orig_sale > 0 THEN least(orig_comm, round(orig_comm * (prev_refunded + verified_amount) / orig_sale, 2))
   ELSE 0
 END;
 comm_refund:=greatest(0, least(orig_comm - prev_comm_reversed, target_cum_comm - prev_comm_reversed));
 INSERT INTO public.store_settlement_entries(store_id,order_id,fulfillment_id,payment_refund_id,entry_type,amount,currency,available_at,source_event_key,metadata)
 SELECT verified_store,verified_order,verified_fulfillment,target,v.kind,v.amount,verified_currency,now(),v.source,
   jsonb_build_object('commission_rate',orig_rate,'basis','original_sale_entry','original_sale_amount',orig_sale,'original_commission_amount',orig_comm)
 FROM (VALUES('refund',round(-verified_amount,2),'refund:'||target::text),('commission_refund',round(comm_refund,2),'commission-refund:'||target::text)) v(kind,amount,source);
 GET DIAGNOSTICS added=ROW_COUNT;
 IF added<>2 THEN RAISE EXCEPTION 'Refund ledger evidence mismatch'; END IF;
 RETURN added;
END
$entries$;
CREATE OR REPLACE FUNCTION ido_alipay_runtime.redact_expired_submissions(batch integer,actor uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $redact$
 WITH candidates AS (
  SELECT user_id,idempotency_key,status FROM public.checkout_order_submission_intents
  WHERE checkout_payload IS NOT NULL AND expires_at<=now() AND (actor IS NULL OR user_id=actor)
  ORDER BY expires_at,user_id,idempotency_key LIMIT least(greatest(batch,1),200) FOR UPDATE SKIP LOCKED
 ), redacted AS (
  UPDATE public.checkout_order_submission_intents t SET
    status=CASE WHEN c.status IN ('prepared','submitted') THEN 'expired' ELSE t.status END,
    checkout_payload=NULL,failure_code=CASE WHEN c.status IN ('prepared','submitted') THEN 'CHECKOUT_SUBMISSION_INTENT_EXPIRED' ELSE t.failure_code END,
    updated_at=now() FROM candidates c WHERE t.user_id=c.user_id AND t.idempotency_key=c.idempotency_key RETURNING t.user_id,t.idempotency_key
 )
 INSERT INTO public.checkout_order_submission_intent_events(user_id,idempotency_key,event_type,failure_code)
 SELECT c.user_id,c.idempotency_key,'expired','CHECKOUT_SUBMISSION_INTENT_EXPIRED' FROM candidates c JOIN redacted USING(user_id,idempotency_key)
 WHERE c.status IN ('prepared','submitted') ON CONFLICT(user_id,idempotency_key,event_type) DO NOTHING
$redact$;
-- Run the original successful-payment transition and its analytics triggers atomically.
-- This role has no direct write on analytics events or daily totals.
CREATE OR REPLACE FUNCTION ido_alipay_runtime.post_collected_payment(target uuid,reference text,minor bigint,ccy text,observed_at timestamptz,method text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $paid$
BEGIN
 IF method IS NULL OR method NOT IN ('provider_query','webhook_signature') OR observed_at IS NULL
 THEN RAISE EXCEPTION 'Invalid verified collection'; END IF;
 UPDATE public.payments p SET status=CASE WHEN p.status IN ('partially_refunded','refunded') THEN p.status ELSE 'succeeded' END,
    failure_code=NULL,completed_at=coalesce(p.completed_at,observed_at),
    last_provider_query_at=CASE WHEN method='provider_query' THEN now() ELSE p.last_provider_query_at END,updated_at=now()
 WHERE p.id=target AND p.provider='alipay' AND p.provider_payment_id=reference AND p.currency=ccy AND p.currency='CNY'
   AND p.amount_minor=minor AND minor>0 AND EXISTS(SELECT 1 FROM public.orders o WHERE o.id=p.order_id AND o.currency=p.currency AND round(o.total*100)=minor);
 IF NOT FOUND THEN RAISE EXCEPTION 'Verified payment does not match reservation'; END IF;
END
$paid$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ido_alipay_runtime FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_alipay_runtime.post_collected_payment(uuid,text,bigint,text,timestamptz,text) TO :"payment_role";
GRANT EXECUTE ON FUNCTION ido_alipay_runtime.redact_expired_submissions(integer,uuid) TO :"payment_role";
GRANT EXECUTE ON FUNCTION ido_alipay_runtime.assert_payment_principal(uuid,text,text,text),ido_alipay_runtime.lock_active_finance_actor(uuid,boolean),ido_alipay_runtime.append_confirmed_refund_entries(uuid) TO :"payment_role";

GRANT SELECT ON public.orders,public.after_sale_requests,public.payments,public.payment_refunds,public.order_items,public.payment_query_jobs,
 public.payment_refund_inventory_effects,public.after_sale_idempotency,public.payment_refund_events,public.order_fulfillments TO :"payment_role";
GRANT SELECT(id,payment_id,order_id,source_event_key,outcome,provider,provider_event_id,provider_payment_id,verification_method,signature_verified,payload_hash,amount_minor,currency,received_at,metadata)
 ON public.payment_provider_events TO :"payment_role";
GRANT SELECT(id,refund_id) ON public.payment_refund_commands TO :"payment_role";
GRANT SELECT ON public.payment_refund_inventory_scope_items TO :"payment_role";
GRANT SELECT(user_id,role,status,expires_at) ON public.platform_admin_role_assignments TO :"payment_role";
GRANT SELECT(id,stock) ON public.product_variants TO :"payment_role";
GRANT SELECT(order_id) ON public.designer_order_deliveries TO :"payment_role";
GRANT SELECT(id) ON public.inventory_movements TO :"payment_role";
CREATE OR REPLACE FUNCTION ido_alipay_runtime.fulfillment_has_sale_entry(target uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
  SELECT EXISTS(SELECT 1 FROM public.store_settlement_entries se WHERE se.source_event_key = 'sale:' || target::text);
$fn$;
-- Verify exact note/evidence equality on a single Alipay prepare_refund event without granting payment_role SELECT on note/evidence.
CREATE OR REPLACE FUNCTION ido_alipay_runtime.verify_alipay_action_event(target_request uuid, target_actor uuid, target_key uuid, expected_note text, expected_evidence jsonb)
RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
  SELECT e.created_at
  FROM public.after_sale_events e
  JOIN public.after_sale_requests r ON r.id = e.request_id
  JOIN public.payments p ON p.order_id = r.order_id AND p.provider = 'alipay'
  WHERE e.request_id = target_request AND e.actor_id = target_actor AND e.actor_role = 'platform'
    AND e.action = 'prepare_refund'
    AND e.source_event_key = 'after-sale:action:' || target_actor::text || ':' || target_key::text
    AND e.note IS NOT DISTINCT FROM expected_note
    AND e.evidence IS NOT DISTINCT FROM expected_evidence
  LIMIT 1;
$fn$;
REVOKE ALL ON FUNCTION ido_alipay_runtime.fulfillment_has_sale_entry(uuid),ido_alipay_runtime.verify_alipay_action_event(uuid,uuid,uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_alipay_runtime.fulfillment_has_sale_entry(uuid),ido_alipay_runtime.verify_alipay_action_event(uuid,uuid,uuid,text,jsonb) TO :"payment_role";

-- Revoke excess SELECT on sensitive after_sale_events.note/evidence from prior revisions; keep only minimal non-content fact columns.
REVOKE SELECT(note,evidence) ON public.after_sale_events FROM :"payment_role";
DELETE FROM ido_alipay_runtime.installed_grants WHERE relation_name='after_sale_events' AND column_name IN ('note','evidence') AND privilege_name='SELECT';
GRANT SELECT(request_id,actor_id,actor_role,action,to_status,source_event_key,created_at) ON public.after_sale_events TO :"payment_role";
GRANT INSERT(created_by) ON public.inventory_movements TO :"payment_role";
GRANT UPDATE(admin_note) ON public.orders TO :"payment_role";
GRANT SELECT(id,source_event_key) ON public.platform_operational_alert_events TO :"payment_role";
GRANT USAGE ON SEQUENCE public.refund_number_sequence TO :"payment_role";
GRANT UPDATE(status,payment_status,payment_anomaly,paid_at,refunded_at,processing_at,shipped_at,completed_at,cancelled_at,expired_at,version,updated_at)
 ON public.orders TO :"payment_role";
GRANT UPDATE(status,cancelled_at,refunded_at,version,updated_at) ON public.order_fulfillments TO :"payment_role";
GRANT UPDATE(inventory_restored_at,inventory_restore_reason) ON public.order_items TO :"payment_role";
GRANT UPDATE(stock,updated_at) ON public.product_variants TO :"payment_role";
GRANT INSERT(order_id,provider,amount,amount_minor,currency,status,idempotency_key,request_fingerprint,client_action,metadata),
 UPDATE(provider_payment_id,provider_expires_at,metadata,updated_at,status,failure_code,last_provider_query_at,completed_at) ON public.payments TO :"payment_role";
GRANT INSERT(payment_id,order_id),UPDATE(status,completed_at,lease_owner,lease_until,updated_at,last_error_code,last_error_message,last_error_retryable,attempt_count,next_attempt_at,last_outcome)
 ON public.payment_query_jobs TO :"payment_role";
GRANT INSERT(job_id,attempt_no,event_type,worker_id,error_code,error_message,retryable,outcome), SELECT(job_id,attempt_no,event_type)
 ON public.payment_query_job_events TO :"payment_role";
GRANT INSERT(source_event_key,outcome,provider,provider_event_id,provider_payment_id,verification_method,signature_verified,payload_hash,amount_minor,currency,occurred_at,metadata,payment_id,order_id)
 ON public.payment_provider_events TO :"payment_role";
GRANT INSERT(event_key,event_type,aggregate_type,aggregate_id,user_id,payload),SELECT(event_key) ON public.commerce_outbox TO :"payment_role";
GRANT INSERT(store_id,product_id,variant_id,event_type,previous_stock,new_stock,delta,source,reason,reference_type,reference_id,metadata) ON public.inventory_movements TO :"payment_role";
GRANT INSERT(order_id,user_id,event_type,from_status,to_status,source_event_key,metadata), SELECT(source_event_key) ON public.order_lifecycle_events TO :"payment_role";
GRANT INSERT(deployment_scope,event_type,outcome,provider,source_provider_event_id,order_id,payment_id,source_event_key) ON public.platform_operational_alert_events TO :"payment_role";
GRANT INSERT(operational_event_id,deployment_scope,provider_code,objective_code,severity,status,source_event_key,last_error_code),SELECT(source_event_key) ON public.platform_alert_delivery_jobs TO :"payment_role";
GRANT INSERT(refund_no,after_sale_id,order_id,payment_id,provider,amount,currency,status,requested_by,inventory_action,inventory_scope_kind,inventory_scope_order_item_id,inventory_scope_amount,inventory_expected_item_count,inventory_decision_reason,fulfillment_refund_complete,inventory_scope_fingerprint),
 UPDATE(status,provider_refund_id,completed_at,updated_at) ON public.payment_refunds TO :"payment_role";
GRANT INSERT(refund_id,after_sale_id,source_event_key,event_type,provider,payload_hash,signature_verified,occurred_at,metadata,actor_id,idempotency_key,request_fingerprint) ON public.payment_refund_events TO :"payment_role";
GRANT INSERT(request_id,actor_id,actor_role,action,from_status,to_status,note,evidence,source_event_key) ON public.after_sale_events TO :"payment_role";
GRANT INSERT(actor_id,scope,idempotency_key,request_fingerprint,response_id) ON public.after_sale_idempotency TO :"payment_role";
GRANT UPDATE(status,refund_requested_at,refund_due_at,platform_decision,version,updated_at,refund_confirmed_at,resolved_at) ON public.after_sale_requests TO :"payment_role";
GRANT INSERT(refund_id,scope_ordinal,order_item_id,fulfillment_id,store_id,product_id,variant_id,quantity,line_total,was_inventory_restored) ON public.payment_refund_inventory_scope_items TO :"payment_role";
GRANT INSERT(refund_id,after_sale_id,fulfillment_id,order_item_id,request_type,inventory_action,decision_reason,expected_item_count,target_item_count,restored_item_count,restored_quantity,movement_count,provider_event_id,inventory_scope_fingerprint) ON public.payment_refund_inventory_effects TO :"payment_role";
-- Existing policies remain in force for the Web role. These per-command policies are confined to the trusted accounting login.
DO $policies$
DECLARE item record; action text; clause text; target_policy name; principal name:=current_setting('ido.payment_login');
BEGIN
 FOR item IN SELECT c.oid,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relrowsecurity
 AND c.relname IN ('orders','order_fulfillments','order_items','after_sale_requests','payments','payment_refunds','payment_query_jobs','payment_refund_commands',
 'payment_refund_inventory_effects','after_sale_idempotency','payment_refund_events','payment_refund_inventory_scope_items','payment_provider_events','product_variants','platform_admin_role_assignments',
 'after_sale_events','payment_query_job_events','inventory_movements','commerce_outbox','platform_operational_alert_events','platform_alert_delivery_jobs','order_lifecycle_events','designer_order_deliveries')
 LOOP
  FOREACH action IN ARRAY ARRAY['SELECT','INSERT','UPDATE'] LOOP
   IF NOT has_any_column_privilege(principal,item.oid,action) THEN CONTINUE; END IF;
   target_policy:='ido_alipay_accounting_'||lower(action);
   IF EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid=item.oid AND p.polname=target_policy AND (p.polroles<>ARRAY[principal::regrole::oid]
        OR NOT EXISTS(SELECT 1 FROM ido_alipay_runtime.installed_policies ledger WHERE ledger.relation_oid=p.polrelid AND ledger.policy_name=p.polname
          AND ledger.rule=jsonb_build_array(p.polcmd,p.polpermissive,p.polroles,pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)))))
   THEN RAISE EXCEPTION 'Unrecognized or changed accounting policy'; END IF;
   EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I',target_policy,item.relname);
   clause:='true';
   IF action<>'SELECT' AND item.relname IN ('payments','payment_refunds','payment_provider_events','payment_refund_events') THEN clause:='provider=''alipay'''; END IF;
   IF action='SELECT' AND item.relname='after_sale_events' THEN
     clause:='EXISTS(SELECT 1 FROM public.after_sale_requests r JOIN public.payments p ON p.order_id=r.order_id WHERE r.id=request_id AND p.provider=''alipay'')';
   END IF;
   EXECUTE format('CREATE POLICY %I ON public.%I FOR %s TO %I %s',target_policy,item.relname,action,principal,
     CASE action WHEN 'INSERT' THEN 'WITH CHECK ('||clause||')' WHEN 'SELECT' THEN 'USING ('||clause||')' ELSE 'USING ('||clause||') WITH CHECK ('||clause||')' END);
   INSERT INTO ido_alipay_runtime.installed_policies(relation_name,relation_oid,policy_name,rule)
     SELECT item.relname,item.oid,p.polname,jsonb_build_array(p.polcmd,p.polpermissive,p.polroles,pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid))
       FROM pg_policy p WHERE p.polrelid=item.oid AND p.polname=target_policy
     ON CONFLICT (relation_name,policy_name) DO UPDATE SET relation_oid=EXCLUDED.relation_oid,rule=EXCLUDED.rule;
  END LOOP;
 END LOOP;
END
$policies$;
INSERT INTO ido_alipay_runtime.installed_grants(relation_name,relation_oid,column_name,privilege_name)
 SELECT * FROM (TABLE pg_temp.ido_payment_current_grants EXCEPT TABLE pg_temp.ido_payment_prior_grants) added
 ON CONFLICT DO NOTHING;
DROP VIEW pg_temp.ido_payment_current_grants;
COMMIT;
