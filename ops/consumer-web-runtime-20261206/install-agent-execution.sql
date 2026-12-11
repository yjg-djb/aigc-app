\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.execution_db',:'expected_db',true),set_config('ido.execution_role',:'ai_worker_role',true),set_config('ido.execution_media',:'media_url_prefix',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.execution_db') OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE worker_role=current_setting('ido.execution_role'))
 OR NOT EXISTS(SELECT FROM ido_agent_jobs.scopes GROUP BY true::boolean HAVING count(*)=2)
 OR EXISTS(SELECT FROM pg_namespace n WHERE n.nspname='ido_agent_execution' AND
  (n.nspowner<>current_user::regrole OR obj_description(n.oid,'pg_namespace') IS DISTINCT FROM 'IDO 0149 leased agent execution'))
 THEN RAISE EXCEPTION 'Unregistered agent execution'; END IF;
END $guard$;
CREATE SCHEMA IF NOT EXISTS ido_agent_execution;
COMMENT ON SCHEMA ido_agent_execution IS 'IDO 0149 leased agent execution';
REVOKE ALL ON SCHEMA ido_agent_execution FROM PUBLIC;
CREATE TABLE IF NOT EXISTS ido_agent_execution.media_origin(singleton boolean PRIMARY KEY CHECK(singleton), prefix text NOT NULL);
REVOKE ALL ON TABLE ido_agent_execution.media_origin FROM PUBLIC;
INSERT INTO ido_agent_execution.media_origin VALUES(true,:'media_url_prefix') ON CONFLICT(singleton) DO NOTHING;
DO $prefix$ BEGIN
 IF NOT EXISTS(SELECT FROM ido_agent_execution.media_origin WHERE prefix=current_setting('ido.execution_media')
  AND length(prefix)<=2048 AND (prefix ~ '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/mobile-candidate/app-api)?/api/ai/agent-media/content[?]access_token=$'
    OR (current_database()='ido_production' AND prefix='https://api.fcztcx.com/app-api/api/ai/agent-media/content?access_token=')))
 THEN RAISE EXCEPTION 'Registered media gateway mismatch'; END IF;
END $prefix$;
CREATE OR REPLACE FUNCTION ido_agent_execution.flush_checks() RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $checks$
BEGIN
 PERFORM ido_agent_jobs.flush_checks();
 SET CONSTRAINTS public.agent_app_creative_invocation, public.agent_app_display_invocation, public.agent_app_failure_complete IMMEDIATE;
 SET CONSTRAINTS public.agent_app_creative_invocation, public.agent_app_display_invocation, public.agent_app_failure_complete DEFERRED;
END $checks$;
CREATE OR REPLACE FUNCTION ido_agent_execution.assert_lease(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,allow_completed boolean DEFAULT false)
RETURNS public.ai_generation_jobs LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $lease$
DECLARE job public.ai_generation_jobs%rowtype; route public.ai_agent_app_tasks%rowtype;
BEGIN
 IF NOT ido_agent_jobs.allowed(kind,scope) THEN RAISE EXCEPTION 'Wrong agent scope'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ai-private-result:'||target::text,0));
 PERFORM FROM public.profiles WHERE id=actor AND account_status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Inactive task owner'; END IF;
 SELECT * INTO job FROM public.ai_generation_jobs WHERE id=target AND user_id=actor FOR UPDATE;
 IF NOT FOUND OR job.mode<>'live' OR job.attempt_count IS DISTINCT FROM attempt THEN RAISE EXCEPTION 'Wrong agent job'; END IF;
 SELECT * INTO route FROM public.ai_agent_app_tasks WHERE generation_id=target AND user_id=actor FOR SHARE;
 IF NOT FOUND OR (route.agent,route.scope_hash,route.claim_worker) IS DISTINCT FROM (kind,scope,worker)
 OR route.next_check_at<=clock_timestamp()
 OR NOT (job.status='processing' AND job.lease_owner=worker AND job.lease_until>clock_timestamp()
         OR allow_completed AND kind='creative' AND job.status='completed')
 OR EXISTS(SELECT FROM public.ai_agent_app_terminations WHERE generation_id=target)
 OR EXISTS(SELECT FROM public.ai_agent_app_failures WHERE generation_id=target)
 OR EXISTS(SELECT FROM public.ai_private_results WHERE generation_id=target AND (state='revoked' OR expires_at<=clock_timestamp()))
 THEN RAISE EXCEPTION 'Expired or mismatched agent lease'; END IF;
 RETURN job;
END $lease$;
CREATE OR REPLACE FUNCTION ido_agent_execution.renew_creative(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,seconds integer)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $renew$
DECLARE result timestamptz;
BEGIN
 PERFORM ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt);
 IF kind<>'creative' OR seconds IS NULL OR seconds NOT BETWEEN 1 AND 900 OR NOT EXISTS(SELECT FROM public.ai_agent_submissions
  WHERE generation_id=target AND user_id=actor AND scope_hash=scope) THEN RAISE EXCEPTION 'Invalid creative renewal'; END IF;
 UPDATE public.ai_generation_jobs j SET lease_until=greatest(j.lease_until,least(a.next_check_at,clock_timestamp()+seconds*interval '1 second')),
 updated_at=clock_timestamp() FROM public.ai_agent_app_tasks a WHERE j.id=target AND a.generation_id=j.id AND j.user_id=actor
 AND j.lease_owner=worker AND j.lease_until>clock_timestamp() AND a.next_check_at>clock_timestamp() RETURNING j.lease_until INTO result;
 IF result IS NULL THEN RAISE EXCEPTION 'Expired creative lease';END IF;
 PERFORM ido_agent_execution.flush_checks();
 RETURN result;
