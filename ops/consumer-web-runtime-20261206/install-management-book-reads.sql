\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.book.db', :'expected_db', true),set_config('ido.book.role', :'management_role', true) \gset
DO $assert$
DECLARE role_name name:=current_setting('ido.book.role'); n text;
BEGIN
 IF current_database()<>current_setting('ido.book.db') OR NOT EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname=role_name AND r.rolcanlogin AND
 NOT(r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication) AND NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid))
 OR has_database_privilege(role_name,current_database(),'CREATE') OR has_schema_privilege(role_name,'public','CREATE') OR EXISTS(
 SELECT 1 FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind IN('r','p','v') AND
 (has_table_privilege(role_name,c.oid,'SELECT,UPDATE,INSERT,DELETE,TRUNCATE,TRIGGER') OR has_any_column_privilege(role_name,c.oid,'SELECT,UPDATE,INSERT'))) THEN
 RAISE EXCEPTION 'Expected a separate management login without direct business table access'; END IF;
 FOREACH n IN ARRAY ARRAY['ido_management_book','ido_store_book','ido_platform_book'] LOOP
 IF to_regnamespace(n) IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pg_namespace p WHERE p.nspname=n AND p.nspowner=current_user::regrole
 AND obj_description(p.oid,'pg_namespace')='ido-management-book-v1') THEN RAISE EXCEPTION 'Unexpected management scope'; END IF;
 END LOOP;
END
$assert$;
CREATE SCHEMA IF NOT EXISTS ido_management_book;
CREATE SCHEMA IF NOT EXISTS ido_store_book;
CREATE SCHEMA IF NOT EXISTS ido_platform_book;
COMMENT ON SCHEMA ido_management_book IS 'ido-management-book-v1';
COMMENT ON SCHEMA ido_store_book IS 'ido-management-book-v1';
COMMENT ON SCHEMA ido_platform_book IS 'ido-management-book-v1';
REVOKE ALL ON SCHEMA ido_management_book,ido_store_book,ido_platform_book FROM PUBLIC;
CREATE OR REPLACE FUNCTION ido_management_book.capability(target text)
RETURNS TABLE(actor_id uuid,store_id uuid,roles text[]) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp SET row_security=off AS $sql$
 SELECT a.id,a.store_id,rights.roles FROM public.management_accounts a JOIN public.profiles p
 ON p.id=a.id AND p.account_domain=a.account_domain AND p.identity_issuer=a.identity_issuer AND p.identity_subject=a.identity_subject
 CROSS JOIN LATERAL (SELECT coalesce(array_agg(x.role::text),'{}') roles FROM public.platform_admin_role_assignments x
   WHERE x.user_id=a.id AND x.status='active' AND (x.expires_at IS NULL OR x.expires_at>now())) rights
 WHERE a.id=nullif(current_setting('ido.book.actor',true),'')::uuid AND a.identity_subject=current_setting('ido.book.subject',true)
   AND a.identity_issuer=current_setting('ido.book.issuer',true) AND a.account_domain=current_setting('ido.book.domain',true)
   AND a.status='active' AND p.account_status='active' AND target=current_setting('ido.book.scope',true)
   AND ((target IN('store.orders','store.finance') AND a.account_domain='store' AND EXISTS(SELECT 1 FROM public.stores s WHERE s.id=a.store_id AND s.status='active'))
   OR (a.account_domain='platform' AND current_setting('ido.book.assurance',true)='aal2' AND (
      (target IN('platform.orders.read','platform.after_sales.read') AND rights.roles && ARRAY['super_admin','order_operator','auditor']) OR
      (target='platform.finance.read' AND rights.roles && ARRAY['super_admin','finance_operator','auditor']) OR
      (target='platform.content.read' AND rights.roles && ARRAY['super_admin','content_moderator','auditor']) OR
      (target='platform.content.moderate' AND rights.roles && ARRAY['super_admin','content_moderator']))))
