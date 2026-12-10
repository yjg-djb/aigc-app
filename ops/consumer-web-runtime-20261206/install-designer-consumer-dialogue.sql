\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.front_db',:'expected_db',true),set_config('ido.front_web',:'web_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.front_db') OR NOT has_function_privilege(current_setting('ido.front_web'),'ido_consumer_identity.login_allowed()','EXECUTE')
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_setting('ido.front_web') AND rolcanlogin AND NOT(rolsuper OR rolcreaterole OR rolbypassrls))
 OR (to_regnamespace('ido_designer_web') IS NOT NULL AND NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_designer_web'
 AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')='IDO authenticated consumer designer v1'))
 THEN RAISE EXCEPTION 'Unexpected designer consumer installation target'; END IF;
END $guard$;

DO $contract$ BEGIN
 IF NOT EXISTS(SELECT FROM pg_namespace n WHERE n.nspname='ido_designer_web' AND n.nspowner=current_user::regrole
      AND obj_description(n.oid,'pg_namespace')='IDO authenticated consumer designer v1')
 OR EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
    WHERE n.nspname='public' AND a.privilege_type='CREATE' AND NOT EXISTS(SELECT FROM pg_roles r WHERE r.oid=a.grantee
       AND (r.rolsuper OR r.oid=n.nspowner OR r.oid=(SELECT datdba FROM pg_database WHERE datname=current_database()) OR r.rolname='pg_database_owner')))
 OR to_regclass('ido_public_catalog.products') IS NULL OR to_regclass('ido_agent_runtime.designer_quote') IS NULL
 OR to_regprocedure('ai_operations.reserve(text,text,text,text,text)') IS NULL
 THEN RAISE EXCEPTION 'Install the approved consumer, catalog and AI operating contracts first'; END IF;
END $contract$;

