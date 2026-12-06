\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.front_db',:'expected_db',true),set_config('ido.front_web',:'web_role',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.front_db') OR NOT EXISTS(
   SELECT FROM pg_namespace WHERE nspname='ido_designer_web' AND nspowner=current_user::regrole
   AND obj_description(oid,'pg_namespace')='IDO authenticated consumer designer v1')
 OR NOT EXISTS(SELECT FROM pg_roles r WHERE rolname=current_setting('ido.front_web') AND rolcanlogin
   AND NOT(rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication)
   AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid))
 OR has_schema_privilege(current_setting('ido.front_web'),'public','CREATE')
 OR EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) acl
   WHERE n.nspname='public' AND acl.privilege_type='CREATE' AND NOT EXISTS(SELECT FROM pg_roles r WHERE r.oid=acl.grantee
   AND (r.rolsuper OR r.oid=n.nspowner OR r.oid=(SELECT datdba FROM pg_database WHERE datname=current_database()) OR r.rolname='pg_database_owner')))
 OR NOT has_function_privilege(current_setting('ido.front_web'),'ido_designer_web.actor()','EXECUTE')
 OR EXISTS(SELECT FROM pg_class WHERE oid IN('public.ai_agent_app_tasks'::regclass,'public.ai_generation_jobs'::regclass,
    'public.ai_private_results'::regclass,'public.ai_credit_reservations'::regclass)
    AND has_any_column_privilege(current_setting('ido.front_web'),oid,'SELECT,INSERT,UPDATE'))
 THEN RAISE EXCEPTION 'Designer owned task target or role mismatch'; END IF;
END $guard$;

