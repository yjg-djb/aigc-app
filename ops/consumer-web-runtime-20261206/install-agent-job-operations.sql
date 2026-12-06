\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.agent.job_db', :'expected_db', true),set_config('ido.agent.job_web', :'web_role', true),
 set_config('ido.agent.job_worker', :'ai_worker_role', true),set_config('ido.agent.job_creative', :'creative_scope', true),
 set_config('ido.agent.job_display', :'display_scope', true) \gset
DO $guard$
DECLARE w name:=current_setting('ido.agent.job_web'); s name:=current_setting('ido.agent.job_worker');
BEGIN
 IF current_database()<>current_setting('ido.agent.job_db') OR w=s
 OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE web_role=w AND worker_role=s)
 OR (SELECT count(*) FROM pg_roles r WHERE r.rolname IN(w,s) AND r.rolcanlogin AND NOT(r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolbypassrls OR r.rolreplication)
    AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid) AND NOT has_schema_privilege(r.oid,'public','CREATE'))<>2
 OR current_setting('ido.agent.job_creative') !~ '^[a-f0-9]{64}$' OR current_setting('ido.agent.job_display') !~ '^[a-f0-9]{64}$'
 OR current_setting('ido.agent.job_creative')=current_setting('ido.agent.job_display')
 OR EXISTS(SELECT FROM pg_namespace n WHERE n.nspname='ido_agent_jobs' AND
    (n.nspowner<>current_user::regrole OR obj_description(n.oid,'pg_namespace') IS DISTINCT FROM 'IDO 0149 scoped scheduler operations v1'))
 OR EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
   WHERE n.nspname='public' AND a.grantee=0 AND a.privilege_type='CREATE')
 THEN RAISE EXCEPTION 'Expected original AI scheduler binding and approved scopes'; END IF;
END $guard$;
CREATE SCHEMA IF NOT EXISTS ido_agent_jobs;
COMMENT ON SCHEMA ido_agent_jobs IS 'IDO 0149 scoped scheduler operations v1';
REVOKE ALL ON SCHEMA ido_agent_jobs FROM PUBLIC;
CREATE TABLE IF NOT EXISTS ido_agent_jobs.scopes(kind text PRIMARY KEY CHECK(kind IN('creative','display')),scope_hash text NOT NULL UNIQUE);
INSERT INTO ido_agent_jobs.scopes VALUES ('creative',:'creative_scope'),('display',:'display_scope') ON CONFLICT DO NOTHING;
DO $scopes$
BEGIN
 IF NOT EXISTS(SELECT FROM ido_agent_jobs.scopes WHERE kind='creative' AND scope_hash=current_setting('ido.agent.job_creative'))
 OR NOT EXISTS(SELECT FROM ido_agent_jobs.scopes WHERE kind='display' AND scope_hash=current_setting('ido.agent.job_display'))
 THEN RAISE EXCEPTION 'Existing scheduler scope differs'; END IF;
END $scopes$;

