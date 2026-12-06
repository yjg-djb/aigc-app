\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.python_db',:'expected_db',true),set_config('ido.python_role',:'python_role',true),
 set_config('ido.python_scope',:'allowance_id',true) \gset
DO $guard$
DECLARE r name:=current_setting('ido.python_role'); bound_scope text:=current_setting('ido.python_scope');
BEGIN
 IF current_database()<>current_setting('ido.python_db') OR r::text<>current_setting('ido.python_role')
 OR NOT EXISTS(SELECT FROM public.app_schema_migrations WHERE left(id,5)='0149_')
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=r AND rolcanlogin AND NOT(rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication))
 OR EXISTS(SELECT FROM pg_auth_members WHERE member=r::regrole OR roleid=r::regrole)
 OR has_database_privilege(r,current_database(),'CREATE') OR has_schema_privilege(r,'public','CREATE')
 OR EXISTS(SELECT FROM pg_class WHERE relowner=r::regrole AND relkind IN ('r','p','S'))
 OR has_any_column_privilege(r,'public.profiles','SELECT,INSERT,UPDATE') OR has_any_column_privilege(r,'public.agent_model_allowances','INSERT,UPDATE')
 OR bound_scope!~'^[A-Za-z0-9._-]{1,100}$' OR (SELECT count(*) FROM ai_operations.bindings b JOIN public.agent_model_allowances a
 ON a.id=b.scope AND a.policy_sha256=b.policy_sha256 WHERE b.capability IN ('image','vision') AND b.scope=bound_scope AND NOT a.revoked)<>2
 THEN RAISE EXCEPTION 'Wrong Python Agent identity, allowance or database'; END IF;
 IF to_regnamespace('ido_agent_python') IS NOT NULL AND (obj_description(to_regnamespace('ido_agent_python'),'pg_namespace')
 IS DISTINCT FROM 'IDO original Python agent 0149 v1' OR NOT EXISTS(SELECT FROM pg_namespace WHERE oid=to_regnamespace('ido_agent_python') AND nspowner=current_user::regrole))
 THEN RAISE EXCEPTION 'Unexpected Python Agent installation'; END IF;
END $guard$;
CREATE SCHEMA IF NOT EXISTS ido_agent_python;
COMMENT ON SCHEMA ido_agent_python IS 'IDO original Python agent 0149 v1';
REVOKE ALL ON SCHEMA ido_agent_python FROM PUBLIC;
CREATE TABLE IF NOT EXISTS ido_agent_python.binding(singleton boolean PRIMARY KEY CHECK(singleton), login name NOT NULL,allowance text NOT NULL);
INSERT INTO ido_agent_python.binding VALUES(true,:'python_role',:'allowance_id') ON CONFLICT DO NOTHING;
DO $check$ BEGIN
 IF NOT EXISTS(SELECT FROM ido_agent_python.binding WHERE login=current_setting('ido.python_role') AND allowance=current_setting('ido.python_scope'))
 THEN RAISE EXCEPTION 'Python Agent binding conflict'; END IF;
END $check$;
CREATE OR REPLACE FUNCTION ido_agent_python.ready(expected_scope text,signature text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $check$
 SELECT EXISTS(SELECT FROM ido_agent_python.binding b, ai_operations.schema_version v, pg_roles r WHERE b.login=session_user
  AND b.allowance=expected_scope AND v.version=1 AND v.checksum=signature AND r.rolname=session_user
  AND NOT(r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
  AND NOT has_schema_privilege(r.oid,'public','CREATE') AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid));
$check$;
CREATE OR REPLACE FUNCTION ido_agent_python.claim(scope text,policy text,signature text,invocation text,body text,
 task uuid,actor uuid,project uuid,cap text,token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $claim$
DECLARE a public.agent_model_allowances%ROWTYPE; prior public.agent_model_invocations%ROWTYPE;
BEGIN
 IF NOT ido_agent_python.ready(scope,signature) OR cap IS NULL OR cap NOT IN ('image','vision') OR invocation IS NULL OR invocation!~'^[0-9a-f]{64}$'
 OR body IS NULL OR body!~'^[0-9a-f]{64}$' OR token IS NULL THEN RAISE EXCEPTION 'Invalid model claim'; END IF;
 SELECT * INTO a FROM public.agent_model_allowances WHERE id=scope FOR UPDATE;
 IF NOT FOUND OR a.policy_sha256 IS DISTINCT FROM policy THEN RAISE EXCEPTION 'Allowance policy mismatch'; END IF;
 SELECT * INTO prior FROM public.agent_model_invocations i WHERE i.allowance_id=scope AND i.invocation_sha256=invocation;
 IF FOUND THEN
   IF (prior.request_sha256,prior.task_id,prior.user_id,prior.project_id,prior.capability) IS DISTINCT FROM (body,task,actor,project,cap)
      OR prior.receipt IS NULL THEN RAISE EXCEPTION 'Unresolved or mismatched invocation'; END IF;
   RETURN jsonb_build_object('receipt',prior.receipt,'digest',prior.receipt_sha256);
 END IF;
 IF a.revoked OR NOT EXISTS(SELECT FROM public.agent_runtime_tasks t WHERE t.id=task AND t.user_id=actor AND t.project_id=project AND t.status='running')
   OR EXISTS(SELECT FROM public.agent_model_invocations i WHERE i.allowance_id=scope AND i.task_id=task AND i.receipt IS NULL)
 THEN RAISE EXCEPTION 'Task not eligible for a model call'; END IF;
 IF NOT ai_operations.reserve(cap,scope,policy,invocation,body) THEN RAISE EXCEPTION 'Reservation lacks a new domain claim'; END IF;
 INSERT INTO public.agent_model_invocations(allowance_id,invocation_sha256,task_id,user_id,project_id,capability,request_sha256,claim_token)
 VALUES(scope,invocation,task,actor,project,cap,body,token);
 RETURN NULL;
END $claim$;
CREATE OR REPLACE FUNCTION ido_agent_python.complete(scope text,invocation text,body text,token uuid,payload jsonb,hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $complete$
BEGIN
 IF NOT EXISTS(SELECT FROM ido_agent_python.binding WHERE login=session_user AND allowance=scope)
 OR jsonb_typeof(payload) IS DISTINCT FROM 'object' OR hash IS NULL OR hash!~'^[0-9a-f]{64}$' THEN RETURN false; END IF;
 UPDATE public.agent_model_invocations SET receipt=payload,receipt_sha256=hash,completed_at=clock_timestamp()
 WHERE allowance_id=scope AND invocation_sha256=invocation AND request_sha256=body AND claim_token=token AND receipt IS NULL;
 RETURN FOUND;
END $complete$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ido_agent_python FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_agent_python TO :"python_role";
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA ido_agent_python TO :"python_role";
GRANT SELECT(id,user_id,project_id,operation,idempotency_key,request_sha256,task_version,status,snapshot,trace_sequence),
 INSERT(id,user_id,project_id,operation,idempotency_key,request_sha256,task_version,status,snapshot),
 UPDATE(snapshot,status,task_version,trace_sequence) ON public.agent_runtime_tasks TO :"python_role";
GRANT INSERT(task_id,sequence,event),SELECT(task_id,sequence,event) ON public.agent_runtime_task_traces TO :"python_role";
GRANT SELECT(user_id,profile,creation_count,revision_count,updated_at),INSERT(user_id,profile,creation_count,revision_count,updated_at),
 UPDATE(profile,creation_count,revision_count,updated_at) ON public.creative_user_profiles TO :"python_role";
COMMIT;
