\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.pub_db',:'expected_db',true),set_config('ido.pub_role',:'ai_worker_role',true),
 set_config('ido.pub_storage',:'storage_identity',true),set_config('ido.pub_retention',:'retention_ms',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.pub_db') OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE worker_role=current_setting('ido.pub_role'))
 OR obj_description(to_regnamespace('ido_agent_execution'),'pg_namespace') IS DISTINCT FROM 'IDO 0149 leased agent execution'
 OR EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_agent_output' AND (nspowner<>current_user::regrole OR obj_description(oid,'pg_namespace') IS DISTINCT FROM 'IDO verified agent publication 0149'))
 THEN RAISE EXCEPTION 'Unexpected publication target'; END IF;
END $guard$;
CREATE SCHEMA IF NOT EXISTS ido_agent_output;
COMMENT ON SCHEMA ido_agent_output IS 'IDO verified agent publication 0149';
REVOKE ALL ON SCHEMA ido_agent_output FROM PUBLIC;
CREATE TABLE IF NOT EXISTS ido_agent_output.config(singleton boolean PRIMARY KEY CHECK(singleton),storage text NOT NULL,retention integer NOT NULL);
INSERT INTO ido_agent_output.config VALUES(true,:'storage_identity',:'retention_ms'::integer) ON CONFLICT(singleton) DO NOTHING;
DO $config$ BEGIN
 IF NOT EXISTS(SELECT FROM ido_agent_output.config WHERE storage=current_setting('ido.pub_storage') AND storage ~ '^(s3|oss)-v1:[0-9a-f]{64}$'
 AND retention=current_setting('ido.pub_retention')::integer AND retention BETWEEN 60000 AND 86400000)
 THEN RAISE EXCEPTION 'Unexpected output storage or retention'; END IF;
END $config$;
-- Every artifact must come from the final snapshot of the exact upstream request dispatched by this job.
CREATE OR REPLACE FUNCTION ido_agent_output.upstream(target uuid,actor uuid,kind text,scope text,worker text,attempt integer)
RETURNS public.agent_runtime_tasks LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $up$
DECLARE j public.ai_generation_jobs%rowtype; t public.agent_runtime_tasks%rowtype;
BEGIN
 j:=ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt,true);
 SELECT t0.* INTO STRICT t FROM public.agent_runtime_tasks t0 WHERE t0.user_id=actor AND t0.project_id=j.project_id
 AND t0.idempotency_key=target::text AND t0.status='completed' AND (
  kind='creative' AND t0.operation='production.create' AND EXISTS(SELECT FROM public.ai_agent_submissions s WHERE s.generation_id=target AND s.scope_hash=scope AND s.state='bound' AND s.task_id=t0.id AND s.request_fingerprint=t0.request_sha256)
  OR kind='display' AND t0.operation='presentation.create' AND EXISTS(SELECT FROM public.ai_display_agent_submissions s WHERE s.generation_id=target AND s.scope_hash=scope AND s.state='bound' AND s.task_id=t0.id AND s.request_fingerprint=t0.request_sha256));
 RETURN t;