$sql$;
CREATE OR REPLACE FUNCTION ido_management_book.sales_current() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp SET row_security=off AS $sql$
 SELECT NOT EXISTS(
   SELECT 1
   FROM public.order_fulfillments f
   LEFT JOIN public.store_settlement_entries se ON se.source_event_key='sale:'||f.id
   LEFT JOIN public.store_settlement_entries ce ON ce.source_event_key='commission:'||f.id
   LEFT JOIN LATERAL (
     SELECT coalesce(sum(r.amount),0) AS total_refunded
     FROM public.payment_refunds r
     JOIN public.after_sale_requests a ON a.id=r.after_sale_id AND a.order_id=r.order_id
     WHERE a.fulfillment_id=f.id AND r.status='succeeded' AND a.status='refund_confirmed'
   ) rf ON true
   LEFT JOIN LATERAL (
     SELECT coalesce(sum(e.amount),0) AS actual_comm_refund
     FROM public.store_settlement_entries e
     WHERE e.fulfillment_id=f.id AND e.entry_type='commission_refund'
   ) cr ON true
   WHERE f.status='completed'
     AND (f.store_id IN(SELECT a.store_id FROM ido_management_book.capability('store.finance') a)
       OR EXISTS(SELECT FROM ido_management_book.capability('platform.finance.read')))
     AND (
       se.id IS NULL
       OR ce.id IS NULL
       OR EXISTS(
         SELECT FROM public.payment_refunds r
         JOIN public.after_sale_requests a ON a.id=r.after_sale_id AND a.order_id=r.order_id
         WHERE a.fulfillment_id=f.id AND r.status='succeeded' AND a.status='refund_confirmed'
           AND (
             NOT EXISTS(SELECT FROM public.store_settlement_entries e WHERE e.source_event_key='refund:'||r.id AND e.amount=round(-r.amount,2))
             OR NOT EXISTS(SELECT FROM public.store_settlement_entries e WHERE e.source_event_key='commission-refund:'||r.id AND e.amount>=0)
           )
       )
       OR round(cr.actual_comm_refund, 2) <> CASE
         WHEN rf.total_refunded <= 0 THEN 0::numeric
         WHEN rf.total_refunded >= se.amount THEN round(abs(ce.amount), 2)
         WHEN se.amount > 0 THEN least(round(abs(ce.amount), 2), round(abs(ce.amount) * rf.total_refunded / se.amount, 2))
         ELSE 0::numeric
       END
     )
 )
