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

SELECT set_config('ido.patch.ops',:'operations_role',true), set_config('ido.patch.book',:'management_role',true);
DO $guard$
DECLARE ops name:=current_setting('ido.patch.ops'); book name:=current_setting('ido.patch.book');
BEGIN
 IF ops=book OR (SELECT count(*) FROM pg_roles WHERE rolname IN(ops,book) AND NOT rolsuper AND NOT rolbypassrls)<>2
    OR NOT has_function_privilege(ops,'ido_management_ops.platform_actor(text)','EXECUTE')
    OR NOT has_function_privilege(book,'ido_management_book.capability(text)','EXECUTE')
    OR has_table_privilege(ops,'public.crowdfunding_campaigns','UPDATE')
    OR has_table_privilege(book,'public.designer_order_deliveries','SELECT') THEN
   RAISE EXCEPTION 'Unexpected management role bindings or grants';
 END IF;
END $guard$;

-- All additions are versioned or brand new. A name collision aborts the entire patch.
CREATE SCHEMA ido_catalog_review_v2;
REVOKE ALL ON SCHEMA ido_catalog_review_v2 FROM PUBLIC;
COMMENT ON SCHEMA ido_catalog_review_v2 IS 'management-review-d5256a4ce/v1';
CREATE VIEW ido_catalog_review_v2.products WITH(security_barrier=true) AS
 SELECT v.*,p.delivery_min_days,p.delivery_max_days,p.shipping_method,p.shipping_fee
 FROM ido_catalog_review.products v JOIN public.products p ON p.id=v.id;
CREATE VIEW ido_catalog_review_v2.stores WITH(security_barrier=true) AS
 SELECT v.*,s.status,s.qualification_type,s.qualification_expires_at
 FROM ido_catalog_review.stores v JOIN public.stores s ON s.id=v.id;
CREATE VIEW ido_catalog_review_v2.product_review_versions WITH(security_barrier=true) AS
 SELECT * FROM ido_catalog_review.product_review_versions;
CREATE VIEW ido_catalog_review_v2.product_variants WITH(security_barrier=true) AS
 SELECT * FROM ido_catalog_review.product_variants;
CREATE VIEW ido_catalog_review_v2.product_templates WITH(security_barrier=true) AS
 SELECT id,store_id,product_id,status,title,fixed_attributes,editable_attributes,manufacturing_rules
 FROM public.product_templates WHERE EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.catalog.read'));
CREATE VIEW ido_catalog_review_v2.manufacturing_profiles WITH(security_barrier=true) AS
 SELECT id,store_id,status,process,materials FROM public.manufacturing_profiles
 WHERE EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.catalog.read'));
CREATE VIEW ido_catalog_review_v2.policy_governance_resources WITH(security_barrier=true) AS
 SELECT id,resource_type,status,jsonb_build_object('name',payload->'name','owner_entity_name',payload->'owner_entity_name',
 'ip_name',payload->'ip_name','licensor_name',payload->'licensor_name','license_reference',payload->'license_reference',
 'expires_at',payload->'expires_at') payload FROM public.policy_governance_resources
 WHERE resource_type IN ('brand','ip_license') AND EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.catalog.read'));
GRANT USAGE ON SCHEMA ido_catalog_review_v2 TO :"operations_role";
GRANT SELECT ON ido_catalog_review_v2.products,ido_catalog_review_v2.stores,ido_catalog_review_v2.product_review_versions,
 ido_catalog_review_v2.product_variants,ido_catalog_review_v2.product_templates,ido_catalog_review_v2.manufacturing_profiles,
 ido_catalog_review_v2.policy_governance_resources TO :"operations_role";

CREATE VIEW ido_management_ops.review_manufacturing WITH(security_barrier=true) AS
 SELECT id,store_id,status,version,created_at,updated_at,equipment,process,materials,limitations,quality_checks
 FROM public.manufacturing_profiles WHERE EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.merchant.read'));
CREATE VIEW ido_management_ops.publication_review_items WITH(security_barrier=true) AS
 SELECT v.*,c.publication_review_note,c.content_kind,c.related_product_ids,c.publication_reviewed_at
 FROM ido_management_ops.creation_projects v JOIN public.creation_projects c ON c.id=v.id;
