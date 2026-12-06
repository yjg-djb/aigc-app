\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=pg_catalog,public,pg_temp;
SELECT set_config('ido.admission_web',:'web_role',true),set_config('ido.admission_db',:'expected_db',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.admission_db') OR
  NOT EXISTS(SELECT FROM ido_agent_runtime.binding b JOIN pg_roles r ON r.rolname=b.web_role
   WHERE b.web_role=current_setting('ido.admission_web') AND r.rolcanlogin AND NOT (r.rolsuper OR r.rolbypassrls)) OR
  NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_agent_runtime' AND nspowner=current_user::regrole) OR
  EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a WHERE n.nspname='public'
    AND a.privilege_type='CREATE' AND NOT EXISTS(SELECT FROM pg_roles r WHERE r.oid=a.grantee AND
    (r.rolsuper OR r.oid=n.nspowner OR r.oid=(SELECT datdba FROM pg_database WHERE datname=current_database()) OR r.rolname='pg_database_owner')))
  OR to_regprocedure('ido_agent_runtime.reserve_generation_funding(uuid,uuid,integer,text)') IS NULL
 THEN RAISE EXCEPTION 'Unexpected specialist admission target'; END IF;
END $guard$;

CREATE TABLE IF NOT EXISTS ido_agent_runtime.specialist_quote(
 singleton boolean PRIMARY KEY CHECK(singleton),scope_hash text NOT NULL CHECK(scope_hash~'^[0-9a-f]{64}$'),
 price text NOT NULL CHECK(price~'^[A-Za-z0-9._-]{1,100}$'), ttl integer NOT NULL CHECK(ttl BETWEEN 60 AND 86400));
INSERT INTO ido_agent_runtime.specialist_quote VALUES(true,:'display_scope',:'display_price',:'display_ttl'::integer) ON CONFLICT DO NOTHING;
INSERT INTO public.ai_agent_app_prices(agent,scope_hash,price_version,credits,provider,model,undelivered_policy)
 SELECT 'display',q.scope_hash,q.price,:'display_credits'::integer,:'display_provider',:'display_model',:'display_undelivered'
 FROM ido_agent_runtime.specialist_quote q WHERE q.scope_hash=:'display_scope' AND q.price=:'display_price' AND q.ttl=:'display_ttl'::integer
 AND :'display_credits'::integer BETWEEN 1 AND 10000 AND :'display_undelivered'='release_undelivered_v1' ON CONFLICT DO NOTHING;
SELECT 1/(EXISTS(SELECT FROM ido_agent_runtime.specialist_quote q JOIN public.ai_agent_app_prices p ON (p.agent,p.scope_hash,p.price_version)=('display',q.scope_hash,q.price)
 JOIN ido_agent_jobs.scopes s ON s.kind='display' AND s.scope_hash=q.scope_hash WHERE q.scope_hash=:'display_scope' AND q.price=:'display_price'
 AND q.ttl=:'display_ttl'::integer AND p.credits=:'display_credits'::integer AND p.provider=:'display_provider' AND p.model=:'display_model'
 AND p.undelivered_policy=:'display_undelivered' AND p.undelivered_policy='release_undelivered_v1'))::integer;

