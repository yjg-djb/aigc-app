\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.specialist_db', :'expected_db', true),
       set_config('ido.specialist_web', :'web_role', true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.specialist_db') OR
    NOT EXISTS (SELECT FROM ido_agent_runtime.binding b JOIN pg_roles r ON r.rolname=b.web_role
      WHERE b.web_role=current_setting('ido.specialist_web')::name AND r.rolcanlogin AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole))
    OR NOT EXISTS (SELECT FROM pg_class WHERE oid='public.creative_materials'::regclass AND relrowsecurity)
    OR NOT EXISTS (SELECT FROM pg_namespace WHERE oid='ido_agent_runtime'::regnamespace AND nspowner=current_user::regrole)
 THEN RAISE EXCEPTION 'Wrong Web identity or material schema'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION ido_agent_runtime.viewer_active() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
 SELECT EXISTS(SELECT FROM ido_agent_runtime.binding b,public.profiles p
   WHERE b.web_role=session_user AND p.id=nullif(current_setting('app.account_id',true),'')::uuid
     AND p.account_domain='consumer' AND p.account_status='active');
$body$;
CREATE OR REPLACE FUNCTION ido_agent_runtime.owned_material(item uuid)
RETURNS TABLE(id uuid,owner_id uuid,name text,content_type text,byte_length integer,md5 text,
              object_key text,public_url text,state text,sha256 text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
 SELECT m.id,m.owner_id,m.name,m.content_type,m.byte_length,m.md5,m.object_key,m.public_url,m.state,m.sha256
 FROM public.creative_materials m WHERE m.owner_id=nullif(current_setting('app.account_id',true),'')::uuid
   AND m.id=item AND m.state<>'revoked' AND ido_agent_runtime.viewer_active();
$body$;
REVOKE ALL ON FUNCTION ido_agent_runtime.viewer_active(),ido_agent_runtime.owned_material(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_agent_runtime.viewer_active(),ido_agent_runtime.owned_material(uuid) TO :"web_role";
CREATE OR REPLACE FUNCTION ido_agent_runtime.source_members(kind text,actor uuid)
RETURNS TABLE(id uuid,sort_time timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
 SELECT q.id,q.sort_time FROM (
   SELECT j.id,j.completed_at sort_time FROM public.ai_generation_jobs j JOIN public.ai_agent_app_tasks a ON a.generation_id=j.id AND a.agent='creative'
    WHERE $1='work' AND j.user_id=$2 AND j.status='completed' AND EXISTS
     (SELECT FROM public.ai_design_confirmations c WHERE c.generation_id=j.id AND c.user_id=j.user_id)
   UNION ALL SELECT f.product_id,NULL::timestamptz FROM public.product_favorites f WHERE $1='favorite' AND f.user_id=$2
   UNION ALL SELECT c.id,NULL::timestamptz FROM public.cart_items c WHERE $1='cart' AND c.user_id=$2
 ) q WHERE $2=nullif(current_setting('app.account_id',true),'')::uuid AND ido_agent_runtime.viewer_active();
$body$;

CREATE OR REPLACE FUNCTION ido_agent_runtime.saved_display_source(target uuid,retention_checksum text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
DECLARE actor uuid:=nullif(current_setting('app.account_id',true),'')::uuid; relation regclass; answer jsonb;
BEGIN
 IF NOT ido_agent_runtime.viewer_active() THEN RETURN NULL; END IF;
 IF to_regnamespace('saved_work') IS NULL THEN relation:='public.ai_private_results'::regclass;
 ELSE
   IF (SELECT count(*) FROM saved_work.schema_version)<>1 OR NOT EXISTS
      (SELECT FROM saved_work.schema_version WHERE version=1 AND checksum=retention_checksum)
   THEN RAISE EXCEPTION 'SAVED_WORK_SCHEMA_REQUIRED'; END IF;
   relation:='saved_work.private_results'::regclass;
 END IF;
 -- Only the two fixed relations above are interpolated. The actor is the authenticated Web transaction.
 EXECUTE format($select$SELECT to_jsonb(row) FROM(
   SELECT r.object_key,r.sha256,r.storage_identity,r.byte_length,r.content_type,r.expires_at,r.expires_at::text expires_at_exact,
     s.brief_json,s.task_id,s.task_version,s.identity_sha256,s.quality_review_id FROM public.ai_generation_jobs j
   JOIN public.ai_agent_app_tasks a ON a.generation_id=j.id AND a.user_id=j.user_id AND a.agent='creative'
   JOIN public.ai_confirmed_design_sources s ON s.generation_id=j.id AND s.user_id=j.user_id
   JOIN %s r ON r.generation_id=j.id AND r.user_id=j.user_id
   WHERE j.id=$1 AND j.user_id=$2 AND j.status='completed' AND r.state='active' AND r.expires_at>clock_timestamp()
     AND r.sha256=s.asset_sha256 AND j.storage_path=r.object_key AND j.image_url='/api/ai/private-results/'||j.id::text||'/content'
     AND EXISTS(SELECT FROM public.ai_design_confirmations c WHERE c.generation_id=j.id AND c.user_id=j.user_id)
 ) row$select$,relation) INTO answer USING target,actor;
 RETURN answer;
END $body$;

CREATE OR REPLACE FUNCTION ido_agent_runtime.owned_catalog_source(kind text,target uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
 WITH actor AS (SELECT nullif(current_setting('app.account_id',true),'')::uuid id WHERE ido_agent_runtime.viewer_active()),
 relation AS (
   SELECT f.product_id,NULL::uuid variant_id,f.created_at,NULL::timestamptz updated_at,NULL::jsonb customization
     FROM public.product_favorites f,actor WHERE kind='favorite' AND f.product_id=target AND f.user_id=actor.id
   UNION ALL SELECT c.product_id,c.variant_id,c.created_at,c.updated_at,c.customization
     FROM public.cart_items c,actor WHERE kind='cart' AND c.id=target AND c.user_id=actor.id
 )
 SELECT to_jsonb(row) FROM (
   SELECT product.id product_id,product.name,product.catalog_attributes,product.metadata,product.category,
     product.updated_at::text product_updated_at,product.price_version,product.cover_url,variant.id variant_id,variant.image_url,
     variant.attributes variant_attributes,variant.updated_at::text variant_updated_at,variant.price_version variant_price_version,
     relation.created_at::text relation_created_at,relation.updated_at::text relation_updated_at,relation.customization,
     (SELECT count(*)::integer FROM public.product_variants v WHERE v.product_id=product.id) variant_count
   FROM relation JOIN public.products product ON product.id=relation.product_id JOIN public.stores store ON store.id=product.store_id
   LEFT JOIN public.product_variants variant ON variant.id=relation.variant_id AND variant.product_id=product.id
   WHERE (relation.variant_id IS NULL OR variant.id IS NOT NULL) AND product.status='active' AND product.resource_type='product'
     AND product.brand_rights_current AND product.ip_rights_current AND store.status='active' AND store.qualification_expires_at>clock_timestamp()
     and exists(
      select 1 from public.product_categories category
      where category.id=product.category_id and category.status='active' and category.allows_products=true and category.name=product.category
    )
    and (product.brand_id is null or exists(
      select 1 from public.policy_governance_resources brand
      where brand.id=product.brand_id and brand.resource_type='brand' and brand.status='active'
        and (product.ip_license_id is not null or brand.payload->>'owner_store_id'=product.store_id::text)
    ))
    and (product.ip_license_id is null or exists(
      select 1 from public.policy_governance_resources license
      where license.id=product.ip_license_id and license.resource_type='ip_license' and license.status='active'
        and license.payload->>'licensee_store_id'=product.store_id::text
        and (license.payload->>'starts_at')::timestamptz<=statement_timestamp()
        and (license.payload->>'expires_at')::timestamptz>statement_timestamp()
        and nullif(license.payload->>'brand_id','')::uuid is not distinct from product.brand_id
        and (jsonb_array_length(coalesce(license.payload->'channels','[]'::jsonb))=0 or coalesce(license.payload->'channels','[]'::jsonb)?'marketplace')
        and (jsonb_array_length(coalesce(license.payload->'category_ids','[]'::jsonb))=0 or product.category_id is not null and coalesce(license.payload->'category_ids','[]'::jsonb)?product.category_id::text)
    ))
 ) row;
$body$;
REVOKE ALL ON FUNCTION ido_agent_runtime.source_members(text,uuid),ido_agent_runtime.saved_display_source(uuid,text),ido_agent_runtime.owned_catalog_source(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_agent_runtime.source_members(text,uuid),ido_agent_runtime.saved_display_source(uuid,text),ido_agent_runtime.owned_catalog_source(text,uuid) TO :"web_role";
COMMIT;
