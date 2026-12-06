\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='3s';
SELECT set_config('ido.payment_login', :'payment_role', true),set_config('ido.payment_database', :'expected_db',true) \gset
SELECT pg_advisory_xact_lock(hashtextextended('ido-alipay-runtime-schema',0));
DO $rollback$
DECLARE target name:=current_setting('ido.payment_login'); item record; live_rule jsonb;
BEGIN
 IF current_database()<>current_setting('ido.payment_database') OR NOT EXISTS (
   SELECT 1 FROM pg_namespace WHERE nspname='ido_alipay_runtime' AND nspowner=current_user::regrole
    AND obj_description(oid,'pg_namespace')='ido-alipay-runtime-v1:'||target)
 THEN RAISE EXCEPTION 'No matching payment installation'; END IF;
 FOR item IN SELECT * FROM ido_alipay_runtime.installed_policies ORDER BY relation_name,policy_name LOOP
   SELECT jsonb_build_array(p.polcmd,p.polpermissive,p.polroles,pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid))
     INTO live_rule FROM pg_policy p WHERE p.polrelid=to_regclass(format('public.%I',item.relation_name))
      AND p.polrelid=item.relation_oid AND p.polname=item.policy_name;
   IF live_rule IS DISTINCT FROM item.rule THEN RAISE EXCEPTION 'Accounting policy changed since install: %.%',item.relation_name,item.policy_name; END IF;
   EXECUTE format('DROP POLICY %I ON public.%I',item.policy_name,item.relation_name);
 END LOOP;
 FOR item IN SELECT g.*, c.relkind FROM ido_alipay_runtime.installed_grants g LEFT JOIN pg_class c
    ON c.oid=to_regclass(format('public.%I',g.relation_name)) AND c.oid=g.relation_oid
    ORDER BY g.relation_name,g.column_name DESC,g.privilege_name LOOP
   IF item.relkind IS NULL OR item.relkind NOT IN ('r','p','S') OR item.privilege_name NOT IN ('SELECT','UPDATE','INSERT','USAGE')
   THEN RAISE EXCEPTION 'Accounting relation or grant changed: %',item.relation_name; END IF;
   IF item.column_name='' THEN
      -- PostgreSQL also withdraws matching column privileges on table-level REVOKE.
      IF EXISTS(SELECT FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) acl
          WHERE a.attrelid=item.relation_oid AND a.attnum>0 AND NOT a.attisdropped
          AND acl.grantee=target::regrole AND acl.privilege_type=item.privilege_name
          AND NOT EXISTS(SELECT FROM ido_alipay_runtime.installed_grants g WHERE g.relation_oid=a.attrelid
               AND g.column_name=a.attname AND g.privilege_name=acl.privilege_type))
      THEN RAISE EXCEPTION 'Accounting rollback would remove an independently granted column privilege'; END IF;
   END IF;
   EXECUTE format('REVOKE %s%s ON %s public.%I FROM %I',item.privilege_name,
       CASE WHEN item.column_name='' THEN '' ELSE format(' (%I)',item.column_name) END,
       CASE WHEN item.relkind='S' THEN 'SEQUENCE' ELSE 'TABLE' END,item.relation_name,target);
 END LOOP;
END
$rollback$;
DROP FUNCTION ido_alipay_runtime.post_collected_payment(uuid,text,bigint,text,timestamptz,text);
DROP FUNCTION ido_alipay_runtime.redact_expired_submissions(integer,uuid);
DROP FUNCTION ido_alipay_runtime.assert_payment_principal(uuid,text,text,text);
DROP FUNCTION ido_alipay_runtime.lock_active_finance_actor(uuid,boolean);
DROP FUNCTION ido_alipay_runtime.append_confirmed_refund_entries(uuid);
DROP TABLE ido_alipay_runtime.installed_grants,ido_alipay_runtime.installed_policies;
DROP SCHEMA ido_alipay_runtime;
COMMIT;