CREATE OR REPLACE FUNCTION ido_agent_runtime.specialist_exists(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT ido_agent_runtime.viewer_active() AND EXISTS(SELECT FROM public.ai_agent_app_tasks a WHERE a.generation_id=target AND a.user_id=nullif(current_setting('app.account_id',true),'')::uuid);
$f$;
REVOKE ALL ON FUNCTION ido_agent_runtime.specialist_exists(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_agent_runtime.specialist_exists(uuid) TO :"web_role";
CREATE OR REPLACE FUNCTION ido_agent_runtime.specialist_intent(target uuid,mode text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT j.input->'display_agent' FROM public.ai_agent_app_tasks t JOIN public.ai_generation_jobs j ON (j.id,j.user_id)=(t.generation_id,t.user_id)
 WHERE ido_agent_runtime.viewer_active() AND t.user_id=nullif(current_setting('app.account_id',true),'')::uuid AND t.generation_id=target
 AND t.agent='display' AND $2 IN('wearable_v1','vehicle_product_v1','try_on') AND j.input#>>'{display_agent,mode}'=$2;
$f$;
CREATE OR REPLACE FUNCTION ido_agent_runtime.specialist_model(selected uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT to_jsonb(m)||jsonb_build_object('object_key',r.object_key,'sha256',r.sha256,'byte_length',r.byte_length,'content_type',r.content_type,
 'storage_identity',r.storage_identity,'rights_ref',r.rights_ref,'source_expires_at',r.expires_at)
 FROM public.ai_agent_system_models m JOIN public.ai_agent_media_sources r ON (r.user_id,r.generation_id,r.company_asset_id) IS NOT DISTINCT FROM (m.source_user_id,m.generation_id,m.company_asset_id)
 WHERE ido_agent_runtime.viewer_active() AND m.id=selected AND m.state='approved' AND (r.expires_at IS NULL OR r.expires_at>clock_timestamp());
$f$;
CREATE OR REPLACE FUNCTION ido_agent_runtime.specialist_models(cursor_id uuid) RETURNS TABLE(id uuid,title text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT m.id,m.title FROM public.ai_agent_system_models m WHERE m.state='approved' AND (cursor_id IS NULL OR m.id>cursor_id)
 AND ido_agent_runtime.specialist_model(m.id) IS NOT NULL ORDER BY m.id LIMIT 100;
$f$;
CREATE OR REPLACE FUNCTION ido_agent_runtime.specialist_model_grant(selected uuid,snapshot text,digest text,deadline timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE r jsonb:=ido_agent_runtime.specialist_model(selected);
BEGIN
 IF r IS NULL OR r->>'source_json' IS DISTINCT FROM snapshot OR coalesce(digest,'')!~'^[0-9a-f]{64}$'
 OR deadline IS NULL OR deadline<=clock_timestamp() OR deadline>clock_timestamp()+interval '1 hour' OR deadline>(r->>'source_expires_at')::timestamptz THEN RAISE EXCEPTION 'AI_TRY_ON_SOURCE_UNAVAILABLE'; END IF;
 INSERT INTO public.ai_agent_media_grants(token_sha256,viewer_id,source_user_id,generation_id,source_json,model_id,expires_at,company_asset_id)
 VALUES(digest,nullif(current_setting('app.account_id',true),'')::uuid,(r->>'source_user_id')::uuid,(r->>'generation_id')::uuid,snapshot,selected,deadline,(r->>'company_asset_id')::uuid);
END $f$;
-- An existing reviewed photograph may be used by its own consumer or by the holder of the matching, current task lease.
CREATE OR REPLACE FUNCTION ido_agent_runtime.specialist_photo(id uuid,actor uuid,lease jsonb,digest text DEFAULT NULL,deadline timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE job public.ai_generation_jobs%ROWTYPE; photo public.ai_personal_try_on_media%ROWTYPE;
BEGIN
 IF lease IS NULL THEN
  IF NOT ido_agent_runtime.viewer_active() OR actor IS DISTINCT FROM nullif(current_setting('app.account_id',true),'')::uuid THEN RETURN NULL; END IF;
 ELSE
  IF lease->>1 IS DISTINCT FROM actor::text OR lease->>2 IS DISTINCT FROM 'display' THEN RETURN NULL; END IF;
  job:=ido_agent_execution.assert_lease((lease->>0)::uuid,actor,'display',lease->>3,lease->>4,(lease->>5)::integer);
  IF job.input#>>'{display_agent,modelId}' IS DISTINCT FROM id::text THEN RETURN NULL; END IF;
 END IF;
 SELECT m.* INTO photo FROM public.ai_personal_try_on_media m JOIN public.profiles p ON p.id=m.owner_id AND p.account_status='active'
 WHERE m.id=specialist_photo.id AND m.owner_id=actor FOR SHARE OF m,p;
 IF NOT FOUND OR lease IS NOT NULL AND (photo.state<>'available' OR photo.review_decision IS DISTINCT FROM 'allow' OR photo.revoked_at IS NOT NULL OR photo.expires_at<=clock_timestamp()) THEN RETURN NULL; END IF;
 IF digest IS NOT NULL THEN
  IF digest!~'^[0-9a-f]{64}$' OR deadline IS NULL OR deadline<=clock_timestamp() OR deadline>clock_timestamp()+interval '1 hour' OR deadline>photo.expires_at OR
  photo.state<>'available' OR photo.review_decision IS DISTINCT FROM 'allow' OR photo.revoked_at IS NOT NULL THEN RETURN NULL; END IF;
  INSERT INTO public.ai_personal_try_on_media_grants(token_sha256,photo_id,owner_id,source_json,expires_at) VALUES(digest,photo.id,actor,photo.source_json,deadline);
 END IF;
 RETURN to_jsonb(photo)-'claim_token'-'cleanup_token'||jsonb_build_object('claim_token',NULL);
END $f$;
CREATE OR REPLACE FUNCTION ido_agent_runtime.specialist_photo_grant(digest text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT (to_jsonb(m)-'claim_token'-'cleanup_token')||jsonb_build_object('claim_token',NULL,'grant_expires_at',g.expires_at)
 FROM public.ai_personal_try_on_media_grants g JOIN public.ai_personal_try_on_media m ON (m.id,m.owner_id)=(g.photo_id,g.owner_id)
 JOIN public.profiles p ON p.id=m.owner_id AND p.account_status='active' WHERE digest~'^[0-9a-f]{64}$' AND g.token_sha256=digest
 AND g.source_json=m.source_json AND g.expires_at>clock_timestamp() AND g.expires_at<=m.expires_at AND m.state='available' AND m.review_decision='allow' AND m.revoked_at IS NULL;
$f$;
REVOKE ALL ON FUNCTION ido_agent_runtime.specialist_intent(uuid,text),ido_agent_runtime.specialist_model(uuid),ido_agent_runtime.specialist_models(uuid),
 ido_agent_runtime.specialist_model_grant(uuid,text,text,timestamptz),ido_agent_runtime.specialist_photo(uuid,uuid,jsonb,text,timestamptz),ido_agent_runtime.specialist_photo_grant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_agent_runtime.specialist_intent(uuid,text),ido_agent_runtime.specialist_model(uuid),ido_agent_runtime.specialist_models(uuid),
 ido_agent_runtime.specialist_model_grant(uuid,text,text,timestamptz),ido_agent_runtime.specialist_photo(uuid,uuid,jsonb,text,timestamptz),ido_agent_runtime.specialist_photo_grant(text) TO :"web_role";
SELECT format('GRANT EXECUTE ON FUNCTION ido_agent_runtime.specialist_photo(uuid,uuid,jsonb,text,timestamptz) TO %I',b.worker_role) FROM ido_agent_runtime.binding b \gexec
CREATE OR REPLACE FUNCTION ido_agent_runtime.specialist_inputs(target uuid,actor uuid,kind text,scope text,worker text,attempt integer)
RETURNS SETOF text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE job public.ai_generation_jobs%ROWTYPE; intent jsonb; cloth public.ai_try_on_items%ROWTYPE;
 wearable public.ai_wearable_items%ROWTYPE; snapshot text; n integer:=0;
BEGIN
 job:=ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt);
 intent:=job.input->'display_agent';
 IF kind IS DISTINCT FROM 'display' THEN RAISE EXCEPTION 'AI_TRY_ON_ADMISSION_REQUIRED'; END IF;
 CASE intent->>'mode'
 WHEN 'try_on' THEN
  FOR cloth IN SELECT * FROM public.ai_try_on_items i WHERE i.generation_id=target AND i.user_id=actor ORDER BY i.position LOOP
   IF NOT coalesce(public.try_on_item_authorized(cloth),false) THEN RAISE EXCEPTION 'AI_TRY_ON_SOURCE_CHANGED'; END IF;
   RETURN NEXT cloth.snapshot_json;n:=n+1;
  END LOOP;
 WHEN 'wearable_v1' THEN
  FOR wearable IN SELECT * FROM public.ai_wearable_items i WHERE i.generation_id=target AND i.user_id=actor ORDER BY i.position LOOP
   IF NOT coalesce(public.wearable_item_authorized(wearable),false) THEN RAISE EXCEPTION 'AI_TRY_ON_SOURCE_CHANGED'; END IF;
   RETURN NEXT wearable.snapshot_json;n:=n+1;
  END LOOP;
 WHEN 'vehicle_product_v1' THEN
  snapshot:=job.input->>'vehicle_product_source';
  IF NOT coalesce(public.vehicle_product_source_authorized(actor,intent,snapshot),false) THEN RAISE EXCEPTION 'AI_TRY_ON_SOURCE_CHANGED'; END IF;
  RETURN NEXT snapshot;RETURN;
 ELSE RAISE EXCEPTION 'AI_TRY_ON_ADMISSION_REQUIRED';
 END CASE;
 IF n=0 OR n IS DISTINCT FROM jsonb_array_length(intent->'items') THEN RAISE EXCEPTION 'AI_TRY_ON_ADMISSION_REQUIRED'; END IF;
END $f$;
REVOKE ALL ON FUNCTION ido_agent_runtime.specialist_inputs(uuid,uuid,text,text,text,integer) FROM PUBLIC;
SELECT format('GRANT EXECUTE ON FUNCTION ido_agent_runtime.specialist_inputs(uuid,uuid,text,text,text,integer) TO %I',b.worker_role) FROM ido_agent_runtime.binding b \gexec

-- Only the parent referenced by the currently claimed wearable request may supply a whole-look anchor.
CREATE OR REPLACE FUNCTION ido_agent_runtime.specialist_parent(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,parent uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $parent$
DECLARE child public.ai_generation_jobs%ROWTYPE; original record; items jsonb; child_intent jsonb;
BEGIN
 child:=ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt);
 child_intent:=child.input->'display_agent';
 IF kind IS DISTINCT FROM 'display' OR child_intent->>'mode' IS DISTINCT FROM 'wearable_v1'
 OR child_intent->>'overallGenerationId' IS DISTINCT FROM parent::text OR parent IS NULL THEN RETURN NULL; END IF;
 SELECT s.user_id,s.generation_id,s.scope_hash,s.idempotency_key,s.intent_json,s.request_body,s.request_fingerprint,
   s.design_reference_expires_at,r.sha256,r.byte_length,r.content_type,r.expires_at,r.storage_identity,r.object_key
 INTO original FROM public.ai_display_agent_submissions s JOIN public.ai_generation_jobs j ON j.id=s.generation_id AND j.user_id=s.user_id
 JOIN public.ai_display_publications p ON p.generation_id=j.id AND p.user_id=j.user_id
 JOIN public.ai_private_results r ON r.generation_id=j.id AND r.user_id=j.user_id JOIN public.profiles a ON a.id=j.user_id
 WHERE j.id=parent AND j.user_id=actor AND a.account_status='active' AND s.state='bound' AND p.state='published'
 AND j.status='completed' AND r.state='active' AND r.expires_at>clock_timestamp() AND j.storage_path=r.object_key
 AND j.image_url='/api/ai/private-results/'||j.id::text||'/content' AND j.input->'display_agent'=s.intent_json::jsonb
 AND j.input#>>'{display_agent,view}'='overall' AND j.input#>>'{display_agent,overallGenerationId}' IS NULL
 AND (j.input->'display_agent')-ARRAY['view','overallGenerationId']=child_intent-ARRAY['view','overallGenerationId']
 AND NOT EXISTS(SELECT FROM public.ai_display_result_reviews WHERE generation_id=parent)
 AND EXISTS(SELECT FROM public.ai_display_publication_objects o WHERE o.generation_id=j.id AND o.user_id=j.user_id AND o.state='published'
  AND o.is_primary AND o.sha256=r.sha256 AND o.object_key=r.object_key) FOR SHARE OF s,j,p,r,a;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF ARRAY(SELECT snapshot FROM ido_agent_runtime.specialist_inputs(target,actor,kind,scope,worker,attempt) snapshot)
 IS DISTINCT FROM ARRAY(SELECT i.snapshot_json FROM public.ai_wearable_items i WHERE i.generation_id=parent AND i.user_id=actor ORDER BY i.position)
 THEN RETURN NULL; END IF;
 SELECT jsonb_agg(to_jsonb(i) ORDER BY i.position) INTO items FROM public.ai_wearable_items i WHERE i.generation_id=parent AND i.user_id=actor;
 RETURN jsonb_build_object('asset',to_jsonb(original),'items',items);
END $parent$;
REVOKE ALL ON FUNCTION ido_agent_runtime.specialist_parent(uuid,uuid,text,text,text,integer,uuid) FROM PUBLIC;
SELECT format('GRANT EXECUTE ON FUNCTION ido_agent_runtime.specialist_parent(uuid,uuid,text,text,text,integer,uuid) TO %I',b.worker_role) FROM ido_agent_runtime.binding b \gexec

-- The authenticated API supplies the exact bytes from its original parser. The database
-- recomputes their fingerprint and reads the price, operation limits and owner itself.
CREATE OR REPLACE FUNCTION ido_agent_runtime.specialist_admit(target uuid,wire text,scope text,source_snapshots text[],safety jsonb,require_draft boolean,runtime_policy jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE actor uuid:=nullif(current_setting('app.account_id',true),'')::uuid; form jsonb:=wire::jsonb; project uuid; selected_price text;
 body jsonb; intent jsonb; stored jsonb; variant text; pieces jsonb; previous public.ai_agent_app_tasks%ROWTYPE;
 draft public.ai_agent_app_drafts%ROWTYPE; quotation public.ai_agent_app_prices%ROWTYPE; ttl_seconds integer; cost_source text;
 fingerprint text:=encode(sha256(convert_to(wire,'UTF8')),'hex'); idx integer; parent uuid; selected uuid; key jsonb;
 quantity integer; cap record; cfg ai_operations.settings%ROWTYPE; clock_at timestamptz;
BEGIN
 IF NOT ido_agent_runtime.viewer_active() OR target IS NULL OR wire IS NULL OR octet_length(wire)>120000 OR jsonb_typeof(form)<>'array'
 OR jsonb_array_length(form)<>4 OR form->>0 IS DISTINCT FROM 'display' THEN RAISE EXCEPTION 'AI_AGENT_APP_UNAVAILABLE'; END IF;
 project:=(form->>1)::uuid; selected_price:=form->>2; body:=form->3; intent:=body->'display_agent'; variant:=intent->>'mode';
 IF project IS NULL OR selected_price IS NULL OR body IS DISTINCT FROM jsonb_build_object('display_agent',intent)
 OR intent->>'projectId' IS DISTINCT FROM project::text OR variant IS NULL OR variant NOT IN('try_on','wearable_v1','vehicle_product_v1')
 OR jsonb_typeof(intent->'scene') IS DISTINCT FROM 'string' OR length(btrim(intent->>'scene')) NOT BETWEEN 1 AND 1000
 THEN RAISE EXCEPTION 'AI_TRY_ON_INPUT_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ai-generation:'||target::text,0));
 SELECT * INTO previous FROM public.ai_agent_app_tasks WHERE generation_id=target;
 IF FOUND THEN
  IF (previous.user_id,previous.agent,previous.request_fingerprint) IS DISTINCT FROM (actor,'display'::text,fingerprint) THEN RAISE EXCEPTION 'AI_AGENT_APP_IDEMPOTENCY_CONFLICT'; END IF;
  RETURN true;
 END IF;
 IF EXISTS(SELECT FROM public.ai_generation_jobs WHERE id=target) THEN RAISE EXCEPTION 'AI_AGENT_APP_IDEMPOTENCY_CONFLICT'; END IF;
 SELECT * INTO draft FROM public.ai_agent_app_drafts WHERE id=target FOR SHARE;
 IF (CASE WHEN FOUND THEN (draft.user_id,draft.fingerprint) IS DISTINCT FROM (actor,fingerprint) OR draft.expires_at<=clock_timestamp() ELSE require_draft IS DISTINCT FROM false END)
 THEN RAISE EXCEPTION 'AI_AGENT_DRAFT_UNAVAILABLE'; END IF;
 SELECT q.ttl INTO ttl_seconds FROM ido_agent_runtime.specialist_quote q WHERE q.price=selected_price AND q.scope_hash=scope;
 IF ttl_seconds IS NULL THEN RAISE EXCEPTION 'AI_AGENT_APP_PRICE_CHANGED'; END IF;
 SELECT * INTO STRICT quotation FROM public.ai_agent_app_prices p WHERE p.price_version=selected_price AND p.scope_hash=scope AND p.agent='display';
 IF (quotation.credits,quotation.provider,quotation.model,quotation.undelivered_policy,ttl_seconds) IS DISTINCT FROM
  ((runtime_policy->>'credits')::integer,runtime_policy->>'provider',runtime_policy->>'model',runtime_policy->>'undeliveredPolicy',(runtime_policy->>'dispatchTtlSeconds')::integer)
 THEN RAISE EXCEPTION 'AI_AGENT_APP_PRICE_CHANGED'; END IF;
 IF EXISTS(SELECT FROM public.ai_designer_sessions WHERE id=project AND user_id<>actor) THEN RAISE EXCEPTION 'AI_TRY_ON_SOURCE_UNAVAILABLE'; END IF;
 IF safety->>'decision' IS DISTINCT FROM 'allow' OR coalesce(safety->>'fingerprint','')!~'^[0-9a-f]{64}$' OR nullif(safety->>'policyVersion','') IS NULL
 OR jsonb_typeof(safety->'categories') IS DISTINCT FROM 'array' OR jsonb_typeof(safety->'ruleIds') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'AI_AGENT_INPUT_REVIEW_REQUIRED'; END IF;
 IF variant='vehicle_product_v1' THEN
  IF intent-ARRAY['mode','projectId','scene','vehicle','item']<>'{}'::jsonb THEN RAISE EXCEPTION 'AI_VEHICLE_INPUT_INVALID'; END IF;
  selected:=(intent#>>'{vehicle,id}')::uuid;
  IF (selected,intent#>>'{vehicle,sha256}',intent#>>'{vehicle,revision}') IS DISTINCT FROM
     ('4e605c8e-3e96-4d9d-98e1-6e7b9a4e3418'::uuid,'52596ff0755cc947afc0c61d46c112404a45c86a670ac3b12c852e1bd17d8f4d'::text,'default-electric-fastback-v1'::text)
   AND NOT EXISTS(SELECT FROM public.creative_materials WHERE id=selected AND owner_id=actor AND state='ready'
      AND sha256=intent#>>'{vehicle,sha256}' AND sha256=intent#>>'{vehicle,revision}' FOR SHARE) THEN RAISE EXCEPTION 'AI_DISPLAY_VEHICLE_UNAVAILABLE'; END IF;
  IF cardinality(source_snapshots) IS DISTINCT FROM 1 OR NOT coalesce(public.vehicle_product_source_authorized(actor,intent,source_snapshots[1]),false)
   THEN RAISE EXCEPTION 'AI_TRY_ON_SOURCE_UNAVAILABLE'; END IF;
  stored:=body||jsonb_build_object('vehicle_product_source',source_snapshots[1]);
 ELSE
  IF variant='try_on' AND intent-ARRAY['mode','projectId','modelId','scene','items']<>'{}'::jsonb OR
     variant='wearable_v1' AND intent-ARRAY['mode','projectId','modelId','scene','items','view','overallGenerationId']<>'{}'::jsonb
     THEN RAISE EXCEPTION 'AI_TRY_ON_INPUT_INVALID'; END IF;
  selected:=(intent->>'modelId')::uuid;
  IF NOT EXISTS(SELECT FROM public.ai_agent_system_models m JOIN public.ai_agent_media_sources s
    ON (s.user_id,s.generation_id,s.company_asset_id) IS NOT DISTINCT FROM (m.source_user_id,m.generation_id,m.company_asset_id)
    WHERE m.id=selected AND m.state='approved' AND (s.expires_at IS NULL OR s.expires_at>clock_timestamp()) FOR SHARE OF m,s)
   AND NOT EXISTS(SELECT FROM public.ai_personal_try_on_media m WHERE m.id=selected AND m.owner_id=actor AND m.state='available'
    AND m.review_decision='allow' AND m.revoked_at IS NULL AND m.expires_at>clock_timestamp() FOR SHARE OF m)
   THEN RAISE EXCEPTION 'AI_TRY_ON_SOURCE_UNAVAILABLE'; END IF;
  pieces:=intent->'items'; quantity:=jsonb_array_length(pieces);
  IF jsonb_typeof(pieces) IS DISTINCT FROM 'array' OR quantity NOT BETWEEN 1 AND (CASE WHEN variant='try_on' THEN 3 ELSE 6 END)
    OR cardinality(source_snapshots) IS DISTINCT FROM quantity THEN RAISE EXCEPTION 'AI_TRY_ON_INPUT_INVALID'; END IF;
  parent:=(intent->>'overallGenerationId')::uuid;
  IF parent IS NOT NULL AND NOT EXISTS(SELECT FROM public.ai_generation_jobs j JOIN public.ai_display_publications p ON p.generation_id=j.id AND p.user_id=actor
    JOIN public.ai_private_results r ON r.generation_id=j.id AND r.user_id=actor JOIN public.ai_display_agent_submissions s ON s.generation_id=j.id AND s.user_id=actor
    WHERE j.id=parent AND j.user_id=actor AND j.status='completed' AND p.state='published' AND s.state='bound' AND r.state='active'
    AND r.expires_at>clock_timestamp() AND j.storage_path=r.object_key AND j.image_url='/api/ai/private-results/'||j.id::text||'/content'
    AND s.intent_json::jsonb=j.input->'display_agent' AND j.input#>>'{display_agent,view}'='overall'
    AND (j.input->'display_agent')-ARRAY['view','overallGenerationId']=intent-ARRAY['view','overallGenerationId']
    AND NOT EXISTS(SELECT FROM public.ai_display_result_reviews v WHERE v.generation_id=parent)
    AND EXISTS(SELECT FROM public.ai_display_publication_objects o WHERE o.generation_id=j.id AND o.user_id=actor AND o.state='published'
     AND o.is_primary AND o.sha256=r.sha256 AND o.object_key=r.object_key)
    AND source_snapshots=ARRAY(SELECT i.snapshot_json FROM public.ai_wearable_items i WHERE i.user_id=actor AND i.generation_id=parent ORDER BY i.position)
    FOR SHARE OF j,p,r,s) THEN RAISE EXCEPTION 'AI_WEARABLE_ANCHOR_CHANGED'; END IF;
  stored:=body;
 END IF;
 SELECT * INTO cfg FROM ai_operations.settings WHERE singleton FOR SHARE;
 IF NOT coalesce(cfg.enabled,false) THEN RAISE EXCEPTION 'AI_OPERATIONS_PAUSED'; END IF;
 FOR cap IN SELECT kind FROM (VALUES('image'),('vision'),('review')) v(kind) LOOP
   IF NOT EXISTS(SELECT FROM ai_operations.bindings b WHERE b.capability=cap.kind) THEN RAISE EXCEPTION 'AI_OPERATIONS_UNAVAILABLE'; END IF;
   IF (SELECT count(*) FROM ai_operations.calls c WHERE c.capability=cap.kind AND c.month=date_trunc('month',clock_timestamp() AT TIME ZONE 'Asia/Shanghai')::date)
     >=(to_jsonb(cfg)->>(cap.kind||'_limit'))::integer THEN RAISE EXCEPTION 'AI_OPERATIONS_MONTHLY_LIMIT'; END IF;
 END LOOP;
 cost_source:=ido_agent_runtime.reserve_generation_funding(actor,target,quotation.credits,'display');
 IF cost_source IS NULL OR cost_source NOT IN('daily','purchase','credits','legacy') THEN RAISE EXCEPTION 'AI_EXPERIENCE_LIMIT'; END IF;
 INSERT INTO public.ai_generation_jobs(id,user_id,project_id,kind,provider,model,mode,prompt,input,input_fingerprint,billing_price_version,estimated_credits)
 VALUES(target,actor,project,'scene',quotation.provider,quotation.model,'live',body::text,stored,fingerprint,selected_price,quotation.credits);
 IF cost_source<>'legacy' THEN UPDATE public.ai_generation_jobs SET billing_failure_policy='delivered' WHERE id=target; END IF;
 UPDATE public.ai_credit_accounts SET available_credits=available_credits-CASE WHEN cost_source IN('daily','purchase') THEN 0 ELSE quotation.credits END,
 reserved_credits=reserved_credits+quotation.credits,updated_at=now() WHERE user_id=actor;
 INSERT INTO public.ai_credit_reservations(generation_id,user_id,attempt_count,credits,price_version,status) VALUES(target,actor,1,quotation.credits,selected_price,'reserved');
 INSERT INTO public.ai_generation_safety_events(generation_id,user_id,request_type,stage,decision,policy_version,categories,rule_ids,input_fingerprint)
 VALUES(target,actor,'scene_generation','preflight','allow',safety->>'policyVersion',
  ARRAY(SELECT jsonb_array_elements_text(safety->'categories')),ARRAY(SELECT jsonb_array_elements_text(safety->'ruleIds')),safety->>'fingerprint');
 clock_at:=clock_timestamp();
 INSERT INTO public.ai_agent_app_tasks(generation_id,user_id,project_id,agent,scope_hash,request_fingerprint,created_at,dispatch_expires_at,undelivered_policy)
 VALUES(target,actor,project,'display',scope,fingerprint,clock_at,clock_at+ttl_seconds*interval '1 second',quotation.undelivered_policy);
 IF variant<>'vehicle_product_v1' THEN
  FOR idx IN 1..quantity LOOP
   key:=pieces->(idx-1);
   IF variant='try_on' THEN
    INSERT INTO public.ai_try_on_items(generation_id,user_id,position,source,source_id,slot,garment_key,snapshot_json)
    VALUES(target,actor,idx-1,key->>'source',(key->>'id')::uuid,key->>'slot',(source_snapshots[idx]::jsonb->>'garmentKey')::uuid,source_snapshots[idx]);
   ELSE
    INSERT INTO public.ai_wearable_items(generation_id,user_id,position,source,source_id,slot,garment_key,snapshot_json)
    VALUES(target,actor,idx-1,key->>'source',(key->>'id')::uuid,key->>'slot',(source_snapshots[idx]::jsonb->>'garmentKey')::uuid,source_snapshots[idx]);
   END IF;
  END LOOP;
 END IF;
 -- The existing 0149 triggers re-authorize every snapshot and the complete set.
 SET CONSTRAINTS public.agent_held_complete,public.agent_app_termination_credit,public.agent_app_failure_credit,
  public.try_on_admission_complete,public.try_on_v2_admission_complete,public.wearable_admission_complete,public.vehicle_product_admission_complete IMMEDIATE;
 SET CONSTRAINTS public.agent_held_complete,public.agent_app_termination_credit,public.agent_app_failure_credit,
  public.try_on_admission_complete,public.try_on_v2_admission_complete,public.wearable_admission_complete,public.vehicle_product_admission_complete DEFERRED;
 RETURN false;
END $f$;
REVOKE ALL ON FUNCTION ido_agent_runtime.specialist_admit(uuid,text,text,text[],jsonb,boolean,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_agent_runtime.specialist_admit(uuid,text,text,text[],jsonb,boolean,jsonb) TO :"web_role";
COMMIT;
