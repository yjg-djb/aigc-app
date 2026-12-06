\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.draft_db',:'expected_db',true),set_config('ido.draft_web',:'web_role',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.draft_db') OR NOT EXISTS
  (SELECT FROM ido_agent_runtime.binding b JOIN pg_namespace n ON n.nspname='ido_agent_runtime'
   WHERE b.web_role=current_setting('ido.draft_web') AND n.nspowner=current_user::regrole)
 THEN RAISE EXCEPTION 'Incorrect draft installation target'; END IF;
END $guard$;

CREATE OR REPLACE VIEW ido_agent_runtime.viewer_drafts WITH (security_barrier=true) AS
 SELECT d.id,d.command_json,d.created_at,d.expires_at,
   CASE d.command_json::jsonb#>>'{body,input,mode}' WHEN 'wearable_v1' THEN 'wearable'
     WHEN 'vehicle_product_v1' THEN 'vehicle_product' ELSE 'legacy' END AS scope,
   EXISTS(SELECT FROM public.ai_agent_app_tasks t WHERE t.generation_id=d.id AND t.user_id=d.user_id) submitted
 FROM public.ai_agent_app_drafts d
 WHERE d.user_id=nullif(current_setting('app.account_id',true),'')::uuid
   AND d.expires_at>clock_timestamp() AND ido_agent_runtime.viewer_active();

CREATE OR REPLACE FUNCTION ido_agent_runtime.save_viewer_draft(category text,target uuid,signature text,document text)
RETURNS TABLE(command_json text,created_at timestamptz,expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
DECLARE actor uuid:=nullif(current_setting('app.account_id',true),'')::uuid;
 prior public.ai_agent_app_drafts%ROWTYPE; payload jsonb; actual_scope text;
BEGIN
 IF NOT ido_agent_runtime.viewer_active() THEN RAISE EXCEPTION 'AI_AGENT_APP_UNAVAILABLE'; END IF;
 PERFORM FROM public.profiles WHERE id=actor AND account_status='active' AND account_domain='consumer' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_AGENT_APP_UNAVAILABLE'; END IF;
 IF target IS NULL OR signature IS NULL OR signature !~ '^[a-f0-9]{64}$' OR document IS NULL OR octet_length(document)>65536
 THEN RAISE EXCEPTION 'AI_AGENT_DRAFT_INVALID'; END IF;
 payload:=document::jsonb;
 actual_scope:=CASE payload#>>'{body,input,mode}' WHEN 'wearable_v1' THEN 'wearable'
   WHEN 'vehicle_product_v1' THEN 'vehicle_product' ELSE 'legacy' END;
 IF category IS DISTINCT FROM actual_scope OR payload->>'accountId' IS DISTINCT FROM actor::text
   OR payload->'version' IS DISTINCT FROM '1'::jsonb OR payload#>>'{body,idempotencyKey}' IS DISTINCT FROM target::text
   OR coalesce(payload->>'agent','') NOT IN ('creative','display') OR (actual_scope<>'legacy' AND payload->>'agent'<>'display')
   OR jsonb_typeof(payload->'terms') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'AI_AGENT_DRAFT_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('agent-draft:'||actor,0));
 SELECT d.* INTO prior FROM public.ai_agent_app_drafts d WHERE d.id=target;
 IF FOUND THEN
   IF prior.user_id<>actor OR prior.fingerprint<>signature OR prior.command_json::jsonb->'terms' IS DISTINCT FROM payload->'terms'
   THEN RAISE EXCEPTION 'AI_AGENT_APP_IDEMPOTENCY_CONFLICT'; END IF;
   IF prior.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'AI_AGENT_DRAFT_EXPIRED'; END IF;
   RETURN QUERY SELECT prior.command_json,prior.created_at,prior.expires_at;
   RETURN;
 END IF;
 IF category<>'legacy' AND EXISTS(SELECT FROM ido_agent_runtime.viewer_drafts d WHERE d.scope=category AND NOT d.submitted)
 THEN
   IF category='wearable' THEN RAISE EXCEPTION 'AI_WEARABLE_DRAFT_UNRESOLVED'; END IF;
   RAISE EXCEPTION 'AI_VEHICLE_DRAFT_UNRESOLVED';
 END IF;
 IF (SELECT count(*) FROM public.ai_agent_app_drafts d WHERE d.user_id=actor AND
     (d.expires_at>clock_timestamp() OR (d.expires_at=d.created_at AND d.created_at>clock_timestamp()-interval '7 days')))>=100
 THEN RAISE EXCEPTION 'AI_AGENT_DRAFT_LIMIT'; END IF;
 RETURN QUERY INSERT INTO public.ai_agent_app_drafts AS d(id,user_id,fingerprint,command_json)
   VALUES(target,actor,signature,document) ON CONFLICT DO NOTHING RETURNING d.command_json,d.created_at,d.expires_at;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_AGENT_APP_IDEMPOTENCY_CONFLICT'; END IF;
END $body$;

CREATE OR REPLACE FUNCTION ido_agent_runtime.retire_viewer_draft(category text,target uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
DECLARE actor uuid:=nullif(current_setting('app.account_id',true),'')::uuid; item public.ai_agent_app_drafts%ROWTYPE;
BEGIN
 IF NOT ido_agent_runtime.viewer_active() THEN RAISE EXCEPTION 'AI_AGENT_APP_UNAVAILABLE'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ai-generation:'||target,0));
 PERFORM FROM public.profiles WHERE id=actor AND account_status='active' AND account_domain='consumer' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_AGENT_APP_UNAVAILABLE'; END IF;
 SELECT d.* INTO item FROM public.ai_agent_app_drafts d WHERE d.id=target AND d.user_id=actor
   AND (CASE d.command_json::jsonb#>>'{body,input,mode}' WHEN 'wearable_v1' THEN 'wearable'
     WHEN 'vehicle_product_v1' THEN 'vehicle_product' ELSE 'legacy' END)=category FOR UPDATE;
 IF NOT FOUND THEN RETURN 'unchanged'; END IF;
 IF EXISTS(SELECT FROM public.ai_generation_jobs WHERE id=target) THEN
   IF EXISTS(SELECT FROM public.ai_agent_app_tasks WHERE generation_id=target AND user_id=actor AND request_fingerprint=item.fingerprint)
   THEN RETURN 'admitted'; END IF;
   RETURN 'unchanged';
 END IF;
 UPDATE public.ai_agent_app_drafts SET expires_at=created_at WHERE id=target AND user_id=actor;
 RETURN 'retired';
END $body$;
REVOKE ALL ON ido_agent_runtime.viewer_drafts FROM PUBLIC;
REVOKE ALL ON FUNCTION ido_agent_runtime.save_viewer_draft(text,uuid,text,text),ido_agent_runtime.retire_viewer_draft(text,uuid) FROM PUBLIC;
GRANT SELECT ON ido_agent_runtime.viewer_drafts TO :"web_role";
GRANT EXECUTE ON FUNCTION ido_agent_runtime.save_viewer_draft(text,uuid,text,text),ido_agent_runtime.retire_viewer_draft(text,uuid) TO :"web_role";
COMMIT;
