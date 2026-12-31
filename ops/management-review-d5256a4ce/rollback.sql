\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,pg_temp;
SELECT set_config('ido.patch.target',:'expected_db',true);
DO $guard$
BEGIN
 IF current_database() IS DISTINCT FROM current_setting('ido.patch.target') THEN
   RAISE EXCEPTION 'Unexpected target database';
 END IF;
END $guard$;

DO $guard$
BEGIN
 IF obj_description(to_regnamespace('ido_catalog_review_v2'),'pg_namespace') IS DISTINCT FROM 'management-review-d5256a4ce/v1'
 THEN RAISE EXCEPTION 'Missing patch marker'; END IF;
END $guard$;
DROP FUNCTION ido_management_ops.change_category_v2(text,uuid,jsonb,text) RESTRICT;
DROP VIEW ido_management_ops.managed_categories_v2 RESTRICT;
DROP FUNCTION ido_management_ops.cancel_campaign(uuid,integer,text) RESTRICT;
DROP FUNCTION ido_management_ops.filtered_campaign_queue(text) RESTRICT;
DROP FUNCTION ido_management_book.platform_delivery(uuid) RESTRICT;
DROP VIEW ido_platform_book.designer_order_deliveries RESTRICT;
DROP VIEW ido_management_ops.publication_review_items,ido_management_ops.review_manufacturing RESTRICT;
DROP VIEW ido_catalog_review_v2.products,ido_catalog_review_v2.stores,ido_catalog_review_v2.product_review_versions,
 ido_catalog_review_v2.product_variants,ido_catalog_review_v2.product_templates,ido_catalog_review_v2.manufacturing_profiles,
 ido_catalog_review_v2.policy_governance_resources RESTRICT;
DROP SCHEMA ido_catalog_review_v2 RESTRICT;
COMMIT;
