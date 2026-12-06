\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.front_db',:'expected_db',true),set_config('ido.front_web',:'web_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.front_db') OR NOT has_function_privilege(current_setting('ido.front_web'),'ido_designer_web.open_session(uuid,text,jsonb,jsonb)','EXECUTE')
 OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_designer_web' AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')='IDO authenticated consumer designer v1')
 OR to_regprocedure('ido_agent_runtime.designer_source(uuid,uuid,uuid,integer)') IS NULL OR NOT EXISTS(SELECT FROM ido_agent_runtime.designer_quote WHERE singleton)
 THEN RAISE EXCEPTION 'Unexpected designer generation installation target'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION ido_designer_web.generation_context(session_key uuid,request_key uuid,session_version integer,expected_price text,concept text,request_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE owner_id uuid:=ido_designer_web.actor(); s public.ai_designer_sessions%ROWTYPE; prior public.ai_designer_generations%ROWTYPE;
 refusal record; pending_state text; source jsonb; latest_state text;
BEGIN
 IF owner_id IS NULL OR request_key IS NULL OR session_key IS NULL THEN RAISE EXCEPTION 'AI_DESIGNER_NOT_FOUND'; END IF;
 IF request_hash IS NULL OR request_hash!~'^[a-f0-9]{64}$' OR coalesce(length(expected_price),0) NOT BETWEEN 1 AND 100 OR coalesce(session_version,0)<1
 OR concept IS NOT NULL AND length(concept) NOT BETWEEN 1 AND 64 THEN RAISE EXCEPTION 'AI_DESIGNER_INPUT_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('designer-generate:'||request_key::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('ai-generation:'||request_key::text,0));
 PERFORM FROM public.ai_credit_accounts WHERE user_id=owner_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_CREDIT_ACCOUNT_UNAVAILABLE'; END IF;
 PERFORM FROM public.profiles WHERE id=owner_id AND account_domain='consumer' AND account_status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_DESIGNER_NOT_FOUND'; END IF;
 SELECT * INTO s FROM public.ai_designer_sessions WHERE id=session_key AND user_id=owner_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_DESIGNER_NOT_FOUND'; END IF;
 SELECT * INTO prior FROM public.ai_designer_generations WHERE id=request_key;
 IF FOUND THEN
   IF (prior.user_id,prior.session_id,prior.fingerprint) IS DISTINCT FROM (owner_id,session_key,request_hash) THEN RAISE EXCEPTION 'AI_DESIGNER_IDEMPOTENCY_CONFLICT'; END IF;
   RETURN jsonb_build_object('state','replayed');
 END IF;
 FOR refusal IN SELECT d.id,h.value->>'fingerprint' fp FROM public.ai_designer_sessions d
 CROSS JOIN LATERAL jsonb_array_elements(d.design#>'{_generationGuidance,records}') h
 WHERE d.user_id=owner_id AND d.design#>'{_generationGuidance,records}' @> jsonb_build_array(jsonb_build_object('requestId',request_key))
 AND h.value->>'requestId'=request_key::text LOOP
   IF (refusal.id,refusal.fp) IS DISTINCT FROM (session_key,request_hash) THEN RAISE EXCEPTION 'AI_DESIGNER_IDEMPOTENCY_CONFLICT'; END IF;
   RETURN jsonb_build_object('state','guidance');
 END LOOP;
 IF s.version<>session_version THEN RAISE EXCEPTION 'AI_DESIGNER_VERSION_CONFLICT'; END IF;
 SELECT state INTO pending_state FROM designer_generation.intents WHERE id=request_key;
 IF pending_state='pending' OR EXISTS(SELECT FROM designer_generation.intents WHERE session_id=session_key AND state='pending') THEN RAISE EXCEPTION 'AI_DESIGNER_GENERATION_PENDING'; END IF;
 IF pending_state IS NOT NULL THEN RAISE EXCEPTION 'AI_DESIGNER_IDEMPOTENCY_CONFLICT'; END IF;
 IF s.design->>'status' IS DISTINCT FROM 'ready_to_generate' OR s.design->>'mode' IS DISTINCT FROM 'live' THEN RAISE EXCEPTION 'AI_DESIGNER_DESIGN_NOT_READY'; END IF;
 IF concept IS NOT NULL AND NOT EXISTS(SELECT FROM jsonb_array_elements(s.design->'concepts') c WHERE c->>'id'=concept) THEN RAISE EXCEPTION 'AI_DESIGNER_CONCEPT_NOT_FOUND'; END IF;
 source:=ido_agent_runtime.designer_source(NULL,owner_id,session_key,session_version);
 IF source IS NULL THEN RAISE EXCEPTION 'AI_DESIGNER_DESIGN_NOT_READY'; END IF;
 RETURN jsonb_build_object('state','new','source',source);
END $f$;
CREATE OR REPLACE FUNCTION ido_designer_web.confirm_generation(session_key uuid,request_key uuid,session_version integer,expected_price text,concept text,
 request_hash text,command jsonb,snapshot jsonb,safety jsonb,guidance jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE current_state jsonb; actual_prompt text; price_scope text; owner_id uuid:=ido_designer_web.actor();
BEGIN
 current_state:=ido_designer_web.generation_context(session_key,request_key,session_version,expected_price,concept,request_hash);
 IF current_state->>'state'<>'new' THEN RETURN current_state->>'state'; END IF;
 IF guidance IS NOT NULL THEN
   IF command IS NOT NULL OR snapshot IS NOT NULL OR safety IS NOT NULL OR guidance->>'status' IS DISTINCT FROM 'needs_clarification'
   OR guidance->>'mode' IS DISTINCT FROM 'live' OR NOT EXISTS(SELECT FROM jsonb_array_elements(guidance#>'{_generationGuidance,records}') h
     WHERE h->>'requestId'=request_key::text AND h->>'fingerprint'=request_hash AND h->>'version'=(session_version+1)::text)
   THEN RAISE EXCEPTION 'Invalid generation guidance'; END IF;
   UPDATE public.ai_designer_sessions SET design=guidance,version=version+1,updated_at=clock_timestamp() WHERE id=session_key AND user_id=owner_id;
   RETURN 'updated-guidance';
 END IF;
 SELECT q.scope_hash INTO price_scope FROM ido_agent_runtime.designer_quote q WHERE q.singleton AND q.price=expected_price;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_AGENT_APP_PRICE_CHANGED'; END IF;
 IF concept IS NULL THEN actual_prompt:=current_state#>>'{source,design,generationPrompt}';
 ELSE SELECT c->>'generationPrompt' INTO actual_prompt FROM jsonb_array_elements(current_state#>'{source,design,concepts}') c WHERE c->>'id'=concept; END IF;
 PERFORM ido_agent_runtime.designer_write_generation(request_key,owner_id,session_key,expected_price,price_scope,session_version,
    actual_prompt,command,snapshot,command->>'fingerprint',request_hash,safety);
 RETURN 'created';
END $f$;
REVOKE ALL ON FUNCTION ido_designer_web.generation_context(uuid,uuid,integer,text,text,text),ido_designer_web.confirm_generation(uuid,uuid,integer,text,text,text,jsonb,jsonb,jsonb,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_designer_web.generation_context(uuid,uuid,integer,text,text,text),ido_designer_web.confirm_generation(uuid,uuid,integer,text,text,text,jsonb,jsonb,jsonb,jsonb) TO :"web_role";
COMMIT;
