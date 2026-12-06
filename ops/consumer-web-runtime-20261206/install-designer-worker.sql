\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SELECT set_config('ido.designer_target',:'expected_db',true),set_config('ido.designer_worker',:'ai_worker_role',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.designer_target') OR NOT EXISTS (
  SELECT FROM ido_agent_runtime.binding b JOIN pg_roles r ON r.rolname=b.worker_role
  WHERE r.rolname=current_setting('ido.designer_worker') AND r.rolcanlogin
    AND NOT(r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication))
 OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_agent_runtime' AND nspowner=current_user::regrole)
 THEN RAISE EXCEPTION 'Wrong designer task worker or database'; END IF;
END $guard$;

CREATE OR REPLACE FUNCTION ido_agent_runtime.designer_recover() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 UPDATE public.ai_designer_turns SET state='outcome_unknown',failure_code='AI_DESIGNER_OUTCOME_UNKNOWN',finished_at=clock_timestamp()
 WHERE state='running' AND started_at<clock_timestamp()-interval '2 minutes';
 UPDATE public.ai_designer_turns t SET state='failed',failure_code='AI_DESIGNER_ALLOWANCE_EXPIRED',finished_at=clock_timestamp()
 FROM public.ai_designer_allowances a WHERE t.allowance_id=a.id AND t.state='queued' AND a.expires_at<=clock_timestamp()
 AND NOT EXISTS(SELECT FROM ai_operations.calls c WHERE c.capability='dialogue' AND c.intent=t.id::text AND c.scope=t.allowance_id AND c.fingerprint=t.fingerprint);
END $body$;

