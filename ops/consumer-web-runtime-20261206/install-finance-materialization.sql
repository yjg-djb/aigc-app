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
DECLARE added integer; refund_added integer:=0; rec record; step_added integer;
 orig_sale numeric; orig_comm numeric; orig_rate numeric; prev_refunded numeric; prev_comm_reversed numeric; target_cum_comm numeric; comm_refund numeric;
BEGIN
 WITH candidate AS (
   SELECT f.id, f.store_id, f.order_id, f.subtotal, o.currency, s.commission_rate, s.settlement_delay_days,
          coalesce(f.completed_at,f.updated_at)+make_interval(days=>s.settlement_delay_days) available_at
   FROM public.order_fulfillments f JOIN public.orders o ON o.id=f.order_id JOIN public.stores s ON s.id=f.store_id
   WHERE (f.status='completed' OR f.completed_at IS NOT NULL) AND (NOT EXISTS(SELECT 1 FROM public.store_settlement_entries e WHERE e.source_event_key='sale:'||f.id)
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
 -- Backfill refund & commission-refund entries deterministically using the original sale/commission ledger snapshot (same formula as live posting).
 FOR rec IN
   SELECT r.id, a.order_id, a.fulfillment_id, f.store_id, r.amount, r.currency,
          coalesce(r.completed_at,r.updated_at,now()) available_at
   FROM public.payment_refunds r JOIN public.after_sale_requests a ON a.id=r.after_sale_id AND a.order_id=r.order_id
   JOIN public.order_fulfillments f ON f.id=a.fulfillment_id AND f.order_id=r.order_id AND f.store_id=a.store_id
   WHERE r.status='succeeded' AND a.status='refund_confirmed' AND (f.status='completed' OR f.completed_at IS NOT NULL)
     AND EXISTS(SELECT 1 FROM public.store_settlement_entries e WHERE e.source_event_key='sale:'||f.id)
     AND EXISTS(SELECT 1 FROM public.store_settlement_entries e WHERE e.source_event_key='commission:'||f.id)
     AND (NOT EXISTS(SELECT 1 FROM public.store_settlement_entries e WHERE e.source_event_key='refund:'||r.id)
       OR NOT EXISTS(SELECT 1 FROM public.store_settlement_entries e WHERE e.source_event_key='commission-refund:'||r.id))
   ORDER BY r.updated_at,r.id LIMIT 500
 LOOP
   PERFORM pg_advisory_xact_lock(hashtextextended('refund-settlement:'||rec.fulfillment_id::text, 0));
   SELECT se.amount, abs(ce.amount),
     coalesce((se.metadata->>'commission_rate')::numeric, CASE WHEN se.amount>0 THEN round(abs(ce.amount)/se.amount, 6) ELSE 0 END)
   INTO orig_sale, orig_comm, orig_rate
   FROM public.store_settlement_entries se
   JOIN public.store_settlement_entries ce ON ce.source_event_key='commission:'||rec.fulfillment_id::text
   WHERE se.source_event_key='sale:'||rec.fulfillment_id::text;
   IF NOT FOUND THEN CONTINUE; END IF;
   SELECT
     coalesce(sum(abs(e.amount)) FILTER (WHERE e.entry_type='refund'), 0),
     coalesce(sum(e.amount) FILTER (WHERE e.entry_type='commission_refund'), 0)
   INTO prev_refunded, prev_comm_reversed
   FROM public.store_settlement_entries e
   WHERE e.fulfillment_id=rec.fulfillment_id AND e.payment_refund_id IS DISTINCT FROM rec.id;
   target_cum_comm:=CASE
     WHEN prev_refunded + rec.amount >= orig_sale THEN orig_comm
     WHEN orig_sale > 0 THEN least(orig_comm, round(orig_comm * (prev_refunded + rec.amount) / orig_sale, 2))
     ELSE 0
   END;
   comm_refund:=greatest(0, least(orig_comm - prev_comm_reversed, target_cum_comm - prev_comm_reversed));
   INSERT INTO public.store_settlement_entries(store_id,order_id,fulfillment_id,payment_refund_id,entry_type,amount,currency,available_at,source_event_key,metadata)
   SELECT rec.store_id,rec.order_id,rec.fulfillment_id,rec.id,entry.kind,entry.amount,rec.currency,rec.available_at,entry.source,
     jsonb_build_object('commission_rate',orig_rate,'basis','original_sale_entry','original_sale_amount',orig_sale,'original_commission_amount',orig_comm)
   FROM (VALUES
     ('refund',round(-rec.amount,2),'refund:'||rec.id::text),
     ('commission_refund',round(comm_refund,2),'commission-refund:'||rec.id::text)
   ) entry(kind,amount,source) ON CONFLICT(source_event_key) DO NOTHING;
   GET DIAGNOSTICS step_added=ROW_COUNT;
   refund_added:=refund_added+step_added;
 END LOOP;
 RETURN added + refund_added;
END
$fn$;
REVOKE ALL ON FUNCTION ido_finance_runtime.materialize_completed_sales() FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_finance_runtime TO :"payment_role";
GRANT EXECUTE ON FUNCTION ido_finance_runtime.materialize_completed_sales() TO :"payment_role";
COMMIT;
