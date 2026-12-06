\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.sales_db', :'expected_db', true),set_config('ido.sales_role', :'payment_role', true) \gset
DO $check$
BEGIN
 IF current_database()<>current_setting('ido.sales_db') OR NOT EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname='ido_finance_runtime'
 AND n.nspowner=current_user::regrole AND obj_description(n.oid,'pg_namespace')='ido-completed-sale-materialization-v1')
 OR NOT has_function_privilege(current_setting('ido.sales_role'),'ido_finance_runtime.materialize_completed_sales()','EXECUTE')
 THEN RAISE EXCEPTION 'Unexpected database or finance deployment'; END IF;
END
$check$;
REVOKE EXECUTE ON FUNCTION ido_finance_runtime.materialize_completed_sales() FROM :"payment_role";
REVOKE USAGE ON SCHEMA ido_finance_runtime FROM :"payment_role";
DROP FUNCTION ido_finance_runtime.materialize_completed_sales();
DROP SCHEMA ido_finance_runtime;
COMMIT;
