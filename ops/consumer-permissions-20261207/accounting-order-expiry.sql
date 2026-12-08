-- Allow the existing order trigger to resolve releases%rowtype before its
-- unpaid-order early return. The payment worker needs no policy table access.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '20s';
DO $check$
DECLARE
  worker regrole := 'ido_alipay_accounting'::regrole;
  policy_schema regnamespace := 'ai_experience_policy'::regnamespace;
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
    WHERE t.tgrelid='public.orders'::regclass AND t.tgname='experience_purchase'
      AND t.tgenabled='O' AND p.oid='ai_experience_runtime.purchase_completed()'::regprocedure
      AND NOT p.prosecdef AND md5(p.prosrc)='0220db1e83ed3195cb72be8ce03c687b'
  ) OR NOT EXISTS (
    SELECT FROM pg_roles WHERE oid=worker AND rolcanlogin
      AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)
  ) OR has_schema_privilege(worker,policy_schema,'CREATE') OR EXISTS (
    SELECT FROM pg_class WHERE relnamespace=policy_schema AND (
      relkind IN ('r','p','m','f','v') AND
        (has_table_privilege(worker,oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          OR has_any_column_privilege(worker,oid,'SELECT,INSERT,UPDATE,REFERENCES'))
      OR relkind='S' AND has_sequence_privilege(worker,oid,'SELECT,UPDATE,USAGE')
    )
  ) OR EXISTS (
    SELECT FROM pg_proc WHERE pronamespace=policy_schema AND has_function_privilege(worker,oid,'EXECUTE')
  ) THEN RAISE EXCEPTION 'Unexpected accounting role, purchase trigger or policy data privileges'; END IF;
END
$check$;
GRANT USAGE ON SCHEMA ai_experience_policy TO ido_alipay_accounting;
COMMIT;
