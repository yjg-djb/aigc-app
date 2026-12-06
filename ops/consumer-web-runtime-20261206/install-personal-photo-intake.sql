\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.photo_db',:'expected_db',true),set_config('ido.photo_web',:'web_role',true),set_config('ido.photo_worker',:'ai_worker_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.photo_db') OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding b
   JOIN pg_roles w ON w.rolname=b.web_role JOIN pg_roles a ON a.rolname=b.worker_role
   WHERE b.web_role=current_setting('ido.photo_web') AND b.worker_role=current_setting('ido.photo_worker') AND b.web_role<>b.worker_role
   AND w.rolcanlogin AND a.rolcanlogin AND NOT(w.rolsuper OR w.rolbypassrls OR a.rolsuper OR a.rolbypassrls))
 OR obj_description(to_regnamespace('ido_agent_output'),'pg_namespace') IS DISTINCT FROM 'IDO verified agent publication 0149'
 OR to_regprocedure('ido_agent_runtime.specialist_photo(uuid,uuid,jsonb,text,timestamptz)') IS NULL
 OR EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a WHERE n.nspname='public'
  AND a.privilege_type='CREATE' AND NOT EXISTS(SELECT FROM pg_roles role WHERE role.oid=a.grantee AND
    (role.rolsuper OR role.oid=n.nspowner OR role.oid=(SELECT datdba FROM pg_database WHERE datname=current_database()) OR role.rolname='pg_database_owner')))
 OR EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_personal_photo' AND
   (nspowner<>current_user::regrole OR obj_description(oid,'pg_namespace') IS DISTINCT FROM 'IDO consent-bound personal photo queue 0149'))
 THEN RAISE EXCEPTION 'Unexpected personal photo configuration'; END IF;
END $guard$;
CREATE SCHEMA IF NOT EXISTS ido_personal_photo;
COMMENT ON SCHEMA ido_personal_photo IS 'IDO consent-bound personal photo queue 0149';
REVOKE ALL ON SCHEMA ido_personal_photo FROM PUBLIC;
CREATE TABLE IF NOT EXISTS ido_personal_photo.work (
 photo uuid PRIMARY KEY REFERENCES public.ai_personal_try_on_media(id), token uuid, lease_until timestamptz,
 next_attempt timestamptz NOT NULL DEFAULT clock_timestamp(), attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 put_started boolean NOT NULL DEFAULT false, legacy boolean NOT NULL DEFAULT false);
REVOKE ALL ON TABLE ido_personal_photo.work FROM PUBLIC, :"web_role", :"ai_worker_role";

