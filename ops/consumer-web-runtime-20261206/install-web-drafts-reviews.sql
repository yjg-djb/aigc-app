\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.writes_role', :'web_role', true), set_config('ido.writes_db', :'expected_db', true) \gset
DO $validate$
DECLARE target name := current_setting('ido.writes_role');
BEGIN
 IF current_database()<>current_setting('ido.writes_db')
   OR NOT has_function_privilege(target,'ido_consumer_identity.synchronize(uuid,text,text,text,text,text,boolean,boolean)','EXECUTE')
   OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=target AND rolcanlogin AND NOT(rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 THEN RAISE EXCEPTION 'Expected the isolated consumer role in the selected database'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='ido_consumer_write_owner') THEN
   IF NOT EXISTS(SELECT 1 FROM pg_namespace n,pg_roles r WHERE n.nspname='ido_consumer_writes' AND n.nspowner=current_user::regrole
     AND obj_description(n.oid,'pg_namespace')='ido-consumer-writes-v1' AND r.rolname='ido_consumer_write_owner'
     AND NOT(r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolinherit)
     AND NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid)) THEN
     RAISE EXCEPTION 'Existing role does not belong to this database release';
   END IF;
 ELSE
   IF to_regnamespace('ido_consumer_writes') IS NOT NULL THEN RAISE EXCEPTION 'Unexpected schema already exists'; END IF;
   CREATE ROLE ido_consumer_write_owner NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
 END IF;
END
$validate$;
CREATE SCHEMA IF NOT EXISTS ido_consumer_writes;
COMMENT ON SCHEMA ido_consumer_writes IS 'ido-consumer-writes-v1';
REVOKE ALL ON SCHEMA ido_consumer_writes FROM PUBLIC;
GRANT USAGE,CREATE ON SCHEMA ido_consumer_writes TO ido_consumer_write_owner;
GRANT USAGE ON SCHEMA public TO ido_consumer_write_owner;
GRANT SELECT(id,display_name,account_status),UPDATE(updated_at) ON public.profiles TO ido_consumer_write_owner;
GRANT SELECT(id,user_id,status,order_no,currency,completed_at,updated_at),UPDATE(updated_at) ON public.orders TO ido_consumer_write_owner;
GRANT SELECT(id,order_id,store_id,fulfillment_id,product_id,variant_id,product_name,product_image,quantity,line_total) ON public.order_items TO ido_consumer_write_owner;
GRANT SELECT(id,order_id,store_id,status,completed_at,updated_at) ON public.order_fulfillments TO ido_consumer_write_owner;
GRANT SELECT(order_id,order_item_id,fulfillment_id,status) ON public.after_sale_requests TO ido_consumer_write_owner;
GRANT SELECT,INSERT(id,product_id,reviewer_name,rating,body,status) ON public.product_reviews TO ido_consumer_write_owner;
GRANT SELECT,INSERT(order_item_id,order_id,user_id,review_id,moderation_status,source_event_key,request_fingerprint) ON public.order_item_reviews TO ido_consumer_write_owner;
GRANT SELECT(id,status,brand_rights_current,ip_rights_current,store_id,category_id,category,brand_id,ip_license_id) ON public.products TO ido_consumer_write_owner;
GRANT SELECT(product_id,manufacturing_spec) ON public.product_variants TO ido_consumer_write_owner;
GRANT SELECT(id,status,qualification_expires_at) ON public.stores TO ido_consumer_write_owner;
GRANT SELECT(id,status,allows_products,name) ON public.product_categories TO ido_consumer_write_owner;
GRANT SELECT(id,resource_type,status,payload) ON public.policy_governance_resources TO ido_consumer_write_owner;
GRANT SELECT(id,owner_id,state,content_type,public_url,sha256) ON public.creative_materials TO ido_consumer_write_owner;
GRANT INSERT(id,project_id,asset_type,url,metadata) ON public.creation_assets TO ido_consumer_write_owner;
GRANT SELECT ON public.creation_projects,public.content_publication_events TO ido_consumer_write_owner;
GRANT INSERT(user_id,product_id,title,payload,status,content_kind,publication_status,moderation_status,visibility),
 UPDATE(title,public_title,public_body,payload,related_product_ids,publication_version,publication_status,status,visibility,published_at,updated_at,cover_asset_ref,video_asset_ref)
 ON public.creation_projects TO ido_consumer_write_owner;
