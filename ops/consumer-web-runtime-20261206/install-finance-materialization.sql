\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.sales_db', :'expected_db', true),set_config('ido.sales_role', :'payment_role', true) \gset
DO $validate$
DECLARE principal name:=current_setting('ido.sales_role');
BEGIN
 IF current_database()<>current_setting('ido.sales_db') OR NOT EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname=principal AND r.rolcanlogin AND
   NOT(r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
   AND NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid))
   OR has_schema_privilege(principal,'public','CREATE') OR has_database_privilege(principal,current_database(),'CREATE')
   OR has_table_privilege(principal,'public.store_settlement_entries','DELETE,TRUNCATE,TRIGGER') OR has_any_column_privilege(principal,'public.store_settlement_entries','INSERT,UPDATE')
 THEN RAISE EXCEPTION 'Expected an ordinary payment runtime with no direct settlement entry write'; END IF;
 IF to_regnamespace('ido_finance_runtime') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname='ido_finance_runtime'
   AND obj_description(n.oid,'pg_namespace')='ido-completed-sale-materialization-v1' AND n.nspowner=current_user::regrole)
 THEN RAISE EXCEPTION 'Unrecognized finance schema'; END IF;
END
$validate$;
CREATE SCHEMA IF NOT EXISTS ido_finance_runtime;
COMMENT ON SCHEMA ido_finance_runtime IS 'ido-completed-sale-materialization-v1';
REVOKE ALL ON SCHEMA ido_finance_runtime FROM PUBLIC;
CREATE OR REPLACE FUNCTION ido_finance_runtime.materialize_completed_sales() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET row_security=off SET lock_timeout='3s' AS $fn$
DECLARE added integer; refund_added integer;
BEGIN
 WITH candidate AS (
   SELECT f.id, f.store_id, f.order_id, f.subtotal, o.currency, s.commission_rate, s.settlement_delay_days,
          coalesce(f.completed_at,f.updated_at)+make_interval(days=>s.settlement_delay_days) available_at
   FROM public.order_fulfillments f JOIN public.orders o ON o.id=f.order_id JOIN public.stores s ON s.id=f.store_id
   WHERE f.status='completed' AND (NOT EXISTS(SELECT 1 FROM public.store_settlement_entries e WHERE e.source_event_key='sale:'||f.id)
     OR NOT EXISTS(SELECT 1 FROM public.store_settlement_entries e WHERE e.source_event_key='commission:'||f.id))
   ORDER BY f.updated_at,f.id LIMIT 500
 )
 INSERT INTO public.store_settlement_entries(store_id,order_id,fulfillment_id,entry_type,amount,currency,available_at,source_event_key,metadata)
 SELECT f.store_id,f.order_id,f.id,entry.kind,entry.amount,f.currency,f.available_at,entry.kind||':'||f.id,entry.metadata FROM candidate f
 CROSS JOIN LATERAL (VALUES
   ('sale',f.subtotal,jsonb_build_object('commission_rate',f.commission_rate,'settlement_delay_days',f.settlement_delay_days)),
   ('commission',round(-f.subtotal*f.commission_rate,2),jsonb_build_object('commission_rate',f.commission_rate))
 ) entry(kind,amount,metadata) ON CONFLICT(source_event_key) DO NOTHING;
 GET DIAGNOSTICS added=ROW_COUNT;
 WITH refund_candidate AS (
   SELECT r.id, a.order_id, a.fulfillment_id, f.store_id, r.amount, r.currency, s.commission_rate,
          coalesce(r.completed_at,r.updated_at,now()) available_at
   FROM public.payment_refunds r JOIN public.after_sale_requests a ON a.id=r.after_sale_id AND a.order_id=r.order_id
   JOIN public.order_fulfillments f ON f.id=a.fulfillment_id AND f.order_id=r.order_id AND f.store_id=a.store_id
   JOIN public.stores s ON s.id=f.store_id
   WHERE r.status='succeeded' AND a.status='refund_confirmed' AND f.status='completed'
     AND EXISTS(SELECT 1 FROM public.store_settlement_entries e WHERE e.source_event_key='sale:'||f.id)
     AND (NOT EXISTS(SELECT 1 FROM public.store_settlement_entries e WHERE e.source_event_key='refund:'||r.id)
       OR NOT EXISTS(SELECT 1 FROM public.store_settlement_entries e WHERE e.source_event_key='commission-refund:'||r.id))
   ORDER BY r.updated_at,r.id LIMIT 500
 )
 INSERT INTO public.store_settlement_entries(store_id,order_id,fulfillment_id,payment_refund_id,entry_type,amount,currency,available_at,source_event_key,metadata)
 SELECT c.store_id,c.order_id,c.fulfillment_id,c.id,entry.kind,entry.amount,c.currency,c.available_at,entry.source,jsonb_build_object('commission_rate',c.commission_rate)
 FROM refund_candidate c CROSS JOIN LATERAL (VALUES
   ('refund',round(-c.amount,2),'refund:'||c.id::text),
   ('commission_refund',round(c.amount*c.commission_rate,2),'commission-refund:'||c.id::text)
 ) entry(kind,amount,source) ON CONFLICT(source_event_key) DO NOTHING;
 GET DIAGNOSTICS refund_added=ROW_COUNT;
 RETURN added + refund_added;
END
$fn$;
REVOKE ALL ON FUNCTION ido_finance_runtime.materialize_completed_sales() FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_finance_runtime TO :"payment_role";
GRANT EXECUTE ON FUNCTION ido_finance_runtime.materialize_completed_sales() TO :"payment_role";
COMMIT;
