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
GRANT SELECT(id,store_id,cover_url,gallery) ON public.products TO ido_consumer_sync_owner;
GRANT SELECT(product_id,image_url) ON public.product_variants TO ido_consumer_sync_owner;
GRANT SELECT(store_id,manufacturing_rules) ON public.product_templates TO ido_consumer_sync_owner;
GRANT SELECT(id,logo_url) ON public.stores TO ido_consumer_sync_owner;
DO $photo_policy$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='public.product_templates'::regclass AND polname='ido_photo_in_use_template_read') THEN
    CREATE POLICY ido_photo_in_use_template_read ON public.product_templates FOR SELECT TO ido_consumer_sync_owner USING (true);
  END IF;
END $photo_policy$;
CREATE OR REPLACE FUNCTION ido_consumer_identity.own_profile()
RETURNS TABLE(display_name text,bio text,avatar_url text,profile_version bigint,account_status text,updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $query$
  SELECT p.display_name::text,p.bio::text,p.avatar_url::text,p.profile_version::bigint,p.account_status::text,p.updated_at
    FROM public.profiles p WHERE p.id=nullif(current_setting('app.account_id',true),'')::uuid AND p.account_domain='consumer'
$query$;
-- Narrow boolean oracle for public >24h store photo readability; web_role never gets direct read on product_templates/stores.logo_url/products.gallery.
CREATE OR REPLACE FUNCTION ido_consumer_identity.is_product_photo_in_use(target_store uuid, photo_path text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $query$
  SELECT target_store IS NOT NULL AND photo_path IS NOT NULL AND length(photo_path) BETWEEN 1 AND 2048 AND (
    EXISTS(SELECT 1 FROM public.products p WHERE p.store_id=target_store AND (
      right(coalesce(p.cover_url,''),length(photo_path))=photo_path
      OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p.gallery)='array' THEN p.gallery ELSE '[]'::jsonb END) url WHERE right(url,length(photo_path))=photo_path)))
    OR EXISTS(SELECT 1 FROM public.product_variants v JOIN public.products vp ON vp.id=v.product_id WHERE vp.store_id=target_store AND right(coalesce(v.image_url,''),length(photo_path))=photo_path)
    OR EXISTS(SELECT 1 FROM public.product_templates t,jsonb_array_elements(CASE WHEN jsonb_typeof(t.manufacturing_rules->'design_zones')='array' THEN t.manufacturing_rules->'design_zones' ELSE '[]'::jsonb END) zone
      WHERE t.store_id=target_store AND right(coalesce(zone#>>'{photo,url}',''),length(photo_path))=photo_path)
    OR EXISTS(SELECT 1 FROM public.stores s WHERE s.id=target_store AND right(coalesce(s.logo_url,''),length(photo_path))=photo_path)
  )
$query$;
ALTER FUNCTION ido_consumer_identity.own_profile() OWNER TO ido_consumer_sync_owner;
ALTER FUNCTION ido_consumer_identity.is_product_photo_in_use(uuid,text) OWNER TO ido_consumer_sync_owner;
REVOKE CREATE ON SCHEMA ido_consumer_identity FROM ido_consumer_sync_owner;
REVOKE ALL ON FUNCTION ido_consumer_identity.own_profile(),ido_consumer_identity.is_product_photo_in_use(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_consumer_identity.own_profile(),ido_consumer_identity.is_product_photo_in_use(uuid,text) TO :"web_role";
GRANT SELECT(id,checksum) ON public.app_schema_migrations TO :"web_role";
GRANT SELECT(user_id,auto_save_creations,publish_public_by_default,personalized_recommendations,
  analytics_consent,discoverable_profile,version,updated_at) ON public.account_preferences TO :"web_role";
GRANT SELECT(id,user_id,status,requested_at,completed_at,expires_at,size_bytes,error_code) ON public.account_data_export_jobs TO :"web_role";
GRANT SELECT(id,user_id,status,version,requested_at,scheduled_for,cancelled_at) ON public.account_deletion_requests TO :"web_role";
GRANT SELECT(id,user_id,product_id,variant_id,quantity,customization,created_at,updated_at) ON public.cart_items TO :"web_role";
GRANT SELECT(user_id,version),INSERT(user_id),UPDATE(user_id) ON public.commerce_cart_states TO :"web_role";
GRANT SELECT(id,store_id,name,cover_url,base_price,currency,price_version,shipping_fee,after_sales_summary,customizable,status,category_id,brand_rights_current,ip_rights_current)
  ON public.products TO :"web_role";
GRANT SELECT(id,status,allows_products) ON public.product_categories TO :"web_role";
GRANT SELECT(id,name,status,qualification_expires_at) ON public.stores TO :"web_role";
GRANT SELECT(id,product_id,image_url,price,price_version,name,stock,manufacturing_spec) ON public.product_variants TO :"web_role";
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
 -- Keep ido_public_catalog.product_reviews aligned on existing databases when SQL rollout runs without re-running public-catalog-runtime-schema.mjs.
 IF to_regnamespace('ido_public_catalog') IS NOT NULL AND to_regclass('ido_public_catalog.products') IS NOT NULL THEN
   IF to_regclass('public.order_item_reviews') IS NOT NULL THEN
     EXECUTE $view$
       CREATE OR REPLACE VIEW ido_public_catalog.product_reviews WITH (security_barrier=true) AS
       SELECT r.id,r.product_id,r.reviewer_name,r.rating,r.body,r.status,r.published_at,
         CASE WHEN oir.moderation_status='active' THEN nullif(btrim(oir.merchant_reply),'') ELSE NULL END AS merchant_reply,
         CASE WHEN oir.moderation_status='active' AND nullif(btrim(oir.merchant_reply),'') IS NOT NULL THEN oir.merchant_replied_at ELSE NULL END AS merchant_replied_at
       FROM public.product_reviews r JOIN ido_public_catalog.products p ON p.id=r.product_id
       LEFT JOIN public.order_item_reviews oir ON oir.review_id=r.id
       WHERE r.status='active'
     $view$;
   ELSE
     EXECUTE $view$
       CREATE OR REPLACE VIEW ido_public_catalog.product_reviews WITH (security_barrier=true) AS
       SELECT r.id,r.product_id,r.reviewer_name,r.rating,r.body,r.status,r.published_at,
         NULL::text AS merchant_reply,NULL::timestamptz AS merchant_replied_at
       FROM public.product_reviews r JOIN ido_public_catalog.products p ON p.id=r.product_id
       WHERE r.status='active'
     $view$;
   END IF;
   EXECUTE 'REVOKE ALL ON ido_public_catalog.product_reviews FROM PUBLIC';
   EXECUTE format('GRANT SELECT ON ido_public_catalog.product_reviews TO %I',target);
 END IF;
END
$policy$;
COMMIT;
