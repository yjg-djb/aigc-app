\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.history_role', :'web_role', true),set_config('ido.history_db', :'expected_db', true) \gset
SELECT pg_advisory_xact_lock(hashtextextended('ido-web-viewing-history-v1',0));
DO $verify$
DECLARE target_name name:=current_setting('ido.history_role'); target oid;
BEGIN
 SELECT oid INTO STRICT target FROM pg_roles WHERE rolname=target_name AND rolcanlogin AND NOT(rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication);
 IF current_database()<>current_setting('ido.history_db') OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=target)
   OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.viewing_history'::regclass AND relrowsecurity AND relowner<>target)
   OR NOT has_table_privilege(target,'ido_consumer_writes.linkable_product_ids','SELECT')
   OR NOT has_function_privilege(target,'public.read_visible_creations(uuid,timestamptz,uuid,boolean,integer)','EXECUTE')
   OR has_schema_privilege(target,'public','CREATE')
   OR has_table_privilege(target,'public.viewing_history','TRUNCATE,REFERENCES,TRIGGER')
   OR has_table_privilege(target,'public.policy_governance_resources','SELECT')
 THEN RAISE EXCEPTION 'Viewing history requires the bound ordinary Web role, public source projections and row security'; END IF;
 IF EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='public.viewing_history'::regclass AND (0=ANY(polroles) OR target=ANY(polroles))
   AND (polname NOT IN ('ido_history_viewer','ido_history_viewer_boundary') OR polroles<>ARRAY[target]
     OR obj_description(oid,'pg_policy') IS DISTINCT FROM 'ido-viewing-history-v1:'||target_name))
 THEN RAISE EXCEPTION 'Unrecognized viewing history row policy'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='public.viewing_history'::regclass AND polname='ido_history_viewer')
 AND (has_any_column_privilege(target,'public.viewing_history','SELECT,INSERT,UPDATE') OR has_table_privilege(target,'public.viewing_history','DELETE'))
 THEN RAISE EXCEPTION 'Existing viewing history grants must be preserved separately'; END IF;
 IF EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='public.viewing_history'::regclass AND polname IN ('ido_history_viewer','ido_history_viewer_boundary') AND polroles<>ARRAY[target])
 THEN RAISE EXCEPTION 'Viewing history policies belong to another role'; END IF;
END
$verify$;
DROP POLICY IF EXISTS ido_history_viewer ON public.viewing_history;
DROP POLICY IF EXISTS ido_history_viewer_boundary ON public.viewing_history;
CREATE POLICY ido_history_viewer ON public.viewing_history FOR ALL TO :"web_role"
 USING(user_id=nullif(current_setting('app.account_id',true),'')::uuid)
 WITH CHECK(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
CREATE POLICY ido_history_viewer_boundary ON public.viewing_history AS RESTRICTIVE FOR ALL TO :"web_role"
 USING(user_id=nullif(current_setting('app.account_id',true),'')::uuid)
 WITH CHECK(user_id=nullif(current_setting('app.account_id',true),'')::uuid AND
  (resource_type='product' AND EXISTS(SELECT 1 FROM ido_consumer_writes.linkable_product_ids p WHERE p.id=resource_id)
  OR resource_type='content' AND EXISTS(SELECT 1 FROM public.read_visible_creations(resource_id,null,null,false,1) c WHERE c.published_at IS NOT NULL)));
DO $mark$ BEGIN
 EXECUTE format('COMMENT ON POLICY ido_history_viewer ON public.viewing_history IS %L','ido-viewing-history-v1:'||current_setting('ido.history_role'));
 EXECUTE format('COMMENT ON POLICY ido_history_viewer_boundary ON public.viewing_history IS %L','ido-viewing-history-v1:'||current_setting('ido.history_role'));
END $mark$;
GRANT SELECT(user_id,resource_type,resource_id,viewed_at),INSERT(user_id,resource_type,resource_id,viewed_at),UPDATE(viewed_at),DELETE
 ON public.viewing_history TO :"web_role";
COMMIT;