END $renew$;
CREATE OR REPLACE FUNCTION ido_agent_execution.creative_prepare(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,request_key uuid,body text,fingerprint text)
RETURNS SETOF public.ai_agent_submissions LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $prepare$
DECLARE job public.ai_generation_jobs%rowtype; prior public.ai_agent_submissions%rowtype; expected jsonb; actual jsonb; refs jsonb;address text;
BEGIN
 job:=ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt);
 IF kind<>'creative' OR request_key<>target OR octet_length(body)>262144 THEN RAISE EXCEPTION 'Incorrect creative input'; END IF;
 expected:=((job.input->'creative_agent')-'idempotency_key'-'projectId')||jsonb_build_object('user_id',actor,'project_id',job.project_id);
 actual:=body::jsonb;
 IF actual IS DISTINCT FROM expected AND job.input ? 'designer_origin' THEN
  refs:=actual#>'{creative,images}';
  IF jsonb_typeof(refs) IS DISTINCT FROM 'array' OR jsonb_array_length(refs) NOT BETWEEN 1 AND 16
   OR refs IS DISTINCT FROM actual#>'{image,reference_images}' THEN RAISE EXCEPTION 'Invalid designer references'; END IF;
  FOR address IN SELECT jsonb_array_elements_text(refs) LOOP
   IF NOT EXISTS(SELECT FROM public.ai_designer_reference_grants g WHERE g.owner_id=actor AND g.generation_id=target
    AND g.expires_at>clock_timestamp() AND address=g.url_prefix||right(address,43)
    AND right(address,43)~'^[A-Za-z0-9_-]{43}$' AND g.token_sha256=encode(sha256(convert_to(right(address,43),'UTF8')),'hex'))
   THEN RAISE EXCEPTION 'Missing designer reference grant'; END IF;
  END LOOP;
  actual:=actual#-'{creative,images}'#-'{image,reference_images}';
  IF actual->'image'='{}'::jsonb AND NOT (expected?'image') THEN actual:=actual-'image'; END IF;
 END IF;
 IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Creative input differs from approved job'; END IF;
 INSERT INTO public.ai_agent_submissions(generation_id,user_id,project_id,scope_hash,idempotency_key,request_body,request_fingerprint,state)
 VALUES(target,actor,job.project_id,scope,request_key,body,fingerprint,'prepared') ON CONFLICT(generation_id) DO NOTHING;
 SELECT * INTO STRICT prior FROM public.ai_agent_submissions WHERE generation_id=target AND user_id=actor FOR UPDATE;
 IF (prior.scope_hash,prior.idempotency_key,prior.request_body,prior.request_fingerprint) IS DISTINCT FROM(scope,request_key,body,fingerprint) THEN RAISE EXCEPTION 'Creative replay differs'; END IF;
 PERFORM ido_agent_execution.flush_checks();
 RETURN NEXT prior;
END $prepare$;
CREATE OR REPLACE FUNCTION ido_agent_execution.observe_creative(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,upstream uuid,observed text)
RETURNS SETOF public.ai_agent_observations LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $observe$
DECLARE prior public.ai_agent_observations%rowtype;
BEGIN
 PERFORM ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt);
 IF kind<>'creative' OR observed IS NULL OR observed NOT IN('queued','processing','completed','failed') OR NOT EXISTS(SELECT FROM public.ai_agent_submissions
   WHERE generation_id=target AND user_id=actor AND task_id=upstream AND scope_hash=scope AND state='bound') THEN RAISE EXCEPTION 'Wrong upstream task'; END IF;
 SELECT * INTO prior FROM public.ai_agent_observations WHERE generation_id=target AND user_id=actor FOR UPDATE;
 IF FOUND THEN
  IF prior.status='processing' AND observed='queued' OR prior.status IN('completed','failed') AND prior.status<>observed THEN RAISE EXCEPTION 'Inconsistent upstream status'; END IF;
  IF prior.status=observed AND prior.attempt_count=attempt AND prior.worker_id=worker THEN RETURN NEXT prior; RETURN; END IF;
 END IF;
 RETURN QUERY INSERT INTO public.ai_agent_observations AS o(generation_id,user_id,scope_hash,task_id,status,attempt_count,worker_id)
 VALUES(target,actor,scope,upstream,observed,attempt,worker)
 ON CONFLICT(generation_id) DO UPDATE SET status=excluded.status,attempt_count=excluded.attempt_count,worker_id=excluded.worker_id,version=o.version+1 RETURNING *;