$sql$;
CREATE OR REPLACE FUNCTION ido_management_book.commission_refund_discrepancies()
RETURNS TABLE(
  fulfillment_id uuid, store_id uuid, order_id uuid,
  original_sale_amount numeric, original_commission_amount numeric,
  total_refunded_amount numeric, expected_commission_refund numeric,
  actual_commission_refund numeric, difference_amount numeric
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET row_security=off AS $sql$
 SELECT
   f.id, f.store_id, f.order_id,
   se.amount, abs(ce.amount), rf.total_refunded,
   exp.expected_comm_refund, round(cr.actual_comm_refund, 2),
   round(exp.expected_comm_refund - cr.actual_comm_refund, 2)
 FROM public.order_fulfillments f
 JOIN public.store_settlement_entries se ON se.source_event_key='sale:'||f.id
 JOIN public.store_settlement_entries ce ON ce.source_event_key='commission:'||f.id
 CROSS JOIN LATERAL (
   SELECT coalesce(sum(r.amount),0) AS total_refunded
   FROM public.payment_refunds r
   JOIN public.after_sale_requests a ON a.id=r.after_sale_id AND a.order_id=r.order_id
   WHERE a.fulfillment_id=f.id AND r.status='succeeded' AND a.status='refund_confirmed'
 ) rf
 CROSS JOIN LATERAL (
   SELECT coalesce(sum(e.amount),0) AS actual_comm_refund
   FROM public.store_settlement_entries e
   WHERE e.fulfillment_id=f.id AND e.entry_type='commission_refund'
 ) cr
 CROSS JOIN LATERAL (
   SELECT CASE
     WHEN rf.total_refunded <= 0 THEN 0::numeric
     WHEN rf.total_refunded >= se.amount THEN round(abs(ce.amount), 2)
     WHEN se.amount > 0 THEN least(round(abs(ce.amount), 2), round(abs(ce.amount) * rf.total_refunded / se.amount, 2))
     ELSE 0::numeric
   END AS expected_comm_refund
 ) exp
 WHERE f.status='completed'
   AND (f.store_id IN(SELECT a.store_id FROM ido_management_book.capability('store.finance') a)
     OR EXISTS(SELECT FROM ido_management_book.capability('platform.finance.read')))
   AND round(cr.actual_comm_refund, 2) <> exp.expected_comm_refund
 ORDER BY f.updated_at DESC, f.id DESC
$sql$;
CREATE OR REPLACE FUNCTION ido_store_book.management_store_can_access(actor uuid,target uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT EXISTS(SELECT 1 FROM ido_management_book.capability(current_setting('ido.book.scope',true)) a WHERE a.actor_id=actor AND a.store_id=target)
$sql$;
CREATE OR REPLACE VIEW ido_store_book.stores WITH(security_barrier=true) AS
 SELECT s.id,s.owner_id,s.name,s.status,s.updated_at,s.commission_rate,s.settlement_delay_days FROM public.stores s
 WHERE s.id IN(SELECT a.store_id FROM ido_management_book.capability(current_setting('ido.book.scope',true)) a);
CREATE OR REPLACE VIEW ido_store_book.order_fulfillments WITH(security_barrier=true) AS
 SELECT f.* FROM public.order_fulfillments f WHERE f.store_id IN(SELECT a.store_id FROM ido_management_book.capability('store.orders') a);
CREATE OR REPLACE VIEW ido_store_book.orders WITH(security_barrier=true) AS
 SELECT o.id,o.order_no,o.note,o.currency,o.payment_status,o.created_at,o.address_snapshot FROM public.orders o
 WHERE EXISTS(SELECT FROM ido_store_book.order_fulfillments f WHERE f.order_id=o.id);
CREATE OR REPLACE VIEW ido_store_book.order_items WITH(security_barrier=true) AS
 SELECT i.* FROM public.order_items i JOIN ido_store_book.order_fulfillments f ON f.id=i.fulfillment_id AND f.order_id=i.order_id AND f.store_id=i.store_id;
CREATE OR REPLACE VIEW ido_store_book.product_variants WITH(security_barrier=true) AS
 SELECT v.id,v.name FROM public.product_variants v WHERE EXISTS(SELECT FROM ido_store_book.order_items i WHERE i.variant_id=v.id);
CREATE OR REPLACE VIEW ido_store_book.store_settlement_entries WITH(security_barrier=true) AS
 SELECT e.*, o.order_no, a.request_no AS after_sale_request_no
 FROM public.store_settlement_entries e
 LEFT JOIN public.orders o ON o.id=e.order_id
 LEFT JOIN public.payment_refunds pr ON pr.id=e.payment_refund_id
 LEFT JOIN public.after_sale_requests a ON a.id=pr.after_sale_id
 WHERE e.store_id IN(SELECT a2.store_id FROM ido_management_book.capability('store.finance') a2);
CREATE OR REPLACE VIEW ido_store_book.store_settlement_batches WITH(security_barrier=true) AS
 SELECT b.* FROM public.store_settlement_batches b WHERE b.store_id IN(SELECT a.store_id FROM ido_management_book.capability('store.finance') a);
CREATE OR REPLACE VIEW ido_store_book.store_settlement_batch_entries WITH(security_barrier=true) AS
 SELECT l.* FROM public.store_settlement_batch_entries l JOIN ido_store_book.store_settlement_batches b ON b.id=l.batch_id JOIN ido_store_book.store_settlement_entries e ON e.id=l.settlement_entry_id;
CREATE OR REPLACE VIEW ido_store_book.store_settlement_batch_events WITH(security_barrier=true) AS
 SELECT e.* FROM public.store_settlement_batch_events e JOIN ido_store_book.store_settlement_batches b ON b.id=e.batch_id;
DO $platform$
DECLARE tab text; permission text;
BEGIN
 FOR tab,permission IN SELECT * FROM (VALUES
   ('orders','platform.orders.read'),('order_fulfillments','platform.orders.read'),('order_items','platform.orders.read'),('product_variants','platform.orders.read'),
   ('store_settlement_entries','platform.finance.read'),('store_settlement_batch_events','platform.finance.read'),
   ('store_settlement_batch_entries','platform.finance.read'),('settlement_reconciliation_imports','platform.finance.read'),('settlement_reconciliation_items','platform.finance.read'),
   ('settlement_adjustments','platform.finance.read')) t(name,cap) LOOP
   EXECUTE format('CREATE OR REPLACE VIEW ido_platform_book.%1$I WITH(security_barrier=true) AS SELECT t.* FROM public.%1$I t WHERE EXISTS (SELECT FROM ido_management_book.capability(%2$L))',tab,permission);
 END LOOP;
END $platform$;
CREATE OR REPLACE VIEW ido_platform_book.store_settlement_batches WITH(security_barrier=true) AS
 SELECT b.*,s.name AS store_name
 FROM public.store_settlement_batches b
 LEFT JOIN public.stores s ON s.id=b.store_id
 WHERE EXISTS (SELECT FROM ido_management_book.capability('platform.finance.read'));
CREATE OR REPLACE VIEW ido_platform_book.after_sale_cases WITH(security_barrier=true) AS
 SELECT a.id,a.request_no,a.order_id,a.fulfillment_id,a.request_type,a.status,a.reason,a.reason_code,
        a.requested_amount::double precision AS requested_amount,a.approved_amount::double precision AS approved_amount,
        a.version,a.created_at,a.updated_at,a.response_due_at,a.return_due_at,a.refund_due_at,a.refund_confirmed_at,a.resolved_at,
        f.store_name,f.status AS fulfillment_status,
        o.order_no,
        nullif(coalesce(o.address_snapshot->>'recipient',''),'') AS buyer_name,
        (SELECT item.product_name FROM public.order_items item WHERE item.fulfillment_id=f.id ORDER BY item.created_at,item.id LIMIT 1) AS product_name,
        (SELECT item.product_image FROM public.order_items item WHERE item.fulfillment_id=f.id ORDER BY item.created_at,item.id LIMIT 1) AS product_image,
        a.return_tracking_carrier,a.return_tracking_no,a.merchant_response,a.platform_decision,a.return_address,
        EXISTS(SELECT 1 FROM public.store_settlement_entries se WHERE se.source_event_key='sale:'||a.fulfillment_id::text) AS is_settled
 FROM public.after_sale_requests a
 JOIN public.order_fulfillments f ON f.id=a.fulfillment_id AND f.order_id=a.order_id
 JOIN public.orders o ON o.id=a.order_id
 WHERE EXISTS (SELECT FROM ido_management_book.capability('platform.after_sales.read'));
CREATE OR REPLACE VIEW ido_platform_book.settlement_reconciliation_export_events WITH(security_barrier=true) AS
 SELECT e.export_id,e.actor_id,e.import_id,e.event_type,e.observed_row_count,e.row_count_complete,e.max_rows,e.source_event_key
 FROM public.settlement_reconciliation_export_events e WHERE e.actor_id IN (SELECT a.actor_id FROM ido_management_book.capability('platform.finance.read') a)
 AND e.max_rows=5000 AND e.source_event_key='reconciliation-export:'||e.export_id||':'||e.event_type WITH LOCAL CHECK OPTION;
DO $moderation$
DECLARE spec record; proc_oid oid; result_type text; mgmt_role name:=current_setting('ido.book.role');
BEGIN
 FOR spec IN SELECT * FROM (VALUES
 ('read_order_review_moderation_queue','actor uuid,state text,after_time timestamptz,after_id uuid,page_size integer','uuid,text,timestamptz,uuid,integer','platform.content.read','actor,state,after_time,after_id,page_size'),
 ('moderate_order_item_review','actor uuid,review uuid,action text,reason text,key text,fingerprint text','uuid,uuid,text,text,text,text','platform.content.moderate','actor,review,action,reason,key,fingerprint')
 ) f(name,args,types,cap,params) LOOP
   proc_oid:=to_regprocedure('public.'||spec.name||'('||spec.types||')');
   IF proc_oid IS NULL THEN CONTINUE; END IF;
   SELECT pg_get_function_result(proc_oid) INTO STRICT result_type;
   EXECUTE format('CREATE OR REPLACE FUNCTION ido_management_book.%I(%s) RETURNS %s LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
     BEGIN IF NOT EXISTS(SELECT 1 FROM ido_management_book.capability(%L) a WHERE a.actor_id=actor)
        THEN RAISE EXCEPTION ''ORDER_REVIEW_MODERATION_FORBIDDEN''; END IF;
       RETURN QUERY SELECT * FROM public.%I(%s); END $body$',spec.name,spec.args,result_type,spec.cap,spec.name,spec.params);
   EXECUTE format('REVOKE ALL ON FUNCTION ido_management_book.%I(%s) FROM PUBLIC',spec.name,spec.types);
   EXECUTE format('GRANT EXECUTE ON FUNCTION ido_management_book.%I(%s) TO %I',spec.name,spec.types,mgmt_role);
 END LOOP;
END $moderation$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ido_management_book,ido_store_book FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_management_book,ido_store_book,ido_platform_book TO :"management_role";
REVOKE ALL ON ido_platform_book.after_sale_cases FROM PUBLIC;
GRANT SELECT ON ido_platform_book.after_sale_cases TO :"management_role";
GRANT EXECUTE ON FUNCTION ido_management_book.capability(text),ido_management_book.sales_current(),ido_management_book.commission_refund_discrepancies(),ido_store_book.management_store_can_access(uuid,uuid) TO :"management_role";
SELECT set_config('ido.book.web_role', :'web_role', true) \gset
DO $revoke_review_mod$
DECLARE fn text; w name:=current_setting('ido.book.web_role'); m name:=current_setting('ido.book.role');
BEGIN
 FOREACH fn IN ARRAY ARRAY[
   'public.read_order_review_moderation_queue(uuid,text,timestamptz,uuid,integer)',
   'public.moderate_order_item_review(uuid,uuid,text,text,text,text)'
 ] LOOP
   IF to_regprocedure(fn) IS NOT NULL THEN
     EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I', fn, w);
     EXECUTE format('GRANT EXECUTE ON FUNCTION ido_management_book.%s TO %I', substring(fn from 8), m);
   END IF;
 END LOOP;
END $revoke_review_mod$;
GRANT SELECT ON ido_store_book.stores,ido_store_book.order_fulfillments,ido_store_book.orders,ido_store_book.order_items,ido_store_book.product_variants,
 ido_store_book.store_settlement_entries,ido_store_book.store_settlement_batches,ido_store_book.store_settlement_batch_entries,ido_store_book.store_settlement_batch_events,
 ido_platform_book.orders,ido_platform_book.order_fulfillments,ido_platform_book.order_items,ido_platform_book.product_variants,ido_platform_book.store_settlement_batches,
 ido_platform_book.store_settlement_entries,ido_platform_book.store_settlement_batch_events,ido_platform_book.store_settlement_batch_entries,
 ido_platform_book.settlement_reconciliation_imports,ido_platform_book.settlement_reconciliation_items,ido_platform_book.settlement_adjustments TO :"management_role";
GRANT INSERT(export_id,actor_id,import_id,event_type,observed_row_count,row_count_complete,max_rows,source_event_key) ON ido_platform_book.settlement_reconciliation_export_events TO :"management_role";
COMMIT;
