\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.reads_web_role', :'web_role', true),set_config('ido.reads_database', :'expected_db', true) \gset
DO $assert$
DECLARE target text := current_setting('ido.reads_web_role'); relation text;
BEGIN
  IF current_database()<>current_setting('ido.reads_database') OR
    NOT has_function_privilege(target,'ido_consumer_identity.synchronize(uuid,text,text,text,text,text,boolean,boolean)','EXECUTE')
    OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname=target AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
  THEN RAISE EXCEPTION 'Expected the validated Web login and consumer identity install'; END IF;
  FOREACH relation IN ARRAY ARRAY['account_preferences','account_data_export_jobs','account_deletion_requests','cart_items','commerce_cart_states','addresses','product_favorites','content_follows','content_reactions','content_comments'] LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('public.'||relation) AND relrowsecurity
      AND pg_get_userbyid(relowner)<>target) THEN RAISE EXCEPTION 'Account RLS missing on %',relation; END IF;
  END LOOP;
END
$assert$;
GRANT USAGE,CREATE ON SCHEMA ido_consumer_identity TO ido_consumer_sync_owner;
GRANT SELECT(bio,profile_version,updated_at) ON public.profiles TO ido_consumer_sync_owner;
CREATE OR REPLACE FUNCTION ido_consumer_identity.own_profile()
RETURNS TABLE(display_name text,bio text,avatar_url text,profile_version bigint,account_status text,updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $query$
  SELECT p.display_name::text,p.bio::text,p.avatar_url::text,p.profile_version::bigint,p.account_status::text,p.updated_at
    FROM public.profiles p WHERE p.id=nullif(current_setting('app.account_id',true),'')::uuid AND p.account_domain='consumer'
$query$;
ALTER FUNCTION ido_consumer_identity.own_profile() OWNER TO ido_consumer_sync_owner;
REVOKE CREATE ON SCHEMA ido_consumer_identity FROM ido_consumer_sync_owner;
REVOKE ALL ON FUNCTION ido_consumer_identity.own_profile() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_consumer_identity.own_profile() TO :"web_role";
GRANT SELECT(id,checksum) ON public.app_schema_migrations TO :"web_role";
GRANT SELECT(user_id,auto_save_creations,publish_public_by_default,personalized_recommendations,
  analytics_consent,discoverable_profile,version,updated_at) ON public.account_preferences TO :"web_role";
GRANT SELECT(id,user_id,status,requested_at,completed_at,expires_at,size_bytes,error_code) ON public.account_data_export_jobs TO :"web_role";
GRANT SELECT(id,user_id,status,version,requested_at,scheduled_for,cancelled_at) ON public.account_deletion_requests TO :"web_role";
GRANT SELECT(id,user_id,product_id,variant_id,quantity,customization,created_at,updated_at) ON public.cart_items TO :"web_role";
GRANT SELECT(user_id,version),INSERT(user_id),UPDATE(user_id) ON public.commerce_cart_states TO :"web_role";
GRANT SELECT(id,store_id,name,cover_url,base_price,currency,price_version,shipping_fee,after_sales_summary,customizable,status)
  ON public.products TO :"web_role";
GRANT SELECT(id,name,status,qualification_expires_at) ON public.stores TO :"web_role";
GRANT SELECT(id,product_id,image_url,price,price_version,name,stock) ON public.product_variants TO :"web_role";
GRANT SELECT(id,user_id,recipient,phone,province,city,district,detail,is_default,created_at,updated_at) ON public.addresses TO :"web_role";
GRANT SELECT(user_id,product_id,created_at) ON public.product_favorites TO :"web_role";
DO $policy$
DECLARE target text := current_setting('ido.reads_web_role');
BEGIN
 IF to_regnamespace('ai_experience_runtime') IS NOT NULL THEN
   EXECUTE format('GRANT USAGE ON SCHEMA ai_experience_runtime,ai_experience_policy TO %I',target);
   EXECUTE format('GRANT SELECT(version,checksum) ON ai_experience_runtime.schema_version TO %I',target);
   EXECUTE format('GRANT SELECT(version,policy,cancelled_at,effective_at) ON ai_experience_policy.releases TO %I',target);
 END IF;
END
$policy$;
COMMIT;
