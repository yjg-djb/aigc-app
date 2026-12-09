\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.designer_target',:'expected_db',true),set_config('ido.designer_worker',:'ai_worker_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.designer_target') OR NOT EXISTS (
    SELECT FROM ido_agent_runtime.binding b JOIN pg_namespace n ON n.nspname='ido_agent_runtime'
    WHERE b.worker_role=current_setting('ido.designer_worker') AND n.nspowner=current_user::regrole
    AND obj_description(n.oid,'pg_namespace')='IDO 0149 independent AI scheduler v1')
 THEN RAISE EXCEPTION 'Wrong designer input installation target'; END IF;
END $guard$;

-- The caller holds the intent/session locks in the admission transaction. Every relation below
-- is selected from that specific live request; client-supplied product/material IDs are never accepted.
CREATE OR REPLACE FUNCTION ido_agent_runtime.designer_source(request_id uuid,actor uuid,session_key uuid,version_number integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE session_row public.ai_designer_sessions%ROWTYPE; bound_turn public.ai_designer_turns%ROWTYPE;
 bound_product uuid; catalog jsonb; previous jsonb; manufacturing jsonb; materials jsonb:='[]'::jsonb; latest uuid;
BEGIN
 SELECT rs.* INTO session_row FROM public.ai_designer_sessions rs JOIN public.profiles p ON p.id=rs.user_id AND p.account_status='active'
 WHERE rs.user_id=actor AND rs.id=session_key AND rs.version=version_number FOR SHARE OF rs,p;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT last_turn.* INTO bound_turn FROM public.ai_designer_turns last_turn WHERE last_turn.session_id=session_row.id AND last_turn.user_id=session_row.user_id
 ORDER BY last_turn.created_at DESC,last_turn.id DESC LIMIT 1 FOR SHARE;
 IF NOT FOUND OR bound_turn.state<>'completed' THEN RETURN NULL; END IF;
 IF request_id IS NOT NULL AND (bound_turn.id<>request_id OR bound_turn.expected_version+1<>version_number) THEN RETURN NULL; END IF;
 IF bound_turn.expected_version+1<>version_number THEN bound_turn:=NULL; END IF;
 bound_product:=(session_row.template->>'productId')::uuid;
 IF bound_product IS NOT NULL THEN
   SELECT jsonb_build_object('productId',product.id,'storeId',product.store_id,'productType',coalesce(nullif(product.category,''),'product'),
     'address',product.cover_url,'attributes',jsonb_build_object('try_on_slot',product.catalog_attributes->'try_on_slot','product_type',product.catalog_attributes->'product_type'),
     'metadata',jsonb_build_object('try_on_slot',product.metadata->'try_on_slot'),
     'variants',coalesce((SELECT jsonb_agg(jsonb_build_object('id',v.id,'name',v.name,'image_url',v.image_url,'attributes',v.attributes,'stock',v.stock,'sale_paused',(coalesce(v.manufacturing_spec->>'sale_paused','false')='true')) ORDER BY v.created_at,v.id) FROM public.product_variants v WHERE v.product_id=product.id),'[]'::jsonb)) INTO catalog
   FROM public.products product JOIN public.stores store ON store.id=product.store_id
   WHERE product.id=bound_product AND product.status='active' AND product.customizable AND product.brand_rights_current AND product.ip_rights_current
     AND store.status='active' AND store.qualification_expires_at>clock_timestamp()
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
   FOR SHARE OF product,store;
   IF catalog IS NOT NULL THEN
   SELECT to_jsonb(source) INTO manufacturing FROM (select t.status template_status,t.fixed_attributes,t.editable_attributes,t.manufacturing_rules,
      m.status profile_status,m.materials,m.process,m.limitations,c.manufacturing_requirements
    from public.products p join public.stores s on s.id=p.store_id and s.status='active'
    left join public.product_templates t on t.product_id=p.id and t.store_id=p.store_id and t.status='active'
    left join public.manufacturing_profiles m on m.store_id=p.store_id and m.status='active'
    left join public.product_categories c on c.id=p.category_id and c.status='active'
    where p.id=bound_product and p.status='active' and p.customizable) source;
   END IF;
 END IF;
 SELECT g.id INTO latest FROM public.ai_designer_generations g WHERE g.session_id=session_row.id AND g.user_id=session_row.user_id
 ORDER BY g.created_at DESC,g.id DESC LIMIT 1;
 SELECT jsonb_build_object('taskId',c.task_id,'brief',c.brief_json::jsonb,'productType',j.input->'creative_agent'->'creative'->>'product_type','variantId',g.snapshot#>>'{referenceCatalog,variantId}') INTO previous
 FROM public.ai_designer_generations g JOIN public.ai_confirmed_design_sources c ON c.generation_id=g.id AND c.user_id=g.user_id AND c.project_id=g.session_id
 JOIN public.ai_generation_jobs j ON j.id=c.generation_id AND j.status='completed' AND j.user_id=g.user_id
 WHERE g.id=latest AND g.session_id=session_row.id AND g.user_id=session_row.user_id AND g.session_version<session_row.version FOR SHARE OF c,j;
 IF jsonb_typeof(bound_turn.input->'referenceMaterialIds')='array' AND jsonb_array_length(bound_turn.input->'referenceMaterialIds') BETWEEN 1 AND 3 THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'contentType',m.content_type)),'[]'::jsonb) INTO materials
   FROM public.creative_materials m WHERE m.id IN (SELECT v::uuid FROM jsonb_array_elements_text(bound_turn.input->'referenceMaterialIds') v)
   AND m.state='ready' AND (m.owner_id=session_row.user_id OR EXISTS(SELECT FROM public.platform_ip_materials ip
     WHERE ip.material_id=m.id AND ip.enabled AND ip.rights_expires_at>clock_timestamp()));
 END IF;
 RETURN jsonb_build_object('id',session_row.id,'owner',session_row.user_id,'version',session_row.version,'template',session_row.template,'attributes',session_row.attributes,'design',session_row.design,
  'turn',jsonb_build_object('manufacturing',bound_turn.input->'manufacturing','attributes',bound_turn.input->'attributes','referenceMaterialIds',bound_turn.input->'referenceMaterialIds'),
  'catalog',catalog,'previous',previous,'manufacturing',manufacturing,'materials',materials);
END $fn$;
REVOKE ALL ON FUNCTION ido_agent_runtime.designer_source(uuid,uuid,uuid,integer) FROM PUBLIC;
CREATE OR REPLACE FUNCTION ido_agent_runtime.designer_input(request_id uuid,actor uuid,session_key uuid,version_number integer,price text,scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
 IF NOT EXISTS(SELECT FROM ido_agent_runtime.designer_pending(request_id,actor,session_key,price,scope) i
   WHERE i.id=request_id AND i.user_id=actor AND i.session_id=session_key AND i.expected_version+1=version_number AND i.state='pending') THEN RETURN NULL; END IF;
 RETURN ido_agent_runtime.designer_source(request_id,actor,session_key,version_number);
END $fn$;
REVOKE ALL ON FUNCTION ido_agent_runtime.designer_input(uuid,uuid,uuid,integer,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_agent_runtime.designer_input(uuid,uuid,uuid,integer,text,text) TO :"ai_worker_role";
COMMIT;
