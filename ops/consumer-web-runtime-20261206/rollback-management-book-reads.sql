\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '3s';
SELECT set_config('ido.book.db', :'expected_db', true),set_config('ido.book.role', :'management_role', true) \gset
DO $check$
DECLARE n name;
BEGIN
 IF current_database()<>current_setting('ido.book.db') OR NOT has_function_privilege(current_setting('ido.book.role'),
   'ido_management_book.capability(text)','EXECUTE') THEN RAISE EXCEPTION 'Unexpected management release'; END IF;
 FOREACH n IN ARRAY ARRAY['ido_management_book','ido_store_book','ido_platform_book'] LOOP
  IF NOT EXISTS (SELECT 1 FROM pg_namespace s WHERE s.nspname=n AND s.nspowner=current_user::regrole
    AND obj_description(s.oid,'pg_namespace')='ido-management-book-v1') THEN RAISE EXCEPTION 'Unexpected management schema'; END IF;
 END LOOP;
 IF EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND usename=current_setting('ido.book.role') AND state IS DISTINCT FROM 'idle')
 THEN RAISE EXCEPTION 'Drain the management service before rollback'; END IF;
END $check$;
DROP VIEW IF EXISTS ido_store_book.after_sale_cases,ido_platform_book.after_sale_cases,ido_platform_book.order_after_sale_summaries;
DROP FUNCTION IF EXISTS ido_store_book.dashboard(uuid,uuid),ido_platform_book.dashboard(),ido_management_book.dashboard_actor(text),ido_management_book.commission_refund_discrepancies();
DROP VIEW ido_store_book.stores,ido_store_book.order_fulfillments,ido_store_book.orders,ido_store_book.order_items,ido_store_book.product_variants,
 ido_store_book.store_settlement_entries,ido_store_book.store_settlement_batches,ido_store_book.store_settlement_batch_entries,ido_store_book.store_settlement_batch_events,
 ido_platform_book.orders,ido_platform_book.order_fulfillments,ido_platform_book.order_items,ido_platform_book.product_variants,
 ido_platform_book.store_settlement_batches,ido_platform_book.store_settlement_entries,ido_platform_book.store_settlement_batch_events,
 ido_platform_book.store_settlement_batch_entries,ido_platform_book.settlement_reconciliation_imports,ido_platform_book.settlement_reconciliation_items,
 ido_platform_book.settlement_adjustments,ido_platform_book.settlement_reconciliation_export_events;
DROP FUNCTION ido_store_book.management_store_can_access(uuid,uuid),
 ido_management_book.read_order_review_moderation_queue(uuid,text,timestamptz,uuid,integer),
 ido_management_book.moderate_order_item_review(uuid,uuid,text,text,text,text),
 ido_management_book.sales_current(),ido_management_book.capability(text);
DROP SCHEMA ido_store_book,ido_platform_book,ido_management_book RESTRICT;
COMMIT;