CREATE OR REPLACE FUNCTION ido_personal_photo.begin_photo(source text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $body$
DECLARE s jsonb:=source::jsonb; actor uuid:=nullif(current_setting('app.account_id',true),'')::uuid; m public.ai_personal_try_on_media%ROWTYPE;
 created timestamptz:=(s->>'createdAt')::timestamptz; fp text;
BEGIN
 IF NOT ido_agent_runtime.viewer_active() OR s->>'ownerId' IS DISTINCT FROM actor::text OR octet_length(source)>4096 OR jsonb_typeof(s)<>'object'
 OR (SELECT count(*) FROM jsonb_object_keys(s))<>18 OR s->>'consentVersion' IS DISTINCT FROM 'personal-try-on-v1'
 OR s->>'consentPurpose' IS DISTINCT FROM 'personal_try_on' OR NOT EXISTS(SELECT FROM ido_agent_output.config WHERE storage=s->>'storageIdentity')
 THEN RAISE EXCEPTION 'AI_PERSON_PHOTO_INPUT_INVALID';END IF;
 fp:=encode(sha256(convert_to(format('{"sha256":%s,"byteLength":%s,"contentType":%s,"consent":{"accepted":true,"version":"personal-try-on-v1","purpose":"personal_try_on"}}',
 to_json(s->>'sha256'),(s->>'byteLength')::integer,to_json(s->>'contentType')),'UTF8')),'hex');
 IF s->>'requestFingerprint' IS DISTINCT FROM fp THEN RAISE EXCEPTION 'AI_PERSON_PHOTO_INPUT_INVALID';END IF;
 PERFORM 1 FROM public.profiles WHERE id=actor AND account_status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_PERSON_PHOTO_UNAVAILABLE'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('photo:'||actor::text||':'||(s->>'idempotencyKey'),0));
 SELECT * INTO m FROM public.ai_personal_try_on_media WHERE owner_id=actor AND idempotency_key=(s->>'idempotencyKey')::uuid FOR SHARE;
 IF NOT FOUND THEN
  IF created NOT BETWEEN clock_timestamp()-interval '1 minute' AND clock_timestamp()+interval '1 minute'
  OR (s->>'expiresAt')::timestamptz IS DISTINCT FROM created+interval '24 hours'
  OR (s->>'uploadExpiresAt')::timestamptz IS DISTINCT FROM created+interval '15 minutes'
  OR NOT EXISTS(SELECT FROM ai_operations.bindings b JOIN public.ai_agent_safety_reviews r ON r.data_id=b.acceptance_data_id AND r.scope_hash=b.scope
    WHERE b.capability='review' AND b.scope=s->>'reviewScopeHash' AND b.policy_sha256=b.scope AND r.policy_version=s->>'reviewPolicyVersion'
     AND r.state='completed' AND r.purpose='probe' AND r.decision='allow')
  THEN RAISE EXCEPTION 'AI_PERSON_PHOTO_INPUT_INVALID';END IF;
  INSERT INTO public.ai_personal_try_on_media(id,owner_id,idempotency_key,request_fingerprint,source_json,sha256,byte_length,content_type,
   storage_identity,object_key,quarantine_key,created_at,expires_at,upload_expires_at,consent_version,consent_purpose,consent_accepted_at,
   review_scope_hash,review_policy_version,state) VALUES((s->>'id')::uuid,actor,(s->>'idempotencyKey')::uuid,fp,source,s->>'sha256',(s->>'byteLength')::integer,
   s->>'contentType',s->>'storageIdentity',s->>'objectKey',s->>'quarantineKey',created,(s->>'expiresAt')::timestamptz,(s->>'uploadExpiresAt')::timestamptz,
   s->>'consentVersion','personal_try_on',created,s->>'reviewScopeHash',s->>'reviewPolicyVersion','uploading') RETURNING * INTO m;
 END IF;
 IF m.request_fingerprint IS DISTINCT FROM fp THEN RAISE EXCEPTION 'AI_PERSON_PHOTO_IDEMPOTENCY_CONFLICT';END IF;
 RETURN to_jsonb(m)-'claim_token'-'cleanup_token'||jsonb_build_object('claim_token',NULL);
END $body$;
CREATE OR REPLACE FUNCTION ido_personal_photo.request(photo uuid, action text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $request$
DECLARE m public.ai_personal_try_on_media%ROWTYPE; actor uuid:=nullif(current_setting('app.account_id',true),'')::uuid;
BEGIN
 IF NOT ido_agent_runtime.viewer_active() OR action NOT IN('enqueue','revoke') OR action IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO m FROM public.ai_personal_try_on_media WHERE id=photo AND owner_id=actor FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL;END IF;
 IF action='revoke' THEN
  UPDATE public.ai_personal_try_on_media SET state='revoked',revoked_at=coalesce(revoked_at,clock_timestamp()) WHERE id=photo RETURNING * INTO m;
  DELETE FROM ido_personal_photo.work w WHERE w.photo=m.id;
 ELSIF m.state='uploading' THEN
  IF m.upload_expires_at<=clock_timestamp() OR m.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'AI_PERSON_PHOTO_UPLOAD_CLOSED'; END IF;
  UPDATE public.ai_personal_try_on_media SET state='reviewing',claim_token=gen_random_uuid() WHERE id=photo RETURNING * INTO m;
  INSERT INTO ido_personal_photo.work(photo) VALUES(m.id);
 ELSIF m.state IN('reviewing','publishing') AND m.expires_at>clock_timestamp() THEN
  -- The earlier process may already have sent a review or written an approved object.
  INSERT INTO ido_personal_photo.work(photo,legacy,put_started) VALUES(m.id,true,m.state='publishing') ON CONFLICT DO NOTHING;
 END IF;
 RETURN to_jsonb(m)-'claim_token'-'cleanup_token'||jsonb_build_object('claim_token',NULL);
END $request$;
CREATE OR REPLACE FUNCTION ido_personal_photo.claim() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $claim$
DECLARE m public.ai_personal_try_on_media%ROWTYPE; hold uuid; at_time timestamptz:=clock_timestamp();
BEGIN
 IF NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE worker_role=session_user) THEN RAISE EXCEPTION 'AI_PERSON_PHOTO_WORKER_REQUIRED'; END IF;
 -- Retain exact completion acknowledgements only during the original photo's lifetime.
 DELETE FROM ido_personal_photo.work q WHERE q.photo IN (SELECT old.photo FROM ido_personal_photo.work old
  JOIN public.ai_personal_try_on_media p ON p.id=old.photo WHERE p.revoked_at IS NOT NULL OR p.expires_at<=at_time ORDER BY old.photo LIMIT 25);
 -- A stopped process cannot acknowledge its fifth lease. Settle from the original journal before handing out ordinary leases.
 SELECT p.* INTO m FROM ido_personal_photo.work w JOIN public.ai_personal_try_on_media p ON p.id=w.photo
 JOIN public.profiles a ON a.id=p.owner_id AND a.account_status='active'
 WHERE p.state='reviewing' AND p.revoked_at IS NULL AND p.expires_at>at_time AND w.attempts=5
 AND (w.token IS NULL OR w.lease_until<=at_time) ORDER BY w.next_attempt,p.id LIMIT 1 FOR UPDATE OF p SKIP LOCKED;
 IF FOUND THEN
  hold:=gen_random_uuid();
  UPDATE ido_personal_photo.work w SET token=hold,lease_until=least(at_time+interval '2 minutes',m.expires_at) WHERE w.photo=m.id;
  IF ido_personal_photo.advance(m.id,hold,'decision') IS NULL THEN
   PERFORM ido_personal_photo.advance(m.id,hold,'retry');
  ELSE
   -- Only an approved photograph keeps its work row for the read/write phase.
   UPDATE ido_personal_photo.work q SET token=NULL,lease_until=NULL,next_attempt=at_time WHERE q.photo=m.id;
  END IF;
 END IF;
 SELECT p.* INTO m FROM ido_personal_photo.work w JOIN public.ai_personal_try_on_media p ON p.id=w.photo
 JOIN public.profiles a ON a.id=p.owner_id AND a.account_status='active'
 WHERE p.state IN('reviewing','publishing') AND p.revoked_at IS NULL AND p.expires_at>at_time
 AND w.next_attempt<=at_time AND (w.token IS NULL OR w.lease_until<=at_time) AND w.attempts<5
 ORDER BY w.next_attempt,p.id LIMIT 1 FOR UPDATE OF p SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL;END IF;
 hold:=gen_random_uuid();
 UPDATE ido_personal_photo.work w SET token=hold,lease_until=least(at_time+interval '2 minutes',m.expires_at),attempts=attempts+1
 WHERE w.photo=m.id AND (w.token IS NULL OR w.lease_until<=at_time) AND w.attempts<5;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('source_json',m.source_json,'lease',hold,'phase',CASE m.state WHEN 'publishing' THEN 'publishing' ELSE 'review' END);
END $claim$;
CREATE OR REPLACE FUNCTION ido_personal_photo.locked(photo uuid,hold uuid) RETURNS public.ai_personal_try_on_media
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE m public.ai_personal_try_on_media%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE worker_role=session_user) THEN RAISE EXCEPTION 'AI_PERSON_PHOTO_WORKER_REQUIRED'; END IF;
 SELECT p.* INTO m FROM public.ai_personal_try_on_media p JOIN ido_personal_photo.work w ON w.photo=p.id
 JOIN public.profiles a ON a.id=p.owner_id AND a.account_status='active'
 WHERE p.id=$1 AND w.token=$2 AND w.lease_until>clock_timestamp() AND p.expires_at>clock_timestamp()
 AND p.state IN('reviewing','publishing') AND p.revoked_at IS NULL FOR UPDATE OF p;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_PERSON_PHOTO_LEASE_UNAVAILABLE';END IF;
 RETURN m;