END $observe$;
CREATE OR REPLACE FUNCTION ido_agent_execution.creative_transition(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,operation text,proof uuid,upstream uuid DEFAULT NULL)
RETURNS SETOF public.ai_agent_submissions LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $transition$
DECLARE prior public.ai_agent_submissions%rowtype;n integer;
BEGIN
 PERFORM ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt);
 IF kind<>'creative' OR proof IS NULL THEN RAISE EXCEPTION 'Wrong execution lane'; END IF;
 SELECT * INTO STRICT prior FROM public.ai_agent_submissions WHERE generation_id=target AND user_id=actor AND scope_hash=scope FOR UPDATE;
 IF operation='dispatch' THEN
  IF prior.state='prepared' THEN
   UPDATE public.ai_agent_submissions SET state='dispatching',dispatch_token=proof,dispatch_attempt=attempt,dispatch_worker=worker WHERE generation_id=target RETURNING * INTO prior;
   UPDATE public.ai_generation_jobs SET provider_invoked=true,updated_at=clock_timestamp() WHERE id=target;
   UPDATE public.ai_generation_cost_events SET provider_invoked=true WHERE generation_id=target AND user_id=actor AND attempt_count=attempt AND status='started';
   GET DIAGNOSTICS n=ROW_COUNT; IF n<>1 THEN RAISE EXCEPTION 'Missing original cost event'; END IF;
  END IF;
 ELSIF operation IN('bind','unknown') THEN
  IF prior.dispatch_token IS DISTINCT FROM proof OR prior.state='prepared' THEN RAISE EXCEPTION 'Wrong dispatch proof'; END IF;
  IF operation='bind' THEN
   IF upstream IS NULL OR prior.state='bound' AND prior.task_id IS DISTINCT FROM upstream THEN RAISE EXCEPTION 'Wrong upstream receipt'; END IF;
   IF NOT EXISTS (SELECT FROM public.agent_runtime_tasks t WHERE t.id=upstream AND t.user_id=actor AND t.project_id=prior.project_id
     AND t.operation='production.create' AND idempotency_key=prior.idempotency_key::text AND request_sha256=prior.request_fingerprint) THEN RAISE EXCEPTION 'Unverified original upstream receipt'; END IF;
   IF prior.state<>'bound' THEN UPDATE public.ai_agent_submissions SET state='bound',task_id=upstream WHERE generation_id=target RETURNING * INTO prior; END IF;
  ELSIF prior.state='dispatching' THEN UPDATE public.ai_agent_submissions SET state='outcome_unknown' WHERE generation_id=target RETURNING * INTO prior; END IF;
 ELSE RAISE EXCEPTION 'Unknown dispatch transition'; END IF;
 PERFORM ido_agent_execution.flush_checks();
 RETURN NEXT prior;
END $transition$;
CREATE OR REPLACE FUNCTION ido_agent_execution.display_transition(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,operation text,proof uuid,upstream uuid DEFAULT NULL)
RETURNS SETOF public.ai_display_agent_submissions LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $transition$
DECLARE prior public.ai_display_agent_submissions%rowtype;n integer;
BEGIN
 PERFORM ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt);
 IF kind<>'display' OR proof IS NULL THEN RAISE EXCEPTION 'Wrong execution lane'; END IF;
 SELECT * INTO STRICT prior FROM public.ai_display_agent_submissions WHERE generation_id=target AND user_id=actor AND scope_hash=scope FOR UPDATE;
 IF operation='dispatch' THEN
  IF prior.state='prepared' THEN
   IF prior.confirmation_id IS NULL THEN
    PERFORM ido_agent_execution.specialist_dispatch_checks(target,actor,prior.intent_json::jsonb,prior.request_body::jsonb,prior.design_reference_expires_at);
   ELSE
   IF ido_agent_execution.display_selection(target,actor,kind,scope,worker,attempt,prior.confirmation_id) IS NULL THEN RAISE EXCEPTION 'Original design is unavailable'; END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended('ai-private-result:'||(SELECT generation_id::text FROM public.ai_design_confirmations WHERE id=prior.confirmation_id AND user_id=actor),0));
   PERFORM FROM public.ai_private_results WHERE generation_id=(SELECT generation_id FROM public.ai_design_confirmations WHERE id=prior.confirmation_id AND user_id=actor) FOR SHARE;
   END IF;
   PERFORM FROM public.ai_credit_reservations WHERE generation_id=target AND attempt_count=attempt FOR UPDATE;
   UPDATE public.ai_display_agent_submissions SET state='dispatching',dispatch_token=proof,dispatch_attempt=attempt,dispatch_worker=worker WHERE generation_id=target RETURNING * INTO prior;
   UPDATE public.ai_generation_jobs SET provider_invoked=true,updated_at=clock_timestamp() WHERE id=target;
   UPDATE public.ai_generation_cost_events SET provider_invoked=true WHERE generation_id=target AND user_id=actor AND attempt_count=attempt AND status='started';
   GET DIAGNOSTICS n=ROW_COUNT; IF n<>1 THEN RAISE EXCEPTION 'Missing original cost event'; END IF;
  END IF;
 ELSIF operation IN('bind','unknown') THEN
  IF prior.dispatch_token IS DISTINCT FROM proof OR prior.state='prepared' THEN RAISE EXCEPTION 'Wrong dispatch proof'; END IF;
  IF operation='bind' THEN
   IF upstream IS NULL OR prior.state='bound' AND prior.task_id IS DISTINCT FROM upstream THEN RAISE EXCEPTION 'Wrong upstream receipt'; END IF;
   IF NOT EXISTS (SELECT FROM public.agent_runtime_tasks t WHERE t.id=upstream AND t.user_id=actor AND t.project_id=prior.project_id
     AND t.operation='presentation.create' AND idempotency_key=prior.idempotency_key::text AND request_sha256=prior.request_fingerprint) THEN RAISE EXCEPTION 'Unverified original upstream receipt'; END IF;
   IF prior.state<>'bound' THEN UPDATE public.ai_display_agent_submissions SET state='bound',task_id=upstream WHERE generation_id=target RETURNING * INTO prior; END IF;
  ELSIF prior.state='dispatching' THEN UPDATE public.ai_display_agent_submissions SET state='outcome_unknown' WHERE generation_id=target RETURNING * INTO prior; END IF;
 ELSE RAISE EXCEPTION 'Unknown dispatch transition'; END IF;
 PERFORM ido_agent_execution.flush_checks();
 RETURN NEXT prior;
