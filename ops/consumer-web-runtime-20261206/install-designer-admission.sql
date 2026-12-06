\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=pg_catalog,public,pg_temp;
SELECT set_config('ido.admission_db',:'expected_db',true),set_config('ido.admission_worker',:'ai_worker_role',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.admission_db')
 OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE worker_role=current_setting('ido.admission_worker'))
 OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_agent_runtime' AND nspowner=current_user::regrole)
 OR EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
   WHERE n.nspname='public' AND a.privilege_type='CREATE' AND NOT EXISTS(SELECT FROM pg_roles r WHERE r.oid=a.grantee AND
      (r.rolsuper OR r.oid=n.nspowner OR r.oid=(SELECT datdba FROM pg_database WHERE datname=current_database()) OR r.rolname='pg_database_owner')))
 THEN RAISE EXCEPTION 'Unexpected creative job target'; END IF;
END $guard$;
CREATE TABLE IF NOT EXISTS ido_agent_runtime.designer_quote (
 singleton boolean PRIMARY KEY CHECK(singleton),scope_hash text NOT NULL CHECK(scope_hash~'^[0-9a-f]{64}$'),
 price text NOT NULL CHECK(price~'^[A-Za-z0-9._-]{1,100}$'),ttl integer NOT NULL CHECK(ttl BETWEEN 60 AND 86400));
INSERT INTO ido_agent_runtime.designer_quote VALUES(true,:'creative_scope',:'creative_price',:'creative_ttl'::integer) ON CONFLICT DO NOTHING;
INSERT INTO public.ai_agent_app_prices(agent,scope_hash,price_version,credits,provider,model,undelivered_policy)
 SELECT 'creative',q.scope_hash,q.price,:'creative_credits'::integer,:'creative_provider',:'creative_model',:'creative_undelivered'
 FROM ido_agent_runtime.designer_quote q WHERE q.scope_hash=:'creative_scope' AND q.price=:'creative_price' AND q.ttl=:'creative_ttl'::integer
 AND :'creative_credits'::integer BETWEEN 1 AND 10000 AND :'creative_undelivered' IN('hold_for_review_v1','release_undelivered_v1')
 ON CONFLICT DO NOTHING;
SELECT 1 / (EXISTS(SELECT FROM ido_agent_runtime.designer_quote q JOIN public.ai_agent_app_prices p ON
 p.agent='creative' AND p.scope_hash=q.scope_hash AND p.price_version=q.price JOIN ido_agent_jobs.scopes s ON s.kind='creative' AND s.scope_hash=q.scope_hash
 WHERE q.scope_hash=:'creative_scope' AND q.price=:'creative_price' AND q.ttl=:'creative_ttl'::integer AND p.credits=:'creative_credits'::integer
 AND p.provider=:'creative_provider' AND p.model=:'creative_model' AND p.undelivered_policy=:'creative_undelivered'))::integer AS quote_verified \gset
REVOKE ALL ON ido_agent_runtime.designer_quote FROM PUBLIC;

-- Internal predicate shared with the read-only compiler. All five values come from the user's immutable intent.
CREATE OR REPLACE FUNCTION ido_agent_runtime.designer_pending(target uuid,owner_id uuid,project uuid,price text,scope text)
RETURNS SETOF designer_generation.intents LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT i.* FROM designer_generation.intents i JOIN public.ai_designer_turns t ON (t.id,t.user_id,t.session_id,t.expected_version)=(i.id,i.user_id,i.session_id,i.expected_version)
 JOIN public.profiles p ON p.id=i.user_id AND p.account_status='active'
 WHERE (i.id,i.user_id,i.session_id,i.expected_price_version,i.scope_hash)=(target,owner_id,project,price,scope)
 AND i.state='pending' AND t.state IN('completed','failed','outcome_unknown');
$f$;