END $up$;
CREATE OR REPLACE FUNCTION ido_agent_output.artifact(t public.agent_runtime_tasks,kind text,id text)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $a$
DECLARE result jsonb:=t.snapshot->'result';asset jsonb;quality jsonb;
BEGIN
 IF kind='creative' THEN
  SELECT v INTO STRICT asset FROM jsonb_array_elements(result#>'{image_agent,images}') v WHERE v->>'asset_id'=id;
  SELECT v INTO STRICT quality FROM jsonb_array_elements(result#>'{image_agent,asset_reviews}') v WHERE v->>'asset_id'=id;
  IF quality->>'content_sha256' IS DISTINCT FROM asset->>'content_sha256' OR quality->>'reference_sha256' IS DISTINCT FROM encode(sha256(convert_to(asset->>'url','UTF8')),'hex')
   OR result#>>'{image_agent,quality,passed}' IS DISTINCT FROM 'true' OR quality#>>'{quality,passed}' IS DISTINCT FROM 'true' OR quality#>>'{visual_review,reviewed}' IS DISTINCT FROM 'true'
   OR NOT (quality#>>'{visual_review,passed}'='true' OR quality->>'delivery'='accepted_with_deviations' AND result#>>'{image_agent,composition,format}'='ido-composition-v1'
      AND quality#>>'{visual_review,passed}'='false' AND quality#>>'{visual_review,product_structure_valid}'='true'
      AND quality#>>'{visual_review,manufacturing_plausible}'='true' AND (quality#>>'{visual_review,user_intent_score}')::numeric>=0.5
      AND concat(quality#>'{visual_review,missing_requirements}',quality#>'{visual_review,violations}') !~* '刻字|文字|字母|字样|拼写|engrav|letter|text') IS TRUE
   THEN RAISE EXCEPTION 'Creative quality review required';END IF;
 ELSE
  SELECT v INTO STRICT asset FROM jsonb_array_elements(result->'generated_assets') v WHERE v->>'asset_id'=id;
  SELECT v INTO STRICT quality FROM jsonb_array_elements(result->'reviews') v WHERE v->>'asset_id'=id;
  IF quality->>'reference_sha256' IS DISTINCT FROM encode(sha256(convert_to(asset->>'url','UTF8')),'hex')
   OR asset->>'content_sha256' IS DISTINCT FROM quality->>'content_sha256' OR quality->>'passed' IS DISTINCT FROM 'true'
   OR quality->>'reviewed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Presentation quality review required';END IF;
 END IF;
 RETURN asset||jsonb_build_object('qualityReviewId',quality->>'review_id');
END $a$;
CREATE OR REPLACE FUNCTION ido_agent_output.schema_ok(digest text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $schema$
 SELECT EXISTS(SELECT FROM ai_operations.schema_version v,ido_agent_runtime.binding b WHERE v.version=1 AND v.checksum=digest AND b.worker_role=session_user);
$schema$;
CREATE OR REPLACE FUNCTION ido_agent_output.review_request(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,
 binding text,review_scope text,proof text,fingerprint text,image_sha text,policy text,token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $claim$
DECLARE t public.agent_runtime_tasks%rowtype;b jsonb:=binding::jsonb;a jsonb;prior public.ai_agent_safety_reviews%rowtype;expected_id text;
BEGIN
 t:=ido_agent_output.upstream(target,actor,kind,scope,worker,attempt);
 a:=ido_agent_output.artifact(t,kind,b->>'artifactId');
 expected_id:=format('{"scopeHash":%s,"generationId":%s,"artifactId":%s}',to_jsonb(review_scope),to_jsonb(target::text),to_jsonb(b->>'artifactId'));
 IF b IS DISTINCT FROM jsonb_build_object('userId',actor,'generationId',target,'projectId',t.project_id,'taskId',t.id,'scopeHash',scope,
 'idempotencyKey',target,'requestFingerprint',t.request_sha256,'artifactId',a->>'asset_id','providerRequestId',t.id,'sha256',a->>'content_sha256',
 'byteLength',(a->>'byte_length')::int,'contentType',a->>'mime_type') OR a->>'content_sha256' IS DISTINCT FROM image_sha
 OR proof IS DISTINCT FROM encode(sha256(convert_to(expected_id,'UTF8')),'hex') OR fingerprint IS DISTINCT FROM encode(sha256(convert_to(binding,'UTF8')),'hex')
 OR NOT ido_agent_runtime.review_accepted(review_scope) OR token IS NULL OR policy IS NULL THEN RAISE EXCEPTION 'Missing original artifact binding';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('agent-safety:'||review_scope,0));
 SELECT * INTO prior FROM public.ai_agent_safety_reviews WHERE data_id=proof;
 IF FOUND THEN
  IF (prior.purpose,prior.scope_hash,prior.input_sha256,prior.sha256,prior.policy_version) IS DISTINCT FROM ('asset',review_scope,fingerprint,image_sha,policy) THEN RAISE EXCEPTION 'Different review intent';END IF;
  RETURN jsonb_build_object('acquired',false,'token',prior.dispatch_token,'result',CASE WHEN prior.state='completed' THEN jsonb_build_object('decision',prior.decision,'sha256',prior.sha256,'reviewId',prior.review_id,'policyVersion',prior.policy_version) END);
 END IF;
 IF NOT EXISTS(SELECT FROM public.ai_agent_safety_budgets WHERE scope_hash=review_scope) OR NOT ai_operations.reserve('review',review_scope,review_scope,proof,fingerprint)
 THEN RAISE EXCEPTION 'Original moderation budget unavailable';END IF;
 INSERT INTO public.ai_agent_safety_reviews(data_id,scope_hash,input_sha256,sha256,purpose,policy_version,dispatch_token,state)
 VALUES(proof,review_scope,fingerprint,image_sha,'asset',policy,token,'started');
 RETURN jsonb_build_object('acquired',true,'token',token,'result',null);
END $claim$;
CREATE OR REPLACE FUNCTION ido_agent_output.review_result(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,
 artifact_id text,review_scope text,proof text,fingerprint text,token uuid,state_value text,decision_value text,reviewed text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $finish$
DECLARE t public.agent_runtime_tasks%rowtype;expected_id text;
BEGIN
 t:=ido_agent_output.upstream(target,actor,kind,scope,worker,attempt);
 expected_id:=format('{"scopeHash":%s,"generationId":%s,"artifactId":%s}',to_jsonb(review_scope),to_jsonb(target::text),to_jsonb(artifact_id));
 IF proof IS DISTINCT FROM encode(sha256(convert_to(expected_id,'UTF8')),'hex') OR state_value NOT IN('completed','uncertain') THEN RETURN false; END IF;
 UPDATE public.ai_agent_safety_reviews SET state=state_value,decision=decision_value,review_id=reviewed
 WHERE data_id=proof AND scope_hash=review_scope AND dispatch_token=token AND input_sha256=fingerprint AND state='started' AND purpose='asset';
 IF FOUND THEN RETURN true;END IF;
 RETURN state_value='completed' AND EXISTS(SELECT FROM public.ai_agent_safety_reviews WHERE data_id=proof AND scope_hash=review_scope AND dispatch_token=token
 AND input_sha256=fingerprint AND purpose='asset' AND state='completed' AND decision=decision_value AND review_id=reviewed);
END $finish$;
CREATE OR REPLACE FUNCTION ido_agent_output.approved(t public.agent_runtime_tasks,kind text,target uuid,scope text,a jsonb,raw_binding text,review_id text,policy text)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,pg_temp AS $approved$
DECLARE actual jsonb;id text:=coalesce(a->>'artifactId',a->>'assetId');r public.ai_agent_safety_reviews%rowtype; expected text;
BEGIN
 actual:=ido_agent_output.artifact(t,kind,id);
 IF raw_binding::jsonb IS DISTINCT FROM jsonb_build_object('userId',t.user_id,'generationId',target,'projectId',t.project_id,'taskId',t.id,'scopeHash',scope,
 'idempotencyKey',target,'requestFingerprint',t.request_sha256,'artifactId',id,'providerRequestId',t.id,'sha256',actual->>'content_sha256',
 'byteLength',(actual->>'byte_length')::int,'contentType',actual->>'mime_type')
 OR (a->>'userId',a->>'generationId',a->>'sha256',(a->>'byteLength')::int,a->>'contentType') IS DISTINCT FROM
    (t.user_id::text,target::text,actual->>'content_sha256',(actual->>'byte_length')::int,actual->>'mime_type')
 OR kind='display' AND (a->>'kind',a->>'qualityReviewId') IS DISTINCT FROM (actual->>'kind',actual->>'qualityReviewId')
 THEN RETURN false;END IF;
 SELECT journal.* INTO STRICT r FROM public.ai_agent_safety_reviews journal JOIN ai_operations.bindings reg ON reg.capability='review' AND reg.scope=journal.scope_hash AND reg.policy_sha256=journal.scope_hash
 JOIN ai_operations.calls ledger ON ledger.capability='review' AND ledger.scope=reg.scope AND ledger.intent=journal.data_id AND ledger.fingerprint=journal.input_sha256
 WHERE journal.purpose='asset' AND journal.state='completed' AND journal.decision='allow' AND journal.review_id=$7 AND journal.policy_version=$8
   AND journal.input_sha256=encode(sha256(convert_to(raw_binding,'UTF8')),'hex') AND journal.sha256=a->>'sha256';
 expected:=format('{"scopeHash":%s,"generationId":%s,"artifactId":%s}',to_jsonb(r.scope_hash),to_jsonb(target::text),to_jsonb(id));
 RETURN r.data_id=encode(sha256(convert_to(expected,'UTF8')),'hex');
END $approved$;
CREATE OR REPLACE FUNCTION ido_agent_output.prepare(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,
 payload text,bindings jsonb,destination text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $prepare$
DECLARE t public.agent_runtime_tasks%rowtype; j public.ai_generation_jobs%rowtype; root jsonb:=payload::jsonb;img jsonb;main jsonb;
 p public.ai_private_publications%rowtype; c ido_agent_output.config%rowtype;ordinal integer:=0;images jsonb;stored text;
BEGIN
 t:=ido_agent_output.upstream(target,actor,kind,scope,worker,attempt); SELECT * INTO STRICT c FROM ido_agent_output.config;
 SELECT * INTO STRICT j FROM public.ai_generation_jobs WHERE id=target;
 IF NOT j.provider_invoked OR destination IS DISTINCT FROM c.storage OR (root->>'userId',root->>'generationId',root->>'projectId',root->>'taskId',root->>'scopeHash',root->>'requestFingerprint')
 IS DISTINCT FROM (actor::text,target::text,t.project_id::text,t.id::text,scope,t.request_sha256)
 THEN RAISE EXCEPTION 'Wrong private publication'; END IF;
 IF kind='creative' THEN
  IF root->>'idempotencyKey' IS DISTINCT FROM target::text OR root->>'providerRequestId' IS DISTINCT FROM t.id::text OR NOT EXISTS(SELECT FROM public.ai_agent_observations WHERE generation_id=target AND task_id=t.id AND status='completed') THEN RAISE EXCEPTION 'Original observation required';END IF;
  images:=jsonb_build_array(root);main:=root;
 ELSE
  IF root->>'taskVersion' IS DISTINCT FROM t.task_version::text OR t.snapshot#>>'{result,decision,primary_asset_id}' IS DISTINCT FROM root->>'primaryAssetId'
   OR EXISTS(SELECT FROM public.ai_display_result_reviews WHERE generation_id=target) THEN RAISE EXCEPTION 'Display result changed';END IF;
  images:=root->'assets';
 END IF;
 IF jsonb_typeof(images) IS DISTINCT FROM 'array' OR jsonb_typeof(bindings) IS DISTINCT FROM 'array' OR jsonb_array_length(images) NOT BETWEEN 1 AND 3 OR jsonb_array_length(bindings)<>jsonb_array_length(images) THEN RAISE EXCEPTION 'Unexpected output count';END IF;
 FOR img IN SELECT jsonb_array_elements(images) LOOP
  IF NOT ido_agent_output.approved(t,kind,target,scope,img,bindings->>ordinal,coalesce(img->>'reviewId',img->>'safetyReviewId'),coalesce(img->>'reviewPolicy',img->>'safetyPolicy'))
  OR (img->>'expiresAt')::timestamptz<=clock_timestamp() OR (img->>'expiresAt')::timestamptz>date_trunc('milliseconds',(t.snapshot->>'updated_at')::timestamptz)+c.retention*interval '1 millisecond'
  OR kind='display' AND img->>'storageIdentity' IS DISTINCT FROM destination THEN RAISE EXCEPTION 'Current reviewed original output required';END IF;
  IF kind='display' AND img->>'assetId'=root->>'primaryAssetId' THEN main:=img;END IF;ordinal:=ordinal+1;
 END LOOP;
 IF main IS NULL THEN RAISE EXCEPTION 'Missing primary image';END IF;
 SELECT * INTO p FROM public.ai_private_publications WHERE generation_id=target AND user_id=actor;
 IF NOT FOUND THEN
  INSERT INTO public.ai_private_publications(generation_id,user_id,attempt_count,provider,model,sha256,byte_length,content_type,expires_at,storage_identity)
  VALUES(target,actor,attempt,j.provider,j.model,main->>'sha256',(main->>'byteLength')::int,main->>'contentType',(main->>'expiresAt')::timestamptz,destination);
 ELSIF (p.attempt_count,p.sha256,p.byte_length,p.content_type,p.expires_at,p.storage_identity) IS DISTINCT FROM
    (attempt,main->>'sha256',(main->>'byteLength')::integer,main->>'contentType',(main->>'expiresAt')::timestamptz,destination)
 THEN RAISE EXCEPTION 'Conflicting private publication'; END IF;
 IF kind='creative' THEN
  SELECT receipt::text INTO stored FROM public.ai_agent_private_receipts WHERE generation_id=target;
  IF NOT FOUND THEN INSERT INTO public.ai_agent_private_receipts(generation_id,user_id,attempt_count,receipt) VALUES(target,actor,attempt,root);
  ELSIF stored::jsonb IS DISTINCT FROM root THEN RAISE EXCEPTION 'Different original review'; END IF;
 ELSE
  SELECT manifest_json INTO stored FROM public.ai_display_publications WHERE generation_id=target;
  IF NOT FOUND THEN INSERT INTO public.ai_display_publications(generation_id,user_id,manifest_json,state) VALUES(target,actor,payload,'prepared');
  ELSIF stored IS DISTINCT FROM payload THEN RAISE EXCEPTION 'Different original manifest';END IF;
  SET CONSTRAINTS public.display_publication_commit IMMEDIATE; SET CONSTRAINTS public.display_publication_commit DEFERRED;
 END IF;
 PERFORM ido_agent_execution.flush_checks();
 RETURN root;
END $prepare$;
CREATE OR REPLACE FUNCTION ido_agent_output.original(target uuid,actor uuid,kind text,scope text,worker text,attempt integer)
RETURNS SETOF public.ai_private_publications LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $original$
BEGIN
 PERFORM ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt,true);
 RETURN QUERY SELECT p.* FROM public.ai_private_publications p WHERE p.generation_id=target AND p.user_id=actor AND p.attempt_count=attempt AND p.expires_at>clock_timestamp();
END $original$;
CREATE OR REPLACE FUNCTION ido_agent_output.finish(target uuid,actor uuid,kind text,scope text,worker text,attempt integer)
RETURNS SETOF public.ai_generation_jobs LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $finish$
DECLARE j public.ai_generation_jobs%rowtype;p public.ai_private_publications%rowtype; reservation public.ai_credit_reservations%rowtype;key text;sponsored boolean:=false;
BEGIN
 j:=ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt,true);
 SELECT * INTO STRICT p FROM public.ai_private_publications WHERE generation_id=target AND user_id=actor AND attempt_count=attempt AND expires_at>clock_timestamp();
 key:='ai-private-results/'||actor||'/'||target||'/'||p.sha256||'.'||CASE p.content_type WHEN 'image/png' THEN 'png' WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/webp' THEN 'webp' END;
 IF j.status='completed' THEN
  IF NOT EXISTS(SELECT FROM public.ai_private_results WHERE generation_id=target AND user_id=actor AND object_key=key AND state='active') THEN RAISE EXCEPTION 'Missing original recovered object';END IF;
  RETURN NEXT j;RETURN;
 END IF;
 PERFORM ido_agent_output.upstream(target,actor,kind,scope,worker,attempt);
 IF kind='display' THEN
  IF EXISTS(SELECT FROM public.ai_display_result_reviews WHERE generation_id=target) THEN RAISE EXCEPTION 'Display requires separate review';END IF;
  UPDATE public.ai_display_publications SET state='publishing' WHERE generation_id=target AND user_id=actor AND state='prepared';
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing prepared manifest';END IF;
 ELSIF NOT EXISTS(SELECT FROM public.ai_agent_private_receipts WHERE generation_id=target AND user_id=actor AND attempt_count=attempt) THEN RAISE EXCEPTION 'Missing approved receipt';END IF;
 SELECT r.* INTO STRICT reservation FROM public.ai_credit_reservations r JOIN public.ai_credit_accounts a ON a.user_id=r.user_id
 WHERE r.generation_id=target AND r.user_id=actor AND r.attempt_count=attempt AND r.status='reserved' AND r.credits=j.estimated_credits AND a.reserved_credits>=r.credits FOR UPDATE OF r,a;
 IF to_regnamespace('ai_experience_runtime') IS NOT NULL THEN EXECUTE 'SELECT ai_experience_runtime.sponsored($1,$2)' INTO sponsored USING target,attempt;END IF;
 UPDATE public.ai_generation_jobs SET status='completed',image_url='/api/ai/private-results/'||target||'/content',storage_path=key,completed_at=now(),retryable=false,lease_owner=NULL,lease_until=NULL,updated_at=now()
 WHERE id=target AND status='processing' AND lease_owner=worker AND lease_until>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'Job expired before settlement';END IF;
 UPDATE public.ai_generation_cost_events SET status='completed',provider_request_id=NULL,finished_at=now() WHERE generation_id=target AND attempt_count=attempt AND status='started';
 IF NOT FOUND THEN RAISE EXCEPTION 'Missing original cost entry'; END IF;
 UPDATE public.ai_credit_reservations SET status='charged',provider_invoked=true,final_status='completed',settled_at=now() WHERE generation_id=target AND attempt_count=attempt;
 UPDATE public.ai_credit_accounts SET reserved_credits=reserved_credits-reservation.credits,lifetime_charged_credits=lifetime_charged_credits+CASE WHEN sponsored THEN 0 ELSE reservation.credits END,updated_at=now() WHERE user_id=actor;
 INSERT INTO public.ai_private_results(generation_id,user_id,state,object_key,sha256,byte_length,content_type,expires_at,storage_identity) VALUES(target,actor,'active',key,p.sha256,p.byte_length,p.content_type,p.expires_at,p.storage_identity);
 IF kind='display' THEN UPDATE public.ai_display_publications SET state='published' WHERE generation_id=target AND state='publishing';
  SET CONSTRAINTS public.display_publication_commit IMMEDIATE; SET CONSTRAINTS public.display_publication_commit DEFERRED;
 END IF;
 PERFORM ido_agent_execution.flush_checks();
 IF p.expires_at<=clock_timestamp() OR j.lease_until<=clock_timestamp() THEN RAISE EXCEPTION 'Expired output'; END IF;
 RETURN QUERY SELECT * FROM public.ai_generation_jobs WHERE id=target;
END $finish$;
CREATE OR REPLACE FUNCTION ido_agent_output.design(target uuid,actor uuid,kind text,scope text,worker text,attempt integer, value jsonb,identity_sha text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $design$
DECLARE t public.agent_runtime_tasks%rowtype;j public.ai_generation_jobs%rowtype;r public.ai_agent_private_receipts%rowtype;asset jsonb;old public.ai_confirmed_design_sources%rowtype;
BEGIN
 j:=ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt,true);t:=ido_agent_output.upstream(target,actor,kind,scope,worker,attempt);
 SELECT * INTO STRICT r FROM public.ai_agent_private_receipts WHERE generation_id=target AND user_id=actor;
 asset:=ido_agent_output.artifact(t,kind,r.receipt->>'artifactId');
 IF kind<>'creative' OR j.status<>'completed' OR (value->>'taskId',value->>'taskVersion',value->>'projectId',value->>'assetSha256',value->>'qualityReviewId') IS DISTINCT FROM
 (t.id::text,t.task_version::text,t.project_id::text,asset->>'content_sha256',asset->>'qualityReviewId') OR (value->>'briefJson')::jsonb IS DISTINCT FROM t.snapshot#>'{result,creative_agent,design_brief}'
 OR (value->>'identityJson')::jsonb IS DISTINCT FROM t.snapshot#>'{result,creative_agent,design_brief,identity_fingerprint}'
 OR (value->>'canonicalIdentity')::jsonb IS DISTINCT FROM (value->>'identityJson')::jsonb
 OR identity_sha IS DISTINCT FROM encode(sha256(convert_to(value->>'canonicalIdentity','UTF8')),'hex')
 OR NOT EXISTS(SELECT FROM public.ai_private_results WHERE generation_id=target AND user_id=actor AND object_key=j.storage_path AND sha256=value->>'assetSha256' AND state='active' AND expires_at>clock_timestamp())
 THEN RAISE EXCEPTION 'Wrong published design';END IF;
 SELECT * INTO old FROM public.ai_confirmed_design_sources WHERE generation_id=target;
 IF FOUND THEN
 IF (old.task_id,old.task_version,old.quality_review_id::text,old.identity_sha256,old.asset_sha256,old.brief_json::jsonb) IS DISTINCT FROM (t.id,t.task_version,asset->>'qualityReviewId',identity_sha,value->>'assetSha256',(value->>'briefJson')::jsonb) THEN RAISE EXCEPTION 'Conflicting reviewed design';END IF;
 RETURN true;END IF;
 INSERT INTO public.ai_confirmed_design_sources(generation_id,user_id,project_id,task_id,task_version,brief_json,identity_json,identity_sha256,asset_sha256,quality_review_id)
 VALUES(target,actor,t.project_id,t.id,t.task_version,value->>'briefJson',value->>'identityJson',identity_sha,value->>'assetSha256',asset->>'qualityReviewId');
 RETURN false;
END $design$;
CREATE OR REPLACE FUNCTION ido_agent_output.review_hold(target uuid,actor uuid,kind text,scope text,worker text,attempt integer)
RETURNS SETOF public.ai_display_result_reviews LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $h$
BEGIN PERFORM ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt);
 RETURN QUERY SELECT r.* FROM public.ai_display_result_reviews r WHERE r.generation_id=target AND r.user_id=actor;
END $h$;
CREATE OR REPLACE FUNCTION ido_agent_output.reviewed_decision(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,
 artifact_id text,reviewed text,policy text,decision_value text) RETURNS SETOF public.ai_agent_safety_reviews
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $r$
DECLARE t public.agent_runtime_tasks%rowtype;a jsonb;
BEGIN
 t:=ido_agent_output.upstream(target,actor,kind,scope,worker,attempt);
 a:=ido_agent_output.artifact(t,kind,artifact_id);
 RETURN QUERY SELECT r.* FROM public.ai_agent_safety_reviews r JOIN ai_operations.bindings b ON b.capability='review' AND b.scope=r.scope_hash AND b.policy_sha256=r.scope_hash
 JOIN ai_operations.calls c ON c.capability='review' AND c.scope=r.scope_hash AND c.intent=r.data_id AND c.fingerprint=r.input_sha256
 WHERE r.purpose='asset' AND r.review_id=reviewed AND r.policy_version=policy AND r.state='completed' AND r.decision=decision_value AND r.sha256=a->>'content_sha256' AND r.data_id=
 encode(sha256(convert_to(format('{"scopeHash":%s,"generationId":%s,"artifactId":%s}',to_jsonb(r.scope_hash),to_jsonb(target::text),to_jsonb(artifact_id)),'UTF8')),'hex');
END $r$;
CREATE OR REPLACE FUNCTION ido_agent_output.reject(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,
 upstream uuid,version integer,fingerprint text,reason_value text,proof text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $reject$
DECLARE t public.agent_runtime_tasks%rowtype;d jsonb:=proof::jsonb;r public.ai_agent_safety_reviews%rowtype;
BEGIN
 t:=ido_agent_output.upstream(target,actor,kind,scope,worker,attempt);
 IF (t.id,t.task_version,t.request_sha256) IS DISTINCT FROM(upstream,version,fingerprint) THEN RAISE EXCEPTION 'Different upstream decision';END IF;
 IF reason_value IN('content_rejected','review_unavailable') THEN
  SELECT * INTO STRICT r FROM ido_agent_output.reviewed_decision(target,actor,kind,scope,worker,attempt,d->>'artifactId',d->>'reviewId',d->>'reviewPolicy',
    CASE reason_value WHEN 'content_rejected' THEN 'block' ELSE 'review' END);
  IF r.sha256 IS DISTINCT FROM d->>'sha256' THEN RAISE EXCEPTION 'Different rejected artifact'; END IF;
 ELSE RAISE EXCEPTION 'Unsupported output decision';END IF;
 INSERT INTO public.ai_agent_app_failures(generation_id,user_id,attempt_count,worker_id,task_id,task_version,scope_hash,request_fingerprint,reason,proof_json)
 VALUES(target,actor,attempt,worker,t.id,t.task_version,scope,t.request_sha256,reason_value,proof);
 PERFORM ido_agent_execution.flush_checks();
END $reject$;
REVOKE ALL ON ALL TABLES IN SCHEMA ido_agent_output FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ido_agent_output FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_agent_output TO :"ai_worker_role";
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA ido_agent_output TO :"ai_worker_role";
REVOKE EXECUTE ON FUNCTION ido_agent_output.artifact(public.agent_runtime_tasks,text,text), ido_agent_output.upstream(uuid,uuid,text,text,text,integer),
 ido_agent_output.approved(public.agent_runtime_tasks,text,uuid,text,jsonb,text,text,text) FROM :"ai_worker_role";
COMMIT;