GRANT INSERT(creation_id,actor_id,actor_role,action,from_status,to_status,from_version,to_version,reason,policy_decision,source_event_key,request_fingerprint,metadata)
 ON public.content_publication_events TO ido_consumer_write_owner;
CREATE OR REPLACE FUNCTION ido_consumer_writes.lock_profile()
RETURNS TABLE(display_name text,account_status text) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
 SELECT p.display_name,p.account_status FROM public.profiles p WHERE p.id=nullif(current_setting('app.account_id',true),'')::uuid FOR SHARE OF p
$fn$;
CREATE OR REPLACE FUNCTION ido_consumer_writes.link_draft_material(project uuid,material uuid)
RETURNS TABLE(public_url text,content_type text) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE actor uuid:=nullif(current_setting('app.account_id',true),'')::uuid; m record;
BEGIN
 IF NOT EXISTS(SELECT FROM public.creation_projects p JOIN public.profiles a ON a.id=p.user_id WHERE p.id=project AND p.user_id=actor
   AND p.visibility='private' AND p.publication_status='draft' AND a.account_status='active' FOR UPDATE OF p) THEN RETURN; END IF;
 SELECT c.public_url,c.content_type,c.sha256 INTO m FROM public.creative_materials c WHERE c.id=material AND c.owner_id=actor AND c.state='ready';
 IF NOT FOUND THEN RETURN; END IF;
 INSERT INTO public.creation_assets(id,project_id,asset_type,url,metadata) VALUES(gen_random_uuid(),project,
   CASE WHEN m.content_type LIKE 'video/%' THEN 'video' ELSE 'image' END,m.public_url,jsonb_build_object('materialId',material,'sha256',m.sha256));
 RETURN QUERY SELECT m.public_url::text,m.content_type::text;
END
$fn$;
CREATE OR REPLACE FUNCTION ido_consumer_writes.lock_order(target uuid)
RETURNS TABLE(id text,order_no text,status text) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
 SELECT o.id::text,o.order_no,o.status FROM public.orders o WHERE o.id=target AND o.user_id=nullif(current_setting('app.account_id',true),'')::uuid FOR SHARE OF o
$fn$;
CREATE OR REPLACE FUNCTION ido_consumer_writes.lock_creation(target uuid)
RETURNS SETOF public.creation_projects LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
 SELECT p.* FROM public.creation_projects p WHERE p.id=target AND p.user_id=nullif(current_setting('app.account_id',true),'')::uuid FOR UPDATE OF p
$fn$;
-- Matches productPolicyAuthorityPredicate used for the public marketplace.
CREATE OR REPLACE VIEW ido_consumer_writes.linkable_product_ids WITH(security_barrier=true) AS
 SELECT product.id FROM public.products product JOIN public.stores store ON store.id=product.store_id
 WHERE product.status='active' AND product.brand_rights_current AND product.ip_rights_current AND store.status='active' AND store.qualification_expires_at>statement_timestamp()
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
    and (
      not exists(select 1 from public.product_variants v_any where v_any.product_id=product.id)
      or exists(select 1 from public.product_variants v_active where v_active.product_id=product.id and coalesce(v_active.manufacturing_spec->>'sale_paused','false')<>'true')
    );