CREATE OR REPLACE FUNCTION ido_agent_jobs.allowed(kind text,scope text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $f$
 SELECT EXISTS(SELECT FROM ido_agent_jobs.scopes s JOIN ido_agent_runtime.binding b ON b.worker_role=session_user
               WHERE s.kind=$1 AND s.scope_hash=$2)
$f$;

-- The original cross-table checks are deferred invoker triggers. Flush this
-- release's named checks after the logical write, inside the definer call.
-- Do not run unrelated, including temporary, triggers with the definer role.
CREATE OR REPLACE FUNCTION ido_agent_jobs.flush_checks() RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $f$
BEGIN
 SET CONSTRAINTS public.agent_held_complete,public.agent_app_completion,public.ai_generation_cancel_exact,
  public.agent_app_termination_complete,public.agent_app_termination_credit,public.agent_app_failure_credit IMMEDIATE;
 SET CONSTRAINTS public.agent_held_complete,public.agent_app_completion,public.ai_generation_cancel_exact,
  public.agent_app_termination_complete,public.agent_app_termination_credit,public.agent_app_failure_credit DEFERRED;
END $f$;

-- Reuse this predicate both when finding candidates and after taking the original locks.
CREATE OR REPLACE FUNCTION ido_agent_jobs.eligible(kind text,scope text)
RETURNS TABLE(generation_id uuid,user_id uuid,next_check_at timestamptz)
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $f$
 SELECT a.generation_id,a.user_id,a.next_check_at FROM public.ai_agent_app_tasks a
 JOIN public.ai_generation_jobs j ON j.id=a.generation_id AND j.user_id=a.user_id
 JOIN public.profiles p ON p.id=a.user_id AND p.account_status='active'
 WHERE a.agent=$1 AND a.scope_hash=$2 AND a.next_check_at<=clock_timestamp()
 AND (a.reason IS NULL OR a.reason NOT IN ('AI_AGENT_UPSTREAM_FAILED','AI_AGENT_INPUT_REVIEW_REQUIRED','AI_AGENT_CONTENT_REVIEW_REQUIRED'))
 AND NOT EXISTS(SELECT FROM public.ai_display_result_reviews r WHERE r.generation_id=j.id)
 AND NOT EXISTS(SELECT FROM public.ai_agent_app_failures f WHERE f.generation_id=j.id)
 AND NOT EXISTS(SELECT FROM public.ai_private_results r WHERE r.generation_id=j.id AND (r.state='revoked' OR r.expires_at<=clock_timestamp()))
 AND (j.status='queued' AND j.available_at<=clock_timestamp() OR j.status='processing' AND j.lease_until<=clock_timestamp()
      OR j.status='completed' AND a.agent='creative' AND NOT EXISTS(SELECT FROM public.ai_confirmed_design_sources s WHERE s.generation_id=j.id))
$f$;

CREATE OR REPLACE FUNCTION ido_agent_jobs.claim(kind text,scope text,worker text,seconds integer)
RETURNS SETOF public.ai_generation_jobs LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE c record; job public.ai_generation_jobs%rowtype;
BEGIN
 IF NOT ido_agent_jobs.allowed(kind,scope) OR worker IS NULL OR length(worker) NOT BETWEEN 1 AND 512
 OR worker ~ '[[:cntrl:]]' OR worker<>btrim(worker) OR seconds IS NULL OR seconds NOT BETWEEN 1 AND 900
 THEN RAISE EXCEPTION 'Invalid AI scheduler scope or lease'; END IF;
 FOR c IN SELECT e.* FROM ido_agent_jobs.eligible(kind,scope) e ORDER BY e.next_check_at,e.generation_id LIMIT 25 LOOP
  IF NOT pg_try_advisory_xact_lock(hashtextextended('ai-private-result:'||c.generation_id::text,0)) THEN CONTINUE; END IF;
  PERFORM FROM public.profiles p WHERE p.id=c.user_id AND p.account_status='active' FOR SHARE;
  IF NOT FOUND THEN CONTINUE; END IF;
  SELECT j.* INTO job FROM public.ai_generation_jobs j WHERE j.id=c.generation_id AND j.user_id=c.user_id FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN CONTINUE; END IF;
  PERFORM FROM public.ai_agent_app_tasks a WHERE a.generation_id=job.id AND a.user_id=c.user_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT FROM ido_agent_jobs.eligible(kind,scope) e WHERE e.generation_id=c.generation_id) THEN CONTINUE; END IF;
  UPDATE public.ai_agent_app_tasks SET claim_worker=worker,next_check_at=clock_timestamp()+make_interval(secs=>seconds) WHERE generation_id=job.id;
  IF job.status<>'completed' THEN
   UPDATE public.ai_generation_jobs SET status='processing',attempt_count=CASE WHEN status='queued' THEN attempt_count+1 ELSE attempt_count END,
    lease_owner=worker,lease_until=clock_timestamp()+make_interval(secs=>seconds),started_at=coalesce(started_at,clock_timestamp()),updated_at=clock_timestamp()
    WHERE id=job.id;
   IF job.status='queued' THEN
    INSERT INTO public.ai_generation_cost_events(generation_id,user_id,attempt_count,provider,model,status,estimated_cost_micros)
     VALUES(job.id,job.user_id,1,job.provider,job.model,'started',job.estimated_credits*1000);
   END IF;
  END IF;
  PERFORM ido_agent_jobs.flush_checks();
  RETURN QUERY SELECT j.* FROM public.ai_generation_jobs j WHERE j.id=job.id;
  RETURN;
 END LOOP;
