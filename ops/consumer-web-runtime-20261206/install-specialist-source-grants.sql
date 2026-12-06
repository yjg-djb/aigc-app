\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.source_grant_db', :'expected_db',true),
       set_config('ido.source_grant_web', :'web_role',true),
       set_config('ido.source_grant_worker', :'ai_worker_role',true),
       set_config('ido.source_grant_ttl', :'source_grant_ttl_ms',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.source_grant_db')
 OR current_setting('ido.source_grant_ttl') !~ '^[1-9][0-9]{4,6}$'
 OR current_setting('ido.source_grant_ttl')::integer NOT BETWEEN 60000 AND 3600000
 OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding b WHERE b.web_role=current_setting('ido.source_grant_web')
   AND b.worker_role=current_setting('ido.source_grant_worker') AND b.web_role<>b.worker_role)
 OR NOT EXISTS(SELECT FROM pg_namespace WHERE oid='ido_agent_runtime'::regnamespace AND nspowner=current_user::regrole)
 OR to_regprocedure('ido_agent_runtime.specialist_inputs(uuid,uuid,text,text,text,integer)') IS NULL
 OR EXISTS(SELECT FROM pg_namespace n,aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
   WHERE n.nspname='public' AND a.privilege_type='CREATE' AND a.grantee<>n.nspowner
   AND NOT EXISTS(SELECT FROM pg_roles r WHERE r.oid=a.grantee AND r.rolsuper))
 THEN RAISE EXCEPTION 'Invalid specialist media grant binding'; END IF;
END $guard$;
CREATE TABLE IF NOT EXISTS ido_agent_runtime.specialist_grant_policy(
 singleton boolean PRIMARY KEY CHECK(singleton), ttl_ms integer NOT NULL CHECK(ttl_ms BETWEEN 60000 AND 3600000));
REVOKE ALL ON TABLE ido_agent_runtime.specialist_grant_policy FROM PUBLIC, :"web_role", :"ai_worker_role";
INSERT INTO ido_agent_runtime.specialist_grant_policy VALUES(true,:'source_grant_ttl_ms'::integer)
 ON CONFLICT(singleton) DO NOTHING;
DO $ttl$ BEGIN
 IF NOT EXISTS(SELECT FROM ido_agent_runtime.specialist_grant_policy WHERE singleton AND ttl_ms=current_setting('ido.source_grant_ttl')::integer)
 THEN RAISE EXCEPTION 'Specialist media grant lifetime differs from the deployed profile'; END IF;
END $ttl$;
CREATE TABLE IF NOT EXISTS ido_agent_runtime.specialist_grant_bindings(
 token_digest text PRIMARY KEY, target uuid NOT NULL REFERENCES public.ai_generation_jobs(id) ON DELETE CASCADE,
 actor uuid NOT NULL, variant text NOT NULL CHECK(variant IN('try_on','vehicle_product_v1','wearable_v1')),
 shared_token text UNIQUE REFERENCES public.ai_try_on_source_grants(token_sha256) ON DELETE CASCADE,
 wearable_token text UNIQUE REFERENCES public.ai_wearable_source_grants(token_sha256) ON DELETE CASCADE,
 CHECK((variant='wearable_v1' AND wearable_token IS NOT NULL AND wearable_token=token_digest AND shared_token IS NULL)
    OR (variant<>'wearable_v1' AND shared_token IS NOT NULL AND shared_token=token_digest AND wearable_token IS NULL)));
CREATE INDEX IF NOT EXISTS specialist_grants_generation ON ido_agent_runtime.specialist_grant_bindings(target);
REVOKE ALL ON TABLE ido_agent_runtime.specialist_grant_bindings FROM PUBLIC, :"web_role", :"ai_worker_role";