CREATE OR REPLACE VIEW ido_consumer_writes.own_creations WITH(security_barrier=true) AS SELECT p.* FROM public.creation_projects p WHERE p.user_id=nullif(current_setting('app.account_id',true),'')::uuid;
CREATE OR REPLACE VIEW ido_consumer_writes.private_drafts WITH(security_barrier=true) AS
 SELECT p.* FROM public.creation_projects p WHERE p.user_id=nullif(current_setting('app.account_id',true),'')::uuid
 AND p.visibility='private' AND p.publication_status='draft' AND p.moderation_status='active' WITH LOCAL CHECK OPTION;
CREATE OR REPLACE VIEW ido_consumer_writes.draft_edits WITH(security_barrier=true) AS
 SELECT e.* FROM public.content_publication_events e WHERE e.actor_id=nullif(current_setting('app.account_id',true),'')::uuid
 AND e.actor_role='consumer' AND e.action='draft_update' AND e.from_status='draft' AND e.to_status='draft'
 AND EXISTS(SELECT 1 FROM public.creation_projects p WHERE p.id=e.creation_id AND p.user_id=e.actor_id) WITH LOCAL CHECK OPTION;
CREATE OR REPLACE VIEW ido_consumer_writes.review_items WITH(security_barrier=true) AS
 SELECT i.id,i.order_id,i.store_id,i.fulfillment_id,i.product_id,i.variant_id,i.product_name,i.product_image,i.quantity,i.line_total
 FROM public.order_items i JOIN public.orders o ON o.id=i.order_id WHERE o.user_id=nullif(current_setting('app.account_id',true),'')::uuid;
CREATE OR REPLACE VIEW ido_consumer_writes.review_fulfillments WITH(security_barrier=true) AS
 SELECT f.id,f.order_id,f.store_id,f.status,f.completed_at,f.updated_at FROM public.order_fulfillments f JOIN public.orders o ON o.id=f.order_id
 WHERE o.user_id=nullif(current_setting('app.account_id',true),'')::uuid;
CREATE OR REPLACE VIEW ido_consumer_writes.visible_reviews WITH(security_barrier=true) AS
 SELECT p.id,p.product_id,p.reviewer_name,p.rating,p.body,p.status,p.published_at FROM public.product_reviews p
 WHERE p.status='active' OR EXISTS(SELECT 1 FROM public.order_item_reviews r WHERE r.review_id=p.id AND r.user_id=nullif(current_setting('app.account_id',true),'')::uuid);