END $f$;
CREATE OR REPLACE FUNCTION ido_personal_photo.review_id(m public.ai_personal_try_on_media) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $id$
 SELECT encode(sha256(convert_to(format('{"scopeHash":%s,"personPhotoId":%s,"ownerId":%s}',to_json(m.review_scope_hash),to_json(m.id),to_json(m.owner_id)),'UTF8')),'hex')
$id$;
CREATE OR REPLACE FUNCTION ido_personal_photo.review_request(photo uuid,hold uuid,proof text,fingerprint text,scope text,policy text,digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $review$
DECLARE m public.ai_personal_try_on_media%ROWTYPE; prior public.ai_agent_safety_reviews%ROWTYPE; token uuid;
BEGIN
 m:=ido_personal_photo.locked(photo,hold);
 IF m.state<>'reviewing' OR (proof,fingerprint,scope,policy,digest) IS DISTINCT FROM
  (ido_personal_photo.review_id(m),encode(sha256(convert_to(m.source_json,'UTF8')),'hex'),m.review_scope_hash,m.review_policy_version,m.sha256)
 OR NOT ido_agent_runtime.review_accepted(scope) THEN RAISE EXCEPTION 'AI_PERSON_PHOTO_REVIEW_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('agent-safety:'||scope,0));
 SELECT * INTO prior FROM public.ai_agent_safety_reviews WHERE data_id=proof;
 IF FOUND THEN
  IF (prior.scope_hash,prior.input_sha256,prior.sha256,prior.purpose,prior.policy_version) IS DISTINCT FROM
     (scope,fingerprint,digest,'personal_photo'::text,policy)
  OR NOT EXISTS(SELECT FROM ai_operations.calls c WHERE c.capability='review' AND c.scope=$5 AND c.intent=proof AND c.fingerprint=$4)
  THEN RAISE EXCEPTION 'AI_PERSON_PHOTO_REVIEW_INVALID'; END IF;
  RETURN jsonb_build_object('acquired',false,'token',prior.dispatch_token,'result',CASE WHEN prior.state='completed' THEN
   jsonb_build_object('decision',prior.decision,'sha256',prior.sha256,'reviewId',prior.review_id,'policyVersion',prior.policy_version) END);
 END IF;
 IF EXISTS(SELECT FROM ido_personal_photo.work w WHERE w.photo=m.id AND w.legacy) THEN RAISE EXCEPTION 'AI_SAFETY_RESPONSE_UNKNOWN'; END IF;
 IF NOT EXISTS(SELECT FROM public.ai_agent_safety_budgets WHERE scope_hash=$5) OR NOT ai_operations.reserve('review',scope,scope,proof,fingerprint)
 THEN RAISE EXCEPTION 'AI_PERSON_PHOTO_REVIEW_UNAVAILABLE';END IF;
 token:=gen_random_uuid();
 INSERT INTO public.ai_agent_safety_reviews(data_id,scope_hash,input_sha256,sha256,purpose,policy_version,dispatch_token,state)
 VALUES(proof,scope,fingerprint,digest,'personal_photo',policy,token,'started');
 RETURN jsonb_build_object('acquired',true,'token',token,'result',NULL);
END $review$;
CREATE OR REPLACE FUNCTION ido_personal_photo.finish_review(photo uuid,hold uuid,proof text,token uuid,state_value text,verdict text,reference text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $finish$
DECLARE m public.ai_personal_try_on_media%ROWTYPE;
BEGIN
 m:=ido_personal_photo.locked(photo,hold);
 IF m.state<>'reviewing' OR proof IS DISTINCT FROM ido_personal_photo.review_id(m)
 OR ((state_value='completed' AND verdict IN('allow','block','review') AND length(reference) BETWEEN 1 AND 256 AND length(btrim(reference))>0)
   OR (state_value='uncertain' AND verdict IS NULL AND reference IS NULL)) IS DISTINCT FROM true THEN RETURN false; END IF;
 UPDATE public.ai_agent_safety_reviews r SET state=state_value,decision=verdict,review_id=reference WHERE r.data_id=proof AND r.purpose='personal_photo'
 AND r.dispatch_token=token AND r.input_sha256=encode(sha256(convert_to(m.source_json,'UTF8')),'hex') AND r.scope_hash=m.review_scope_hash
 AND r.sha256=m.sha256 AND r.policy_version=m.review_policy_version AND r.state='started'
 AND EXISTS(SELECT FROM ai_operations.calls c WHERE c.capability='review' AND c.scope=r.scope_hash AND c.intent=r.data_id AND c.fingerprint=r.input_sha256);
 IF FOUND THEN RETURN true; END IF;
 RETURN state_value='completed' AND EXISTS(SELECT FROM public.ai_agent_safety_reviews r WHERE r.data_id=proof AND r.dispatch_token=token AND r.state='completed'
 AND r.purpose='personal_photo' AND r.decision=verdict AND r.review_id=reference AND r.scope_hash=m.review_scope_hash AND r.sha256=m.sha256
 AND r.input_sha256=encode(sha256(convert_to(m.source_json,'UTF8')),'hex') AND r.policy_version=m.review_policy_version);
END $finish$;
CREATE OR REPLACE FUNCTION ido_personal_photo.advance(photo uuid,hold uuid,action text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $advance$
DECLARE m public.ai_personal_try_on_media%ROWTYPE; r public.ai_agent_safety_reviews%ROWTYPE; w ido_personal_photo.work%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE worker_role=session_user) THEN RAISE EXCEPTION 'AI_PERSON_PHOTO_WORKER_REQUIRED'; END IF;
 IF action='published' AND EXISTS(SELECT FROM public.ai_personal_try_on_media p JOIN ido_personal_photo.work q ON q.photo=p.id
   WHERE p.id=$1 AND p.state='available' AND p.review_decision='allow' AND p.expires_at>clock_timestamp() AND p.revoked_at IS NULL
   AND EXISTS(SELECT FROM public.profiles a WHERE a.id=p.owner_id AND a.account_status='active') AND q.token=$2 AND q.put_started) THEN RETURN 'published'; END IF;
 m:=ido_personal_photo.locked(photo,hold);
 SELECT * INTO STRICT w FROM ido_personal_photo.work q WHERE q.photo=$1 AND q.token=hold FOR UPDATE;
 SELECT a.* INTO r FROM public.ai_agent_safety_reviews a JOIN ai_operations.calls c ON c.capability='review' AND c.scope=a.scope_hash AND c.policy_sha256=a.scope_hash
  AND c.intent=a.data_id AND c.fingerprint=a.input_sha256
 WHERE a.data_id=ido_personal_photo.review_id(m) AND a.scope_hash=m.review_scope_hash AND a.sha256=m.sha256
 AND a.purpose='personal_photo' AND a.policy_version=m.review_policy_version AND a.input_sha256=encode(sha256(convert_to(m.source_json,'UTF8')),'hex');
 IF action='decision' THEN
  IF r.state IS DISTINCT FROM 'completed' THEN RETURN NULL; END IF;
  IF m.state='reviewing' THEN
   UPDATE public.ai_personal_try_on_media SET state=CASE WHEN r.decision='allow' THEN 'publishing' ELSE 'rejected' END,
    review_data_id=r.data_id,review_decision=r.decision WHERE id=m.id;
   IF r.decision<>'allow' THEN
    DELETE FROM ido_personal_photo.work q WHERE q.photo=m.id;
   ELSE
    -- A recorded decision ends provider work. Recovery now gets its own bounded read/write phase.
    UPDATE ido_personal_photo.work q SET attempts=0 WHERE q.photo=m.id;
   END IF;
  END IF;
  RETURN r.decision;
 ELSIF action IN('start_write','published') THEN
  IF (m.state,m.review_data_id,m.review_decision,r.state,r.decision) IS DISTINCT FROM
   ('publishing'::text,r.data_id,'allow'::text,'completed'::text,'allow'::text) OR r.data_id IS NULL THEN RAISE EXCEPTION 'AI_PERSON_PHOTO_REVIEW_INVALID';END IF;
  IF action='start_write' THEN
   IF w.put_started THEN RETURN 'already_started'; END IF;
   UPDATE ido_personal_photo.work q SET put_started=true WHERE q.photo=m.id; RETURN 'started';
  END IF;
  IF NOT w.put_started THEN RAISE EXCEPTION 'AI_PERSON_PHOTO_REVIEW_INVALID';END IF;
  UPDATE public.ai_personal_try_on_media SET state='available' WHERE id=m.id;
  RETURN 'published';
 ELSIF action IN('unknown','retry') THEN
  IF m.state='reviewing' AND r.state IS DISTINCT FROM 'completed' AND ((action='unknown' AND (r.state IN('started','uncertain') OR w.legacy)) OR w.attempts>=5) THEN
   UPDATE public.ai_personal_try_on_media SET state='review_unknown' WHERE id=m.id;
   DELETE FROM ido_personal_photo.work q WHERE q.photo=m.id; RETURN 'unknown';
  END IF;
  UPDATE ido_personal_photo.work q SET token=NULL,lease_until=NULL,next_attempt=clock_timestamp()+least(8,w.attempts)*interval '2 seconds' WHERE q.photo=m.id;
  RETURN 'deferred';
 END IF;
 RAISE EXCEPTION 'AI_PERSON_PHOTO_ACTION_INVALID';
END $advance$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ido_personal_photo FROM PUBLIC, :"web_role", :"ai_worker_role";
GRANT USAGE ON SCHEMA ido_personal_photo TO :"web_role", :"ai_worker_role";
GRANT EXECUTE ON FUNCTION ido_personal_photo.begin_photo(text),ido_personal_photo.request(uuid,text) TO :"web_role";
GRANT EXECUTE ON FUNCTION ido_personal_photo.claim(),ido_personal_photo.review_request(uuid,uuid,text,text,text,text,text),
 ido_personal_photo.finish_review(uuid,uuid,text,uuid,text,text,text),ido_personal_photo.advance(uuid,uuid,text) TO :"ai_worker_role";
COMMIT;
