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
CREATE SCHEMA IF NOT EXISTS ido_designer_web;
COMMENT ON SCHEMA ido_designer_web IS 'IDO authenticated consumer designer v1';
REVOKE ALL ON SCHEMA ido_designer_web FROM PUBLIC;
CREATE OR REPLACE FUNCTION ido_designer_web.actor() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT id FROM public.profiles WHERE id=nullif(current_setting('app.account_id',true),'')::uuid AND account_domain='consumer' AND account_status='active';
$f$;
CREATE OR REPLACE VIEW ido_designer_web.sessions WITH(security_barrier=true) AS
 SELECT id,user_id,create_fingerprint,template_id,template,attributes,version,design,updated_at FROM public.ai_designer_sessions WHERE user_id=ido_designer_web.actor();
CREATE OR REPLACE VIEW ido_designer_web.turns WITH(security_barrier=true) AS
 SELECT id,user_id,session_id,expected_version,message,state,result,failure_code,created_at,finished_at FROM public.ai_designer_turns WHERE user_id=ido_designer_web.actor();
CREATE OR REPLACE VIEW ido_designer_web.generations WITH(security_barrier=true) AS
 SELECT id,session_id,user_id,session_version,created_at FROM public.ai_designer_generations WHERE user_id=ido_designer_web.actor();
CREATE OR REPLACE VIEW ido_designer_web.intents WITH(security_barrier=true) AS
 SELECT id,user_id,session_id,state,failure_code,task_id FROM designer_generation.intents WHERE user_id=ido_designer_web.actor();
CREATE OR REPLACE FUNCTION ido_designer_web.retry_time(request_id uuid) RETURNS timestamptz LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE result timestamptz;
BEGIN
 IF to_regclass('ai_experience_runtime.refusals') IS NOT NULL THEN
   SELECT r.retry_at INTO result FROM ai_experience_runtime.refusals r WHERE r.user_id=ido_designer_web.actor() AND r.intent_id=request_id;
 END IF;
 RETURN result;
END $f$;
-- Session creation is free. It cannot start a dialogue, call a model or reserve a credit.
CREATE OR REPLACE FUNCTION ido_designer_web.open_session(session_key uuid,request_hash text,shape jsonb,attrs jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE owner_id uuid:=ido_designer_web.actor(); prior public.ai_designer_sessions%ROWTYPE; template jsonb; product_id uuid;
BEGIN
 IF owner_id IS NULL THEN RAISE EXCEPTION 'AI_DESIGNER_NOT_FOUND'; END IF;
 IF request_hash IS NULL OR request_hash!~'^[a-f0-9]{64}$' OR session_key IS NULL OR jsonb_typeof(attrs) IS DISTINCT FROM 'object'
 OR jsonb_typeof(shape) IS DISTINCT FROM 'object' OR NOT(shape ?& ARRAY['id','title','productType','productId'])
 OR shape - ARRAY['id','title','productType','productId'] <> '{}'::jsonb
 OR coalesce(length(shape->>'id'),0) NOT BETWEEN 1 AND 200 OR coalesce(length(shape->>'title'),0) NOT BETWEEN 1 AND 160
 OR coalesce(length(shape->>'productType'),0) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'AI_DESIGNER_INPUT_INVALID'; END IF;
 PERFORM FROM public.profiles p WHERE p.id=owner_id AND p.account_domain='consumer' AND p.account_status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_DESIGNER_NOT_FOUND'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('designer-create:'||session_key::text,0));
 SELECT s.* INTO prior FROM public.ai_designer_sessions s WHERE s.id=session_key;
 IF FOUND THEN
   IF prior.user_id<>owner_id OR prior.create_fingerprint<>request_hash THEN RAISE EXCEPTION 'AI_DESIGNER_IDEMPOTENCY_CONFLICT'; END IF;
   RETURN 'replayed';
 END IF;
 product_id:=(shape->>'productId')::uuid;
 IF product_id IS NULL THEN template:=shape||jsonb_build_object('storeId',NULL,'storeName',NULL);
 ELSE
   -- Keep the product and store stable until this template has been captured. The published
   -- catalogue view applies the same category, brand and licence checks as the original route.
   PERFORM FROM public.products p JOIN public.stores s ON s.id=p.store_id WHERE p.id=product_id FOR SHARE OF p,s;
   SELECT shape||jsonb_build_object('title',p.name,'productType',coalesce(nullif(p.category,''),'product'),'storeId',s.id,'storeName',s.name) INTO template
    FROM ido_public_catalog.products p JOIN ido_public_catalog.stores s ON s.id=p.store_id WHERE p.id=product_id AND p.customizable AND s.qualification_expires_at>clock_timestamp();
   IF template IS NULL THEN RAISE EXCEPTION 'AI_DESIGNER_PRODUCT_UNAVAILABLE'; END IF;
 END IF;
 INSERT INTO public.ai_designer_sessions(id,user_id,create_fingerprint,template_id,template,attributes)
 VALUES(session_key,owner_id,request_hash,shape->>'id',template,attrs);
 RETURN 'created';
END $f$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ido_designer_web FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA ido_designer_web FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_designer_web TO :"web_role";
GRANT SELECT ON ido_designer_web.sessions,ido_designer_web.turns,ido_designer_web.generations,ido_designer_web.intents TO :"web_role";
GRANT EXECUTE ON FUNCTION ido_designer_web.actor(),ido_designer_web.open_session(uuid,text,jsonb,jsonb),ido_designer_web.retry_time(uuid) TO :"web_role";
COMMIT;