CREATE OR REPLACE FUNCTION ido_designer_web.prepare_turn(project uuid,request_id uuid,expected integer,fingerprint text,refs uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE actor_id uuid:=ido_designer_web.actor(); session_row public.ai_designer_sessions%ROWTYPE;
 previous public.ai_designer_turns%ROWTYPE; history jsonb; source jsonb; material_id uuid; ref_type text;
BEGIN
 IF actor_id IS NULL OR project IS NULL OR request_id IS NULL OR expected IS NULL OR expected<1 OR fingerprint IS NULL OR fingerprint!~'^[0-9a-f]{64}$'
 OR refs IS NULL OR cardinality(refs)>3 OR (SELECT count(DISTINCT v) FROM unnest(refs) v)<>cardinality(refs) THEN RAISE EXCEPTION 'AI_DESIGNER_INPUT_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('designer-turn:'||request_id::text,0));
 PERFORM FROM public.ai_credit_accounts c WHERE c.user_id=actor_id FOR UPDATE;
 PERFORM FROM public.profiles p WHERE p.id=actor_id AND p.account_domain='consumer' AND p.account_status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_DESIGNER_NOT_FOUND'; END IF;
 SELECT s.* INTO session_row FROM public.ai_designer_sessions s WHERE s.id=project AND s.user_id=actor_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_DESIGNER_NOT_FOUND'; END IF;
 SELECT t.* INTO previous FROM public.ai_designer_turns t WHERE t.id=request_id;
 IF FOUND THEN
   IF previous.user_id<>actor_id OR previous.session_id<>project OR previous.fingerprint<>fingerprint THEN RAISE EXCEPTION 'AI_DESIGNER_IDEMPOTENCY_CONFLICT'; END IF;
   RETURN jsonb_build_object('replayed',true);
 END IF;
 IF session_row.version<>expected THEN RAISE EXCEPTION 'AI_DESIGNER_VERSION_CONFLICT'; END IF;
 IF EXISTS(SELECT FROM designer_generation.intents i WHERE i.session_id=project AND i.user_id=actor_id AND i.state='pending') THEN RAISE EXCEPTION 'AI_DESIGNER_GENERATION_PENDING'; END IF;
 IF EXISTS(SELECT FROM (SELECT t.state FROM public.ai_designer_turns t WHERE t.session_id=project AND t.user_id=actor_id ORDER BY t.created_at DESC,t.id DESC LIMIT 200) x
   WHERE x.state IN('queued','running','outcome_unknown')) THEN RAISE EXCEPTION 'AI_DESIGNER_TURN_PENDING'; END IF;
 IF session_row.template->>'productId' IS NOT NULL THEN
   IF NOT EXISTS(SELECT FROM ido_public_catalog.products product WHERE product.id=(session_row.template->>'productId')::uuid
      AND product.store_id=(session_row.template->>'storeId')::uuid AND product.customizable) THEN RAISE EXCEPTION 'AI_DESIGNER_PRODUCT_UNAVAILABLE'; END IF;
   SELECT to_jsonb(mfg) INTO source FROM (select t.status template_status,t.fixed_attributes,t.editable_attributes,t.manufacturing_rules,
      m.status profile_status,m.materials,m.process,m.limitations,c.manufacturing_requirements
    from public.products p join public.stores s on s.id=p.store_id and s.status='active'
    left join public.product_templates t on t.product_id=p.id and t.store_id=p.store_id and t.status='active'
    left join public.manufacturing_profiles m on m.store_id=p.store_id and m.status='active'
    left join public.product_categories c on c.id=p.category_id and c.status='active'
    where p.id=(session_row.template->>'productId')::uuid and p.status='active' and p.customizable) mfg;
 END IF;
 FOREACH material_id IN ARRAY refs LOOP
   SELECT m.content_type INTO ref_type FROM public.creative_materials m WHERE m.id=material_id AND m.state='ready'
    AND (m.owner_id=actor_id OR EXISTS(SELECT FROM public.platform_ip_materials ip WHERE ip.material_id=m.id AND ip.enabled AND ip.rights_expires_at>clock_timestamp())) FOR SHARE OF m;
   IF NOT FOUND THEN RAISE EXCEPTION 'MATERIAL_NOT_AVAILABLE'; END IF;
   IF left(ref_type,6)<>'image/' THEN RAISE EXCEPTION 'AI_DESIGNER_REFERENCE_TYPE_INVALID'; END IF;
 END LOOP;
 SELECT coalesce(jsonb_agg(jsonb_build_object('message',x.message,'reply',x.result->>'reply') ORDER BY x.created_at,x.id),'[]'::jsonb)
 INTO history FROM (SELECT * FROM (SELECT t.message,t.result,t.state,t.created_at,t.id FROM public.ai_designer_turns t
     WHERE t.session_id=project AND t.user_id=actor_id ORDER BY t.created_at DESC,t.id DESC LIMIT 200) recent
     WHERE state='completed' AND result IS NOT NULL ORDER BY created_at DESC,id DESC LIMIT 5) x;
 RETURN jsonb_build_object('replayed',false,'template',session_row.template,'attributes',session_row.attributes,'design',session_row.design,
   'history',history,'manufacturing',source);
END $f$;
CREATE OR REPLACE FUNCTION ido_designer_web.queue_turn(project uuid,request_id uuid,expected integer,fingerprint text,message text,attributes jsonb,
 refs uuid[],directions boolean,image_price text,creative_scope text,allowance text,provider_name text,model_name text,guide jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE actor_id uuid:=ido_designer_web.actor(); prepared jsonb; policy text; q record;
 recent_min integer:=0; recent_day integer:=0; approved_keys text[]:=
 ARRAY['templateId','title','productType','manufacturing','generationCapabilities','compositionLimits','styleOptions','source','prompt','referenceMaterialIds','directionChoice','attributes','previousAttributes','history','previousDesign'];
BEGIN
 IF message IS NULL OR char_length(message) NOT BETWEEN 1 AND 5000 OR attributes IS NULL OR jsonb_typeof(attributes)<>'object'
 OR guide IS NULL OR jsonb_typeof(guide)<>'object' OR guide-approved_keys<>'{}'::jsonb OR directions IS NULL OR (directions AND image_price IS NULL)
 OR provider_name IS NULL OR char_length(provider_name) NOT BETWEEN 1 AND 100 OR model_name IS NULL OR char_length(model_name) NOT BETWEEN 1 AND 200 OR allowance IS NULL THEN RAISE EXCEPTION 'AI_DESIGNER_INPUT_INVALID'; END IF;
 prepared:=ido_designer_web.prepare_turn(project,request_id,expected,fingerprint,refs);
 IF (prepared->>'replayed')::boolean THEN RETURN true; END IF;
 IF (guide->>'templateId',guide->>'title',guide->>'productType',guide->>'prompt',guide->'attributes',guide->'previousAttributes') IS DISTINCT FROM
    (prepared->'template'->>'id',prepared->'template'->>'title',prepared->'template'->>'productType',message,attributes,prepared->'attributes')
 OR guide->>'source' IS DISTINCT FROM (CASE WHEN prepared->'template'->>'productId' IS NULL THEN 'local_template' ELSE 'verified_product' END)
 OR coalesce(guide->'referenceMaterialIds','[]'::jsonb) IS DISTINCT FROM to_jsonb(refs)
 OR coalesce(guide->'directionChoice','false'::jsonb) IS DISTINCT FROM to_jsonb(directions)
 THEN RAISE EXCEPTION 'AI_DESIGNER_INPUT_INVALID'; END IF;
 policy:=encode(sha256(convert_to('{"model":'||to_json(model_name)::text||',"provider":'||to_json(provider_name)::text||'}','UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('designer-user:'||actor_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('designer-allowance:'||allowance,0));
 SELECT count(*) FILTER (WHERE t.created_at >= clock_timestamp() - interval '1 minute')::integer,
        count(*)::integer
   INTO recent_min, recent_day
   FROM public.ai_designer_turns t
   WHERE t.user_id = actor_id AND t.created_at >= clock_timestamp() - interval '24 hours';
 IF recent_min >= 15 OR recent_day >= 200 THEN
   RAISE EXCEPTION 'AI_DIALOGUE_RATE_LIMITED';
 END IF;
 IF NOT EXISTS(SELECT FROM public.ai_designer_allowances a JOIN ai_operations.bindings b ON b.scope=a.id AND b.capability='dialogue'
    WHERE a.id=allowance AND b.policy_sha256=policy) THEN RAISE EXCEPTION 'AI_DESIGNER_ALLOWANCE_INVALID'; END IF;
 IF image_price IS NOT NULL THEN
   SELECT * INTO q FROM ido_agent_runtime.designer_quote WHERE singleton;
   IF NOT FOUND OR creative_scope IS DISTINCT FROM q.scope_hash OR image_price IS DISTINCT FROM q.price
      THEN RAISE EXCEPTION 'AI_AGENT_APP_PRICE_CHANGED'; END IF;
 END IF;
 IF NOT ai_operations.reserve('dialogue',allowance,policy,request_id::text,fingerprint) THEN RAISE EXCEPTION 'AI_OPERATIONS_RECEIPT_REQUIRED'; END IF;
 INSERT INTO public.ai_designer_turns(id,user_id,session_id,expected_version,fingerprint,message,attributes,input,allowance_id,provider,model,state)
 VALUES(request_id,actor_id,project,expected,fingerprint,message,attributes,guide,allowance,provider_name,model_name,'queued');
 IF image_price IS NOT NULL THEN
   INSERT INTO designer_generation.intents(id,user_id,session_id,expected_version,expected_price_version,scope_hash)
   VALUES(request_id,actor_id,project,expected,q.price,q.scope_hash);
 END IF;
 UPDATE public.ai_designer_sessions SET attributes=queue_turn.attributes,updated_at=clock_timestamp() WHERE id=project AND user_id=actor_id;
 RETURN false;
END $f$;
REVOKE ALL ON FUNCTION ido_designer_web.prepare_turn(uuid,uuid,integer,text,uuid[]),
 ido_designer_web.queue_turn(uuid,uuid,integer,text,text,jsonb,uuid[],boolean,text,text,text,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_designer_web.prepare_turn(uuid,uuid,integer,text,uuid[]),
 ido_designer_web.queue_turn(uuid,uuid,integer,text,text,jsonb,uuid[],boolean,text,text,text,text,text,jsonb) TO :"web_role";
COMMIT;