END $transition$;
CREATE OR REPLACE FUNCTION ido_agent_execution.creative_submission(target uuid,actor uuid,kind text,scope text,worker text,attempt integer) RETURNS SETOF public.ai_agent_submissions
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $read$ BEGIN
 PERFORM ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt,true);
 IF kind<>'creative' THEN RAISE EXCEPTION 'Wrong agent lane'; END IF;
 RETURN QUERY SELECT s.* FROM public.ai_agent_submissions s WHERE s.generation_id=target AND s.user_id=actor;
END $read$;
CREATE OR REPLACE FUNCTION ido_agent_execution.display_submission(target uuid,actor uuid,kind text,scope text,worker text,attempt integer) RETURNS SETOF public.ai_display_agent_submissions
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $read$ BEGIN
 PERFORM ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt,true);
 IF kind<>'display' THEN RAISE EXCEPTION 'Wrong agent lane'; END IF;
 RETURN QUERY SELECT s.* FROM public.ai_display_agent_submissions s WHERE s.generation_id=target AND s.user_id=actor;
END $read$;
CREATE OR REPLACE FUNCTION ido_agent_execution.creative_observation(target uuid,actor uuid,kind text,scope text,worker text,attempt integer) RETURNS SETOF public.ai_agent_observations
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $read$ BEGIN
 PERFORM ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt,true);
 IF kind<>'creative' THEN RAISE EXCEPTION 'Wrong agent lane'; END IF;
 RETURN QUERY SELECT s.* FROM public.ai_agent_observations s WHERE s.generation_id=target AND s.user_id=actor;
END $read$;
CREATE OR REPLACE FUNCTION ido_agent_execution.creative_receipt(target uuid,actor uuid,kind text,scope text,worker text,attempt integer) RETURNS TABLE(receipt jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $read$ BEGIN
 PERFORM ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt,true); IF kind<>'creative' THEN RAISE EXCEPTION 'Wrong agent lane'; END IF;
 RETURN QUERY SELECT r.receipt FROM public.ai_agent_private_receipts r WHERE r.generation_id=target AND r.user_id=actor;
END $read$;
CREATE OR REPLACE FUNCTION ido_agent_execution.display_result(target uuid,actor uuid,kind text,scope text,worker text,attempt integer) RETURNS TABLE(manifest_json text,state text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $read$ BEGIN
 PERFORM ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt); IF kind<>'display' THEN RAISE EXCEPTION 'Wrong agent lane'; END IF;
 RETURN QUERY SELECT r.manifest_json,r.state FROM public.ai_display_publications r WHERE r.generation_id=target AND r.user_id=actor;
