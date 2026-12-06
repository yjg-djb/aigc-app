\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.release_db',:'expected_db',true),
 set_config('ido.release_roles',jsonb_build_array(:'web_role',:'worker_role',:'identity_role',:'payment_role',:'management_role',:'ai_worker_role',:'crowdfunding_role',:'python_role',:'commerce_role')::text,true) \gset
DO $fence$
DECLARE names text[]; candidate name;
BEGIN
 SELECT array_agg(v ORDER BY ordinal) INTO names FROM jsonb_array_elements_text(current_setting('ido.release_roles')::jsonb) WITH ORDINALITY AS r(v,ordinal);
 IF current_database()<>current_setting('ido.release_db') OR cardinality(names)<>9
    OR (SELECT count(DISTINCT item) FROM unnest(names) AS t(item))<>9
    OR NOT EXISTS(SELECT FROM account_deletion_runtime.binding WHERE web=names[1] AND worker=names[2] AND agent=names[3])
    OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE web_role=names[1] AND worker_role=names[6])
    OR NOT EXISTS(SELECT FROM ido_agent_python.binding WHERE login=names[8])
    OR NOT EXISTS(SELECT FROM ido_order_maintenance.settings WHERE singleton AND web_role=names[1] AND worker_role=names[9])
    OR NOT has_function_privilege(names[9],'ido_order_maintenance.maintain(text)','EXECUTE')
    OR (SELECT count(*) FROM pg_roles r WHERE r.rolname=ANY(names) AND r.rolcanlogin
        AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication)
        AND NOT EXISTS(SELECT FROM pg_auth_members m WHERE m.member=r.oid OR m.roleid=r.oid)) <> 9
    OR NOT has_schema_privilege(names[4],'ido_alipay_runtime','USAGE')
    OR NOT has_schema_privilege(names[5],'ido_management_book','USAGE')
    OR NOT has_schema_privilege(names[7],'ido_crowdfunding_settlement','USAGE')
    OR NOT has_function_privilege(names[4],'ido_alipay_runtime.assert_payment_principal(uuid,text,text,text)','EXECUTE')
    OR NOT has_function_privilege(names[5],'ido_management_book.capability(text)','EXECUTE')
    OR NOT has_function_privilege(names[7],'ido_crowdfunding_settlement.tick(text)','EXECUTE')
 THEN RAISE EXCEPTION 'Mismatched release database logins'; END IF;
 IF EXISTS(SELECT FROM pg_stat_activity WHERE usename=ANY(names)) THEN RAISE EXCEPTION 'Release logins still in use'; END IF;
 -- A queued photo can outlive every Web and worker connection. Preserve the ability
 -- to finish it until the queue check in the later schema rollback can also pass.
 IF EXISTS(SELECT FROM ido_personal_photo.work w JOIN public.ai_personal_try_on_media p ON p.id=w.photo
   WHERE p.state IN ('reviewing','publishing') AND p.expires_at>clock_timestamp() AND p.revoked_at IS NULL)
 THEN RAISE EXCEPTION 'Active personal photo reviews must be drained before rollback'; END IF;
 FOREACH candidate IN ARRAY names LOOP
   EXECUTE format('ALTER ROLE %I CONNECTION LIMIT 0',candidate);
 END LOOP;
END $fence$;
COMMIT;
