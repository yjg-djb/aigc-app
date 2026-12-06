\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.python_db',:'expected_db',true),set_config('ido.python_role',:'python_role',true),set_config('ido.python_scope',:'allowance_id',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.python_db') OR obj_description(to_regnamespace('ido_agent_python'),'pg_namespace') IS DISTINCT FROM 'IDO original Python agent 0149 v1'
 OR NOT EXISTS(SELECT FROM ido_agent_python.binding WHERE login=current_setting('ido.python_role') AND allowance=current_setting('ido.python_scope'))
 OR EXISTS(SELECT FROM pg_stat_activity WHERE usename=current_setting('ido.python_role')) THEN RAISE EXCEPTION 'Stop and verify the same Python runtime first'; END IF;
END $guard$;
REVOKE SELECT(id,user_id,project_id,operation,idempotency_key,request_sha256,task_version,status,snapshot,trace_sequence), INSERT(id,user_id,project_id,operation,idempotency_key,request_sha256,task_version,status,snapshot),UPDATE(snapshot,status,task_version,trace_sequence) ON public.agent_runtime_tasks FROM :"python_role";
REVOKE INSERT(task_id,sequence,event),SELECT(task_id,sequence,event) ON public.agent_runtime_task_traces FROM :"python_role";
REVOKE SELECT(user_id,profile,creation_count,revision_count,updated_at),INSERT(user_id,profile,creation_count,revision_count,updated_at),UPDATE(profile,creation_count,revision_count,updated_at) ON public.creative_user_profiles FROM :"python_role";
DROP FUNCTION ido_agent_python.claim(text,text,text,text,text,uuid,uuid,uuid,text,uuid),ido_agent_python.complete(text,text,text,uuid,jsonb,text);
DROP FUNCTION ido_agent_python.ready(text,text);
DROP TABLE ido_agent_python.binding;
DROP SCHEMA ido_agent_python RESTRICT;
COMMIT;