CREATE OR REPLACE FUNCTION ido_agent_runtime.designer_claim(scope_id text,provider_id text,model_id text,policy_hash text)
RETURNS TABLE(id uuid,user_id uuid,session_id uuid,expected_version integer,input jsonb,claim_token uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
 IF NOT COALESCE((SELECT enabled FROM ai_operations.settings WHERE singleton FOR SHARE),false) THEN RETURN; END IF;
 RETURN QUERY WITH pending AS (
  SELECT t.id FROM public.ai_designer_turns t JOIN public.profiles p ON p.id=t.user_id AND p.account_status='active'
  JOIN ai_operations.calls c ON c.capability='dialogue' AND c.intent=t.id::text AND c.scope=t.allowance_id AND c.fingerprint=t.fingerprint
  JOIN ai_operations.bindings b ON b.capability=c.capability AND b.scope=c.scope AND b.policy_sha256=c.policy_sha256 AND b.policy_sha256=policy_hash
  WHERE t.state='queued' AND t.allowance_id=scope_id AND t.provider=provider_id AND t.model=model_id
  ORDER BY t.created_at,t.id LIMIT 1 FOR UPDATE OF t SKIP LOCKED)
 UPDATE public.ai_designer_turns t SET state='running',claim_token=gen_random_uuid(),started_at=clock_timestamp()
 FROM pending WHERE pending.id=t.id RETURNING t.id,t.user_id,t.session_id,t.expected_version,t.input,t.claim_token;
END $body$;

CREATE OR REPLACE FUNCTION ido_agent_runtime.designer_finish_context(turn_id uuid,token uuid)
RETURNS TABLE(version integer,design jsonb,manufacturing jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
DECLARE turn public.ai_designer_turns%ROWTYPE; session_row public.ai_designer_sessions%ROWTYPE;
BEGIN
 SELECT t.* INTO turn FROM public.ai_designer_turns t WHERE t.id=turn_id AND t.state='running' AND t.claim_token=token;
 IF NOT FOUND THEN RETURN; END IF;
 -- The admission path locks the credit account before the profile and the conversation.
 PERFORM FROM public.ai_credit_accounts a WHERE a.user_id=turn.user_id FOR UPDATE;
 PERFORM FROM public.profiles p WHERE p.id=turn.user_id AND p.account_status='active' FOR SHARE;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT s.* INTO session_row FROM public.ai_designer_sessions s WHERE s.id=turn.session_id AND s.user_id=turn.user_id FOR UPDATE;
 IF NOT FOUND OR session_row.version<>turn.expected_version THEN RETURN; END IF;
 PERFORM FROM public.ai_designer_turns t WHERE t.id=turn_id AND t.state='running' AND t.claim_token=token FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 RETURN QUERY SELECT session_row.version,session_row.design,(SELECT to_jsonb(source) FROM (
  SELECT t.status template_status,t.fixed_attributes,t.editable_attributes,t.manufacturing_rules,
   m.status profile_status,m.materials,m.process,m.limitations,c.manufacturing_requirements
  FROM public.products p JOIN public.stores s ON s.id=p.store_id AND s.status='active'
  LEFT JOIN public.product_templates t ON t.product_id=p.id AND t.store_id=p.store_id AND t.status='active'
  LEFT JOIN public.manufacturing_profiles m ON m.store_id=p.store_id AND m.status='active'
  LEFT JOIN public.product_categories c ON c.id=p.category_id AND c.status='active'
  WHERE p.id=(session_row.template->>'productId')::uuid AND p.status='active' AND p.customizable LIMIT 1
 ) source);
END $body$;

CREATE OR REPLACE FUNCTION ido_agent_runtime.designer_finish(turn_id uuid,token uuid,result_value jsonb,design_value jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
DECLARE done public.ai_designer_turns%ROWTYPE;
BEGIN
 IF jsonb_typeof(result_value) IS DISTINCT FROM 'object' OR jsonb_typeof(design_value) IS DISTINCT FROM 'object'
  OR NOT EXISTS(SELECT FROM ido_agent_runtime.designer_finish_context(turn_id,token)) THEN RETURN false; END IF;
 UPDATE public.ai_designer_turns SET state='completed',result=result_value,finished_at=clock_timestamp()
 WHERE id=turn_id AND state='running' AND claim_token=token RETURNING * INTO done;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE public.ai_designer_sessions SET version=version+1,design=design_value,updated_at=clock_timestamp()
 WHERE id=done.session_id AND user_id=done.user_id AND version=done.expected_version;
 IF NOT FOUND THEN RAISE EXCEPTION 'Designer session changed during completion'; END IF;
 RETURN true;
END $body$;

CREATE OR REPLACE FUNCTION ido_agent_runtime.designer_fail(turn_id uuid,token uuid,uncertain boolean)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
 UPDATE public.ai_designer_turns SET state=CASE WHEN uncertain THEN 'outcome_unknown' ELSE 'failed' END,
 failure_code=CASE WHEN uncertain THEN 'AI_DESIGNER_OUTCOME_UNKNOWN' ELSE 'AI_DESIGNER_RESPONSE_INVALID' END,finished_at=clock_timestamp()
 WHERE id=turn_id AND claim_token=token AND state='running' AND uncertain IS NOT NULL;
$body$;

CREATE OR REPLACE FUNCTION ido_agent_runtime.designer_next_intent(scope_hash_arg text,allowance text,provider_id text,model_id text)
RETURNS TABLE(id uuid,user_id uuid,session_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
 SELECT i.id,i.user_id,i.session_id FROM designer_generation.intents i
 JOIN public.ai_designer_turns t ON t.id=i.id AND t.session_id=i.session_id AND t.user_id=i.user_id
 JOIN public.profiles p ON p.id=i.user_id AND p.account_status='active'
 WHERE i.state='pending' AND t.state IN('completed','failed','outcome_unknown')
 AND i.scope_hash=scope_hash_arg AND t.allowance_id=allowance AND t.provider=provider_id AND t.model=model_id
 ORDER BY i.created_at,i.id LIMIT 1;
$body$;
REVOKE ALL ON FUNCTION ido_agent_runtime.designer_recover(),ido_agent_runtime.designer_claim(text,text,text,text),
 ido_agent_runtime.designer_finish_context(uuid,uuid),ido_agent_runtime.designer_finish(uuid,uuid,jsonb,jsonb),
 ido_agent_runtime.designer_fail(uuid,uuid,boolean),ido_agent_runtime.designer_next_intent(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_agent_runtime.designer_recover(),ido_agent_runtime.designer_claim(text,text,text,text),
 ido_agent_runtime.designer_finish_context(uuid,uuid),ido_agent_runtime.designer_finish(uuid,uuid,jsonb,jsonb),
 ido_agent_runtime.designer_fail(uuid,uuid,boolean),ido_agent_runtime.designer_next_intent(text,text,text,text) TO :"ai_worker_role";
COMMIT;