END $f$;

CREATE OR REPLACE FUNCTION ido_agent_jobs.defer_task(target uuid,owner_id uuid,kind text,scope text,worker text,attempt integer,why text,seconds integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $f$
BEGIN
 IF NOT ido_agent_jobs.allowed(kind,scope) OR seconds IS NULL OR seconds NOT BETWEEN 1 AND 300
 OR (why IS NOT NULL AND why NOT IN('AI_AGENT_INPUT_REVIEW_REQUIRED','AI_AGENT_RECEIPT_PENDING','AI_AGENT_UPSTREAM_FAILED','AI_AGENT_CONTENT_REVIEW_REQUIRED','AI_AGENT_DESIGN_METADATA_REQUIRED','AI_AGENT_EXECUTION_RECOVERY_REQUIRED'))
 THEN RAISE EXCEPTION 'Invalid AI scheduler deferral'; END IF;
 PERFORM FROM public.ai_generation_jobs j WHERE j.id=target AND j.user_id=owner_id AND j.attempt_count=attempt FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE public.ai_agent_app_tasks a SET reason=why,next_check_at=clock_timestamp()+make_interval(secs=>seconds)
 WHERE a.generation_id=target AND a.user_id=owner_id AND a.agent=kind AND a.scope_hash=scope AND a.claim_worker=worker
 AND NOT EXISTS(SELECT FROM public.ai_agent_app_terminations t WHERE t.generation_id=target);
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE public.ai_generation_jobs SET lease_until=clock_timestamp(),updated_at=clock_timestamp()
 WHERE id=target AND user_id=owner_id AND status='processing' AND lease_owner=worker;
 PERFORM ido_agent_jobs.flush_checks();
 RETURN true;
END $f$;

CREATE OR REPLACE FUNCTION ido_agent_jobs.terminal_state(target uuid,owner_id uuid,kind text,scope text,worker text,attempt integer)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT CASE WHEN f.generation_id IS NOT NULL AND j.status='failed' OR j.status='cancelled' AND t.reason='input_unavailable' THEN 'failed'
             WHEN j.status='cancelled' THEN 'cancelled' END
 FROM public.ai_agent_app_tasks a JOIN public.ai_generation_jobs j ON j.id=a.generation_id AND j.user_id=a.user_id
 LEFT JOIN public.ai_agent_app_terminations t ON t.generation_id=j.id LEFT JOIN public.ai_agent_app_failures f ON f.generation_id=j.id
 WHERE ido_agent_jobs.allowed($3,$4) AND a.generation_id=$1 AND a.user_id=$2 AND a.agent=$3
 AND a.scope_hash=$4 AND a.claim_worker=$5 AND j.attempt_count=$6
$f$;

CREATE OR REPLACE FUNCTION ido_agent_jobs.expire_dispatches(kind text,scope text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE c record; total integer:=0;
BEGIN
 IF NOT ido_agent_jobs.allowed(kind,scope) THEN RAISE EXCEPTION 'Invalid AI scheduler scope'; END IF;
 FOR c IN SELECT a.generation_id,a.user_id FROM public.ai_agent_app_tasks a
   WHERE a.agent=kind AND a.scope_hash=scope AND a.dispatch_expires_at<=clock_timestamp() AND public.agent_app_can_cancel(a.generation_id)
   ORDER BY a.dispatch_expires_at,a.generation_id LIMIT 25 LOOP
  IF NOT pg_try_advisory_xact_lock(hashtextextended('ai-private-result:'||c.generation_id::text,0)) THEN CONTINUE; END IF;
  IF EXISTS(SELECT FROM public.ai_agent_app_terminations t WHERE t.generation_id=c.generation_id) THEN CONTINUE; END IF;
  BEGIN
   INSERT INTO public.ai_agent_app_terminations(generation_id,user_id,idempotency_key,reason) VALUES(c.generation_id,c.user_id,c.generation_id,'dispatch_expired');
   total:=total+1;
  EXCEPTION WHEN raise_exception THEN
   IF SQLERRM NOT IN('AI_AGENT_ALREADY_DISPATCHED') THEN RAISE; END IF;
  END;
 END LOOP;
 PERFORM ido_agent_jobs.flush_checks();
 RETURN total;
END $f$;

CREATE OR REPLACE FUNCTION ido_agent_jobs.prune_drafts() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE total integer;
BEGIN
 DELETE FROM public.ai_agent_app_drafts d WHERE d.id IN (SELECT x.id FROM public.ai_agent_app_drafts x WHERE
  (x.expires_at<=clock_timestamp() AND (x.expires_at<>x.created_at OR x.created_at<=clock_timestamp()-interval '7 days'))
  OR EXISTS(SELECT FROM public.profiles p WHERE p.id=x.user_id AND p.account_status IN('deletion_executing','deleted'))
  ORDER BY x.expires_at,x.id LIMIT 500 FOR UPDATE OF x SKIP LOCKED);
 GET DIAGNOSTICS total=ROW_COUNT; RETURN total;
END $f$;
CREATE OR REPLACE FUNCTION ido_agent_jobs.prune_previews() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE total integer;
BEGIN
 DELETE FROM public.creative_material_previews p WHERE p.token_sha256 IN(SELECT x.token_sha256 FROM public.creative_material_previews x
  WHERE x.expires_at<clock_timestamp() ORDER BY x.expires_at,x.token_sha256 LIMIT 500 FOR UPDATE OF x SKIP LOCKED);
 GET DIAGNOSTICS total=ROW_COUNT; RETURN total;
END $f$;
CREATE OR REPLACE FUNCTION ido_agent_jobs.next_revoked_material()
RETURNS TABLE(id uuid,owner_id uuid,content_type text,object_key text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT m.id,m.owner_id,m.content_type,m.object_key
 FROM public.creative_materials m JOIN public.profiles owner ON owner.id=m.owner_id AND owner.account_status='deleted'
 WHERE m.state='revoked' AND NOT EXISTS(SELECT FROM public.platform_ip_materials ip WHERE ip.material_id=m.id)
 ORDER BY m.id LIMIT 1 FOR UPDATE OF m SKIP LOCKED
$f$;
CREATE OR REPLACE FUNCTION ido_agent_jobs.revoked_material_removable(target uuid,owner_id uuid,object_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT EXISTS(SELECT FROM public.creative_materials m JOIN public.profiles p ON p.id=m.owner_id
 WHERE m.id=$1 AND m.owner_id=$2 AND m.object_key=$3 AND m.state='revoked' AND p.account_status='deleted'
 AND NOT EXISTS(SELECT FROM public.platform_ip_materials ip WHERE ip.material_id=m.id))
$f$;
CREATE OR REPLACE FUNCTION ido_agent_jobs.forget_revoked_material(target uuid,owner_id uuid,object_key text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
BEGIN
 PERFORM 1 FROM public.creative_materials m WHERE m.id=$1 AND m.owner_id=$2 AND m.object_key=$3 AND m.state='revoked' FOR UPDATE;
 IF NOT FOUND OR NOT ido_agent_jobs.revoked_material_removable($1,$2,$3) THEN RETURN false; END IF;
 DELETE FROM public.creative_material_previews p WHERE p.material_id=$1;
 DELETE FROM public.creative_materials m WHERE m.id=$1 AND m.owner_id=$2 AND m.object_key=$3;
 RETURN FOUND;
END $f$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ido_agent_jobs FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA ido_agent_jobs FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_agent_jobs TO :"ai_worker_role";
GRANT EXECUTE ON FUNCTION ido_agent_jobs.claim(text,text,text,integer),
 ido_agent_jobs.defer_task(uuid,uuid,text,text,text,integer,text,integer),ido_agent_jobs.terminal_state(uuid,uuid,text,text,text,integer),
 ido_agent_jobs.expire_dispatches(text,text),ido_agent_jobs.prune_drafts(),ido_agent_jobs.prune_previews(),ido_agent_jobs.next_revoked_material(),ido_agent_jobs.revoked_material_removable(uuid,uuid,text),ido_agent_jobs.forget_revoked_material(uuid,uuid,text) TO :"ai_worker_role";
COMMIT;