CREATE OR REPLACE FUNCTION ido_consumer_writes.submit_review(target_order uuid,target_item uuid,review uuid,stars integer,description text,anonymous boolean,held boolean,event_key text,fingerprint text)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE owner_id uuid:=nullif(current_setting('app.account_id',true),'')::uuid; item record; buyer record; entry_time timestamptz; effective_held boolean:=held; review_risk record;
BEGIN
 SELECT * INTO STRICT buyer FROM ido_consumer_writes.lock_profile();
 IF buyer.account_status<>'active' OR owner_id IS NULL OR event_key NOT LIKE 'order-review:'||owner_id::text||':%'
   OR fingerprint !~ '^[a-f0-9]{64}$' OR stars NOT BETWEEN 1 AND 5 OR description IS NULL OR anonymous IS NULL OR held IS NULL
 THEN RAISE EXCEPTION 'Unaccepted order review'; END IF;
 SELECT i.product_id INTO STRICT item FROM public.orders o JOIN public.order_items i ON i.order_id=o.id
 WHERE o.id=target_order AND o.user_id=owner_id AND o.status='completed' AND i.id=target_item AND i.product_id IS NOT NULL
 AND ((i.fulfillment_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.order_fulfillments f WHERE f.id=i.fulfillment_id AND f.order_id=o.id AND f.status='completed'))
   OR (i.fulfillment_id IS NULL AND (EXISTS(SELECT 1 FROM public.order_fulfillments f WHERE f.order_id=o.id AND f.store_id=i.store_id AND f.status='completed')
     OR NOT EXISTS(SELECT 1 FROM public.order_fulfillments f WHERE f.order_id=o.id))))
 AND NOT EXISTS(SELECT 1 FROM public.after_sale_requests s WHERE s.order_id=o.id AND s.status='refund_confirmed'
   AND (s.order_item_id=i.id OR (s.order_item_id IS NULL AND i.fulfillment_id IS NOT NULL AND s.fulfillment_id=i.fulfillment_id))) FOR SHARE OF o;
 IF to_regprocedure('ido_trust.evaluate_review_risk(uuid,uuid,integer)') IS NOT NULL THEN
   SELECT * INTO review_risk FROM ido_trust.evaluate_review_risk(target_order, target_item, stars);
   IF coalesce(review_risk.blocked_self_dealing, false) THEN
     RAISE EXCEPTION 'Self-dealing review forbidden' USING ERRCODE='P4230';
   END IF;
   IF coalesce(review_risk.require_moderation, false) THEN
     effective_held := true;
   END IF;
 END IF;
 INSERT INTO public.product_reviews(id,product_id,reviewer_name,rating,body,status)
 VALUES(review,item.product_id,CASE WHEN anonymous THEN '匿名买家' ELSE coalesce(nullif(btrim(buyer.display_name),''),'具象用户') END,stars,description,CASE WHEN effective_held THEN 'hidden' ELSE 'active' END)
 RETURNING published_at INTO entry_time;
 INSERT INTO public.order_item_reviews(order_item_id,order_id,user_id,review_id,moderation_status,source_event_key,request_fingerprint)
 VALUES(target_item,target_order,owner_id,review,CASE WHEN effective_held THEN 'pending_review' ELSE 'active' END,event_key,fingerprint);
 RETURN entry_time;
END
$fn$;
ALTER FUNCTION ido_consumer_writes.lock_profile() OWNER TO ido_consumer_write_owner;
ALTER FUNCTION ido_consumer_writes.link_draft_material(uuid,uuid) OWNER TO ido_consumer_write_owner;
ALTER FUNCTION ido_consumer_writes.lock_order(uuid) OWNER TO ido_consumer_write_owner;
ALTER FUNCTION ido_consumer_writes.lock_creation(uuid) OWNER TO ido_consumer_write_owner;
ALTER FUNCTION ido_consumer_writes.submit_review(uuid,uuid,uuid,integer,text,boolean,boolean,text,text) OWNER TO ido_consumer_write_owner;
ALTER VIEW ido_consumer_writes.linkable_product_ids OWNER TO ido_consumer_write_owner;
ALTER VIEW ido_consumer_writes.own_creations OWNER TO ido_consumer_write_owner;
ALTER VIEW ido_consumer_writes.private_drafts OWNER TO ido_consumer_write_owner;
ALTER VIEW ido_consumer_writes.draft_edits OWNER TO ido_consumer_write_owner;
ALTER VIEW ido_consumer_writes.review_items OWNER TO ido_consumer_write_owner;
ALTER VIEW ido_consumer_writes.review_fulfillments OWNER TO ido_consumer_write_owner;
ALTER VIEW ido_consumer_writes.visible_reviews OWNER TO ido_consumer_write_owner;
REVOKE CREATE ON SCHEMA ido_consumer_writes FROM ido_consumer_write_owner;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ido_consumer_writes FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA ido_consumer_writes FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_consumer_writes,content_mutation_receipts TO :"web_role";
GRANT EXECUTE ON FUNCTION ido_consumer_writes.link_draft_material(uuid,uuid),ido_consumer_writes.lock_profile(),ido_consumer_writes.lock_order(uuid),ido_consumer_writes.lock_creation(uuid),ido_consumer_writes.submit_review(uuid,uuid,uuid,integer,text,boolean,boolean,text,text) TO :"web_role";
GRANT SELECT ON ido_consumer_writes.linkable_product_ids,ido_consumer_writes.own_creations,ido_consumer_writes.private_drafts,ido_consumer_writes.draft_edits,ido_consumer_writes.review_items,ido_consumer_writes.review_fulfillments,ido_consumer_writes.visible_reviews TO :"web_role";
GRANT INSERT(user_id,product_id,title,payload,status,content_kind,publication_status,moderation_status,visibility),
 UPDATE(title,public_title,public_body,payload,related_product_ids,publication_version,publication_status,status,visibility,published_at,updated_at,cover_asset_ref,video_asset_ref)
 ON ido_consumer_writes.private_drafts TO :"web_role";