END $read$;
CREATE OR REPLACE FUNCTION ido_agent_execution.display_selection(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,confirmation uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $selection$
DECLARE job public.ai_generation_jobs%rowtype; present regclass; selected jsonb;
BEGIN
 job:=ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt);
 IF kind<>'display' OR job.input#>>'{display_agent,selection,confirmationId}' IS DISTINCT FROM confirmation::text THEN RAISE EXCEPTION 'Wrong confirmed display source'; END IF;
 IF to_regnamespace('saved_work') IS NULL THEN present:='public.ai_private_results'::regclass;
 ELSE present:='saved_work.private_results'::regclass;END IF;
 EXECUTE format('SELECT jsonb_build_object(''source'',to_jsonb(s)||jsonb_build_object(''id'',c.id,''confirmed_at'',c.confirmed_at),''asset'',to_jsonb(r))
  FROM public.ai_design_confirmations c JOIN public.ai_confirmed_design_sources s ON s.generation_id=c.generation_id AND s.user_id=c.user_id
  JOIN %s r ON r.generation_id=s.generation_id AND r.user_id=s.user_id JOIN public.ai_generation_jobs j ON j.id=s.generation_id AND j.user_id=s.user_id
  WHERE c.id=$1 AND c.user_id=$2 AND s.project_id=$3 AND r.state=''active'' AND r.expires_at>clock_timestamp()
   AND j.status=''completed'' AND j.storage_path=r.object_key AND j.image_url=''/api/ai/private-results/''||j.id::text||''/content''',present)
 INTO selected USING confirmation,actor,job.project_id;
 RETURN selected;
END $selection$;
CREATE OR REPLACE FUNCTION ido_agent_execution.display_asset(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,source_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $asset$
DECLARE job public.ai_generation_jobs%rowtype;chosen jsonb;
BEGIN
 job:=ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt);
 IF job.input#>>'{display_agent,mode}'='wearable_v1' THEN
  RETURN ido_agent_runtime.specialist_parent(target,actor,kind,scope,worker,attempt,source_id)->'asset';
 END IF;
 chosen:=ido_agent_execution.display_selection(target,actor,kind,scope,worker,attempt,(job.input#>>'{display_agent,selection,confirmationId}')::uuid);
 IF chosen#>>'{asset,generation_id}' IS DISTINCT FROM source_id::text THEN RETURN NULL;END IF;
 RETURN chosen->'asset';
END $asset$;
CREATE OR REPLACE FUNCTION ido_agent_execution.display_reference(actor uuid,asset uuid,selected_model uuid,address text,deadline timestamptz)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $reference$
DECLARE token text;prefix text;entry jsonb;
BEGIN
 SELECT m.prefix INTO STRICT prefix FROM ido_agent_execution.media_origin m;
 token:=substr(address,length(prefix)+1);
 IF address IS NULL OR address IS DISTINCT FROM prefix||token OR token!~'^[A-Za-z0-9_-]{43}$' THEN RETURN false; END IF;
 entry:=ido_agent_execution.authorized_media(encode(sha256(convert_to(token,'UTF8')),'hex'));
 RETURN entry IS NOT NULL AND entry->>'viewer_id'=actor::text AND entry->>'model_id' IS NOT DISTINCT FROM selected_model::text
 AND (selected_model IS NOT NULL OR entry->>'generation_id'=asset::text AND entry->>'source_user_id'=actor::text)
 AND deadline BETWEEN clock_timestamp() AND (entry->>'expires_at')::timestamptz;
END $reference$;
-- Rebuild each media capability from the registered gateway and an exact original token.
CREATE OR REPLACE FUNCTION ido_agent_execution.capability_digest(url text,prefix text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,pg_temp AS $digest$
 SELECT CASE WHEN left(url,length(prefix))=prefix AND substring(url FROM length(prefix)+1) ~ '^[a-zA-Z0-9_-]{43}$'

   THEN encode(sha256(convert_to(substring(url FROM length(prefix)+1),'UTF8')),'hex') END;
$digest$;
CREATE OR REPLACE FUNCTION ido_agent_execution.specialist_dispatch_checks(target uuid,actor uuid,intent jsonb,body jsonb,deadline timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $specialist$
DECLARE variant_mode text:=intent->>'mode'; selected uuid; gateway text; model_prefix text; path text; token text; address text;
 expected jsonb; items jsonb:='[]'; claim jsonb; person jsonb; anchor jsonb; entry jsonb; image jsonb; part jsonb;
 grant_data record; src record; sha text; mime text; n integer:=0;
BEGIN
 IF variant_mode IS NULL OR variant_mode NOT IN ('try_on','wearable_v1','vehicle_product_v1') OR deadline IS NULL OR deadline<=clock_timestamp()
 THEN RAISE EXCEPTION 'Invalid specialist dispatch'; END IF;
 SELECT prefix INTO STRICT model_prefix FROM ido_agent_execution.media_origin;
 gateway:=left(model_prefix,-length('/api/ai/agent-media/content?access_token='));
 expected:=jsonb_build_object('user_id',actor,'project_id',intent->>'projectId');
 path:=gateway||'/api/ai/'||CASE variant_mode WHEN 'try_on' THEN 'try-on' WHEN 'wearable_v1' THEN 'wearable' ELSE 'vehicle-product' END||'/source-media/content?access_token=';
 IF variant_mode IN ('try_on','wearable_v1') THEN
  selected:=(intent->>'modelId')::uuid;
  IF variant_mode='try_on' THEN person:=body#>'{try_on,person}'; image:=person->'asset'; ELSE person:=body#>'{wearable,person}'; image:=person; END IF;
  address:=image->>'url';sha:=person->>'content_sha256';mime:=image->>'mime_type';
  token:=ido_agent_execution.capability_digest(address,model_prefix);
  IF token IS NOT NULL THEN
   entry:=ido_agent_execution.authorized_media(token);
   IF (entry->>'viewer_id'=actor::text AND entry->>'model_id'=selected::text AND entry->>'sha256'=sha AND entry->>'content_type'=mime
     AND (entry->>'expires_at')::timestamptz>=deadline
     AND ((entry->>'source_expires_at')::timestamptz>=deadline OR
       (entry->>'source_expires_at' IS NULL AND entry->>'company_asset_id' IS NOT NULL
        AND entry->>'rights_ref' IS NOT NULL AND (entry->>'source_json')::jsonb->>'retention'='until_revoked'))) IS NOT TRUE
   THEN RAISE EXCEPTION 'Selected model unavailable'; END IF;
  ELSE
   token:=ido_agent_execution.capability_digest(address,gateway||'/api/ai/try-on/person-media/content?access_token=');
   entry:=ido_agent_runtime.specialist_photo_grant(token);
   IF (entry->>'owner_id'=actor::text AND entry->>'id'=selected::text AND entry->>'sha256'=sha AND entry->>'content_type'=mime
    AND (entry->>'grant_expires_at')::timestamptz>=deadline) IS NOT TRUE THEN RAISE EXCEPTION 'Selected photo unavailable'; END IF;
  END IF;
  person:=CASE WHEN variant_mode='try_on' THEN jsonb_build_object('asset',jsonb_build_object('url',address,'mime_type',mime),'content_sha256',sha)
    ELSE jsonb_build_object('url',address,'mime_type',mime,'content_sha256',sha) END;
 END IF;
 -- The original before-insert and dispatch triggers recheck item authority, source snapshots, funding and attempt.
 FOR src IN
  SELECT i.position,i.snapshot_json AS snapshot FROM public.ai_try_on_items i WHERE variant_mode='try_on' AND i.user_id=actor AND i.generation_id=target
  UNION ALL SELECT i.position,i.snapshot_json FROM public.ai_wearable_items i WHERE variant_mode='wearable_v1' AND i.user_id=actor AND i.generation_id=target
  UNION ALL SELECT 0,j.input->>'vehicle_product_source' FROM public.ai_generation_jobs j WHERE variant_mode='vehicle_product_v1' AND j.user_id=actor AND j.id=target
  ORDER BY 1
 LOOP
  IF src.position<>n THEN RAISE EXCEPTION 'Incomplete selected sources'; END IF;
  claim:=CASE variant_mode WHEN 'try_on' THEN body#>'{try_on,garments}'->n WHEN 'wearable_v1' THEN body#>'{wearable,items}'->n ELSE body->'vehicle_catalog_film' END;
  image:=CASE WHEN variant_mode='try_on' THEN claim->'asset' ELSE claim->'image' END;
  address:=image->>'url';token:=ido_agent_execution.capability_digest(address,path);
  IF ido_agent_runtime.specialist_dispatch_grant(target,actor,variant_mode,token,src.snapshot,deadline) IS NOT TRUE THEN RAISE EXCEPTION 'Selected item grant unavailable';END IF;
  SELECT * INTO STRICT grant_data FROM ido_agent_runtime.lookup_specialist_grant(variant_mode,token);
  image:=jsonb_build_object('url',address,'mime_type',grant_data.content_type);
  IF variant_mode='vehicle_product_v1' THEN
   part:=jsonb_build_object('contract_version','vehicle_catalog_film_v1','item_id',src.snapshot::jsonb->>'productKey','image',image,'content_sha256',grant_data.sha256);
  ELSE
   part:=jsonb_build_object('item_id',src.snapshot::jsonb->>'garmentKey','slot',intent->'items'->n->>'slot');
   part:=part||CASE WHEN variant_mode='try_on' THEN jsonb_build_object('asset',image,'content_sha256',grant_data.sha256)
    ELSE jsonb_build_object('image',image||jsonb_build_object('content_sha256',grant_data.sha256)) END;
   IF jsonb_typeof(src.snapshot::jsonb->'designBrief')='object' THEN part:=part||jsonb_build_object('design_brief',src.snapshot::jsonb->'designBrief');END IF;
  END IF;
  items:=items||jsonb_build_array(part);n:=n+1;
 END LOOP;
 IF n=0 THEN RAISE EXCEPTION 'Missing selected sources';END IF;
 CASE variant_mode WHEN 'try_on' THEN
  claim:=jsonb_build_object('person',person,'garments',items);
  IF body#>'{try_on}' ? 'contract_version' THEN claim:=claim||jsonb_build_object('contract_version','try_on_v2');END IF;
  expected:=expected||jsonb_build_object('try_on',claim,'options',jsonb_build_object('auto_select_outputs',false,'generate_model_display',true,
    'generate_scene',false,'generate_poster',false,'max_auto_refine',1,'scene_description',intent->>'scene'));
 WHEN 'wearable_v1' THEN
  claim:=jsonb_build_object('contract_version','wearable_display_v1','scene',intent->>'scene','view',intent->>'view','person',person,'items',items);
  IF intent->>'overallGenerationId' IS NOT NULL THEN
   selected:=(intent->>'overallGenerationId')::uuid;address:=body#>>'{wearable,overall_anchor,url}';
   entry:=ido_agent_execution.authorized_media(ido_agent_execution.capability_digest(address,model_prefix));
   IF ido_agent_execution.display_reference(actor,selected,NULL,address,deadline) IS NOT TRUE THEN RAISE EXCEPTION 'Original overall image unavailable';END IF;
   anchor:=jsonb_build_object('url',address,'mime_type',entry->>'content_type','content_sha256',entry->>'sha256');
   claim:=claim||jsonb_build_object('overall_anchor',anchor);
  END IF;
  expected:=expected||jsonb_build_object('wearable',claim);
 WHEN 'vehicle_product_v1' THEN
  selected:=(intent#>>'{vehicle,id}')::uuid;sha:=intent#>>'{vehicle,sha256}';address:=body#>>'{vehicle_transfer,asset,url}';
  IF selected='4e605c8e-3e96-4d9d-98e1-6e7b9a4e3418' THEN
   IF (sha='52596ff0755cc947afc0c61d46c112404a45c86a670ac3b12c852e1bd17d8f4d' AND intent#>>'{vehicle,revision}'='default-electric-fastback-v1'
    AND address=gateway||'/api/ai/display-vehicles/platform-v1/content' AND deadline<=clock_timestamp()+interval '5 minutes') IS NOT TRUE
   THEN RAISE EXCEPTION 'Original platform vehicle required'; END IF;
   mime:='image/png';
  ELSE
   token:=ido_agent_execution.capability_digest(address,gateway||'/api/ai/materials/preview?token=');
   SELECT m.content_type INTO STRICT mime FROM public.creative_material_previews p JOIN public.creative_materials m ON (m.id,m.owner_id)=(p.material_id,p.owner_id)
    WHERE p.token_sha256=token AND p.owner_id=actor AND p.material_id=selected AND p.expires_at>=deadline
    AND m.state='ready' AND m.sha256=sha AND m.sha256=intent#>>'{vehicle,revision}';
  END IF;
  expected:=expected||jsonb_build_object('vehicle_catalog_film',items->0,'vehicle_transfer',jsonb_build_object('contract_version','vehicle_transfer_v1',
   'asset',jsonb_build_object('url',address,'mime_type',mime),'content_sha256',sha),
   'options',jsonb_build_object('auto_select_outputs',false,'generate_scene',true,'generate_poster',false,'generate_model_display',false,'scene_description',intent->>'scene'));
 END CASE;
 IF body IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Original specialist presentation payload required';END IF;
END $specialist$;
CREATE OR REPLACE FUNCTION ido_agent_execution.display_prepare(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,request_key uuid,intent text,body text,fp text,valid_until timestamptz)
RETURNS SETOF public.ai_display_agent_submissions LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $display$
DECLARE job public.ai_generation_jobs%rowtype;original public.ai_display_agent_submissions%rowtype;confirmation uuid;selected jsonb;
BEGIN
 job:=ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt);
 IF kind<>'display' OR request_key IS DISTINCT FROM target OR intent::jsonb IS DISTINCT FROM job.input->'display_agent' THEN RAISE EXCEPTION 'Display source differs from original job'; END IF;
 confirmation:=(intent::jsonb#>>'{selection,confirmationId}')::uuid;
 IF octet_length(body)>524288 OR octet_length(intent)>16384 OR encode(sha256(convert_to(body,'UTF8')),'hex') IS DISTINCT FROM fp THEN RAISE EXCEPTION 'Invalid original display bytes';END IF;
 IF confirmation IS NULL THEN
  PERFORM ido_agent_execution.specialist_dispatch_checks(target,actor,intent::jsonb,body::jsonb,valid_until);
 ELSE
 selected:=ido_agent_execution.display_selection(target,actor,kind,scope,worker,attempt,confirmation);
 IF selected IS NULL THEN RAISE EXCEPTION 'Original design is unavailable';END IF;
 IF (jsonb_typeof(body::jsonb)='object' AND NOT (intent::jsonb ? 'vehicle') AND
   ido_agent_execution.display_reference(actor,(selected#>>'{asset,generation_id}')::uuid,NULL,body::jsonb#>>'{design_asset,url}',valid_until)
   AND (intent::jsonb->>'modelId' IS NULL OR ido_agent_execution.display_reference(actor,NULL,(intent::jsonb->>'modelId')::uuid,
    body::jsonb#>>'{options,model_reference_url}',valid_until))) IS NOT TRUE THEN RAISE EXCEPTION 'Original media grant required'; END IF;
 IF body::jsonb IS DISTINCT FROM jsonb_build_object('user_id',actor,'project_id',job.project_id,'design_asset',jsonb_build_object('url',body::jsonb#>>'{design_asset,url}','mime_type',selected#>>'{asset,content_type}'),
    'design_brief',(selected#>>'{source,brief_json}')::jsonb,'options',jsonb_strip_nulls(jsonb_build_object('auto_select_outputs',false,
    'generate_scene',(intent::jsonb#>'{selection,outputs}')?'scene','generate_poster',(intent::jsonb#>'{selection,outputs}')?'poster',
    'generate_model_display',(intent::jsonb#>'{selection,outputs}')?'model_display','scene_description',intent::jsonb#>>'{selection,scene}',
    'headline',intent::jsonb#>>'{selection,headline}','model_reference_url',CASE WHEN intent::jsonb->>'modelId' IS NOT NULL THEN body::jsonb#>>'{options,model_reference_url}' END)))
 THEN RAISE EXCEPTION 'Prepared presentation differs from the registered intent'; END IF;

 PERFORM pg_advisory_xact_lock(hashtextextended('ai-private-result:'||(selected#>>'{source,generation_id}'),0));
 PERFORM FROM public.ai_generation_jobs WHERE id=(selected#>>'{source,generation_id}')::uuid FOR SHARE;
 PERFORM FROM public.ai_private_results WHERE generation_id=(selected#>>'{source,generation_id}')::uuid FOR SHARE;
 END IF;
 PERFORM FROM public.ai_credit_reservations WHERE generation_id=target AND attempt_count=attempt FOR UPDATE;
 SELECT * INTO original FROM public.ai_display_agent_submissions WHERE generation_id=target AND user_id=actor FOR UPDATE;
 IF FOUND THEN
  IF (original.intent_json,original.scope_hash,original.idempotency_key) IS DISTINCT FROM (intent,scope,request_key) THEN RAISE EXCEPTION 'Display replay differs';END IF;
 ELSE
  INSERT INTO public.ai_display_agent_submissions(generation_id,user_id,project_id,confirmation_id,scope_hash,idempotency_key,intent_json,request_body,request_fingerprint,design_reference_expires_at,state)
  VALUES(target,actor,job.project_id,confirmation,scope,request_key,intent,body,fp,valid_until,'prepared') RETURNING * INTO original;
 END IF;
 PERFORM ido_agent_execution.flush_checks();
 RETURN NEXT original;
END $display$;
CREATE OR REPLACE FUNCTION ido_agent_execution.fail_upstream(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,upstream uuid,version integer,fingerprint text,proof text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $failed$
DECLARE prior public.ai_agent_app_failures%rowtype;
BEGIN
 SELECT * INTO prior FROM public.ai_agent_app_failures WHERE generation_id=target;
 IF FOUND THEN
  IF NOT ido_agent_jobs.allowed(kind,scope) OR (prior.user_id,prior.attempt_count,prior.worker_id,prior.task_id,prior.task_version,prior.scope_hash,prior.reason,prior.proof_json,prior.request_fingerprint)
   IS DISTINCT FROM (actor,attempt,worker,upstream,version,scope,'upstream_failed',proof,fingerprint)
  THEN RAISE EXCEPTION 'Original upstream failure does not match'; END IF;
  RETURN;
 END IF;
 PERFORM ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt);
 IF NOT EXISTS(SELECT FROM public.agent_runtime_tasks WHERE id=upstream AND user_id=actor AND status='failed' AND task_version=version
  AND idempotency_key=target::text AND request_sha256=fingerprint AND operation=CASE kind WHEN 'creative' THEN 'production.create' ELSE 'presentation.create' END)
 THEN RAISE EXCEPTION 'Upstream failure is unconfirmed';END IF;
 INSERT INTO public.ai_agent_app_failures(generation_id,user_id,attempt_count,worker_id,task_id,task_version,scope_hash,request_fingerprint,reason,proof_json)
 VALUES(target,actor,attempt,worker,upstream,version,scope,fingerprint,'upstream_failed',proof);
 PERFORM ido_agent_execution.flush_checks();
END $failed$;
CREATE OR REPLACE FUNCTION ido_agent_execution.selected_model(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,selected uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $model$
DECLARE job public.ai_generation_jobs%rowtype;row jsonb;
BEGIN
 job:=ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt);
 IF kind<>'display' OR job.input#>>'{display_agent,modelId}' IS DISTINCT FROM selected::text THEN RAISE EXCEPTION 'Wrong selected model'; END IF;
 SELECT to_jsonb(m)||jsonb_build_object('object_key',r.object_key,'sha256',r.sha256,'byte_length',r.byte_length,'content_type',r.content_type,
 'storage_identity',r.storage_identity,'rights_ref',r.rights_ref,'source_expires_at',r.expires_at) INTO row
 FROM public.ai_agent_system_models m JOIN public.ai_agent_media_sources r ON r.generation_id IS NOT DISTINCT FROM m.generation_id
 AND r.company_asset_id IS NOT DISTINCT FROM m.company_asset_id AND r.user_id=m.source_user_id WHERE m.id=selected AND m.state='approved';
 RETURN row;
END $model$;
CREATE OR REPLACE FUNCTION ido_agent_execution.issue_media(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,digest text,source_owner uuid,generation uuid,snapshot text,model uuid,
 deadline timestamptz,company uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $media$
DECLARE asset jsonb;description jsonb:=snapshot::jsonb;
BEGIN
 IF deadline<=clock_timestamp() OR deadline>clock_timestamp()+interval '1 hour' OR deadline IS NULL THEN RAISE EXCEPTION 'Invalid media expiry'; END IF;
 IF model IS NULL THEN
  asset:=ido_agent_execution.display_asset(target,actor,kind,scope,worker,attempt,generation);
  IF company IS NOT NULL OR source_owner IS DISTINCT FROM actor OR asset IS NULL OR
  (description->>'userId',description->>'generationId',description->>'objectKey',description->>'storageIdentity',description->>'sha256',
    description->>'contentType',(description->>'byteLength')::bigint,(description->>'expiresAt')::timestamptz)
   IS DISTINCT FROM(actor::text,generation::text,asset->>'object_key',asset->>'storage_identity',asset->>'sha256',asset->>'content_type',
     (asset->>'byte_length')::bigint,(asset->>'expires_at')::timestamptz) OR deadline>(asset->>'expires_at')::timestamptz
  THEN RAISE EXCEPTION 'Wrong selected design media';END IF;
 ELSE
  asset:=ido_agent_execution.selected_model(target,actor,kind,scope,worker,attempt,model);
  IF asset IS NULL OR (asset->>'source_json',asset->>'source_user_id',asset->>'generation_id',asset->>'company_asset_id')
   IS DISTINCT FROM (snapshot,source_owner::text,generation::text,company::text) OR deadline>(asset->>'source_expires_at')::timestamptz THEN RAISE EXCEPTION 'Wrong selected model media';END IF;
 END IF;
 INSERT INTO public.ai_agent_media_grants(token_sha256,viewer_id,source_user_id,generation_id,source_json,model_id,expires_at,company_asset_id)
 VALUES(digest,actor,source_owner,generation,snapshot,model,deadline,company);
END $media$;
CREATE OR REPLACE FUNCTION ido_agent_execution.authorized_media(digest text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $read$
 SELECT to_jsonb(g)||jsonb_build_object('object_key',r.object_key,'sha256',r.sha256,'byte_length',r.byte_length,'content_type',r.content_type,
 'storage_identity',r.storage_identity,'rights_ref',r.rights_ref,'source_expires_at',r.expires_at)
 FROM public.ai_agent_media_grants g JOIN public.profiles p ON p.id=g.viewer_id
 JOIN public.ai_agent_media_sources r ON r.generation_id IS NOT DISTINCT FROM g.generation_id AND r.company_asset_id IS NOT DISTINCT FROM g.company_asset_id AND r.user_id=g.source_user_id
 LEFT JOIN public.ai_agent_system_models m ON m.id=g.model_id
 WHERE g.token_sha256=digest AND g.expires_at>clock_timestamp() AND p.account_status='active'
 AND ((g.model_id IS NULL AND g.company_asset_id IS NULL AND g.viewer_id=g.source_user_id) OR (m.state='approved' AND m.source_user_id=g.source_user_id
 AND m.generation_id IS NOT DISTINCT FROM g.generation_id AND m.company_asset_id IS NOT DISTINCT FROM g.company_asset_id AND m.source_json=g.source_json));
$read$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ido_agent_execution FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_agent_execution TO :"ai_worker_role";
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA ido_agent_execution TO :"ai_worker_role";
REVOKE EXECUTE ON FUNCTION ido_agent_execution.flush_checks(),ido_agent_execution.capability_digest(text,text),ido_agent_execution.specialist_dispatch_checks(uuid,uuid,jsonb,jsonb,timestamptz),ido_agent_execution.display_reference(uuid,uuid,uuid,text,timestamptz) FROM :"ai_worker_role";
DO $web$ DECLARE r name;BEGIN
 SELECT web_role INTO STRICT r FROM ido_agent_runtime.binding;
 EXECUTE format('GRANT USAGE ON SCHEMA ido_agent_execution TO %I',r);
 EXECUTE format('GRANT EXECUTE ON FUNCTION ido_agent_execution.authorized_media(text) TO %I',r);
END $web$;
COMMIT;