CREATE OR REPLACE FUNCTION ido_agent_runtime.designer_lock_intent(target uuid,owner_id uuid,project uuid,scope text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE item designer_generation.intents%ROWTYPE; turn public.ai_designer_turns%ROWTYPE; ver integer; state_out text; refusal text;
BEGIN
 SELECT i.* INTO item FROM designer_generation.intents i WHERE (i.id,i.user_id,i.session_id,i.scope_hash)=(target,owner_id,project,scope) AND i.state='pending';
 IF NOT FOUND OR NOT EXISTS(SELECT FROM ido_agent_runtime.designer_pending(target,owner_id,project,item.expected_price_version,scope)) THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('designer-generate:'||target::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('ai-generation:'||target::text,0));
 PERFORM FROM public.ai_credit_accounts WHERE user_id=owner_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Original credit account missing'; END IF;
 PERFORM FROM public.profiles WHERE id=owner_id AND account_status='active' FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT s.version INTO ver FROM public.ai_designer_sessions s WHERE s.id=project AND s.user_id=owner_id FOR UPDATE;
 SELECT i.* INTO item FROM designer_generation.intents i WHERE i.id=target AND i.state='pending' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT t.* INTO STRICT turn FROM public.ai_designer_turns t WHERE (t.id,t.user_id,t.session_id)=(target,owner_id,project);
 IF turn.state IN('failed','outcome_unknown') THEN state_out:='rejected';refusal:=coalesce(turn.failure_code,'AI_DESIGNER_RESPONSE_INVALID');
 ELSIF turn.state<>'completed' THEN RETURN NULL;
 ELSIF turn.result->>'status'='needs_clarification' OR (turn.result->>'status'='ready_to_generate'
 AND ((turn.input->'directionChoice'='true'::jsonb AND jsonb_array_length(coalesce(turn.result->'concepts','[]'::jsonb))>=2)
 OR turn.result->'_requiresDirectionChoice'='true'::jsonb)) THEN state_out:='needs_clarification';
 ELSIF ver IS DISTINCT FROM item.expected_version+1 THEN state_out:='rejected';refusal:='AI_DESIGNER_VERSION_CONFLICT';
 ELSIF NOT EXISTS(SELECT FROM ido_agent_runtime.designer_quote q WHERE q.scope_hash=scope AND q.price=item.expected_price_version) THEN state_out:='rejected';refusal:='AI_AGENT_APP_PRICE_CHANGED';
 END IF;
 IF state_out IS NOT NULL THEN
  UPDATE designer_generation.intents SET state=state_out,failure_code=refusal,updated_at=clock_timestamp() WHERE id=target;
  RETURN jsonb_build_object('terminal',true);
 END IF;
 RETURN jsonb_build_object('id',target,'userId',owner_id,'sessionId',project,'version',ver,'scopeHash',scope,'priceVersion',item.expected_price_version);
END $f$;
CREATE OR REPLACE FUNCTION ido_agent_runtime.designer_close_intent(target uuid,owner_id uuid,project uuid,price text,scope text,
  refusal text,guidance jsonb,retry_time timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE original jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM ido_agent_runtime.designer_pending(target,owner_id,project,price,scope)) THEN RETURN false; END IF;
 original:=ido_agent_runtime.designer_lock_intent(target,owner_id,project,scope);
 IF original IS NULL OR original->'terminal'='true'::jsonb THEN RETURN false; END IF;
 IF refusal IS NOT NULL THEN
  IF refusal!~'^AI_[A-Z0-9_]{1,95}$' OR guidance IS NOT NULL THEN RAISE EXCEPTION 'Invalid designer refusal'; END IF;
  IF refusal IN('AI_EXPERIENCE_LIMIT','AI_EXPERIENCE_RATE_LIMIT') AND to_regnamespace('ai_experience_runtime') IS NOT NULL THEN
   INSERT INTO ai_experience_runtime.refusals(intent_id,user_id,code,retry_at) VALUES(target,owner_id,refusal,retry_time) ON CONFLICT(intent_id) DO NOTHING;
  END IF;
  UPDATE designer_generation.intents SET state='rejected',failure_code=refusal,updated_at=clock_timestamp() WHERE id=target;
 ELSE
  IF guidance->>'status' IS DISTINCT FROM 'needs_clarification' OR guidance->>'mode' IS DISTINCT FROM 'live'
   OR NOT EXISTS(SELECT FROM jsonb_array_elements(guidance#>'{_generationGuidance,records}') r
    WHERE r->>'requestId'=target::text AND r->>'version'=((original->>'version')::integer+1)::text)
  THEN RAISE EXCEPTION 'Invalid designer guidance'; END IF;
  UPDATE public.ai_designer_sessions SET design=guidance,version=version+1,updated_at=clock_timestamp() WHERE id=project AND user_id=owner_id;
  UPDATE designer_generation.intents SET state='needs_clarification',updated_at=clock_timestamp() WHERE id=target;
 END IF;
 RETURN true;
END $f$;

CREATE OR REPLACE FUNCTION ido_agent_runtime.designer_write_generation(target uuid,owner_id uuid,project uuid,price text,scope text,
 expected_version integer,selected_prompt text,command jsonb,snapshot jsonb,request_hash text,admission_hash text,safety jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE original_design jsonb; session_template jsonb; session_attributes jsonb; stored_input jsonb;
 quoted public.ai_agent_app_prices%ROWTYPE; lifetime integer; funding text; cap record; available integer; clock_at timestamptz;
BEGIN
 SELECT design,template,attributes INTO STRICT original_design,session_template,session_attributes FROM public.ai_designer_sessions WHERE id=project AND user_id=owner_id AND version=expected_version;
 IF original_design->>'mode' IS DISTINCT FROM 'live' OR original_design->>'status' IS DISTINCT FROM 'ready_to_generate'
  OR (command->>'id',command->>'projectId',command->>'expectedPriceVersion',command->>'agent') IS DISTINCT FROM (target::text,project::text,price,'creative'::text)
  OR request_hash IS NULL OR request_hash !~ '^[0-9a-f]{64}$' OR command->>'fingerprint' IS DISTINCT FROM request_hash
  OR admission_hash IS NULL OR admission_hash !~ '^[0-9a-f]{64}$'
  OR snapshot->'command' IS DISTINCT FROM command OR snapshot->'attributes' IS DISTINCT FROM session_attributes
  OR snapshot->'template' IS DISTINCT FROM session_template OR snapshot->'design' IS DISTINCT FROM original_design
  OR safety->>'decision' IS DISTINCT FROM 'allow' OR safety->>'fingerprint' IS NULL OR safety->>'fingerprint' !~ '^[0-9a-f]{64}$'
 THEN RAISE EXCEPTION 'Creative request and original intent do not match'; END IF;
 stored_input:=command->'input';
 IF stored_input#>>'{designer_origin,session_id}' IS DISTINCT FROM project::text
 OR stored_input#>>'{designer_origin,version}' IS DISTINCT FROM expected_version::text
 OR stored_input#>>'{creative_agent,idempotency_key}' IS DISTINCT FROM target::text OR stored_input#>>'{creative_agent,project_id}' IS DISTINCT FROM project::text
 OR stored_input#>'{creative_agent,skip_presentation}' IS DISTINCT FROM 'true'::jsonb
 OR selected_prompt IS NULL OR stored_input#>>'{creative_agent,creative,text}' IS DISTINCT FROM selected_prompt
 THEN RAISE EXCEPTION 'Creative command does not belong to original dialogue'; END IF;
 IF EXISTS(SELECT FROM public.ai_agent_app_drafts WHERE id=target AND (user_id<>owner_id OR fingerprint<>request_hash OR expires_at<=clock_timestamp()) FOR SHARE)
 THEN RAISE EXCEPTION 'AI_AGENT_DRAFT_UNAVAILABLE'; END IF;
 SELECT p.* INTO STRICT quoted FROM public.ai_agent_app_prices p WHERE p.agent='creative' AND p.scope_hash=scope AND p.price_version=price;
 SELECT q.ttl INTO STRICT lifetime FROM ido_agent_runtime.designer_quote q WHERE q.price=designer_write_generation.price AND q.scope_hash=designer_write_generation.scope;
 IF NOT COALESCE((SELECT enabled FROM ai_operations.settings WHERE singleton FOR SHARE),false) THEN RAISE EXCEPTION 'AI_OPERATIONS_PAUSED'; END IF;
 FOR cap IN SELECT * FROM (VALUES ('image'),('vision'),('review')) n(kind) LOOP
  IF NOT EXISTS(SELECT FROM ai_operations.bindings b WHERE b.capability=cap.kind) THEN RAISE EXCEPTION 'AI_OPERATIONS_UNAVAILABLE'; END IF;
  SELECT (to_jsonb(s)->>(cap.kind||'_limit'))::integer INTO available FROM ai_operations.settings s WHERE singleton;
  IF (SELECT count(*) FROM ai_operations.calls c WHERE c.capability=cap.kind AND c.month=date_trunc('month',clock_timestamp() AT TIME ZONE 'Asia/Shanghai')::date)>=available
  THEN RAISE EXCEPTION 'AI_OPERATIONS_MONTHLY_LIMIT'; END IF;
 END LOOP;
 IF EXISTS(SELECT FROM public.ai_generation_jobs WHERE id=target) THEN RAISE EXCEPTION 'AI_AGENT_APP_IDEMPOTENCY_CONFLICT'; END IF;
 funding:=ido_agent_runtime.designer_reserve_funding(owner_id,target,quoted.credits);
 IF funding IS NULL OR funding NOT IN('daily','purchase','credits','legacy') THEN RAISE EXCEPTION 'Unknown creative funding source'; END IF;
 INSERT INTO public.ai_generation_jobs(id,user_id,project_id,kind,provider,model,mode,prompt,input,input_fingerprint,billing_price_version,estimated_credits)
 VALUES(target,owner_id,project,'product',quoted.provider,quoted.model,'live',stored_input::text,stored_input,request_hash,price,quoted.credits);
 -- The 0149 ledger has no billing_failure_policy column. The optional experience
 -- runtime owns it and only its existing funding receipts use delivery billing.
 IF funding<>'legacy' THEN
  UPDATE public.ai_generation_jobs SET billing_failure_policy='delivered' WHERE id=target AND user_id=owner_id;
 END IF;
 UPDATE public.ai_credit_accounts SET available_credits=available_credits-CASE WHEN funding IN('daily','purchase') THEN 0 ELSE quoted.credits END,
 reserved_credits=reserved_credits+quoted.credits,updated_at=now() WHERE user_id=owner_id;
 INSERT INTO public.ai_credit_reservations(generation_id,user_id,attempt_count,credits,price_version,status) VALUES(target,owner_id,1,quoted.credits,price,'reserved');
 INSERT INTO public.ai_generation_safety_events(generation_id,user_id,request_type,stage,decision,policy_version,categories,rule_ids,input_fingerprint)
 VALUES(target,owner_id,'product_generation','preflight','allow',safety->>'policyVersion',ARRAY(SELECT jsonb_array_elements_text(safety->'categories')),ARRAY(SELECT jsonb_array_elements_text(safety->'ruleIds')),safety->>'fingerprint');
 clock_at:=clock_timestamp();
 INSERT INTO public.ai_agent_app_tasks(generation_id,user_id,project_id,agent,scope_hash,request_fingerprint,created_at,dispatch_expires_at,undelivered_policy)
 VALUES(target,owner_id,project,'creative',scope,request_hash,clock_at,clock_at+lifetime*interval '1 second',quoted.undelivered_policy);
 INSERT INTO public.ai_designer_generations(id,user_id,session_id,session_version,fingerprint,snapshot)
 VALUES(target,owner_id,project,expected_version,admission_hash,snapshot);
 -- The original, deferred checks must execute with the same table access as this fixed transaction.
 SET CONSTRAINTS public.agent_held_complete,public.agent_app_termination_credit,public.agent_app_failure_credit,public.try_on_admission_complete,
  public.try_on_v2_admission_complete,public.wearable_admission_complete,public.vehicle_product_admission_complete IMMEDIATE;
 SET CONSTRAINTS public.agent_held_complete,public.agent_app_termination_credit,public.agent_app_failure_credit,public.try_on_admission_complete,
  public.try_on_v2_admission_complete,public.wearable_admission_complete,public.vehicle_product_admission_complete DEFERRED;
 RETURN true;
END $f$;
CREATE OR REPLACE FUNCTION ido_agent_runtime.designer_admit(target uuid,owner_id uuid,project uuid,price text,scope text,
 command jsonb,snapshot jsonb,request_hash text,admission_hash text,safety jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE original jsonb; prompt text;
BEGIN
 IF NOT EXISTS(SELECT FROM ido_agent_runtime.designer_pending(target,owner_id,project,price,scope)) THEN RETURN false; END IF;
 original:=ido_agent_runtime.designer_lock_intent(target,owner_id,project,scope);
 IF original IS NULL OR original->'terminal'='true'::jsonb THEN RETURN false; END IF;
 SELECT design->>'generationPrompt' INTO STRICT prompt FROM public.ai_designer_sessions WHERE id=project AND user_id=owner_id;
 PERFORM ido_agent_runtime.designer_write_generation(target,owner_id,project,price,scope,(original->>'version')::integer,prompt,
   command,snapshot,request_hash,admission_hash,safety);
 UPDATE designer_generation.intents SET state='admitted',task_id=target,updated_at=clock_timestamp() WHERE id=target AND state='pending';
 IF NOT FOUND THEN RAISE EXCEPTION 'Original creative receipt missing'; END IF;
 RETURN true;
END $f$;
REVOKE ALL ON FUNCTION ido_agent_runtime.designer_write_generation(uuid,uuid,uuid,text,text,integer,text,jsonb,jsonb,text,text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ido_agent_runtime.designer_pending(uuid,uuid,uuid,text,text),
 ido_agent_runtime.designer_lock_intent(uuid,uuid,uuid,text),ido_agent_runtime.designer_close_intent(uuid,uuid,uuid,text,text,text,jsonb,timestamptz),
 ido_agent_runtime.designer_admit(uuid,uuid,uuid,text,text,jsonb,jsonb,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_agent_runtime.designer_lock_intent(uuid,uuid,uuid,text),
 ido_agent_runtime.designer_close_intent(uuid,uuid,uuid,text,text,text,jsonb,timestamptz),
 ido_agent_runtime.designer_admit(uuid,uuid,uuid,text,text,jsonb,jsonb,text,text,jsonb) TO :"ai_worker_role";
COMMIT;