DO $trust_write_grants$
BEGIN
 IF to_regnamespace('ido_trust') IS NOT NULL THEN
   GRANT USAGE ON SCHEMA ido_trust TO ido_consumer_write_owner;
   IF to_regprocedure('ido_trust.evaluate_review_risk(uuid,uuid,integer)') IS NOT NULL THEN
     GRANT EXECUTE ON FUNCTION ido_trust.evaluate_review_risk(uuid,uuid,integer) TO ido_consumer_write_owner;
   END IF;
   IF to_regprocedure('ido_trust.can_link_product(uuid,uuid)') IS NOT NULL THEN
     GRANT EXECUTE ON FUNCTION ido_trust.can_link_product(uuid,uuid) TO ido_consumer_write_owner;
   END IF;
 END IF;
END $trust_write_grants$;
GRANT INSERT(creation_id,actor_id,actor_role,action,from_status,to_status,from_version,to_version,reason,policy_decision,source_event_key,request_fingerprint,metadata)
 ON ido_consumer_writes.draft_edits TO :"web_role";
GRANT SELECT ON content_mutation_receipts.schema_version TO :"web_role";
GRANT SELECT,INSERT ON content_mutation_receipts.receipts TO :"web_role";
GRANT SELECT,INSERT(user_id,creation_id,action,source_event_key,request_fingerprint) ON public.content_creation_events TO :"web_role";
GRANT SELECT(id,user_id,order_no,status,currency,completed_at,updated_at) ON public.orders TO :"web_role";
GRANT SELECT(order_id,order_item_id,fulfillment_id,status) ON public.after_sale_requests TO :"web_role";
-- Replace only the grants from the paired order-review installer.
REVOKE SELECT,INSERT(id,product_id,reviewer_name,rating,body,status) ON public.product_reviews FROM :"web_role";
REVOKE INSERT(order_item_id,order_id,user_id,review_id,moderation_status,source_event_key,request_fingerprint) ON public.order_item_reviews FROM :"web_role";
DO $acl$
DECLARE who name:=current_setting('ido.writes_role'); tab regclass;
BEGIN
 FOREACH tab IN ARRAY ARRAY['public.product_reviews'::regclass,'public.order_items'::regclass,'public.order_fulfillments'::regclass,'public.content_publication_events'::regclass] LOOP
   IF has_any_column_privilege(who,tab,'SELECT,INSERT,UPDATE') OR has_table_privilege(who,tab,'DELETE,TRUNCATE,TRIGGER') THEN
     RAISE EXCEPTION 'Direct access outside the scoped consumer view on %',tab; END IF;
 END LOOP;
 IF has_any_column_privilege(who,'public.order_item_reviews','INSERT,UPDATE') OR has_table_privilege(who,'public.order_item_reviews','DELETE,TRUNCATE,TRIGGER')
 OR EXISTS(SELECT FROM unnest(ARRAY['public.creation_projects'::regclass,'public.content_creation_events'::regclass,'public.order_item_reviews'::regclass,
   'public.orders'::regclass,'public.after_sale_requests'::regclass,'content_mutation_receipts.receipts'::regclass]) t(id)
   JOIN pg_class c ON c.oid=t.id WHERE NOT c.relrowsecurity OR c.relowner=who::regrole) THEN RAISE EXCEPTION 'Consumer ACL or account row isolation drift'; END IF;
END $acl$;
COMMIT;