GRANT SELECT ON ido_management_ops.review_manufacturing,ido_management_ops.publication_review_items TO :"operations_role";

-- Only a compact projection is visible in the order list. Never expose a storage key or user prompt.
CREATE VIEW ido_platform_book.designer_order_deliveries WITH(security_barrier=true) AS
 SELECT d.order_item_id,d.design_version_id,jsonb_build_object(
   'resolved_process',g.snapshot#>>'{command,input,designer_origin,resolved_process}',
   'quote',jsonb_build_object('basePriceMinor',v.value#>'{quote,basePriceMinor}',
   'customizationFeeMinor',v.value#>'{quote,customizationFeeMinor}',
   'realtimeBreakdown',v.value#>'{quote,realtimeBreakdown}',
   'rules',jsonb_build_object('mode',v.value#>'{quote,rules,mode}')))::text snapshot_json
 FROM public.designer_order_deliveries d
 CROSS JOIN LATERAL (SELECT d.snapshot_json::jsonb AS value) v
 LEFT JOIN public.ai_designer_generations g ON g.id=CASE WHEN v.value#>>'{source,generationId}' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
   THEN (v.value#>>'{source,generationId}')::uuid END AND g.user_id=d.user_id
 WHERE EXISTS(SELECT FROM ido_management_book.capability('platform.orders.read'));
GRANT SELECT ON ido_platform_book.designer_order_deliveries TO :"management_role";

-- The management socket requests one immutable record at a time, with RBAC before and after object IO.
CREATE FUNCTION ido_management_book.platform_delivery(item_id uuid)
RETURNS TABLE(order_id uuid,order_item_id uuid,user_id uuid,design_version_id uuid,store_id uuid,snapshot_json text,snapshot_sha256 text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT d.order_id,d.order_item_id,d.user_id,d.design_version_id,i.store_id,d.snapshot_json,d.snapshot_sha256
 FROM ido_management_book.capability('platform.orders.read') a
 JOIN public.order_items i ON i.id=item_id
 JOIN public.orders o ON o.id=i.order_id
 JOIN public.order_fulfillments f ON f.id=i.fulfillment_id AND f.store_id=i.store_id AND f.order_id=o.id
 JOIN public.designer_order_deliveries d ON (d.order_id,d.order_item_id,d.user_id)=(o.id,i.id,o.user_id)
$sql$;
REVOKE ALL ON FUNCTION ido_management_book.platform_delivery(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_book.platform_delivery(uuid) TO :"management_role";

CREATE FUNCTION ido_management_ops.filtered_campaign_queue(bucket text) RETURNS TABLE(item jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT ido_management_ops.campaign_view(c,s)||jsonb_build_object('checks',jsonb_build_object(
 'store_open',s.status='active' AND s.qualification_expires_at>statement_timestamp(),
 'category_open',EXISTS(SELECT FROM public.product_categories k WHERE k.name=c.category AND k.status='active' AND k.allows_products),
 'store_live',(SELECT count(*) FROM public.crowdfunding_campaigns other WHERE other.store_id=c.store_id AND other.status='live')))
 FROM public.crowdfunding_campaigns c JOIN public.stores s ON s.id=c.store_id
 WHERE EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.market.read'))
 AND CASE bucket WHEN 'live' THEN c.status IN ('live','succeeded')
   WHEN 'ended' THEN c.status IN ('priced','failed','cancelled','rejected')
   WHEN 'all' THEN c.status<>'draft' ELSE false END
 ORDER BY CASE WHEN bucket='live' THEN c.ends_at END ASC NULLS LAST,
   CASE WHEN bucket<>'live' THEN c.updated_at END DESC,c.id DESC LIMIT 100
$sql$;
CREATE FUNCTION ido_management_ops.cancel_campaign(target uuid,expected integer,reason text)
RETURNS TABLE(outcome text,item jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE actor uuid; prior public.crowdfunding_campaigns%ROWTYPE; changed public.crowdfunding_campaigns%ROWTYPE;
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.market.manage');
 IF actor IS NULL THEN RAISE EXCEPTION 'Platform role required' USING ERRCODE='42501'; END IF;
 IF reason IS NULL OR char_length(trim(reason)) NOT BETWEEN 2 AND 300 OR expected IS NULL OR target IS NULL THEN
   RAISE EXCEPTION 'Invalid cancellation' USING ERRCODE='22023';
 END IF;
 SELECT * INTO prior FROM public.crowdfunding_campaigns WHERE id=target FOR UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb; RETURN; END IF;
 IF prior.version IS DISTINCT FROM expected THEN RETURN QUERY SELECT 'stale',NULL::jsonb; RETURN; END IF;
 IF prior.status NOT IN ('live','succeeded') THEN RETURN QUERY SELECT 'state',NULL::jsonb; RETURN; END IF;
 UPDATE public.crowdfunding_campaigns SET status='cancelled',review_note=trim(reason),reviewed_by=actor,reviewed_at=now(),
   ends_at=least(coalesce(ends_at,statement_timestamp()),statement_timestamp()),pricing_deadline=null,
   version=version+1,updated_at=now() WHERE id=target RETURNING * INTO STRICT changed;
 INSERT INTO public.crowdfunding_events(campaign_id,actor_id,actor_role,action,from_status,to_status,note)
 VALUES (target,actor,'platform','platform_cancel',prior.status,'cancelled',trim(reason));
 RETURN QUERY SELECT 'ok',ido_management_ops.campaign_view(changed,s) FROM public.stores s WHERE s.id=changed.store_id;
END $fn$;
REVOKE ALL ON FUNCTION ido_management_ops.filtered_campaign_queue(text),ido_management_ops.cancel_campaign(uuid,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.filtered_campaign_queue(text),ido_management_ops.cancel_campaign(uuid,integer,text) TO :"operations_role";

-- Preserve legacy category locks, optimistic concurrency, idempotency and before/after audit records.
CREATE VIEW ido_management_ops.managed_categories_v2 WITH (security_barrier=true) AS
 SELECT c.id,c.name,c.slug,c.allows_products,c.status,c.sort_order,c.manufacturing_requirements,
 to_char(c.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') updated_at,
 (SELECT count(*) FROM public.products p WHERE p.category_id=c.id) product_count,
 (SELECT count(*) FROM public.products p WHERE p.category_id=c.id AND p.status='active') live_product_count
 FROM public.product_categories c WHERE current_setting('ido.book.scope',true) IN ('platform.catalog.read','platform.catalog.manage')
 AND EXISTS(SELECT FROM ido_management_ops.platform_actor(current_setting('ido.book.scope',true)));
GRANT SELECT ON ido_management_ops.managed_categories_v2 TO :"operations_role";

CREATE FUNCTION ido_management_ops.change_category_v2(command text,target uuid,payload jsonb,fingerprint text)
RETURNS TABLE(result text,item jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE actor uuid; event_id text; existing public.platform_admin_audit_events%ROWTYPE;
 original jsonb; changed jsonb; wanted_name text; wanted_status text; allowed boolean; priority integer;
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.catalog.manage');
 IF actor IS NULL THEN RETURN QUERY SELECT 'denied',NULL::jsonb; RETURN; END IF;
 IF target IS NULL OR command NOT IN ('create','update') OR fingerprint IS NULL OR fingerprint !~ '^[0-9a-f]{64}$'
 OR nullif(trim(payload->>'reason'),'') IS NULL OR nullif(payload->>'idempotencyKey','')::uuid IS NULL THEN
 RETURN QUERY SELECT 'invalid',NULL::jsonb; RETURN; END IF;
 event_id:='category:'||(payload->>'idempotencyKey')::uuid;
 PERFORM pg_advisory_xact_lock(hashtextextended(event_id,0));
 SELECT * INTO existing FROM public.platform_admin_audit_events WHERE source_event_key=event_id;
 IF FOUND THEN
  IF existing.actor_id IS DISTINCT FROM actor OR existing.resource_type IS DISTINCT FROM 'product_category'
   OR existing.resource_id IS DISTINCT FROM target::text OR existing.action IS DISTINCT FROM 'product_category.'||command
   OR existing.metadata->>'fingerprint' IS DISTINCT FROM fingerprint THEN RETURN QUERY SELECT 'conflict',NULL::jsonb; RETURN; END IF;
  SELECT to_jsonb(v) INTO changed FROM ido_management_ops.managed_categories_v2 v WHERE v.id=target;
  RETURN QUERY SELECT CASE WHEN changed IS NULL THEN 'missing' ELSE 'ok' END,changed; RETURN;
 END IF;
 IF command='update' THEN
  PERFORM 1 FROM public.product_categories WHERE id=target FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb; RETURN; END IF;
  SELECT to_jsonb(v) INTO STRICT original FROM ido_management_ops.managed_categories_v2 v WHERE v.id=target;
  IF (original->>'updated_at') IS DISTINCT FROM (payload->>'expectedUpdatedAt') THEN RETURN QUERY SELECT 'stale',NULL::jsonb; RETURN; END IF;
 END IF;
 wanted_name:=coalesce(payload->>'name',original->>'name');
 wanted_status:=coalesce(payload->>'status',original->>'status','active');
 allowed:=coalesce((payload->>'allowsProducts')::boolean,(original->>'allows_products')::boolean);
 priority:=coalesce((payload->>'sortOrder')::integer,(original->>'sort_order')::integer);
 IF wanted_name IS NULL OR wanted_status NOT IN ('active','disabled') OR allowed IS NULL OR priority IS NULL THEN RETURN QUERY SELECT 'invalid',NULL::jsonb; RETURN; END IF;
 IF command='update' AND wanted_name<>original->>'name' AND (original->>'product_count')::bigint>0 THEN RETURN QUERY SELECT 'rename',original; RETURN; END IF;
 -- Case-insensitive uniqueness is part of the existing service contract.
 PERFORM pg_advisory_xact_lock(hashtextextended('category-name:'||lower(wanted_name),0));
 IF EXISTS(SELECT FROM public.product_categories c WHERE lower(c.name)=lower(wanted_name) AND (command='create' OR c.id<>target)) THEN RETURN QUERY SELECT 'duplicate',NULL::jsonb; RETURN; END IF;
 IF command='update' AND (original->>'live_product_count')::bigint>0 AND ((wanted_status='disabled' AND original->>'status'='active')
 OR (NOT allowed AND (original->>'allows_products')::boolean)) AND NOT coalesce((payload->>'confirmHidesLiveProducts')::boolean,false) THEN
 RETURN QUERY SELECT 'hide',original; RETURN; END IF;
 BEGIN
  IF command='create' THEN
   INSERT INTO public.product_categories(id,name,slug,allows_products,status,sort_order,manufacturing_requirements)
   VALUES(target,wanted_name,payload->>'slug',allowed,'active',priority,coalesce(nullif(payload->'manufacturingRequirements','null'::jsonb),'{}'::jsonb));
  ELSE
   UPDATE public.product_categories SET name=wanted_name,status=wanted_status,allows_products=allowed,sort_order=priority,
     manufacturing_requirements=coalesce(nullif(payload->'manufacturingRequirements','null'::jsonb),manufacturing_requirements),updated_at=clock_timestamp() WHERE id=target;
  END IF;
 EXCEPTION WHEN unique_violation THEN RETURN QUERY SELECT 'duplicate',NULL::jsonb; RETURN;
 END;
 SELECT to_jsonb(v) INTO STRICT changed FROM ido_management_ops.managed_categories_v2 v WHERE v.id=target;
 INSERT INTO public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
 VALUES(actor,'platform.catalog.manage','product_category.'||command,'product_category',target::text,event_id,payload->>'reason',coalesce(original,'{}'),changed,jsonb_build_object('fingerprint',fingerprint));
 RETURN QUERY SELECT 'ok',changed;
END $fn$;
REVOKE ALL ON FUNCTION ido_management_ops.change_category_v2(text,uuid,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.change_category_v2(text,uuid,jsonb,text) TO :"operations_role";
COMMIT;
