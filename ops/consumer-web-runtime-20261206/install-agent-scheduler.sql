\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.agent_schema_db', :'expected_db', true),set_config('ido.agent_web_role', :'web_role', true),
       set_config('ido.agent_worker_role', :'ai_worker_role', true) \gset
DO $guard$
DECLARE web name:=current_setting('ido.agent_web_role');worker name:=current_setting('ido.agent_worker_role');r name;
BEGIN
 IF current_database()<>current_setting('ido.agent_schema_db') OR web=worker OR NOT EXISTS(SELECT FROM public.app_schema_migrations WHERE left(id,5)='0149_') THEN RAISE EXCEPTION 'Wrong AI deployment target'; END IF;
 FOREACH r IN ARRAY ARRAY[web,worker] LOOP
   IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname=r AND rolcanlogin AND NOT(rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication))
     OR EXISTS(SELECT FROM pg_auth_members WHERE member=r::regrole OR roleid=r::regrole)
     OR has_database_privilege(r,current_database(),'CREATE') OR has_schema_privilege(r,'public','CREATE')
     OR EXISTS(SELECT FROM pg_class WHERE relowner=r::regrole AND relkind IN ('r','p','S'))
   THEN RAISE EXCEPTION 'Expected isolated existing AI runtime login'; END IF;
 END LOOP;
 IF to_regnamespace('ido_agent_runtime') IS NOT NULL AND (obj_description(to_regnamespace('ido_agent_runtime'),'pg_namespace') IS DISTINCT FROM 'IDO 0149 independent AI scheduler v1'
   OR NOT EXISTS(SELECT FROM pg_namespace WHERE oid=to_regnamespace('ido_agent_runtime') AND nspowner=current_user::regrole))
 THEN RAISE EXCEPTION 'Unexpected AI scheduler installation'; END IF;
END $guard$;
CREATE SCHEMA IF NOT EXISTS ido_agent_runtime;
COMMENT ON SCHEMA ido_agent_runtime IS 'IDO 0149 independent AI scheduler v1';
REVOKE ALL ON SCHEMA ido_agent_runtime FROM PUBLIC;
CREATE TABLE IF NOT EXISTS ido_agent_runtime.binding (
 singleton boolean PRIMARY KEY CHECK(singleton), web_role name NOT NULL, worker_role name NOT NULL);
INSERT INTO ido_agent_runtime.binding VALUES(true,:'web_role',:'ai_worker_role') ON CONFLICT DO NOTHING;
DO $binding$
BEGIN
 IF NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE web_role=current_setting('ido.agent_web_role') AND worker_role=current_setting('ido.agent_worker_role'))
 THEN RAISE EXCEPTION 'AI runtime role binding mismatch'; END IF;
END $binding$;
CREATE TABLE IF NOT EXISTS ido_agent_runtime.worker_state(singleton boolean PRIMARY KEY CHECK(singleton),
 release_sha text NOT NULL,worker_role name NOT NULL,profile_sha text NOT NULL, healthy boolean NOT NULL,checked_at timestamptz NOT NULL);
REVOKE ALL ON TABLE ido_agent_runtime.binding,ido_agent_runtime.worker_state FROM PUBLIC;
CREATE OR REPLACE FUNCTION ido_agent_runtime.health()
RETURNS TABLE(release_sha text,worker_role name,profile_sha text,healthy boolean,checked_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $read$
 SELECT s.release_sha,s.worker_role,s.profile_sha,s.healthy,s.checked_at FROM ido_agent_runtime.worker_state s;
$read$;
CREATE OR REPLACE FUNCTION ido_agent_runtime.report_health(revision text,ok boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $write$
BEGIN
 IF revision IS NULL OR revision !~ '^[a-f0-9]{40}$' OR ok IS NULL
    OR coalesce(current_setting('ido.ai_profile_sha',true),'')!~'^[a-f0-9]{64}$'
    OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE worker_role=session_user)
    OR NOT EXISTS(SELECT FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid() AND granted
       AND classid=6296 AND objid=14901 AND objsubid=2 AND mode='ExclusiveLock')
 THEN RAISE EXCEPTION 'AI scheduler ownership mismatch'; END IF;
 INSERT INTO ido_agent_runtime.worker_state VALUES(true,revision,session_user,current_setting('ido.ai_profile_sha'),ok,clock_timestamp())
 ON CONFLICT(singleton) DO UPDATE SET release_sha=excluded.release_sha,worker_role=excluded.worker_role,profile_sha=excluded.profile_sha,
 healthy=excluded.healthy,checked_at=excluded.checked_at;
END $write$;
CREATE OR REPLACE FUNCTION ido_agent_runtime.deletion_ready(revision text,realm text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $deleted$
BEGIN
 IF NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE worker_role=session_user::name) THEN RAISE EXCEPTION 'AI scheduler identity mismatch'; END IF;
 RETURN EXISTS(SELECT FROM account_deletion_runtime.worker_health WHERE singleton AND release_sha=revision AND issuer=realm AND healthy
 AND checked_at BETWEEN clock_timestamp()-interval '45 seconds' AND clock_timestamp());
END $deleted$;
CREATE OR REPLACE FUNCTION ido_agent_runtime.review_accepted(expected_scope text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $review$
BEGIN
 RETURN EXISTS(SELECT FROM ai_operations.bindings b
 JOIN ai_operations.calls c ON c.capability='review' AND c.intent=b.acceptance_data_id AND c.scope=b.scope AND c.policy_sha256=b.policy_sha256
 JOIN public.ai_agent_safety_reviews r ON r.data_id=c.intent AND r.input_sha256=c.fingerprint AND r.scope_hash=c.scope
 WHERE b.capability='review' AND b.scope=expected_scope AND b.policy_sha256=expected_scope AND r.purpose='probe'
 AND r.state='completed' AND r.decision='allow' AND c.reserved_at>=b.created_at AND r.completed_at>=c.reserved_at AND r.completed_at<=clock_timestamp());
END $review$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ido_agent_runtime FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_agent_runtime TO :"web_role",:"ai_worker_role";
GRANT EXECUTE ON FUNCTION ido_agent_runtime.health() TO :"web_role";
GRANT EXECUTE ON FUNCTION ido_agent_runtime.deletion_ready(text,text) TO :"ai_worker_role";
GRANT EXECUTE ON FUNCTION ido_agent_runtime.review_accepted(text) TO :"web_role",:"ai_worker_role";
GRANT EXECUTE ON FUNCTION ido_agent_runtime.report_health(text,boolean) TO :"ai_worker_role";
COMMIT;