CREATE OR REPLACE FUNCTION ido_agent_runtime.issue_specialist_grant(
 target uuid,actor uuid,kind text,scope text,worker text,attempt integer,variant text,
 token_digest text,source_kind text,source_id uuid,snapshot text,media_digest text,mime text,deadline timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $body$
DECLARE expires_now timestamptz:=clock_timestamp(); max_ttl integer;
BEGIN
 IF kind IS DISTINCT FROM 'display' OR variant IS NULL OR variant NOT IN('try_on','wearable_v1','vehicle_product_v1')
 OR token_digest IS NULL OR token_digest !~ '^[a-f0-9]{64}$' OR media_digest IS NULL OR media_digest !~ '^[a-f0-9]{64}$'
 OR source_kind IS NULL OR source_kind NOT IN('cart','favorite','work') OR source_id IS NULL
 OR mime IS NULL OR mime NOT IN('image/png','image/jpeg','image/webp') OR deadline IS NULL
 OR snapshot IS NULL OR octet_length(snapshot)>524288
 OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE worker_role=session_user)
 THEN RAISE EXCEPTION 'Specialist source grant unavailable'; END IF;
 SELECT ttl_ms INTO STRICT max_ttl FROM ido_agent_runtime.specialist_grant_policy WHERE singleton;
 IF deadline<=expires_now OR deadline>expires_now + max_ttl*interval '1 millisecond'
 OR NOT EXISTS(SELECT FROM public.profiles p WHERE p.id=actor AND p.account_domain='consumer' AND p.account_status='active' FOR SHARE)
 OR NOT EXISTS(SELECT FROM ido_agent_runtime.specialist_inputs(target,actor,kind,scope,worker,attempt) s(value) WHERE s.value=snapshot)
 OR NOT EXISTS(SELECT FROM public.ai_generation_jobs j WHERE j.id=target AND j.user_id=actor AND j.input #>> '{display_agent,mode}'=variant)
 THEN RAISE EXCEPTION 'Specialist source or lease unavailable'; END IF;
 IF variant='wearable_v1' THEN
  INSERT INTO public.ai_wearable_source_grants(token_sha256,owner_id,source,source_id,snapshot_json,sha256,content_type,expires_at)
  VALUES(token_digest,actor,source_kind,source_id,snapshot,media_digest,mime,deadline);
 ELSE
  INSERT INTO public.ai_try_on_source_grants(token_sha256,owner_id,source,source_id,snapshot_json,sha256,content_type,expires_at)
  VALUES(token_digest,actor,source_kind,source_id,snapshot,media_digest,mime,deadline);
 END IF;
 INSERT INTO ido_agent_runtime.specialist_grant_bindings(token_digest,target,actor,variant,shared_token,wearable_token)
 VALUES(token_digest,target,actor,variant,CASE WHEN variant<>'wearable_v1' THEN token_digest END,
  CASE WHEN variant='wearable_v1' THEN token_digest END);
END $body$;

CREATE OR REPLACE FUNCTION ido_agent_runtime.lookup_specialist_grant(variant text,token_digest text)
RETURNS TABLE(token_sha256 text,owner_id uuid,source text,source_id uuid,snapshot_json text,sha256 text,content_type text,expires_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $body$
BEGIN
 IF variant IS NULL OR variant NOT IN('try_on','wearable_v1','vehicle_product_v1') OR token_digest IS NULL
 OR token_digest !~ '^[a-f0-9]{64}$'
 THEN RETURN; END IF;
 IF variant='wearable_v1' THEN
  RETURN QUERY SELECT g.token_sha256,g.owner_id,g.source,g.source_id,g.snapshot_json,g.sha256,g.content_type,g.expires_at
   FROM public.ai_wearable_source_grants g WHERE g.token_sha256=token_digest AND public.wearable_source_grant_authorized(g);
 ELSE
  RETURN QUERY SELECT g.token_sha256,g.owner_id,g.source,g.source_id,g.snapshot_json,g.sha256,g.content_type,g.expires_at
   FROM public.ai_try_on_source_grants g WHERE g.token_sha256=token_digest
   AND (g.snapshot_json::jsonb ? 'productKey' AND NOT (g.snapshot_json::jsonb ? 'slot'))=(variant='vehicle_product_v1')
   AND public.try_on_source_grant_authorized(g);
 END IF;
END $body$;
CREATE OR REPLACE FUNCTION ido_agent_runtime.read_specialist_grant(variant text,token_digest text)
RETURNS TABLE(token_sha256 text,owner_id uuid,source text,source_id uuid,snapshot_json text,sha256 text,content_type text,expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
 SELECT g.* FROM ido_agent_runtime.lookup_specialist_grant(variant,token_digest) g
 WHERE EXISTS(SELECT FROM ido_agent_runtime.binding WHERE web_role=session_user);
$body$;
CREATE OR REPLACE FUNCTION ido_agent_runtime.specialist_dispatch_grant(target uuid,actor uuid,variant text,token_digest text,snapshot text,deadline timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
 SELECT $6>clock_timestamp() AND EXISTS(SELECT FROM ido_agent_runtime.specialist_grant_bindings b
  JOIN ido_agent_runtime.lookup_specialist_grant($3,$4) g ON g.token_sha256=b.token_digest
  WHERE (b.target,b.actor,b.variant,b.token_digest)=($1,$2,$3,$4) AND g.owner_id=$2 AND g.snapshot_json=$5 AND g.expires_at>=$6);
$body$;
REVOKE ALL ON FUNCTION ido_agent_runtime.issue_specialist_grant(uuid,uuid,text,text,text,integer,text,text,text,uuid,text,text,text,timestamptz),
 ido_agent_runtime.read_specialist_grant(text,text),ido_agent_runtime.lookup_specialist_grant(text,text),
 ido_agent_runtime.specialist_dispatch_grant(uuid,uuid,text,text,text,timestamptz) FROM PUBLIC, :"web_role", :"ai_worker_role";
GRANT EXECUTE ON FUNCTION ido_agent_runtime.issue_specialist_grant(uuid,uuid,text,text,text,integer,text,text,text,uuid,text,text,text,timestamptz) TO :"ai_worker_role";
GRANT EXECUTE ON FUNCTION ido_agent_runtime.read_specialist_grant(text,text) TO :"web_role";
COMMIT;