CREATE OR REPLACE FUNCTION ido_designer_web.task_read(wanted uuid)
RETURNS TABLE(generation_id uuid,user_id uuid,project_id uuid,agent text,scope_hash text,job_input jsonb,
 status text,reason text,submission_state text,updated_at timestamptz,estimated_credits integer,billing_price_version text,
 billing_state text,funding_source text,usable boolean,expires_at timestamptz,manifest_json text,review_reason text,
 task_id uuid,task_version integer,identity_sha256 text,publication boolean,dispatch_expires_at timestamptz,can_cancel boolean,
 termination_reason text,failure_reason text,undelivered_policy text,billing_failure_policy text,
 created_at timestamptz,observed_at timestamptz,runtime_task_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $read$
DECLARE actor_id uuid:=ido_designer_web.actor(); valid_until timestamptz; funding text;
BEGIN
 IF actor_id IS NULL OR NOT EXISTS(SELECT FROM public.ai_agent_app_tasks t WHERE t.generation_id=wanted AND t.user_id=actor_id)
 THEN RETURN; END IF;
 -- These are the original optional modules. A partial or mismatched installation must fail closed.
 IF to_regnamespace('saved_work') IS NOT NULL THEN
  IF (SELECT count(*) FROM saved_work.schema_version)<>1 OR NOT EXISTS(SELECT FROM saved_work.schema_version WHERE version=1 AND checksum='56cae040c33925a6144e8472c990c21f1c67f799c40a5fa3737aaa487118fe57')
  THEN RAISE EXCEPTION 'SAVED_WORK_RETENTION_SCHEMA_MISMATCH'; END IF;
  SELECT r.expires_at INTO valid_until FROM saved_work.private_results r WHERE r.generation_id=wanted AND r.user_id=actor_id;
 ELSE
  SELECT r.expires_at INTO valid_until FROM public.ai_private_results r WHERE r.generation_id=wanted AND r.user_id=actor_id;
 END IF;
 IF to_regnamespace('ai_experience_runtime') IS NOT NULL THEN
  IF (SELECT count(*) FROM ai_experience_runtime.schema_version)<>1 OR NOT EXISTS(SELECT FROM ai_experience_runtime.schema_version WHERE version=1 AND checksum='f991db14aca334cacf6b7c626bb9e26c82bcf7aa72d6b07bbd1760cc45d44c99')
  THEN RAISE EXCEPTION 'EXPERIENCE_RUNTIME_SCHEMA_MISMATCH'; END IF;
  SELECT e.source INTO funding FROM ai_experience_runtime.reservations e JOIN public.ai_generation_jobs j
   ON j.id=e.generation_id AND j.user_id=e.user_id AND e.attempt=greatest(1,j.attempt_count)
   WHERE e.generation_id=wanted AND e.user_id=actor_id;
 END IF;
 RETURN QUERY
 SELECT a.generation_id,a.user_id,a.project_id,a.agent,
  CASE WHEN bound.task IS NOT NULL THEN a.scope_hash END,
  CASE WHEN j.input#>>'{display_agent,mode}'='try_on' THEN jsonb_build_object('display_agent',j.input->'display_agent') END,
  j.status::text,a.reason,coalesce(ds.state,cs.state),j.updated_at,j.estimated_credits,j.billing_price_version,c.status::text,funding,
  delivery.usable,valid_until,CASE WHEN delivery.usable AND a.agent='display' THEN dp.manifest_json END,
  dr.reason,s.task_id,s.task_version,s.identity_sha256,
  EXISTS(SELECT FROM public.ai_private_publications p WHERE p.generation_id=j.id AND p.user_id=actor_id),
  a.dispatch_expires_at,public.agent_app_can_cancel(j.id),t.reason,f.reason,a.undelivered_policy,to_jsonb(j)->>'billing_failure_policy',
  a.created_at,clock_timestamp(),bound.task
 FROM public.ai_agent_app_tasks a JOIN public.ai_generation_jobs j ON j.id=a.generation_id AND j.user_id=a.user_id AND j.project_id=a.project_id
 JOIN public.ai_credit_reservations c ON c.generation_id=j.id AND c.user_id=a.user_id AND c.attempt_count=greatest(1,j.attempt_count)
 LEFT JOIN public.ai_agent_submissions cs ON cs.generation_id=j.id AND cs.user_id=a.user_id AND cs.project_id=a.project_id AND cs.scope_hash=a.scope_hash
 LEFT JOIN public.ai_display_agent_submissions ds ON ds.generation_id=j.id AND ds.user_id=a.user_id AND ds.project_id=a.project_id AND ds.scope_hash=a.scope_hash
 LEFT JOIN public.ai_display_publications dp ON dp.generation_id=j.id AND dp.user_id=a.user_id
 LEFT JOIN public.ai_display_result_reviews dr ON dr.generation_id=j.id AND dr.user_id=a.user_id
 LEFT JOIN public.ai_confirmed_design_sources s ON s.generation_id=j.id AND s.user_id=a.user_id AND s.project_id=a.project_id
 LEFT JOIN public.ai_private_results r ON r.generation_id=j.id AND r.user_id=a.user_id
 LEFT JOIN public.ai_agent_app_terminations t ON t.generation_id=j.id AND t.user_id=a.user_id
 LEFT JOIN public.ai_agent_app_failures f ON f.generation_id=j.id AND f.user_id=a.user_id
 CROSS JOIN LATERAL(SELECT CASE WHEN a.agent='creative' AND cs.state='bound' THEN cs.task_id
                         WHEN a.agent='display' AND ds.state='bound' THEN ds.task_id END AS task) bound
 CROSS JOIN LATERAL(SELECT coalesce(j.status='completed' AND r.state='active' AND valid_until>clock_timestamp()
  AND j.storage_path=r.object_key AND j.image_url='/api/ai/private-results/'||j.id::text||'/content'
  AND (a.agent='creative' OR dp.state='published'),false) AS usable) delivery
 WHERE a.user_id=actor_id AND a.generation_id=wanted;
END $read$;
REVOKE ALL ON FUNCTION ido_designer_web.task_read(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_designer_web.task_read(uuid) TO :"web_role";
COMMIT;
