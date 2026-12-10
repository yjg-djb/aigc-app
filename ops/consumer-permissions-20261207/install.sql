\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=public,pg_catalog,pg_temp;
SELECT pg_advisory_xact_lock(1908202608);
DO $$ BEGIN IF NOT EXISTS (SELECT FROM public.app_schema_migrations WHERE id='0117_designer_session_candidate' AND checksum='7c24954e19cb35d39aff05e7ec1d42bb1281eb51efd92a7c6a2dbd769dc652ba') THEN RAISE EXCEPTION 'Workspace baseline differs'; END IF; END $$;
SELECT to_regnamespace('designer_workspace') IS NULL AS install_workspace \gset
\if :install_workspace

create schema designer_workspace;
create table designer_workspace.schema_version (version integer primary key check(version=1), checksum text not null);
create table designer_workspace.drafts (
 session_id uuid primary key, user_id uuid not null,
 text text not null check(length(text)<=240), attributes jsonb not null,
 pending_turn_id uuid,
 revision integer not null check(revision>0), operation_id uuid not null,
 fingerprint text not null check(fingerprint ~ '^[a-f0-9]{64}$'),
 updated_at timestamptz not null default clock_timestamp(),
 foreign key(session_id,user_id) references ai_designer_sessions(id,user_id) on delete cascade
);
alter table designer_workspace.drafts enable row level security;
create policy designer_workspace_owner on designer_workspace.drafts using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
create index designer_workspace_owner on designer_workspace.drafts(user_id,updated_at desc,session_id desc);

INSERT INTO designer_workspace.schema_version VALUES (1,'1be4164f38413ae82b419176637fecb0f94dc6684f0e5a67452856dccef136c3');
\endif
DO $$ BEGIN IF (SELECT count(*)=1 AND bool_and(version=1 AND checksum='1be4164f38413ae82b419176637fecb0f94dc6684f0e5a67452856dccef136c3') FROM designer_workspace.schema_version) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Unexpected drafts schema'; END IF; END $$;
SELECT set_config('ido.setup.ops_verifier', :'operations_verifier', true) \gset
DO $ops_role$
DECLARE existing pg_roles%ROWTYPE;
BEGIN
 SELECT * INTO existing FROM pg_roles WHERE rolname='ido_management_operations';
 IF NOT FOUND THEN
   EXECUTE format('CREATE ROLE ido_management_operations LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD %L', current_setting('ido.setup.ops_verifier'));
 ELSIF NOT existing.rolcanlogin OR existing.rolsuper OR existing.rolbypassrls OR existing.rolcreatedb OR existing.rolcreaterole OR existing.rolreplication THEN
   RAISE EXCEPTION 'Existing ido_management_operations role has unexpected privileges';
 END IF;
END $ops_role$;
GRANT CONNECT ON DATABASE :"expected_db" TO ido_management_operations;
-- member-reads.sql
SET LOCAL lock_timeout='4s';
SELECT set_config('ido.flow_db',:'expected_db',true), set_config('ido.flow_web',:'web_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.flow_db') OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding
 WHERE web_role=current_setting('ido.flow_web')) OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_designer_web' AND nspowner=current_user::regrole)
 THEN RAISE EXCEPTION 'unexpected member read target'; END IF;
END $guard$;
CREATE OR REPLACE VIEW ido_designer_web.phone_preferences WITH (security_barrier=true) AS
 SELECT user_id,follow_enabled,interaction_enabled,include_message_preview,version,updated_at
 FROM public.notification_preferences WHERE user_id=(SELECT ido_designer_web.actor());
CREATE OR REPLACE FUNCTION ido_designer_web.phone_confirmation(target uuid,checksum text)
RETURNS TABLE(id uuid,task_id uuid,task_version integer,identity_sha256 text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT c.id,s.task_id,s.task_version::integer,s.identity_sha256
 FROM public.ai_design_confirmations c JOIN public.ai_confirmed_design_sources s
 ON (s.generation_id,s.user_id)=(c.generation_id,c.user_id)
 WHERE c.generation_id=target AND c.user_id=(SELECT ido_designer_web.actor())
 AND s.asset_sha256=(ido_designer_web.private_asset(target,checksum)->>'sha256')
 ORDER BY c.confirmed_at,c.id LIMIT 1;
$f$;
CREATE OR REPLACE VIEW ido_designer_web.phone_credit_balance WITH (security_barrier=true) AS
 SELECT a.id,c.available_credits,c.cycle_ends_at FROM (SELECT ido_designer_web.actor() id) a
 LEFT JOIN public.ai_credit_accounts c ON c.user_id=a.id WHERE a.id IS NOT NULL;
REVOKE ALL ON ido_designer_web.phone_preferences,ido_designer_web.phone_credit_balance FROM PUBLIC;
REVOKE ALL ON FUNCTION ido_designer_web.phone_confirmation(uuid,text) FROM PUBLIC;
GRANT SELECT ON ido_designer_web.phone_preferences,ido_designer_web.phone_credit_balance TO :"web_role";
GRANT EXECUTE ON FUNCTION ido_designer_web.phone_confirmation(uuid,text) TO :"web_role";
-- content-reads.sql
SET LOCAL lock_timeout='4s';
SELECT set_config('ido.flow_db',:'expected_db',true), set_config('ido.flow_web',:'web_role',true) \gset
DO $check$ BEGIN
 IF current_database()<>current_setting('ido.flow_db') OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE web_role=current_setting('ido.flow_web'))
 THEN RAISE EXCEPTION 'incorrect member target'; END IF;
END $check$;
CREATE OR REPLACE FUNCTION ido_designer_web.phone_comments(target uuid,after_at timestamptz,after_id uuid,requested integer)
RETURNS TABLE(id uuid,creation_id uuid,parent_id uuid,user_id uuid,author_name text,author_avatar_url text,
 body text,status text,moderation_status text,created_at timestamptz,cursor_at text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 WITH viewer AS (SELECT ido_designer_web.actor() me), eligible AS (
  SELECT v.me,c.*,c.status='published' AND c.moderation_status IN ('active','reviewing') show_body
  FROM viewer v JOIN public.content_comments c ON c.creation_id=target
  WHERE EXISTS(SELECT FROM public.read_visible_creations(target,NULL,NULL,false,1))
  AND ((c.status='published' AND (c.moderation_status='active' OR (c.moderation_status='reviewing' AND c.user_id=v.me)))
       OR c.status='deleted' OR c.moderation_status='hidden')
  AND NOT EXISTS(SELECT FROM public.content_blocked_authors b WHERE b.user_id=v.me AND b.author_id=c.user_id)
  AND (after_at IS NULL OR (c.created_at,c.id)<(after_at,after_id))
  ORDER BY c.created_at DESC,c.id DESC LIMIT greatest(1,least(requested,101))
 )
 SELECT e.id,e.creation_id,e.parent_id,CASE WHEN e.show_body OR e.user_id=e.me THEN e.user_id END,
  CASE WHEN e.show_body THEN p.display_name END,CASE WHEN e.show_body THEN p.avatar_url END,
  CASE WHEN e.show_body THEN e.body END,e.status::text,e.moderation_status::text,e.created_at,e.created_at::text
 FROM eligible e LEFT JOIN public.profiles p ON e.show_body AND p.id=e.user_id ORDER BY e.created_at DESC,e.id DESC;
$f$;
REVOKE ALL ON FUNCTION ido_designer_web.phone_comments(uuid,timestamptz,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_designer_web.phone_comments(uuid,timestamptz,uuid,integer) TO :"web_role";
-- designer-drafts.sql
SET LOCAL lock_timeout='4s';
SELECT set_config('ido.draft_target',:'expected_db',true), set_config('ido.draft_web',:'web_role',true) \gset
DO $check$ BEGIN
 IF current_database()<>current_setting('ido.draft_target') OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE web_role=current_setting('ido.draft_web'))
 OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_designer_web' AND nspowner=current_user::regrole)
 THEN RAISE EXCEPTION 'Unexpected designer draft target'; END IF;
END $check$;
CREATE OR REPLACE VIEW ido_designer_web.phone_drafts WITH(security_barrier=true) AS
 SELECT session_id,user_id,text,attributes,revision,operation_id,fingerprint,updated_at,pending_turn_id
 FROM designer_workspace.drafts WHERE user_id=(SELECT ido_designer_web.actor());
CREATE OR REPLACE VIEW ido_designer_web.phone_draft_confirmations WITH(security_barrier=true) AS
 SELECT generation_id,user_id FROM public.ai_design_confirmations WHERE user_id=(SELECT ido_designer_web.actor());
CREATE OR REPLACE VIEW ido_designer_web.mobile_templates WITH(security_barrier=true) AS
 SELECT p.id,p.name,p.category,s.name AS store_name,p.cover_url,p.created_at,
  EXISTS(SELECT 1 FROM public.product_favorites f WHERE f.user_id=(SELECT ido_designer_web.actor()) AND f.product_id=p.id) AS own_saved,
  EXISTS(SELECT 1 FROM public.content_follows f WHERE f.follower_id=(SELECT ido_designer_web.actor()) AND f.creator_id=s.owner_id) AS own_followed
 FROM ido_public_catalog.products p
 JOIN public.stores s ON s.id=p.store_id
 WHERE p.customizable AND p.resource_type<>'element' AND p.cover_url IS NOT NULL
  AND s.status='active' AND s.qualification_expires_at>clock_timestamp()
  AND (
    NOT EXISTS(SELECT 1 FROM public.product_variants va WHERE va.product_id=p.id)
    OR EXISTS(SELECT 1 FROM public.product_variants va WHERE va.product_id=p.id AND coalesce(va.manufacturing_spec->>'sale_paused','false')<>'true')
  );
CREATE OR REPLACE FUNCTION ido_designer_web.phone_draft_guard(expected text,target uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE me uuid:=ido_designer_web.actor();
BEGIN
 PERFORM FROM public.profiles WHERE id=me AND account_domain='consumer' AND account_status='active' FOR SHARE;
 IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
 IF NOT EXISTS(SELECT FROM designer_workspace.schema_version HAVING count(*)=1 AND bool_and(version=1 AND checksum=expected)) THEN RETURN 'DRAFT_SCHEMA_REQUIRED'; END IF;
 IF target IS NOT NULL AND NOT EXISTS(SELECT FROM public.ai_designer_sessions WHERE id=target AND user_id=me) THEN RETURN 'NOT_FOUND'; END IF;
 RETURN 'ok';
END $f$;
CREATE OR REPLACE FUNCTION ido_designer_web.phone_save_draft(target uuid,request uuid,expected_revision bigint,body text,attrs jsonb,pending uuid,hash text,expected_schema text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE me uuid:=ido_designer_web.actor(); prior designer_workspace.drafts%ROWTYPE; guarded text;
BEGIN
 guarded:=ido_designer_web.phone_draft_guard(expected_schema,target);
 IF guarded<>'ok' THEN RETURN guarded; END IF;
 PERFORM FROM public.ai_designer_sessions WHERE id=target AND user_id=me FOR UPDATE;
 IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
 IF body IS NULL OR length(body)>240 OR translate(body,E'\t\n\r','') ~ '[[:cntrl:]]'
  OR request IS NULL OR expected_revision IS NULL OR expected_revision<0 OR hash IS NULL OR hash !~ '^[0-9a-f]{64}$'
  OR jsonb_typeof(attrs) IS DISTINCT FROM 'object' THEN RETURN 'INPUT_INVALID'; END IF;
 IF (SELECT count(*) FROM jsonb_each(attrs))>20 OR EXISTS(
  SELECT FROM jsonb_each(attrs) p WHERE length(btrim(p.key))=0 OR length(p.key)>64 OR jsonb_typeof(p.value)<>'string'
  OR length(p.value#>>'{}')>300 OR translate(p.key||(p.value#>>'{}'),E'\t\n\r','') ~ '[[:cntrl:]]') THEN RETURN 'INPUT_INVALID'; END IF;
 SELECT * INTO prior FROM designer_workspace.drafts WHERE session_id=target AND user_id=me;
 IF FOUND AND prior.operation_id=request THEN
  IF prior.fingerprint<>hash OR prior.text<>body OR prior.attributes<>attrs OR prior.pending_turn_id IS DISTINCT FROM pending
     OR prior.revision::bigint<>expected_revision+1 THEN RETURN 'IDEMPOTENCY_CONFLICT'; END IF;
  RETURN 'ok';
 END IF;
 IF coalesce(prior.revision,0)<>expected_revision THEN RETURN 'DRAFT_CONFLICT'; END IF;
 INSERT INTO designer_workspace.drafts(session_id,user_id,text,attributes,revision,operation_id,fingerprint,pending_turn_id)
 VALUES(target,me,body,attrs,expected_revision+1,request,hash,pending)
 ON CONFLICT(session_id) DO UPDATE SET text=excluded.text,attributes=excluded.attributes,revision=excluded.revision,
 operation_id=excluded.operation_id,fingerprint=excluded.fingerprint,pending_turn_id=excluded.pending_turn_id,updated_at=clock_timestamp()
 WHERE designer_workspace.drafts.user_id=me AND designer_workspace.drafts.revision=expected_revision;
 IF NOT FOUND THEN RETURN 'DRAFT_CONFLICT'; END IF;
 RETURN 'ok';
END $f$;
REVOKE ALL ON ido_designer_web.phone_drafts,ido_designer_web.phone_draft_confirmations,ido_designer_web.mobile_templates FROM PUBLIC;
REVOKE ALL ON FUNCTION ido_designer_web.phone_draft_guard(text,uuid),ido_designer_web.phone_save_draft(uuid,uuid,bigint,text,jsonb,uuid,text,text) FROM PUBLIC;
GRANT SELECT ON ido_designer_web.phone_drafts,ido_designer_web.phone_draft_confirmations,ido_designer_web.mobile_templates TO :"web_role";
GRANT EXECUTE ON FUNCTION ido_designer_web.phone_draft_guard(text,uuid),ido_designer_web.phone_save_draft(uuid,uuid,bigint,text,jsonb,uuid,text,text) TO :"web_role";
-- designer-task-references.sql
SET LOCAL lock_timeout='4s';
SELECT set_config('ido.flow_db',:'expected_db',true),set_config('ido.flow_worker',:'ai_worker_role',true),set_config('ido.flow_web',:'web_role',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.flow_db') OR NOT EXISTS(
  SELECT FROM ido_agent_runtime.binding b JOIN pg_namespace n ON n.nspname='ido_agent_execution'
  WHERE n.nspowner=current_user::regrole AND b.web_role=current_setting('ido.flow_web') AND b.worker_role=current_setting('ido.flow_worker'))
 THEN RAISE EXCEPTION 'unexpected installation target'; END IF;
END $guard$;

-- Only the worker with this job's current lease can request a list. Each subsequent token read resolves the same snapshot again.
CREATE OR REPLACE FUNCTION ido_agent_execution.designer_selected_sources(target uuid,actor uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE entry record; template_id uuid; primary_image jsonb; prev_design jsonb; picked jsonb; result jsonb:='[]'::jsonb; material_id_text text; material jsonb; variant_switched boolean;
BEGIN
 SELECT d.snapshot,d.session_id,j.input#>>'{creative_agent,creative,source_task_id}' previous_task INTO entry
 FROM public.ai_designer_generations d JOIN public.ai_generation_jobs j ON (j.id,j.user_id)=(d.id,d.user_id)
 JOIN public.profiles p ON p.id=d.user_id AND p.account_status='active' AND p.account_domain='consumer'
 WHERE d.id=target AND d.user_id=actor AND j.mode='live' AND j.status IN('queued','processing') AND j.input ? 'designer_origin'
 AND EXISTS(SELECT FROM public.ai_credit_reservations r WHERE r.generation_id=j.id AND r.user_id=j.user_id
  AND r.attempt_count=greatest(j.attempt_count,1) AND r.status='reserved')
 AND NOT EXISTS(SELECT FROM public.ai_agent_app_terminations WHERE generation_id=target)
 AND NOT EXISTS(SELECT FROM public.ai_agent_app_failures WHERE generation_id=target);
 IF NOT FOUND THEN RETURN NULL;END IF;
 template_id:=(entry.snapshot#>>'{template,productId}')::uuid;
 variant_switched:=coalesce((entry.snapshot#>>'{referenceCatalog,variantSwitched}')='true',false);
 IF template_id IS NOT NULL THEN
  SELECT jsonb_build_object('kind','catalog','productId',p.id,'storeId',p.store_id,'address',
    coalesce((SELECT v.image_url FROM ido_public_catalog.product_variants v
      WHERE v.product_id=p.id AND nullif(entry.snapshot#>>'{referenceCatalog,variantId}','') IS NOT NULL
        AND v.id=(entry.snapshot#>>'{referenceCatalog,variantId}')::uuid
        AND coalesce(v.manufacturing_spec->>'sale_paused','false')<>'true'
        AND v.image_url IS NOT NULL),p.cover_url)) INTO primary_image
  FROM ido_public_catalog.products p JOIN ido_public_catalog.stores s ON s.id=p.store_id
  WHERE p.id=template_id AND p.store_id=(entry.snapshot#>>'{template,storeId}')::uuid
  AND p.status='active' AND p.customizable AND p.brand_rights_current AND p.ip_rights_current AND s.status='active' AND s.qualification_expires_at>clock_timestamp();
  IF NOT FOUND THEN RETURN NULL;END IF;
  IF entry.previous_task IS NULL OR variant_switched THEN
   IF primary_image->>'address' IS NULL OR (primary_image->>'productId',primary_image->>'storeId',primary_image->>'address') IS DISTINCT FROM
    (entry.snapshot#>>'{referenceCatalog,productId}',entry.snapshot#>>'{referenceCatalog,storeId}',entry.snapshot#>>'{referenceCatalog,address}') THEN RETURN NULL;END IF;
   result:=jsonb_build_array(primary_image);
  END IF;
 END IF;
 picked:=coalesce(entry.snapshot->'referenceMaterialIds','[]'::jsonb);
 IF jsonb_typeof(picked) IS DISTINCT FROM 'array' OR jsonb_array_length(picked)>3 THEN RETURN NULL; END IF;
 IF entry.previous_task IS NOT NULL THEN
  SELECT jsonb_build_object('kind','design','record',jsonb_build_object('generationId',r.generation_id,'userId',actor,
    'sha256',r.sha256,'contentType',r.content_type,'byteLength',r.byte_length,'storageIdentity',r.storage_identity,'objectKey',r.object_key,
    'expiresAt',to_char(r.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) INTO prev_design
  FROM public.ai_confirmed_design_sources s JOIN public.ai_private_results r ON (r.generation_id,r.user_id)=(s.generation_id,s.user_id)
  JOIN public.ai_generation_jobs prev ON (prev.id,prev.user_id)=(r.generation_id,r.user_id)
  WHERE s.task_id=entry.previous_task::uuid AND s.user_id=actor AND s.project_id=entry.session_id
   AND EXISTS(SELECT FROM public.ai_design_confirmations c WHERE (c.generation_id,c.user_id)=(s.generation_id,actor))
   AND s.asset_sha256=r.sha256 AND r.state='active' AND r.expires_at>clock_timestamp() AND prev.status='completed'
   AND prev.image_url='/api/ai/private-results/'||r.generation_id||'/content' AND prev.storage_path=r.object_key
   AND r.byte_length BETWEEN 1 AND 8388608 AND r.storage_identity~'^(s3|oss)-v1:[0-9a-f]{64}$' AND r.sha256~'^[0-9a-f]{64}$'
   AND r.object_key='ai-private-results/'||actor||'/'||r.generation_id||'/'||r.sha256||'.'||
     CASE r.content_type WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' WHEN 'image/webp' THEN 'webp' END;
  IF NOT FOUND THEN RETURN NULL; END IF;
  result:=CASE WHEN variant_switched THEN result||jsonb_build_array(prev_design) ELSE jsonb_build_array(prev_design) END;
 END IF;
 IF (SELECT count(DISTINCT x) FROM jsonb_array_elements_text(picked) e(x))<>jsonb_array_length(picked) THEN RETURN NULL; END IF;
 FOR material_id_text IN SELECT x FROM jsonb_array_elements_text(picked) WITH ORDINALITY e(x,n) ORDER BY n LOOP
  SELECT jsonb_build_object('kind','material','material',jsonb_build_object('id',m.id,'ownerId',m.owner_id,'name',m.name,
    'contentType',m.content_type,'byteLength',m.byte_length,'md5',m.md5,'objectKey',m.object_key,'publicUrl',m.public_url,'state',m.state,'sha256',m.sha256))
  INTO material FROM public.creative_materials m WHERE m.id=material_id_text::uuid AND m.state='ready'
   AND (m.owner_id=actor OR EXISTS(SELECT FROM public.platform_ip_materials ip WHERE ip.material_id=m.id AND ip.enabled AND ip.rights_expires_at>clock_timestamp()))
   AND m.byte_length BETWEEN 1 AND 8388608 AND m.sha256~'^[0-9a-f]{64}$'
   AND m.object_key='creation-materials/'||m.owner_id||'/'||m.id||'.'||
      CASE m.content_type WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' WHEN 'image/webp' THEN 'webp' END;
  IF NOT FOUND THEN RETURN NULL; END IF;
  result:=result||jsonb_build_array(material);
 END LOOP;
 RETURN result;
END $f$;
REVOKE ALL ON FUNCTION ido_agent_execution.designer_selected_sources(uuid,uuid) FROM PUBLIC, :"web_role", :"ai_worker_role";

CREATE OR REPLACE FUNCTION ido_agent_execution.designer_reference_sources(target uuid,actor uuid,kind text,scope text,worker text,attempt integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
BEGIN
 IF kind IS DISTINCT FROM 'creative' THEN RAISE EXCEPTION 'Wrong reference lane'; END IF;
 PERFORM ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt);
 RETURN ido_agent_execution.designer_selected_sources(target,actor);
END $f$;
CREATE OR REPLACE FUNCTION ido_agent_execution.issue_designer_reference(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,
 digest text,source jsonb,sha text,mime text,bytes integer,deadline timestamptz,url_base text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE sources jsonb;
BEGIN
 sources:=ido_agent_execution.designer_reference_sources(target,actor,kind,scope,worker,attempt);
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(sources) x WHERE x=source)
  OR NOT EXISTS(SELECT FROM ido_agent_execution.media_origin WHERE singleton AND
    url_base=replace(prefix,'/api/ai/agent-media/content?','/api/ai/designer-reference/content?'))
  OR deadline IS NULL OR deadline<=clock_timestamp() OR deadline>clock_timestamp()+interval '1 hour'
 THEN RAISE EXCEPTION 'Reference differs from current job'; END IF;
 INSERT INTO public.ai_designer_reference_grants(token_sha256,owner_id,generation_id,source_json,sha256,content_type,byte_length,expires_at,url_prefix)
 VALUES(digest,actor,target,source,sha,mime,bytes,deadline,url_base);
END $f$;
CREATE OR REPLACE FUNCTION ido_agent_execution.read_designer_reference(digest text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT jsonb_build_object('owner',g.owner_id,'generationId',g.generation_id,'source',g.source_json,'sha256',g.sha256,
 'contentType',g.content_type,'byteLength',g.byte_length,'expiresAt',to_char(g.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 'urlPrefix',g.url_prefix)
 FROM public.ai_designer_reference_grants g WHERE g.token_sha256=digest AND g.expires_at>clock_timestamp()
 AND EXISTS(SELECT FROM jsonb_array_elements(ido_agent_execution.designer_selected_sources(g.generation_id,g.owner_id)) x WHERE x=g.source_json);
$f$;
REVOKE ALL ON FUNCTION ido_agent_execution.designer_reference_sources(uuid,uuid,text,text,text,integer),
 ido_agent_execution.issue_designer_reference(uuid,uuid,text,text,text,integer,text,jsonb,text,text,integer,timestamptz,text),
 ido_agent_execution.read_designer_reference(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_agent_execution.designer_reference_sources(uuid,uuid,text,text,text,integer),
 ido_agent_execution.issue_designer_reference(uuid,uuid,text,text,text,integer,text,jsonb,text,text,integer,timestamptz,text) TO :"ai_worker_role";
GRANT EXECUTE ON FUNCTION ido_agent_execution.read_designer_reference(text) TO :"web_role", :"ai_worker_role";
-- material-library.sql
SELECT set_config('ido.photo_db',:'expected_db',true),set_config('ido.photo_web',:'web_role',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.photo_db') OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE web_role=current_setting('ido.photo_web'))
 OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_material_preview' AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')='IDO scoped material preview v1')
 OR to_regprocedure('ido_agent_runtime.viewer_active()') IS NULL OR NOT EXISTS(SELECT FROM ido_agent_execution.media_origin WHERE prefix LIKE '%/api/ai/agent-media/content?access_token=')
 THEN RAISE EXCEPTION 'Unexpected photo upload binding'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION ido_material_preview.reserve_upload(request_key uuid, label text, mime text, bytes integer, md5hex text, fingerprint_hex text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
DECLARE actor uuid:=nullif(current_setting('app.account_id',true),'')::uuid; m public.creative_materials%rowtype; n bigint; used bigint; root text;
BEGIN
 IF NOT ido_agent_runtime.viewer_active() THEN RAISE EXCEPTION USING ERRCODE='P4781',MESSAGE='MATERIAL_ACCOUNT_UNAVAILABLE';END IF;
 IF request_key IS NULL OR label IS NULL OR length(label) NOT BETWEEN 1 AND 120 OR btrim(label)='' OR mime IS NULL
 OR mime NOT IN('image/jpeg','image/png','image/webp','video/mp4','video/quicktime') OR bytes IS NULL
 OR bytes NOT BETWEEN 16 AND (CASE WHEN mime IN ('video/mp4','video/quicktime') THEN 52428800 ELSE 8388608 END)
 OR md5hex IS NULL OR md5hex!~'^[a-f0-9]{32}$' OR fingerprint_hex IS NULL OR fingerprint_hex!~'^[a-f0-9]{64}$'
 THEN RAISE EXCEPTION USING ERRCODE='P4782',MESSAGE='MATERIAL_INPUT_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('material-owner:'||actor::text,0));
 PERFORM FROM public.profiles WHERE id=actor AND account_domain='consumer' AND account_status='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P4781',MESSAGE='MATERIAL_ACCOUNT_UNAVAILABLE'; END IF;
 SELECT * INTO m FROM public.creative_materials WHERE owner_id=actor AND idempotency_key=request_key;
 IF FOUND THEN
   IF m.state='revoked' OR (m.name,m.content_type,m.byte_length,m.md5,m.fingerprint) IS DISTINCT FROM(label,mime,bytes,md5hex,fingerprint_hex)
   THEN RAISE EXCEPTION USING ERRCODE='P4783',MESSAGE='MATERIAL_REQUEST_CONFLICT'; END IF;
   RETURN ido_material_preview.fields(m);
 END IF;
 SELECT count(*),coalesce(sum(byte_length),0) INTO n,used FROM public.creative_materials WHERE owner_id=actor AND created_at>clock_timestamp()-interval '1 day';
 IF n>=40 OR used+bytes>209715200 THEN RAISE EXCEPTION USING ERRCODE='P4784',MESSAGE='MATERIAL_DAILY_LIMIT'; END IF;
 SELECT left(prefix,length(prefix)-length('/api/ai/agent-media/content?access_token=')) INTO STRICT root FROM ido_agent_execution.media_origin WHERE singleton;
 m.id:=gen_random_uuid();
 INSERT INTO public.creative_materials(id,owner_id,name,content_type,byte_length,md5,object_key,idempotency_key,fingerprint,public_url)
 VALUES(m.id,actor,label,mime,bytes,md5hex,'creation-materials/'||actor::text||'/'||m.id::text||CASE mime WHEN 'image/jpeg' THEN '.jpg' WHEN 'image/png' THEN '.png' WHEN 'image/webp' THEN '.webp' WHEN 'video/mp4' THEN '.mp4' WHEN 'video/quicktime' THEN '.mov' END,
   request_key,fingerprint_hex,root||'/api/ai/materials/'||m.id::text||'/public') RETURNING * INTO m;
 RETURN ido_material_preview.fields(m);
END $sql$;
CREATE OR REPLACE FUNCTION ido_material_preview.finish_upload(asset uuid,sha text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
DECLARE actor uuid:=nullif(current_setting('app.account_id',true),'')::uuid; m public.creative_materials%rowtype;
BEGIN
 IF NOT ido_agent_runtime.viewer_active() OR sha IS NULL OR sha!~'^[a-f0-9]{64}$' THEN RETURN NULL; END IF;
 UPDATE public.creative_materials f SET state='ready',sha256=sha WHERE f.id=asset AND f.owner_id=actor
   AND f.content_type IN('image/jpeg','image/png','image/webp','video/mp4','video/quicktime') AND (f.state='reserved' OR f.state='ready' AND f.sha256=sha)
   AND EXISTS(SELECT FROM public.profiles p WHERE p.id=actor AND p.account_domain='consumer' AND p.account_status='active' FOR SHARE)
 RETURNING f.* INTO m;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN ido_material_preview.fields(m);
END $sql$;

CREATE OR REPLACE FUNCTION ido_material_preview.licensed_catalog()
RETURNS TABLE(id uuid,title text,category text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT m.id,ip.title,ip.category FROM public.platform_ip_materials ip
 JOIN public.creative_materials m ON m.id=ip.material_id
 WHERE ido_agent_runtime.viewer_active() AND m.state='ready' AND ip.enabled AND ip.rights_expires_at>statement_timestamp()
 ORDER BY ip.title,m.id LIMIT 100
$f$;

CREATE OR REPLACE FUNCTION ido_material_preview.confirmed_works()
RETURNS TABLE(id uuid,title text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE source regclass:='public.ai_private_results'::regclass; actor uuid:=ido_designer_web.actor();
BEGIN
 IF NOT ido_agent_runtime.viewer_active() THEN RETURN; END IF;
 IF to_regnamespace('saved_work') IS NOT NULL THEN
  IF (SELECT count(*) FROM saved_work.schema_version)<>1 OR NOT EXISTS(SELECT FROM saved_work.schema_version WHERE version=1 AND checksum='56cae040c33925a6144e8472c990c21f1c67f799c40a5fa3737aaa487118fe57') THEN RAISE EXCEPTION 'SAVED_WORK_SCHEMA_REQUIRED'; END IF;
  source:='saved_work.private_results'::regclass;
 END IF;
 RETURN QUERY EXECUTE format($query$
   SELECT DISTINCT s.generation_id,coalesce(d.snapshot->'template'->>'title','我的作品')
   FROM public.ai_design_confirmations c JOIN public.ai_confirmed_design_sources s USING(user_id,generation_id)
   JOIN %s r ON r.user_id=s.user_id AND r.generation_id=s.generation_id
   LEFT JOIN public.ai_designer_generations d ON d.id=s.generation_id AND d.user_id=s.user_id
   WHERE s.user_id=$1 AND r.state='active' AND r.expires_at>statement_timestamp() ORDER BY s.generation_id DESC LIMIT 100
 $query$,source) USING actor;
END $f$;

CREATE OR REPLACE FUNCTION ido_material_preview.public_asset(asset uuid,canonical_url text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT ido_material_preview.fields(m) FROM public.creative_materials m
 JOIN public.profiles owner ON owner.id=m.owner_id AND owner.account_status='active'
 WHERE m.id=asset AND m.state='ready' AND m.public_url=canonical_url
 AND (m.content_type LIKE 'image/%' AND owner.avatar_url=canonical_url OR EXISTS(
   SELECT FROM public.creation_assets a JOIN public.creation_projects c ON c.id=a.project_id
   WHERE c.user_id=m.owner_id AND a.url=canonical_url AND c.publication_status='published'
   AND c.visibility='public' AND c.moderation_status='active'
   AND (c.cover_asset_ref=canonical_url OR c.video_asset_ref=canonical_url)))
$f$;
REVOKE ALL ON FUNCTION ido_material_preview.reserve_upload(uuid,text,text,integer,text,text), ido_material_preview.finish_upload(uuid,text), ido_material_preview.confirmed_works(), ido_material_preview.licensed_catalog(), ido_material_preview.public_asset(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_material_preview.reserve_upload(uuid,text,text,integer,text,text), ido_material_preview.finish_upload(uuid,text), ido_material_preview.confirmed_works(), ido_material_preview.licensed_catalog(), ido_material_preview.public_asset(uuid,text) TO :"web_role";
-- store-page.sql
SET LOCAL lock_timeout='4s';
SELECT set_config('ido.audit_role',:'web_role',true),set_config('ido.audit_db',:'expected_db',true) \gset
DO $check$ BEGIN IF current_database()<>current_setting('ido.audit_db') OR NOT EXISTS(SELECT 1 FROM ido_agent_runtime.binding WHERE web_role=current_setting('ido.audit_role')) OR NOT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='ido_consumer_writes' AND nspowner=current_user::regrole) THEN RAISE EXCEPTION 'Unexpected storefront database or login'; END IF; END $check$;
CREATE OR REPLACE FUNCTION ido_consumer_writes.store_page(store_id uuid,tab text,cursor_at timestamptz,cursor_id uuid,take integer,sort_mode text,term text,page_offset integer)
RETURNS TABLE(profile jsonb,items jsonb) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $store$
#variable_conflict use_column
BEGIN
 IF $1 IS NULL OR $2 IS NULL OR $2 NOT IN ('product','content') OR $6 IS NULL OR $6 NOT IN ('newest','price_asc','price_desc','popular') OR ($2='content' AND ($6<>'newest' OR $7 IS NOT NULL)) OR char_length($7)>40 OR $5 IS NULL OR $5 NOT BETWEEN 2 AND 51 OR $8 IS NULL OR $8 NOT BETWEEN 0 AND 500 OR ($3 IS NULL)<>($4 IS NULL) THEN RAISE EXCEPTION 'Invalid store page bounds'; END IF;
 RETURN QUERY
with all_links as (
  select store.owner_id creator_id,store.id store_id from public.stores store
  where store.owner_id is not null
  union
  select creation.user_id,product.store_id
  from public.content_publication_events event
  join public.creation_projects creation on creation.id=event.creation_id
  join public.products product on product.id=creation.product_id
  join public.stores bound_store on bound_store.id=product.store_id
  where (bound_store.owner_id is null or bound_store.owner_id=creation.user_id)
    and event.actor_role='system' and event.actor_id is null and event.action='staging_fixture_import'
    and event.source_event_key='experience-sharing-20260916-v1:'||creation.id::text
    and event.metadata->>'source'='experience-sharing-20260916-v1'
    and event.metadata->>'publisher_profile_id'=creation.user_id::text
    and event.metadata->>'store_id'=product.store_id::text
    and event.metadata->>'product_id'=product.id::text
), all_active_links as (
  select all_links.* from all_links join public.stores store on store.id=all_links.store_id
  where store.status='active' and store.qualification_expires_at>statement_timestamp()
), active_links as (
  select * from all_active_links where ('store'::text='creator' and creator_id=$1::uuid) or ('store'::text='store' and store_id=$1::uuid)
), creators as (
  select id from public.profiles where 'store'::text='creator' and id=$1::uuid
  union select creator_id from active_links where 'store'::text='store'
), entity_stores as (
  select id from public.stores where 'store'::text='store' and id=$1::uuid and status='active' and qualification_expires_at>statement_timestamp()
  union select store_id from active_links where 'store'::text='creator'
), works as (
  select creation.id,creation.public_title,creation.title,creation.public_body,creation.cover_asset_ref,creation.content_kind,creation.published_at
  from public.creation_projects creation
  where not exists(select 1 from public.content_blocked_authors b where b.author_id=creation.user_id and b.user_id=nullif(current_setting('app.account_id',true),'')::uuid) and not exists(select 1 from public.content_hidden_creations h where h.creation_id=creation.id and h.user_id=nullif(current_setting('app.account_id',true),'')::uuid) and creation.user_id in(select id from creators) and creation.publication_status='published'
    and creation.moderation_status='active' and creation.visibility='public' and creation.published_at is not null
    and ('store'::text='creator'
      or exists(select 1 from public.products linked_product where linked_product.id=creation.product_id and linked_product.store_id=$1::uuid)
      -- Unlinked videos belong only to a publisher's one authoritative active store.
      -- A payload store ID or an author shared by several stores cannot assign them.
      or (creation.product_id is null and creation.content_kind='video'
        and exists(select 1 from public.profiles publisher where publisher.id=creation.user_id and to_jsonb(publisher)->>'account_domain'='store' and publisher.identity_issuer is null and publisher.identity_subject is null)
        and (select count(*) from all_active_links publisher_store where publisher_store.creator_id=creation.user_id)=1
        and exists(select 1 from active_links publisher_store where publisher_store.creator_id=creation.user_id and publisher_store.store_id=$1::uuid)))
), visible_products as (
  select product.id,product.name,product.description,product.cover_url,product.category,product.base_price,product.currency,product.customizable,product.created_at
  from public.products product join public.stores store on store.id=product.store_id
  where product.store_id in(select id from entity_stores) and product.status='active'
    and product.brand_rights_current and product.ip_rights_current and store.status='active'
    and store.qualification_expires_at>statement_timestamp()
    
    and exists(
      select 1 from public.product_categories category
      where category.id=product.category_id and category.status='active' and category.allows_products=true and category.name=product.category
    )
    and (product.brand_id is null or exists(
      select 1 from public.policy_governance_resources brand
      where brand.id=product.brand_id and brand.resource_type='brand' and brand.status='active'
        and (product.ip_license_id is not null or brand.payload->>'owner_store_id'=product.store_id::text)
    ))
    and (product.ip_license_id is null or exists(
      select 1 from public.policy_governance_resources license
      where license.id=product.ip_license_id and license.resource_type='ip_license' and license.status='active'
        and license.payload->>'licensee_store_id'=product.store_id::text
        and (license.payload->>'starts_at')::timestamptz<=statement_timestamp()
        and (license.payload->>'expires_at')::timestamptz>statement_timestamp()
        and nullif(license.payload->>'brand_id','')::uuid is not distinct from product.brand_id
        and (jsonb_array_length(coalesce(license.payload->'channels','[]'::jsonb))=0 or coalesce(license.payload->'channels','[]'::jsonb)?'marketplace')
        and (jsonb_array_length(coalesce(license.payload->'category_ids','[]'::jsonb))=0 or product.category_id is not null and coalesce(license.payload->'category_ids','[]'::jsonb)?product.category_id::text)
    ))
    and (
      not exists(select 1 from public.product_variants v_any where v_any.product_id=product.id)
      or exists(select 1 from public.product_variants v_active where v_active.product_id=product.id and coalesce(v_active.manufacturing_spec->>'sale_paused','false')<>'true')
    )

), identity as (
  select profile.id,coalesce(nullif(profile.display_name,''),'IDO 创作者') title,coalesce(profile.bio,'') subtitle,profile.avatar_url image_url,'创作者' badge
  from public.profiles profile where 'store'::text='creator' and profile.id=$1::uuid
    and (exists(select 1 from works) or exists(select 1 from entity_stores))
  union all
  select store.id,store.name,coalesce(store.description,''),store.logo_url,store.store_type
  from public.stores store where 'store'::text='store' and store.id=$1::uuid and store.id in(select id from entity_stores)
), follow_target as (
  select case when count(*)=1 then min(id::text)::uuid else null end id from creators
), results as (
  select work.id,work.published_at at,jsonb_build_object('type','content','id',work.id,
    'title',coalesce(nullif(work.public_title,''),nullif(work.title,''),'未命名作品'),'subtitle',coalesce(work.public_body,''),
    'image_url',work.cover_asset_ref,'badge',work.content_kind,'score',0,'target',jsonb_build_object('type','content','resource_id',work.id)) item,
    null::numeric price,null::bigint popularity
  from works work where $2='content'
  union all
  select product.id,product.created_at,jsonb_build_object('type','product','id',product.id,'title',product.name,
    'subtitle',coalesce(product.description,''),'image_url',product.cover_url,'badge',product.category,'score',0,
    'target',jsonb_build_object('type','product','resource_id',product.id),
    'product',jsonb_build_object('category',product.category,'base_price',product.base_price,'currency',product.currency,'customizable',product.customizable)) item,
    product.base_price,(select count(*) from public.product_favorites saved where saved.product_id=product.id)
  from visible_products product where $2='product'
    -- In-store search: plain substring, so no LIKE wildcard in the keyword can widen it.
    and ($7::text is null or strpos(lower(product.name||' '||coalesce(product.description,'')),lower($7::text))>0)
), page as (
  select results.*,row_number() over(order by
      case when $6='price_asc' then price end asc nulls last,case when $6='price_desc' then price end desc nulls last,
      case when $6='popular' then popularity end desc nulls last,at desc,id desc) ord
  from results where $3::timestamptz is null or (at,id)<($3::timestamptz,$4::uuid)
  order by ord limit $5 offset $8
)
select jsonb_build_object('type','store'::text::text,'id',identity.id,'title',identity.title,'subtitle',identity.subtitle,
  'image_url',identity.image_url,'badge',identity.badge,'creator_id',follow_target.id,
  'store_id',(select case when count(*)=1 then min(id::text)::uuid else null end from entity_stores),
  'counts',jsonb_build_object('works',(select count(*) from works),'products',(select count(*) from visible_products),
    'followers',case when follow_target.id is null then null else (select count(*) from public.content_follows where creator_id=follow_target.id) end),
  'viewer',jsonb_build_object('following',exists(select 1 from public.content_follows where creator_id=follow_target.id and follower_id=nullif(current_setting('app.account_id',true),'')::uuid::uuid))) profile,
  coalesce((select jsonb_agg(jsonb_build_object('at',page.at::text,'item',page.item) order by page.ord) from page),'[]'::jsonb) items
from identity cross join follow_target;
END $store$;
REVOKE ALL ON FUNCTION ido_consumer_writes.store_page(uuid,text,timestamptz,uuid,integer,text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_consumer_writes.store_page(uuid,text,timestamptz,uuid,integer,text,text,integer) TO :"web_role";
-- market-readers.sql
SET LOCAL lock_timeout='4s';
SELECT set_config('ido.audit_role',:'web_role',true),set_config('ido.audit_db',:'expected_db',true) \gset
DO $check$ BEGIN IF current_database()<>current_setting('ido.audit_db') OR NOT EXISTS(SELECT 1 FROM ido_agent_runtime.binding WHERE web_role=current_setting('ido.audit_role')) OR NOT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='ido_consumer_writes' AND nspowner=current_user::regrole) THEN RAISE EXCEPTION 'Unexpected storefront database or login'; END IF; END $check$;
CREATE OR REPLACE FUNCTION ido_consumer_writes.followed_stores(uuid,integer) RETURNS TABLE(item jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $reader$
#variable_conflict use_column
BEGIN
 IF $1 IS NULL OR $1 IS DISTINCT FROM nullif(current_setting('app.account_id',true),'')::uuid THEN RETURN; END IF;
 IF $2 IS DISTINCT FROM 7 THEN RAISE EXCEPTION 'Invalid page arguments'; END IF;
 RETURN QUERY
with all_links as (
  select store.owner_id creator_id,store.id store_id from public.stores store
  where store.owner_id is not null
  union
  select creation.user_id,product.store_id
  from public.content_publication_events event
  join public.creation_projects creation on creation.id=event.creation_id
  join public.products product on product.id=creation.product_id
  join public.stores bound_store on bound_store.id=product.store_id
  where (bound_store.owner_id is null or bound_store.owner_id=creation.user_id)
    and event.actor_role='system' and event.actor_id is null and event.action='staging_fixture_import'
    and event.source_event_key='experience-sharing-20260916-v1:'||creation.id::text
    and event.metadata->>'source'='experience-sharing-20260916-v1'
    and event.metadata->>'publisher_profile_id'=creation.user_id::text
    and event.metadata->>'store_id'=product.store_id::text
    and event.metadata->>'product_id'=product.id::text
), all_active_links as (
  select all_links.* from all_links join public.stores store on store.id=all_links.store_id
  where store.status='active' and store.qualification_expires_at>statement_timestamp()
), store_creators as (
  select store_id,min(creator_id::text)::uuid creator_id,count(*) links from all_active_links group by store_id
), single_owner as (
  select store_id,creator_id from store_creators where links=1
), visible as (
  select product.id,product.store_id,product.created_at from public.products product join public.stores store on store.id=product.store_id
  where product.status='active' and product.brand_rights_current and product.ip_rights_current and store.status='active'
    and store.qualification_expires_at>statement_timestamp()
    
    and exists(
      select 1 from public.product_categories category
      where category.id=product.category_id and category.status='active' and category.allows_products=true and category.name=product.category
    )
    and (product.brand_id is null or exists(
      select 1 from public.policy_governance_resources brand
      where brand.id=product.brand_id and brand.resource_type='brand' and brand.status='active'
        and (product.ip_license_id is not null or brand.payload->>'owner_store_id'=product.store_id::text)
    ))
    and (product.ip_license_id is null or exists(
      select 1 from public.policy_governance_resources license
      where license.id=product.ip_license_id and license.resource_type='ip_license' and license.status='active'
        and license.payload->>'licensee_store_id'=product.store_id::text
        and (license.payload->>'starts_at')::timestamptz<=statement_timestamp()
        and (license.payload->>'expires_at')::timestamptz>statement_timestamp()
        and nullif(license.payload->>'brand_id','')::uuid is not distinct from product.brand_id
        and (jsonb_array_length(coalesce(license.payload->'channels','[]'::jsonb))=0 or coalesce(license.payload->'channels','[]'::jsonb)?'marketplace')
        and (jsonb_array_length(coalesce(license.payload->'category_ids','[]'::jsonb))=0 or product.category_id is not null and coalesce(license.payload->'category_ids','[]'::jsonb)?product.category_id::text)
    ))
    and (
      not exists(select 1 from public.product_variants v_any where v_any.product_id=product.id)
      or exists(select 1 from public.product_variants v_active where v_active.product_id=product.id and coalesce(v_active.manufacturing_spec->>'sale_paused','false')<>'true')
    )

)
    select jsonb_build_object('id',store.id,'creator_id',owner.creator_id,'name',store.name,'logo_url',store.logo_url,
  'products',(select count(*) from visible where visible.store_id=store.id),
  'new_products',(select count(*) from visible where visible.store_id=store.id and visible.created_at>statement_timestamp()-make_interval(days=>$2::int)))||jsonb_build_object('followed_at',follow.created_at) item
    from single_owner owner join public.content_follows follow on follow.creator_id=owner.creator_id and follow.follower_id=$1::uuid
    join public.stores store on store.id=owner.store_id
    order by follow.created_at desc,store.id limit 100;
END $reader$;
REVOKE ALL ON FUNCTION ido_consumer_writes.followed_stores(uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_consumer_writes.followed_stores(uuid,integer) TO :"web_role";
CREATE OR REPLACE FUNCTION ido_consumer_writes.suggested_stores(uuid,integer,integer) RETURNS TABLE(item jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $reader$
#variable_conflict use_column
BEGIN
 IF $1 IS NULL OR $1 IS DISTINCT FROM nullif(current_setting('app.account_id',true),'')::uuid THEN RETURN; END IF;
 IF $2 IS DISTINCT FROM 7 OR $3 IS DISTINCT FROM 6 THEN RAISE EXCEPTION 'Invalid page arguments'; END IF;
 RETURN QUERY
with all_links as (
  select store.owner_id creator_id,store.id store_id from public.stores store
  where store.owner_id is not null
  union
  select creation.user_id,product.store_id
  from public.content_publication_events event
  join public.creation_projects creation on creation.id=event.creation_id
  join public.products product on product.id=creation.product_id
  join public.stores bound_store on bound_store.id=product.store_id
  where (bound_store.owner_id is null or bound_store.owner_id=creation.user_id)
    and event.actor_role='system' and event.actor_id is null and event.action='staging_fixture_import'
    and event.source_event_key='experience-sharing-20260916-v1:'||creation.id::text
    and event.metadata->>'source'='experience-sharing-20260916-v1'
    and event.metadata->>'publisher_profile_id'=creation.user_id::text
    and event.metadata->>'store_id'=product.store_id::text
    and event.metadata->>'product_id'=product.id::text
), all_active_links as (
  select all_links.* from all_links join public.stores store on store.id=all_links.store_id
  where store.status='active' and store.qualification_expires_at>statement_timestamp()
), store_creators as (
  select store_id,min(creator_id::text)::uuid creator_id,count(*) links from all_active_links group by store_id
), single_owner as (
  select store_id,creator_id from store_creators where links=1
), visible as (
  select product.id,product.store_id,product.created_at from public.products product join public.stores store on store.id=product.store_id
  where product.status='active' and product.brand_rights_current and product.ip_rights_current and store.status='active'
    and store.qualification_expires_at>statement_timestamp()
    
    and exists(
      select 1 from public.product_categories category
      where category.id=product.category_id and category.status='active' and category.allows_products=true and category.name=product.category
    )
    and (product.brand_id is null or exists(
      select 1 from public.policy_governance_resources brand
      where brand.id=product.brand_id and brand.resource_type='brand' and brand.status='active'
        and (product.ip_license_id is not null or brand.payload->>'owner_store_id'=product.store_id::text)
    ))
    and (product.ip_license_id is null or exists(
      select 1 from public.policy_governance_resources license
      where license.id=product.ip_license_id and license.resource_type='ip_license' and license.status='active'
        and license.payload->>'licensee_store_id'=product.store_id::text
        and (license.payload->>'starts_at')::timestamptz<=statement_timestamp()
        and (license.payload->>'expires_at')::timestamptz>statement_timestamp()
        and nullif(license.payload->>'brand_id','')::uuid is not distinct from product.brand_id
        and (jsonb_array_length(coalesce(license.payload->'channels','[]'::jsonb))=0 or coalesce(license.payload->'channels','[]'::jsonb)?'marketplace')
        and (jsonb_array_length(coalesce(license.payload->'category_ids','[]'::jsonb))=0 or product.category_id is not null and coalesce(license.payload->'category_ids','[]'::jsonb)?product.category_id::text)
    ))
    and (
      not exists(select 1 from public.product_variants v_any where v_any.product_id=product.id)
      or exists(select 1 from public.product_variants v_active where v_active.product_id=product.id and coalesce(v_active.manufacturing_spec->>'sale_paused','false')<>'true')
    )

)
    select jsonb_build_object('id',store.id,'creator_id',owner.creator_id,'name',store.name,'logo_url',store.logo_url,
  'products',(select count(*) from visible where visible.store_id=store.id),
  'new_products',(select count(*) from visible where visible.store_id=store.id and visible.created_at>statement_timestamp()-make_interval(days=>$2::int))) item from single_owner owner join public.stores store on store.id=owner.store_id
    where owner.creator_id<>$1::uuid and exists(select 1 from visible where visible.store_id=store.id)
    order by (select count(*) from visible where visible.store_id=store.id) desc,store.name,store.id limit $3;
END $reader$;
REVOKE ALL ON FUNCTION ido_consumer_writes.suggested_stores(uuid,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_consumer_writes.suggested_stores(uuid,integer,integer) TO :"web_role";
CREATE OR REPLACE FUNCTION ido_consumer_writes.followed_products(uuid,integer,timestamptz,uuid,integer) RETURNS TABLE(item jsonb,at text,id text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $reader$
#variable_conflict use_column
BEGIN
 IF $1 IS NULL OR $1 IS DISTINCT FROM nullif(current_setting('app.account_id',true),'')::uuid THEN RETURN; END IF;
 IF $2 IS DISTINCT FROM 7 OR $5 IS NULL OR $5 NOT BETWEEN 2 AND 51 OR ($3 IS NULL)<>($4 IS NULL) THEN RAISE EXCEPTION 'Invalid page arguments'; END IF;
 RETURN QUERY
with all_links as (
  select store.owner_id creator_id,store.id store_id from public.stores store
  where store.owner_id is not null
  union
  select creation.user_id,product.store_id
  from public.content_publication_events event
  join public.creation_projects creation on creation.id=event.creation_id
  join public.products product on product.id=creation.product_id
  join public.stores bound_store on bound_store.id=product.store_id
  where (bound_store.owner_id is null or bound_store.owner_id=creation.user_id)
    and event.actor_role='system' and event.actor_id is null and event.action='staging_fixture_import'
    and event.source_event_key='experience-sharing-20260916-v1:'||creation.id::text
    and event.metadata->>'source'='experience-sharing-20260916-v1'
    and event.metadata->>'publisher_profile_id'=creation.user_id::text
    and event.metadata->>'store_id'=product.store_id::text
    and event.metadata->>'product_id'=product.id::text
), all_active_links as (
  select all_links.* from all_links join public.stores store on store.id=all_links.store_id
  where store.status='active' and store.qualification_expires_at>statement_timestamp()
), store_creators as (
  select store_id,min(creator_id::text)::uuid creator_id,count(*) links from all_active_links group by store_id
), single_owner as (
  select store_id,creator_id from store_creators where links=1
), visible as (
  select product.id,product.store_id,product.created_at from public.products product join public.stores store on store.id=product.store_id
  where product.status='active' and product.brand_rights_current and product.ip_rights_current and store.status='active'
    and store.qualification_expires_at>statement_timestamp()
    
    and exists(
      select 1 from public.product_categories category
      where category.id=product.category_id and category.status='active' and category.allows_products=true and category.name=product.category
    )
    and (product.brand_id is null or exists(
      select 1 from public.policy_governance_resources brand
      where brand.id=product.brand_id and brand.resource_type='brand' and brand.status='active'
        and (product.ip_license_id is not null or brand.payload->>'owner_store_id'=product.store_id::text)
    ))
    and (product.ip_license_id is null or exists(
      select 1 from public.policy_governance_resources license
      where license.id=product.ip_license_id and license.resource_type='ip_license' and license.status='active'
        and license.payload->>'licensee_store_id'=product.store_id::text
        and (license.payload->>'starts_at')::timestamptz<=statement_timestamp()
        and (license.payload->>'expires_at')::timestamptz>statement_timestamp()
        and nullif(license.payload->>'brand_id','')::uuid is not distinct from product.brand_id
        and (jsonb_array_length(coalesce(license.payload->'channels','[]'::jsonb))=0 or coalesce(license.payload->'channels','[]'::jsonb)?'marketplace')
        and (jsonb_array_length(coalesce(license.payload->'category_ids','[]'::jsonb))=0 or product.category_id is not null and coalesce(license.payload->'category_ids','[]'::jsonb)?product.category_id::text)
    ))
    and (
      not exists(select 1 from public.product_variants v_any where v_any.product_id=product.id)
      or exists(select 1 from public.product_variants v_active where v_active.product_id=product.id and coalesce(v_active.manufacturing_spec->>'sale_paused','false')<>'true')
    )

)
      select jsonb_build_object('id',product.id,'name',product.name,'cover_url',product.cover_url,'category',product.category,
  'base_price',product.base_price,'currency',product.currency,'customizable',product.customizable,
  'store',jsonb_build_object('id',store.id,'name',store.name),
  'is_new',product.created_at>statement_timestamp()-make_interval(days=>$2::int)) item,product.created_at::text at,product.id::text id
      from visible join public.products product on product.id=visible.id join public.stores store on store.id=product.store_id
      where product.store_id in(select owner.store_id from single_owner owner join public.content_follows follow
          on follow.creator_id=owner.creator_id and follow.follower_id=$1::uuid)
        and ($3::timestamptz is null or (product.created_at,product.id)<($3::timestamptz,$4::uuid))
      order by product.created_at desc,product.id desc limit $5;
END $reader$;
REVOKE ALL ON FUNCTION ido_consumer_writes.followed_products(uuid,integer,timestamptz,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_consumer_writes.followed_products(uuid,integer,timestamptz,uuid,integer) TO :"web_role";
CREATE OR REPLACE FUNCTION ido_consumer_writes.favorite_products(uuid,integer,timestamptz,uuid,integer) RETURNS TABLE(item jsonb,at text,id text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $reader$
#variable_conflict use_column
BEGIN
 IF $1 IS NULL OR $1 IS DISTINCT FROM nullif(current_setting('app.account_id',true),'')::uuid THEN RETURN; END IF;
 IF $2 IS DISTINCT FROM 7 OR $5 IS NULL OR $5 NOT BETWEEN 2 AND 51 OR ($3 IS NULL)<>($4 IS NULL) THEN RAISE EXCEPTION 'Invalid page arguments'; END IF;
 RETURN QUERY
with all_links as (
  select store.owner_id creator_id,store.id store_id from public.stores store
  where store.owner_id is not null
  union
  select creation.user_id,product.store_id
  from public.content_publication_events event
  join public.creation_projects creation on creation.id=event.creation_id
  join public.products product on product.id=creation.product_id
  join public.stores bound_store on bound_store.id=product.store_id
  where (bound_store.owner_id is null or bound_store.owner_id=creation.user_id)
    and event.actor_role='system' and event.actor_id is null and event.action='staging_fixture_import'
    and event.source_event_key='experience-sharing-20260916-v1:'||creation.id::text
    and event.metadata->>'source'='experience-sharing-20260916-v1'
    and event.metadata->>'publisher_profile_id'=creation.user_id::text
    and event.metadata->>'store_id'=product.store_id::text
    and event.metadata->>'product_id'=product.id::text
), all_active_links as (
  select all_links.* from all_links join public.stores store on store.id=all_links.store_id
  where store.status='active' and store.qualification_expires_at>statement_timestamp()
), store_creators as (
  select store_id,min(creator_id::text)::uuid creator_id,count(*) links from all_active_links group by store_id
), single_owner as (
  select store_id,creator_id from store_creators where links=1
), visible as (
  select product.id,product.store_id,product.created_at from public.products product join public.stores store on store.id=product.store_id
  where product.status='active' and product.brand_rights_current and product.ip_rights_current and store.status='active'
    and store.qualification_expires_at>statement_timestamp()
    
    and exists(
      select 1 from public.product_categories category
      where category.id=product.category_id and category.status='active' and category.allows_products=true and category.name=product.category
    )
    and (product.brand_id is null or exists(
      select 1 from public.policy_governance_resources brand
      where brand.id=product.brand_id and brand.resource_type='brand' and brand.status='active'
        and (product.ip_license_id is not null or brand.payload->>'owner_store_id'=product.store_id::text)
    ))
    and (product.ip_license_id is null or exists(
      select 1 from public.policy_governance_resources license
      where license.id=product.ip_license_id and license.resource_type='ip_license' and license.status='active'
        and license.payload->>'licensee_store_id'=product.store_id::text
        and (license.payload->>'starts_at')::timestamptz<=statement_timestamp()
        and (license.payload->>'expires_at')::timestamptz>statement_timestamp()
        and nullif(license.payload->>'brand_id','')::uuid is not distinct from product.brand_id
        and (jsonb_array_length(coalesce(license.payload->'channels','[]'::jsonb))=0 or coalesce(license.payload->'channels','[]'::jsonb)?'marketplace')
        and (jsonb_array_length(coalesce(license.payload->'category_ids','[]'::jsonb))=0 or product.category_id is not null and coalesce(license.payload->'category_ids','[]'::jsonb)?product.category_id::text)
    ))
    and (
      not exists(select 1 from public.product_variants v_any where v_any.product_id=product.id)
      or exists(select 1 from public.product_variants v_active where v_active.product_id=product.id and coalesce(v_active.manufacturing_spec->>'sale_paused','false')<>'true')
    )

)
      select jsonb_build_object('id',product.id,'name',product.name,'cover_url',product.cover_url,'category',product.category,
  'base_price',product.base_price,'currency',product.currency,'customizable',product.customizable,
  'store',jsonb_build_object('id',store.id,'name',store.name),
  'is_new',product.created_at>statement_timestamp()-make_interval(days=>$2::int)) item,saved.created_at::text at,product.id::text id
      from public.product_favorites saved join visible on visible.id=saved.product_id
      join public.products product on product.id=saved.product_id join public.stores store on store.id=product.store_id
      where saved.user_id=$1::uuid and ($3::timestamptz is null or (saved.created_at,product.id)<($3::timestamptz,$4::uuid))
      order by saved.created_at desc,product.id desc limit $5;
END $reader$;
REVOKE ALL ON FUNCTION ido_consumer_writes.favorite_products(uuid,integer,timestamptz,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_consumer_writes.favorite_products(uuid,integer,timestamptz,uuid,integer) TO :"web_role";
CREATE OR REPLACE FUNCTION ido_consumer_writes.link_bought(uuid,integer) RETURNS TABLE(id text,name text,cover_url text,base_price numeric,currency text,at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $reader$
#variable_conflict use_column
BEGIN
 IF $1 IS NULL OR $1 IS DISTINCT FROM nullif(current_setting('app.account_id',true),'')::uuid THEN RETURN; END IF;
 IF $2 IS NULL OR $2 NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION 'Invalid page arguments'; END IF;
 RETURN QUERY
SELECT q.id::text,q.name::text,q.cover_url::text,q.base_price::numeric,q.currency::text,q.at::timestamptz FROM (select product.id::text id,product.name,product.cover_url,product.base_price,product.currency,max(o.created_at) at
    from public.orders o join public.order_items item on item.order_id=o.id join public.products product on product.id=item.product_id join public.stores store on store.id=product.store_id
    where o.user_id=$1::uuid and o.status in ('paid','processing','shipped','completed') and product.status='active' and product.brand_rights_current and product.ip_rights_current
    and store.status='active' and store.qualification_expires_at>statement_timestamp() 
    and exists(
      select 1 from public.product_categories category
      where category.id=product.category_id and category.status='active' and category.allows_products=true and category.name=product.category
    )
    and (product.brand_id is null or exists(
      select 1 from public.policy_governance_resources brand
      where brand.id=product.brand_id and brand.resource_type='brand' and brand.status='active'
        and (product.ip_license_id is not null or brand.payload->>'owner_store_id'=product.store_id::text)
    ))
    and (product.ip_license_id is null or exists(
      select 1 from public.policy_governance_resources license
      where license.id=product.ip_license_id and license.resource_type='ip_license' and license.status='active'
        and license.payload->>'licensee_store_id'=product.store_id::text
        and (license.payload->>'starts_at')::timestamptz<=statement_timestamp()
        and (license.payload->>'expires_at')::timestamptz>statement_timestamp()
        and nullif(license.payload->>'brand_id','')::uuid is not distinct from product.brand_id
        and (jsonb_array_length(coalesce(license.payload->'channels','[]'::jsonb))=0 or coalesce(license.payload->'channels','[]'::jsonb)?'marketplace')
        and (jsonb_array_length(coalesce(license.payload->'category_ids','[]'::jsonb))=0 or product.category_id is not null and coalesce(license.payload->'category_ids','[]'::jsonb)?product.category_id::text)
    ))
    and (
      not exists(select 1 from public.product_variants v_any where v_any.product_id=product.id)
      or exists(select 1 from public.product_variants v_active where v_active.product_id=product.id and coalesce(v_active.manufacturing_spec->>'sale_paused','false')<>'true')
    )

    group by product.id order by at desc,product.id desc limit $2) q;
END $reader$;
REVOKE ALL ON FUNCTION ido_consumer_writes.link_bought(uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_consumer_writes.link_bought(uuid,integer) TO :"web_role";
CREATE OR REPLACE FUNCTION ido_consumer_writes.link_favorites(uuid,integer) RETURNS TABLE(id text,name text,cover_url text,base_price numeric,currency text,at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $reader$
#variable_conflict use_column
BEGIN
 IF $1 IS NULL OR $1 IS DISTINCT FROM nullif(current_setting('app.account_id',true),'')::uuid THEN RETURN; END IF;
 IF $2 IS NULL OR $2 NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION 'Invalid page arguments'; END IF;
 RETURN QUERY
SELECT q.id::text,q.name::text,q.cover_url::text,q.base_price::numeric,q.currency::text,q.at::timestamptz FROM (select product.id::text id,product.name,product.cover_url,product.base_price,product.currency,favorite.created_at at
    from public.product_favorites favorite join public.products product on product.id=favorite.product_id join public.stores store on store.id=product.store_id
    where favorite.user_id=$1::uuid and product.status='active' and product.brand_rights_current and product.ip_rights_current
    and store.status='active' and store.qualification_expires_at>statement_timestamp() 
    and exists(
      select 1 from public.product_categories category
      where category.id=product.category_id and category.status='active' and category.allows_products=true and category.name=product.category
    )
    and (product.brand_id is null or exists(
      select 1 from public.policy_governance_resources brand
      where brand.id=product.brand_id and brand.resource_type='brand' and brand.status='active'
        and (product.ip_license_id is not null or brand.payload->>'owner_store_id'=product.store_id::text)
    ))
    and (product.ip_license_id is null or exists(
      select 1 from public.policy_governance_resources license
      where license.id=product.ip_license_id and license.resource_type='ip_license' and license.status='active'
        and license.payload->>'licensee_store_id'=product.store_id::text
        and (license.payload->>'starts_at')::timestamptz<=statement_timestamp()
        and (license.payload->>'expires_at')::timestamptz>statement_timestamp()
        and nullif(license.payload->>'brand_id','')::uuid is not distinct from product.brand_id
        and (jsonb_array_length(coalesce(license.payload->'channels','[]'::jsonb))=0 or coalesce(license.payload->'channels','[]'::jsonb)?'marketplace')
        and (jsonb_array_length(coalesce(license.payload->'category_ids','[]'::jsonb))=0 or product.category_id is not null and coalesce(license.payload->'category_ids','[]'::jsonb)?product.category_id::text)
    ))
    and (
      not exists(select 1 from public.product_variants v_any where v_any.product_id=product.id)
      or exists(select 1 from public.product_variants v_active where v_active.product_id=product.id and coalesce(v_active.manufacturing_spec->>'sale_paused','false')<>'true')
    )
 order by favorite.created_at desc,product.id desc limit $2) q;
END $reader$;
REVOKE ALL ON FUNCTION ido_consumer_writes.link_favorites(uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_consumer_writes.link_favorites(uuid,integer) TO :"web_role";
-- purchase-access.sql
SET LOCAL lock_timeout='4s';
SELECT set_config('ido.audit_role',:'web_role',true),set_config('ido.audit_db',:'expected_db',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.audit_db') OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE web_role=current_setting('ido.audit_role'))
 OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_designer_web' AND nspowner=current_user::regrole)
 OR EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) acl
 WHERE n.nspname='public' AND acl.privilege_type='CREATE' AND NOT EXISTS(SELECT FROM pg_roles r WHERE r.oid=acl.grantee AND
 (r.rolsuper OR r.oid=n.nspowner OR r.oid=(SELECT datdba FROM pg_database WHERE datname=current_database()) OR r.rolname='pg_database_owner')))
 THEN RAISE EXCEPTION 'Unexpected design purchase target'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION ido_designer_web.purchase_source(confirmation uuid,generation uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE src regclass:='public.ai_private_results'::regclass; result jsonb; actor uuid:=ido_designer_web.actor();
BEGIN
 IF actor IS NULL THEN RETURN NULL; END IF;
 IF to_regnamespace('saved_work') IS NOT NULL THEN
   IF (SELECT count(*) FROM saved_work.schema_version)<>1 OR NOT EXISTS(SELECT FROM saved_work.schema_version WHERE version=1 AND checksum='56cae040c33925a6144e8472c990c21f1c67f799c40a5fa3737aaa487118fe57')
   THEN RAISE EXCEPTION 'SAVED_WORK_SCHEMA_REQUIRED'; END IF;
   src:='saved_work.private_results'::regclass;
 END IF;
 EXECUTE format($source$select to_jsonb(record) from (select d.session_id,d.session_version,d.snapshot,j.input job_input,
    a.request_fingerprint command_fingerprint,s.task_id,s.task_version,s.identity_sha256,s.identity_json,s.brief_json,
    c.request_fingerprint,s.asset_sha256,r.object_key,r.storage_identity,r.byte_length,r.content_type,original.expires_at
    from public.ai_design_confirmations c
    join public.ai_confirmed_design_sources s on s.generation_id=c.generation_id and s.user_id=c.user_id
    join public.ai_designer_generations d on d.id=s.generation_id and d.user_id=s.user_id and d.session_id=s.project_id
    join public.ai_generation_jobs j on j.id=d.id and j.user_id=d.user_id and j.project_id=d.session_id
    join public.ai_agent_app_tasks a on a.generation_id=j.id and a.user_id=j.user_id and a.project_id=d.session_id and a.agent='creative'
    join %s r on r.generation_id=j.id and r.user_id=j.user_id
    join public.ai_private_results original on original.generation_id=r.generation_id and original.user_id=r.user_id
    join public.profiles p on p.id=j.user_id
    where c.id=$1::uuid and c.user_id=$2::uuid and c.generation_id=$3::uuid
      and p.account_status='active' and j.status='completed' and r.state='active' and r.expires_at>clock_timestamp()
      and r.sha256=s.asset_sha256 and j.storage_path=r.object_key
      and j.image_url='/api/ai/private-results/'||j.id::text||'/content'
    for share of p,j,r,original,c,s,d,a) record$source$,src) INTO result USING confirmation,actor,generation;
 RETURN result;
END $f$;
CREATE OR REPLACE FUNCTION ido_designer_web.purchase_version(version_id uuid,confirmation uuid)
RETURNS SETOF public.designer_purchase_versions LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT v.* FROM public.designer_purchase_versions v WHERE v.user_id=ido_designer_web.actor() AND
 ((version_id IS NOT NULL AND confirmation IS NULL AND v.id=version_id) OR
  (confirmation IS NOT NULL AND version_id IS NULL AND v.confirmation_id=confirmation))
 AND ido_designer_web.private_asset(v.generation_id,'56cae040c33925a6144e8472c990c21f1c67f799c40a5fa3737aaa487118fe57') IS NOT NULL;
$f$;
CREATE OR REPLACE FUNCTION ido_designer_web.capture_purchase_version(version_id uuid,confirmation uuid,generation uuid,source_json text,source_sha256 text)
RETURNS SETOF public.designer_purchase_versions LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $f$
 WITH resolved AS MATERIALIZED (
   SELECT ido_designer_web.actor() AS actor,ido_designer_web.purchase_source(confirmation,generation) AS source
 ), expected AS (
   SELECT actor, jsonb_build_object(
     'confirmationId',confirmation,'generationId',generation,'userId',actor,
     'taskId',source->'task_id','taskVersion',source->'task_version','identitySha256',source->'identity_sha256',
     'sessionId',source->'session_id','sessionVersion',source->'session_version',
     'productId',source#>'{snapshot,template,productId}','storeId',source#>'{snapshot,template,storeId}',
     'templateId',source#>'{snapshot,template,id}','productType',source#>'{snapshot,template,productType}',
     'briefJson',source->'brief_json','identityJson',source->'identity_json',
     'asset',jsonb_build_object('generationId',generation,'userId',actor,'sha256',source->'asset_sha256',
       'byteLength',(source->>'byte_length')::bigint,'contentType',source->'content_type',
       'expiresAt',to_char((source->>'expires_at')::timestamptz AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
       'objectKey',source->'object_key','storageIdentity',source->'storage_identity')
   ) AS snapshot FROM resolved WHERE actor IS NOT NULL AND source IS NOT NULL
     AND source#>>'{snapshot,template,productId}' IS NOT NULL AND source#>>'{snapshot,template,storeId}' IS NOT NULL
 )
 INSERT INTO public.designer_purchase_versions(id,user_id,confirmation_id,generation_id,source_json,source_sha256)
 SELECT version_id,actor,confirmation,generation,source_json,source_sha256 FROM expected
 WHERE snapshot=source_json::jsonb AND source_sha256=encode(sha256(convert_to(source_json,'UTF8')),'hex')
 RETURNING *;
$f$;
CREATE OR REPLACE FUNCTION ido_designer_web.purchase_catalog(version_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE source jsonb; bound_product uuid; bound_store uuid; cat uuid; brand uuid; license uuid; result jsonb;
BEGIN
 SELECT v.source_json::jsonb INTO source FROM ido_designer_web.purchase_version(version_id,NULL) v;
 IF source IS NULL THEN RETURN NULL; END IF;
 bound_product:=(source->>'productId')::uuid; bound_store:=(source->>'storeId')::uuid;
 SELECT p.category_id,p.brand_id,p.ip_license_id INTO cat,brand,license FROM public.products p JOIN public.stores s ON s.id=p.store_id
 WHERE p.id=bound_product AND s.id=bound_store FOR UPDATE OF p FOR SHARE OF s;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM c.id FROM public.product_categories c WHERE c.id=cat FOR SHARE;
 PERFORM g.id FROM public.policy_governance_resources g WHERE g.id=ANY(ARRAY[brand,license]) ORDER BY g.id FOR SHARE;
 PERFORM v.id FROM public.product_variants v WHERE v.product_id=bound_product ORDER BY v.id FOR SHARE;
 SELECT jsonb_build_object('name',product.name,'description',product.description,'storeName',store.name,
 'base_price',product.base_price::text,'shipping_fee',product.shipping_fee::text,'currency',product.currency,'price_version',product.price_version,
 'customization_schema',jsonb_build_object('commerce_rules',product.customization_schema->'commerce_rules'),
 'delivery_min_days',product.delivery_min_days,'delivery_max_days',product.delivery_max_days,'shipping_method',product.shipping_method,
 'selectedVariantId',(SELECT nullif(d.snapshot#>>'{referenceCatalog,variantId}','') FROM public.ai_designer_generations d WHERE d.id=(source->>'generationId')::uuid AND d.user_id=ido_designer_web.actor()),
 'variants',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',v.id,'stock',v.stock,'name',v.name,'price',v.price::text,'price_version',v.price_version,'sale_paused',(coalesce(v.manufacturing_spec->>'sale_paused','false')='true')) ORDER BY v.id)
 FROM public.product_variants v WHERE v.product_id=product.id),'[]'::jsonb))
 INTO result FROM public.products product JOIN public.stores store ON store.id=product.store_id
 WHERE product.id=bound_product AND store.id=bound_store AND product.status='active' AND product.customizable
 AND product.brand_rights_current AND product.ip_rights_current AND store.status='active' AND store.qualification_expires_at>clock_timestamp()
 
    and exists(
      select 1 from public.product_categories category
      where category.id=product.category_id and category.status='active' and category.allows_products=true and category.name=product.category
    )
    and (product.brand_id is null or exists(
      select 1 from public.policy_governance_resources brand
      where brand.id=product.brand_id and brand.resource_type='brand' and brand.status='active'
        and (product.ip_license_id is not null or brand.payload->>'owner_store_id'=product.store_id::text)
    ))
    and (product.ip_license_id is null or exists(
      select 1 from public.policy_governance_resources license
      where license.id=product.ip_license_id and license.resource_type='ip_license' and license.status='active'
        and license.payload->>'licensee_store_id'=product.store_id::text
        and (license.payload->>'starts_at')::timestamptz<=statement_timestamp()
        and (license.payload->>'expires_at')::timestamptz>statement_timestamp()
        and nullif(license.payload->>'brand_id','')::uuid is not distinct from product.brand_id
        and (jsonb_array_length(coalesce(license.payload->'channels','[]'::jsonb))=0 or coalesce(license.payload->'channels','[]'::jsonb)?'marketplace')
        and (jsonb_array_length(coalesce(license.payload->'category_ids','[]'::jsonb))=0 or product.category_id is not null and coalesce(license.payload->'category_ids','[]'::jsonb)?product.category_id::text)
    ))
    and (
      not exists(select 1 from public.product_variants v_any where v_any.product_id=product.id)
      or exists(select 1 from public.product_variants v_active where v_active.product_id=product.id and coalesce(v_active.manufacturing_spec->>'sale_paused','false')<>'true')
    )
;
 RETURN result;
END $f$;
REVOKE ALL ON FUNCTION ido_designer_web.purchase_source(uuid,uuid),ido_designer_web.purchase_version(uuid,uuid),ido_designer_web.capture_purchase_version(uuid,uuid,uuid,text,text),ido_designer_web.purchase_catalog(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_designer_web.purchase_source(uuid,uuid),ido_designer_web.purchase_version(uuid,uuid),ido_designer_web.capture_purchase_version(uuid,uuid,uuid,text,text),ido_designer_web.purchase_catalog(uuid) TO :"web_role";
-- community-writes.sql
SET LOCAL lock_timeout='4s';
SELECT set_config('ido.audit_role',:'web_role',true),set_config('ido.audit_db',:'expected_db',true) \gset
DO $check$ BEGIN IF current_database()<>current_setting('ido.audit_db') OR NOT EXISTS(SELECT 1 FROM ido_agent_runtime.binding WHERE web_role=current_setting('ido.audit_role')) OR NOT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='ido_consumer_writes' AND nspowner=current_user::regrole) THEN RAISE EXCEPTION 'Unexpected storefront database or login'; END IF; END $check$;

CREATE OR REPLACE FUNCTION ido_consumer_writes.comment_change(mode text,target uuid,parent uuid,body_text text,request_key uuid,fingerprint text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $comment$
DECLARE actor uuid:=ido_designer_web.actor(); receipt_key text; prior record; work uuid; response jsonb; changed_row public.content_comments%ROWTYPE;
 author uuid; work_author uuid; decision text; action_name text; norm text;
BEGIN
 IF actor IS NULL OR mode IS NULL OR mode NOT IN ('add','delete') OR target IS NULL OR request_key IS NULL OR fingerprint IS NULL OR fingerprint!~'^[a-f0-9]{64}$'
 THEN RAISE EXCEPTION 'Invalid comment request' USING ERRCODE='22023'; END IF;
 receipt_key:='content-interaction:'||actor||':'||request_key;
 PERFORM pg_advisory_xact_lock(hashtextextended('member-comments:'||actor,0));
 PERFORM pg_advisory_xact_lock(hashtextextended(receipt_key,0));
 SELECT e.request_fingerprint,e.response_payload INTO prior FROM public.content_interaction_events e WHERE e.user_id=actor AND e.source_event_key=receipt_key;
 IF FOUND THEN
   IF prior.request_fingerprint IS DISTINCT FROM fingerprint THEN RETURN jsonb_build_object('error','conflict'); END IF;
   RETURN jsonb_build_object('item',prior.response_payload,'replayed',true);
 END IF;
 IF mode='add' THEN
   IF body_text IS NULL OR length(trim(body_text)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Invalid comment' USING ERRCODE='22023'; END IF;
   norm:=lower(normalize(body_text,NFKC));
   IF EXISTS(SELECT FROM unnest(ARRAY['儿童色情','恐怖主义宣传','交易毒品']::text[]) term WHERE strpos(norm,term)>0) THEN RETURN jsonb_build_object('error','blocked'); END IF;
   decision:=CASE WHEN EXISTS(SELECT FROM unnest(ARRAY['仇恨','暴力','裸露','自残','诈骗']::text[]) term WHERE strpos(norm,term)>0) THEN 'review' ELSE 'allow' END;
   SELECT p.user_id INTO work_author FROM public.creation_projects p WHERE p.id=target AND p.publication_status='published' AND p.moderation_status='active' AND p.visibility='public'
     AND NOT EXISTS(SELECT FROM public.content_hidden_creations h WHERE h.user_id=actor AND h.creation_id=p.id)
     AND NOT EXISTS(SELECT FROM public.content_blocked_authors b WHERE b.user_id=actor AND b.author_id=p.user_id) FOR UPDATE;
   IF NOT FOUND THEN RETURN jsonb_build_object('error','work'); END IF;
   IF (SELECT count(*) FROM public.content_interaction_events e WHERE e.user_id=actor AND e.action='comment' AND e.created_at>now()-interval '1 minute')>=12 THEN RETURN jsonb_build_object('error','rate'); END IF;
   IF parent IS NOT NULL THEN
     SELECT p.user_id INTO author FROM public.content_comments p WHERE p.id=parent AND p.creation_id=target AND p.status='published' AND p.moderation_status='active'
       AND NOT EXISTS(SELECT FROM public.content_blocked_authors b WHERE b.user_id=actor AND b.author_id=p.user_id) FOR SHARE;
     IF NOT FOUND THEN RETURN jsonb_build_object('error','parent'); END IF;
   END IF;
   INSERT INTO public.content_comments(creation_id,user_id,parent_id,body,moderation_status,policy_decision,source_event_key)
     VALUES(target,actor,parent,body_text,CASE WHEN decision='review' THEN 'reviewing' ELSE 'active' END,decision,receipt_key) RETURNING * INTO changed_row;
   IF decision='allow' THEN
      UPDATE public.creation_projects SET comment_count=comment_count+1 WHERE id=target;
      insert into public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
    select c.source_event_key||':notification','notification.content','content',c.id,
      coalesce(parent_comment.user_id,w.user_id),jsonb_build_object(
        'type',case when c.parent_id is null then 'content_comment' else 'content_reply' end,
        'title',case when c.parent_id is null then '你的作品收到评论' else '你的评论收到回复' end,
        'body',left(c.body,120),'preference','interaction_enabled',
        'data',jsonb_build_object('actor_id',c.user_id,'creation_id',c.creation_id,'comment_id',c.id))
    from public.content_comments c join public.creation_projects w on w.id=c.creation_id
    left join public.content_comments parent_comment on parent_comment.id=c.parent_id and parent_comment.creation_id=c.creation_id
    where c.id=changed_row.id and c.status='published' and c.moderation_status='active'
      and w.publication_status='published' and w.moderation_status='active' and w.visibility='public'
      and (c.parent_id is null or (parent_comment.status='published' and parent_comment.moderation_status='active'))
      and coalesce(parent_comment.user_id,w.user_id)<>c.user_id
    on conflict(event_key) do nothing;
   END IF;
   work:=target; action_name:='comment';
   response:=jsonb_build_object('id',changed_row.id,'creation_id',changed_row.creation_id,'parent_id',changed_row.parent_id,
     'author',jsonb_build_object('id',actor,'name','IDO 用户','avatar_url',NULL),'body',changed_row.body,'moderation_status',changed_row.moderation_status,
     'presentation_state',changed_row.moderation_status,'viewer_can_delete',true,'created_at',to_char(changed_row.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
 ELSE
   SELECT x.* INTO changed_row FROM public.content_comments x WHERE x.id=target AND x.user_id=actor;
   IF NOT FOUND THEN RETURN jsonb_build_object('error','missing'); END IF;
   work:=changed_row.creation_id;
   PERFORM FROM public.creation_projects p WHERE p.id=work FOR UPDATE;
   SELECT x.* INTO changed_row FROM public.content_comments x WHERE x.id=target AND x.user_id=actor FOR UPDATE;
   IF NOT FOUND THEN RETURN jsonb_build_object('error','missing'); END IF;
   IF changed_row.status<>'published' THEN RETURN jsonb_build_object('error','state'); END IF;
   UPDATE public.content_comments SET status='deleted',body='[已删除]',deleted_at=now(),updated_at=now() WHERE id=target AND user_id=actor;
   IF changed_row.moderation_status='active' THEN UPDATE public.creation_projects SET comment_count=greatest(0,comment_count-1) WHERE id=work; END IF;
   action_name:='comment_delete';response:=jsonb_build_object('id',target,'creation_id',work,'status','deleted');
 END IF;
 INSERT INTO public.content_interaction_events(user_id,creation_id,action,request_fingerprint,source_event_key,response_payload)
   VALUES(actor,work,action_name,fingerprint,receipt_key,response);
 RETURN jsonb_build_object('item',response,'replayed',false);
END $comment$;

CREATE OR REPLACE FUNCTION ido_consumer_writes.report_content(target_kind text,target uuid,category_name text,details_text text,request_key uuid,fingerprint text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $report$
DECLARE actor uuid:=ido_designer_web.actor(); author uuid; receipt_key text; receipt public.content_reports%ROWTYPE;
BEGIN
 IF actor IS NULL OR target_kind IS NULL OR target_kind NOT IN ('creation','comment') OR target IS NULL OR request_key IS NULL
 OR category_name IS NULL OR category_name NOT IN ('illegal','abuse','infringement','spam','privacy','misleading','harassment','hate','violence','nudity','fraud','other')
 OR details_text IS NULL OR length(details_text)>1000 OR (category_name='other' AND length(trim(details_text))<4) OR fingerprint IS NULL OR fingerprint!~'^[a-f0-9]{64}$'
 THEN RAISE EXCEPTION 'Invalid report request' USING ERRCODE='22023'; END IF;
 receipt_key:='content-report:'||actor||':'||request_key;
 PERFORM pg_advisory_xact_lock(hashtextextended('member-reports:'||actor,0));PERFORM pg_advisory_xact_lock(hashtextextended(receipt_key,0));
 SELECT r.* INTO receipt FROM public.content_reports r WHERE r.reporter_id=actor AND r.source_event_key=receipt_key;
 IF FOUND THEN
   IF receipt.request_fingerprint IS DISTINCT FROM fingerprint THEN RETURN jsonb_build_object('error','report_conflict'); END IF;
 ELSE
   author:=public.read_public_interaction_author_id(target_kind,target);
   IF author IS NULL THEN RETURN jsonb_build_object('error','not_reportable'); END IF;
   IF author=actor THEN RETURN jsonb_build_object('error','self'); END IF;
   IF (SELECT count(*) FROM public.content_reports r WHERE r.reporter_id=actor AND r.created_at>now()-interval '1 hour')>=20 THEN RETURN jsonb_build_object('error','report_rate'); END IF;
   BEGIN
     INSERT INTO public.content_reports(reporter_id,resource_type,resource_id,category,details,request_fingerprint,source_event_key)
       VALUES(actor,target_kind,target,category_name,details_text,fingerprint,receipt_key) RETURNING * INTO receipt;
   EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('error','pending'); END;
   INSERT INTO public.content_moderation_events(resource_type,resource_id,actor_id,actor_role,action,from_status,to_status,reason,report_id,source_event_key)
    VALUES(target_kind,target,actor,'consumer','report_submit','active','active',category_name,receipt.id,receipt_key||':event');
 END IF;
 RETURN jsonb_build_object('item',jsonb_build_object('id',receipt.id,'resource_type',receipt.resource_type,'resource_id',receipt.resource_id,'category',receipt.category,
 'status',receipt.status,'created_at',to_char(receipt.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
END $report$;
REVOKE ALL ON FUNCTION ido_consumer_writes.comment_change(text,uuid,uuid,text,uuid,text),ido_consumer_writes.report_content(text,uuid,text,text,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_consumer_writes.comment_change(text,uuid,uuid,text,uuid,text),ido_consumer_writes.report_content(text,uuid,text,text,uuid,text) TO :"web_role";
-- notification-preferences.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.prefs.db',:'expected_db',true),set_config('ido.prefs.login',:'web_role',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.prefs.db') OR NOT EXISTS(
  SELECT FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_setting('ido.prefs.login')
  WHERE n.nspname='ido_consumer_receipts' AND n.nspowner=current_user::regrole
   AND obj_description(n.oid,'pg_namespace')='ido-consumer-receipts-v1:'||r.oid
   AND r.rolcanlogin AND NOT(r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb))
 THEN RAISE EXCEPTION 'Unexpected notification preferences target'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION ido_consumer_receipts.set_preferences(expected bigint,following boolean,interactions boolean,preview boolean,idem uuid,fp text)
RETURNS TABLE(item jsonb,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $function$
DECLARE buyer uuid:=ido_consumer_receipts.actor(); prior public.commerce_action_idempotency%ROWTYPE; n public.notification_preferences%ROWTYPE;
BEGIN
 IF buyer IS NULL THEN RAISE EXCEPTION USING ERRCODE='P4320',MESSAGE='consumer required'; END IF;
 IF expected IS NULL OR expected<1 OR following IS NULL OR interactions IS NULL OR preview IS NULL OR idem IS NULL OR fp IS NULL OR fp!~'^[a-f0-9]{64}$'
 THEN RAISE EXCEPTION USING ERRCODE='P4321',MESSAGE='invalid preferences'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('notification-preferences:'||buyer,0));
 SELECT a.* INTO prior FROM public.commerce_action_idempotency a
 WHERE a.actor_id=buyer AND a.scope='notification_preferences_update' AND a.idempotency_key=idem;
 IF FOUND THEN
  IF prior.request_fingerprint<>fp OR prior.target_id<>buyer THEN RAISE EXCEPTION USING ERRCODE='P4322',MESSAGE='notification receipt conflict'; END IF;
  RETURN QUERY SELECT prior.response_payload,true; RETURN;
 END IF;
 SELECT p.* INTO n FROM public.notification_preferences p WHERE p.user_id=buyer FOR UPDATE;
 IF coalesce(n.version,1)<>expected THEN RAISE EXCEPTION USING ERRCODE='P4328',MESSAGE='preferences version changed'; END IF;
 INSERT INTO public.notification_preferences AS target(user_id,follow_enabled,interaction_enabled,include_message_preview,version,updated_at)
 VALUES(buyer,following,interactions,preview,2,date_trunc('milliseconds',clock_timestamp()))
 ON CONFLICT(user_id) DO UPDATE SET follow_enabled=excluded.follow_enabled,interaction_enabled=excluded.interaction_enabled,
 include_message_preview=excluded.include_message_preview,version=target.version+1,updated_at=excluded.updated_at
 WHERE target.version=expected RETURNING * INTO n;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P4328',MESSAGE='preferences version changed'; END IF;
 item:=jsonb_build_object('follow_enabled',n.follow_enabled,'interaction_enabled',n.interaction_enabled,'include_message_preview',n.include_message_preview,
 'version',n.version,'updated_at',to_char(n.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
 INSERT INTO public.commerce_action_idempotency(actor_id,scope,target_id,idempotency_key,request_fingerprint,response_payload)
 VALUES(buyer,'notification_preferences_update',buyer,idem,fp,item);
 replayed:=false; RETURN NEXT;
END $function$;
REVOKE ALL ON FUNCTION ido_consumer_receipts.set_preferences(bigint,boolean,boolean,boolean,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_consumer_receipts.set_preferences(bigint,boolean,boolean,boolean,uuid,text) TO :"web_role";
-- publication.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.audit_role',:'web_role',true),set_config('ido.audit_db',:'expected_db',true) \gset
DO $guard$ BEGIN
 IF EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) acl
   WHERE n.nspname='public' AND acl.privilege_type='CREATE' AND NOT EXISTS(SELECT FROM pg_roles r WHERE r.oid=acl.grantee AND
   (r.rolsuper OR r.oid=n.nspowner OR r.oid=(SELECT datdba FROM pg_database WHERE datname=current_database()) OR r.rolname='pg_database_owner')))
 OR current_database()<>current_setting('ido.audit_db') OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE web_role=current_setting('ido.audit_role'))
 OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_consumer_writes' AND nspowner=current_user::regrole)
 THEN RAISE EXCEPTION 'Unexpected publication database or role'; END IF;
END $guard$;
CREATE OR REPLACE VIEW ido_consumer_writes.own_publication_events WITH (security_barrier=true) AS
 SELECT e.* FROM public.content_publication_events e
 JOIN public.creation_projects c ON c.id=e.creation_id AND c.user_id=e.actor_id
 WHERE e.actor_role='consumer' AND e.actor_id=ido_designer_web.actor();
REVOKE ALL ON ido_consumer_writes.own_publication_events FROM PUBLIC;
GRANT SELECT ON ido_consumer_writes.own_publication_events TO :"web_role";
-- Keep moderation settings private. Only the decision for this submitted title and body leaves this function.
CREATE OR REPLACE FUNCTION ido_consumer_writes.publish_work(target uuid, eventkey text, fingerprint text, input jsonb)
RETURNS TABLE(outcome text, event_id uuid, creation jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $sql$
<<submission>>
DECLARE actor uuid:=ido_designer_web.actor(); original public.creation_projects%ROWTYPE; changed public.creation_projects%ROWTYPE;
 decision text:='allow'; resulting text; action text:=input->>'action'; version integer:=(input->>'expectedVersion')::integer;
 title text:=input->>'title'; body text:=input->>'body'; kind text:=input->>'contentKind'; cover text:=input->>'coverAssetRef'; video text:=input->>'videoAssetRef';
 rule record; term text; content text; entry text; configured boolean; related uuid[]; selected uuid[]; key_id uuid; mark timestamptz:=clock_timestamp();
BEGIN
 IF actor IS NULL OR target IS NULL OR action IS NULL OR action NOT IN ('publish','withdraw') OR version IS NULL OR version<0
 OR fingerprint IS NULL OR fingerprint!~'^[a-f0-9]{64}$' OR eventkey IS NULL THEN RAISE invalid_parameter_value;END IF;
 key_id:=split_part(eventkey,':',3)::uuid;
 IF eventkey<>(CASE WHEN action='publish' THEN 'content-publication:' ELSE 'content-publication-delete:' END)||actor||':'||key_id THEN RAISE invalid_parameter_value;END IF;
 SELECT c.* INTO original FROM public.creation_projects c JOIN public.profiles p ON p.id=c.user_id AND p.account_status='active'
 WHERE c.id=target AND c.user_id=actor FOR UPDATE OF c;
 IF NOT FOUND THEN outcome:='missing';RETURN NEXT;RETURN;END IF;
 IF original.publication_version<>version THEN outcome:='version';RETURN NEXT;RETURN;END IF;
 IF action='withdraw' THEN
   resulting:='deleted';decision:=NULL;
   UPDATE public.creation_projects SET publication_status='deleted',visibility='private',publication_version=version+1,
    published_at=NULL,deleted_at=mark,updated_at=mark WHERE id=target RETURNING * INTO changed;
 ELSE
   IF title IS NULL OR char_length(btrim(title))>120 OR char_length(btrim(body)) NOT BETWEEN 1 AND 2000 OR body IS NULL
    OR kind IS NULL OR kind NOT IN ('product','scene','video') OR jsonb_typeof(input->'relatedProductIds') IS DISTINCT FROM 'array'
    OR char_length(cover)>2048 OR char_length(video)>2048 THEN RAISE invalid_parameter_value;END IF;
   IF kind='video' AND video IS NULL THEN outcome:='video';RETURN NEXT;RETURN;END IF;
   SELECT ARRAY(SELECT DISTINCT value::uuid FROM jsonb_array_elements_text(input->'relatedProductIds')) INTO related;
   IF cardinality(related)>6 THEN outcome:='limit';RETURN NEXT;RETURN;END IF;
   IF (SELECT count(*) FROM ido_consumer_writes.linkable_product_ids p WHERE p.id=ANY(related))<>cardinality(related)
   THEN outcome:='products';RETURN NEXT;RETURN;END IF;
   -- Preserve the first occurrence order used by the mobile detail page.
   SELECT ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(input->'relatedProductIds') WITH ORDINALITY r(value,ord)
    GROUP BY value ORDER BY min(ord)) INTO related;
   FOR entry IN SELECT DISTINCT ref FROM unnest(ARRAY[cover,video]) ref WHERE ref IS NOT NULL LOOP
    PERFORM a.id FROM public.creation_assets a WHERE a.project_id=target AND a.url=entry ORDER BY a.id FOR SHARE;
    IF NOT FOUND THEN outcome:='asset';RETURN NEXT;RETURN;END IF;
   END LOOP;
   IF video IS NOT NULL AND NOT EXISTS(SELECT FROM public.creation_assets a WHERE a.project_id=target AND a.url=video AND a.asset_type='video')
   THEN outcome:='type';RETURN NEXT;RETURN;END IF;
   IF jsonb_typeof(original.payload->'materialIds')='array' AND jsonb_array_length(original.payload->'materialIds')>0 THEN
    SELECT ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(original.payload->'materialIds')) INTO selected;
    IF cardinality(selected)>2 OR cardinality(selected)<>(SELECT count(DISTINCT id) FROM unnest(selected) id) THEN outcome:='material';RETURN NEXT;RETURN;END IF;
    IF EXISTS(SELECT FROM unnest(selected) chosen(material_id) WHERE NOT EXISTS(SELECT FROM public.creative_materials m WHERE m.id=chosen.material_id AND m.state='ready' AND
     (m.owner_id=actor OR EXISTS(SELECT FROM public.platform_ip_materials ip WHERE ip.material_id=m.id AND ip.enabled AND ip.rights_expires_at>mark))))
    THEN outcome:='material';RETURN NEXT;RETURN;END IF;
    decision:='review';
   END IF;
   content:=lower(normalize(title||chr(10)||body,NFKC));
   IF EXISTS(SELECT FROM unnest(ARRAY['儿童色情','恐怖主义宣传','交易毒品']) word WHERE strpos(content,word)>0)
   THEN outcome:='blocked';RETURN NEXT;RETURN;END IF;
   IF input->>'decision'='review' OR EXISTS(SELECT FROM unnest(ARRAY['仇恨','暴力','裸露','自残','诈骗']) word WHERE strpos(content,word)>0)
   THEN decision:='review';END IF;
   SELECT require_publication_review INTO configured FROM public.platform_content_settings WHERE singleton=true FOR SHARE;
   IF NOT FOUND THEN outcome:='settings';RETURN NEXT;RETURN;END IF;
   IF configured THEN decision:='review';END IF;
   FOR rule IN SELECT payload FROM public.policy_governance_resources WHERE resource_type='sensitive_term' AND status='active' AND payload->'scopes' ? 'content' LOOP
    term:=btrim(lower(normalize(rule.payload->>'term',NFKC)));
    IF term<>'' AND (CASE WHEN rule.payload->>'match_mode'='exact' THEN term IN (lower(normalize(title,NFKC)),lower(normalize(body,NFKC)))
     ELSE strpos(lower(normalize(title,NFKC)),term)>0 OR strpos(lower(normalize(body,NFKC)),term)>0 END) THEN
     IF rule.payload->>'decision'='block' THEN outcome:='blocked';RETURN NEXT;RETURN;
     ELSIF rule.payload->>'decision'='review' THEN decision:='review';END IF;
    END IF;
   END LOOP;
   IF cardinality(related)>0 THEN
    IF to_regprocedure('ido_trust.can_link_product(uuid,uuid)') IS NULL
       OR to_regclass('public.store_product_link_policies') IS NULL
       OR to_regclass('public.product_link_policy_overrides') IS NULL
       OR to_regclass('public.store_product_link_authorizations') IS NULL THEN
     outcome:='link_governance_unavailable';RETURN NEXT;RETURN;
    END IF;
    IF EXISTS (
     SELECT 1 FROM (SELECT DISTINCT pid FROM unnest(related) AS r(pid)) d
     WHERE coalesce(ido_trust.can_link_product(actor, d.pid), false) IS NOT TRUE
    ) THEN outcome:='link_unauthorized';RETURN NEXT;RETURN;END IF;
   END IF;
   resulting:=CASE WHEN decision='review' THEN 'pending_review' ELSE 'published' END;
   UPDATE public.creation_projects c SET content_kind=kind,public_title=submission.title,public_body=submission.body,cover_asset_ref=cover,video_asset_ref=video,
    related_product_ids=related,publication_version=version+1,publication_status=resulting,publication_policy_decision=decision,visibility='public',
    published_at=CASE WHEN resulting='published' THEN mark END,status=CASE WHEN resulting='published' THEN 'published' ELSE 'completed' END,
    updated_at=mark WHERE c.id=target RETURNING c.* INTO changed;
 END IF;
 INSERT INTO public.content_publication_events(creation_id,actor_id,actor_role,action,from_status,to_status,from_version,to_version,reason,policy_decision,source_event_key,request_fingerprint)
 VALUES(target,actor,'consumer',CASE WHEN action='withdraw' THEN 'delete' ELSE 'publish' END,original.publication_status,resulting,version,version+1,
   CASE WHEN action='withdraw' THEN input->>'reason' ELSE '' END,decision,eventkey,fingerprint) RETURNING id INTO event_id;
 outcome:='ok';creation:=to_jsonb(changed);RETURN NEXT;
END $sql$;
REVOKE ALL ON FUNCTION ido_consumer_writes.publish_work(uuid,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_consumer_writes.publish_work(uuid,text,text,jsonb) TO :"web_role";
CREATE OR REPLACE FUNCTION ido_consumer_writes.appeal_publication(target uuid, expected bigint, note text, idem uuid, fp text)
RETURNS TABLE(outcome text,item jsonb) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $appeal$
DECLARE actor uuid:=ido_designer_web.actor(); event_key text; appeal public.content_publication_appeals%ROWTYPE;
BEGIN
 IF actor IS NULL OR NOT EXISTS(SELECT FROM public.profiles WHERE id=actor AND account_domain='consumer' AND account_status='active') THEN
  RETURN QUERY SELECT 'state',NULL::jsonb; RETURN;
 END IF;
 IF target IS NULL OR expected IS NULL OR expected<1 OR idem IS NULL OR fp IS NULL OR fp !~ '^[a-f0-9]{64}$'
 OR note IS NULL OR length(btrim(note)) NOT BETWEEN 1 AND 500 THEN RAISE invalid_parameter_value; END IF;
 event_key:='content-publication-appeal:'||actor||':'||idem;
 PERFORM pg_advisory_xact_lock(hashtextextended(event_key,0));
 SELECT * INTO appeal FROM public.content_publication_appeals a WHERE a.source_event_key=event_key AND a.submitted_by=actor;
 IF FOUND THEN
  IF appeal.request_fingerprint<>fp OR appeal.creation_id<>target OR appeal.publication_version<>expected OR appeal.reason<>note THEN
   RETURN QUERY SELECT 'key',NULL::jsonb;
  ELSE RETURN QUERY SELECT 'ok',to_jsonb(appeal); END IF; RETURN;
 END IF;
 PERFORM c.id FROM public.creation_projects c WHERE c.id=target AND c.user_id=actor AND c.publication_status='rejected' AND c.publication_version=expected FOR UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'state',NULL::jsonb; RETURN; END IF;
 INSERT INTO public.content_publication_appeals(creation_id,publication_version,submitted_by,reason,request_fingerprint,source_event_key)
 VALUES(target,expected,actor,note,fp,event_key) ON CONFLICT(creation_id,publication_version) DO NOTHING RETURNING * INTO appeal;
 IF NOT FOUND THEN RETURN QUERY SELECT 'state',NULL::jsonb; RETURN; END IF;
 RETURN QUERY SELECT 'ok',to_jsonb(appeal);
END $appeal$;
REVOKE ALL ON FUNCTION ido_consumer_writes.appeal_publication(uuid,bigint,text,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_consumer_writes.appeal_publication(uuid,bigint,text,uuid,text) TO :"web_role";
-- account-settings.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.web',:'web_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.setup.db') OR NOT EXISTS(SELECT FROM account_deletion_runtime.binding
 WHERE web::text=current_setting('ido.setup.web')) OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_consumer_writes' AND nspowner=current_user::regrole)
 THEN RAISE EXCEPTION 'Invalid consumer settings binding';END IF;
END $guard$;

CREATE OR REPLACE FUNCTION ido_consumer_writes.edit_account(action_name text, payload jsonb, fingerprint text)
RETURNS TABLE(outcome text,item jsonb,replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $function$
DECLARE
 actor uuid:=nullif(current_setting('app.account_id',true),'')::uuid;
 key uuid:=(payload->>'idempotency_key')::uuid;
 revision bigint:=(payload->>'expected_version')::bigint;
 prior public.account_action_idempotency%ROWTYPE;
 profile public.profiles%ROWTYPE;
 prefs public.account_preferences%ROWTYPE;
 stamp timestamptz; new_version bigint; field text;
BEGIN
 IF actor IS NULL OR key IS NULL OR revision IS NULL OR revision<1 OR revision>=9007199254740991
 OR fingerprint IS NULL OR fingerprint!~'^[a-f0-9]{64}$' OR action_name IS NULL OR action_name NOT IN ('profile.update','preferences.update')
 THEN RAISE invalid_parameter_value; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor||':'||action_name||':'||key,0));
 SELECT p.* INTO profile FROM public.profiles p WHERE p.id=actor AND p.account_domain='consumer' FOR UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb,false;RETURN; END IF;
 IF profile.account_status NOT IN ('active','deletion_scheduled') THEN RETURN QUERY SELECT 'disabled',NULL::jsonb,false;RETURN; END IF;
 SELECT r.* INTO prior FROM public.account_action_idempotency r WHERE r.user_id=actor AND r.action=action_name AND r.idempotency_key=key;
 IF FOUND THEN
  IF fingerprint<>prior.request_fingerprint THEN RETURN QUERY SELECT 'conflict',NULL::jsonb,false;
  ELSE RETURN QUERY SELECT 'ok',prior.response_payload,true; END IF;
  RETURN;
 END IF;
 IF action_name='profile.update' THEN
   IF jsonb_typeof(payload->'display_name') IS DISTINCT FROM 'string' OR char_length(btrim(payload->>'display_name')) NOT BETWEEN 1 AND 40
    OR char_length(payload->>'bio')>160 OR char_length(payload->>'avatar_url')>2047
    OR ((payload->>'avatar_url') IS NOT NULL AND (payload->>'avatar_url')!~*'^https://[^[:space:]]+$')
   THEN RAISE invalid_parameter_value; END IF;
   UPDATE public.profiles p SET display_name=payload->>'display_name',bio=payload->>'bio',avatar_url=payload->>'avatar_url',
    profile_version=p.profile_version+1,updated_at=now() WHERE p.id=actor AND p.profile_version=revision RETURNING p.* INTO profile;
   IF NOT FOUND THEN RETURN QUERY SELECT 'stale',NULL::jsonb,false;RETURN; END IF;
   new_version:=profile.profile_version;stamp:=profile.updated_at;
   item:=jsonb_build_object('display_name',profile.display_name,'bio',profile.bio,'avatar_url',profile.avatar_url,'account_status',profile.account_status);
 ELSE
   FOREACH field IN ARRAY ARRAY['auto_save_creations','publish_public_by_default','personalized_recommendations','analytics_consent','discoverable_profile'] LOOP
    IF jsonb_typeof(payload->field) IS DISTINCT FROM 'boolean' THEN RAISE invalid_parameter_value; END IF;
   END LOOP;
   UPDATE public.account_preferences p SET auto_save_creations=(payload->>'auto_save_creations')::boolean,
    publish_public_by_default=(payload->>'publish_public_by_default')::boolean,personalized_recommendations=(payload->>'personalized_recommendations')::boolean,
    analytics_consent=(payload->>'analytics_consent')::boolean,discoverable_profile=(payload->>'discoverable_profile')::boolean,
    version=p.version+1,updated_at=now() WHERE p.user_id=actor AND p.version=revision RETURNING p.* INTO prefs;
   IF NOT FOUND THEN RETURN QUERY SELECT 'stale',NULL::jsonb,false;RETURN; END IF;
   new_version:=prefs.version;stamp:=prefs.updated_at;
   item:=jsonb_build_object('auto_save_creations',prefs.auto_save_creations,'publish_public_by_default',prefs.publish_public_by_default,
    'personalized_recommendations',prefs.personalized_recommendations,'analytics_consent',prefs.analytics_consent,'discoverable_profile',prefs.discoverable_profile);
 END IF;
 item:=item||jsonb_build_object('version',new_version,'updated_at',to_char(stamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
 INSERT INTO public.account_security_events(user_id,subject_hash,event_type,summary) VALUES
 (actor,encode(sha256(convert_to(actor::text,'UTF8')),'hex'),action_name||'d',jsonb_build_object('version',new_version));
 INSERT INTO public.account_action_idempotency(user_id,action,idempotency_key,request_fingerprint,response_payload)
 VALUES(actor,action_name,key,fingerprint,item);
 outcome:='ok';replayed:=false;RETURN NEXT;
END $function$;
REVOKE ALL ON FUNCTION ido_consumer_writes.edit_account(text,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_consumer_writes.edit_account(text,jsonb,text) TO :"web_role";
-- message-read-receipts.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.web',:'web_role',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.setup.db') OR NOT EXISTS (
  SELECT FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_setting('ido.setup.web')
  WHERE n.nspname='ido_consumer_messages' AND n.nspowner=current_user::regrole AND obj_description(n.oid,'pg_namespace')='ido-consumer-members-v1'
  AND r.rolcanlogin AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
  AND has_function_privilege(r.oid,'ido_consumer_messages.start_session()','EXECUTE'))
 THEN RAISE EXCEPTION 'Unexpected message center target'; END IF;
END $guard$;

CREATE OR REPLACE FUNCTION ido_consumer_messages.mark_read(command text, notice_id uuid, key_id uuid, request_fingerprint text)
RETURNS TABLE(item jsonb, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $function$
DECLARE self uuid:=ido_consumer_messages.actor(); prior message_center.receipts%ROWTYPE; result jsonb;
BEGIN
 PERFORM p.id FROM public.profiles p WHERE p.id=self AND p.account_status='active' AND p.account_domain='consumer' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'MESSAGE_ACCOUNT_UNAVAILABLE'; END IF;
 IF command IS NULL OR command NOT IN ('notice-read','read-all') OR (command='notice-read')<>(notice_id IS NOT NULL)
  OR key_id IS NULL OR request_fingerprint IS NULL OR request_fingerprint !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'MESSAGE_INVALID_INPUT'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('message-command:'||self::text||':'||key_id::text,0));
 SELECT * INTO prior FROM message_center.receipts r WHERE r.user_id=self AND r.key=key_id;
 IF FOUND THEN
  IF prior.operation<>command OR prior.fingerprint<>request_fingerprint OR
    (command='notice-read' AND prior.result->>'id' IS DISTINCT FROM notice_id::text) THEN RAISE EXCEPTION 'MESSAGE_IDEMPOTENCY_CONFLICT'; END IF;
  RETURN QUERY SELECT prior.result,true; RETURN;
 END IF;
 IF command='notice-read' THEN
  UPDATE public.notifications SET is_read=true,read_at=coalesce(read_at,clock_timestamp()) WHERE id=notice_id AND user_id=self;
  IF NOT FOUND THEN RAISE EXCEPTION 'MESSAGE_NOT_FOUND'; END IF;
  result=jsonb_build_object('id',notice_id,'read',true);
 ELSE
  WITH seen AS MATERIALIZED (
   SELECT p.conversation_id,max(m.sequence) AS through_sequence FROM message_center.participants p
    JOIN message_center.messages m ON m.conversation_id=p.conversation_id WHERE p.user_id=self GROUP BY p.conversation_id
  ), chats AS (
   UPDATE message_center.participants p SET read_sequence=greatest(p.read_sequence,seen.through_sequence)
   FROM seen WHERE p.user_id=self AND p.conversation_id=seen.conversation_id RETURNING p.conversation_id
  ) UPDATE public.notifications SET is_read=true,read_at=clock_timestamp() WHERE user_id=self AND NOT is_read;
  result=jsonb_build_object('read',true);
 END IF;
 INSERT INTO message_center.receipts(user_id,key,conversation_id,operation,fingerprint,result) VALUES(self,key_id,NULL,command,request_fingerprint,result);
 RETURN QUERY SELECT result,false;
END $function$;
REVOKE ALL ON FUNCTION ido_consumer_messages.mark_read(text,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_consumer_messages.mark_read(text,uuid,uuid,text) TO :"web_role";
-- dashboard.sql
SET LOCAL lock_timeout='4s';
SELECT set_config('ido.audit_role',:'management_role',true),set_config('ido.audit_db',:'expected_db',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.audit_db') OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_management_book' AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')='ido-management-book-v1')
 OR NOT has_function_privilege(current_setting('ido.audit_role'),'ido_management_book.capability(text)','EXECUTE')
 THEN RAISE EXCEPTION 'Unexpected management dashboard installation'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION ido_management_book.dashboard_actor(target text)
RETURNS TABLE(actor_id uuid,store_id uuid,roles text[]) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp SET row_security=off AS $sql$
 SELECT a.id,a.store_id,rights.roles FROM public.management_accounts a JOIN public.profiles p
 ON p.id=a.id AND p.account_domain=a.account_domain AND p.identity_issuer=a.identity_issuer AND p.identity_subject=a.identity_subject
 CROSS JOIN LATERAL (SELECT coalesce(array_agg(x.role::text),'{}') roles FROM public.platform_admin_role_assignments x
   WHERE x.user_id=a.id AND x.status='active' AND (x.expires_at IS NULL OR x.expires_at>now())) rights
 WHERE a.id=nullif(current_setting('ido.book.actor',true),'')::uuid AND a.identity_subject=current_setting('ido.book.subject',true)
   AND a.identity_issuer=current_setting('ido.book.issuer',true) AND a.account_domain=current_setting('ido.book.domain',true)
   AND a.status='active' AND p.account_status='active' AND target=current_setting('ido.book.scope',true)
   AND ((target='store.dashboard' AND a.account_domain='store' AND EXISTS(SELECT FROM public.stores s WHERE s.id=a.store_id AND s.status='active')) OR (target='platform.dashboard.read' AND a.account_domain='platform' AND current_setting('ido.book.assurance',true)='aal2' AND rights.roles && ARRAY['super_admin','merchant_reviewer','catalog_reviewer','catalog_operator','order_operator','finance_operator','content_moderator','ai_operator','auditor']));
$sql$;
CREATE OR REPLACE FUNCTION ido_store_book.dashboard(actor uuid,target uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $scope$
DECLARE bound_id uuid; report jsonb;
BEGIN
 SELECT s.id INTO bound_id FROM ido_management_book.dashboard_actor('store.dashboard') a
 JOIN public.management_accounts m ON m.id=a.actor_id JOIN public.profiles p ON p.id=m.id JOIN public.stores s ON s.id=a.store_id
 WHERE a.actor_id=actor AND (target IS NULL OR target=s.id) AND m.status='active' AND p.account_status='active' AND s.status='active' FOR SHARE OF m,p,s;
 IF bound_id IS NULL THEN RETURN NULL; END IF;
 SELECT to_jsonb(metrics) INTO report FROM (select now() as checked_at,
          (select count(*) from public.products where store_id=bound_id::uuid) as products,
          (select count(*) from public.products where store_id=bound_id::uuid and status='active') as active_products,
          (select count(*) from public.products where store_id=bound_id::uuid and status='pending_review') as pending_products,
          (select count(*) from public.product_variants v join public.products p on p.id=v.product_id where p.store_id=bound_id::uuid and p.status='active' and coalesce(v.manufacturing_spec->>'sale_paused','false')<>'true' and v.stock<=v.low_stock_threshold) as low_stock,
          (select count(*) from public.order_fulfillments where store_id=bound_id::uuid and status not in ('completed','cancelled','refunded')) as fulfillments,
          (select count(*) from public.policy_governance_resources where resource_type='ip_license' and payload->>'licensee_store_id'=bound_id::text and status='active' and (payload->>'starts_at')::timestamptz<=now() and (payload->>'expires_at')::timestamptz>now()) as licenses,
          (select count(*) from public.order_fulfillments where store_id=bound_id::uuid and status in ('paid','processing')) as awaiting_shipment,
          (select count(*) from public.after_sale_requests where store_id=bound_id::uuid and status not in ('refund_confirmed','resolved','rejected','withdrawn')) as open_after_sales,
          (select count(*) from public.products where store_id=bound_id::uuid and status='rejected') as rejected_products,
          (select count(*) from public.order_fulfillments f join public.orders o on o.id=f.order_id where f.store_id=bound_id::uuid and o.created_at>=(date_trunc('day',now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai')) as today_orders,
          (select coalesce(sum(f.subtotal),0) from public.order_fulfillments f join public.orders o on o.id=f.order_id where f.store_id=bound_id::uuid and o.paid_at>=(date_trunc('day',now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai') and f.status not in ('cancelled','refunded')) as today_sales,
          (select qualification_expires_at from public.stores where id=bound_id::uuid) as qualification_expires_at) metrics;
 RETURN report;
END $scope$;
CREATE OR REPLACE FUNCTION ido_platform_book.dashboard()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $scope$
DECLARE
 pending_reviews bigint := 0;
 pending_store_renewals bigint := 0;
 pending_real_name bigint := 0;
 pending_creator_certs bigint := 0;
 report jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM ido_management_book.dashboard_actor('platform.dashboard.read')) THEN RETURN NULL; END IF;
 IF to_regclass('public.order_item_reviews') IS NOT NULL THEN
  EXECUTE 'SELECT count(*) FROM public.order_item_reviews WHERE moderation_status=''pending_review''' INTO pending_reviews;
 END IF;
 IF to_regclass('public.store_qualification_renewals') IS NOT NULL THEN
  EXECUTE 'SELECT count(*) FROM public.store_qualification_renewals WHERE status=''pending''' INTO pending_store_renewals;
 END IF;
 IF to_regclass('public.user_identity_verifications') IS NOT NULL THEN
  EXECUTE 'SELECT count(*) FROM public.user_identity_verifications WHERE status=''pending''' INTO pending_real_name;
 END IF;
 IF to_regclass('public.creator_certifications') IS NOT NULL THEN
  EXECUTE 'SELECT count(*) FROM public.creator_certifications WHERE status=''pending''' INTO pending_creator_certs;
 END IF;
 SELECT to_jsonb(metrics) INTO report FROM (select
   (select count(*) from public.stores where status in('pending','under_review')) as pending_stores,
   pending_store_renewals as pending_store_renewals,
   pending_real_name as pending_real_name,
   pending_creator_certs as pending_creator_certs,
   (select count(*) from public.products p left join public.product_review_versions r on r.id=p.current_review_version_id and r.product_id=p.id where p.status='pending_review' or (p.status='active' and r.status='pending')) as pending_products,
   (select count(*) from public.crowdfunding_campaigns where status='reviewing') as pending_crowdfunding,
   pending_reviews as pending_order_reviews,
   (select count(*) from public.orders where status not in('completed','cancelled','refunded')) as active_orders,
   (select count(*) from public.after_sale_requests where status not in('refund_confirmed','resolved','rejected','withdrawn')) as active_after_sales,
   (select count(*) from public.after_sale_requests where status in('pending_platform','approved_pending_refund','refund_failed')) as platform_after_sales,
   ((select count(*) from public.content_reports where status in('pending','under_review'))+(select count(*) from public.content_moderation_appeals where status='pending')) as content_cases,
   (select count(*) from public.ai_manual_tasks where status in('open','in_progress')) as ai_tasks,
   ((select count(*) from public.settlement_adjustments where status='pending')+(select count(*) from public.store_settlement_batches where status='draft')) as finance_differences,
   ((select count(*) from public.creation_projects where publication_status='pending_review')+(select count(*) from public.content_publication_appeals where status='pending')) as pending_publications,
   (select count(*) from public.orders where created_at>=(date_trunc('day',now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai')) as today_orders,
   (select coalesce(sum(total),0) from public.orders where paid_at>=(date_trunc('day',now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai') and status not in('cancelled','refunded')) as today_sales,
   (select count(*) from public.profiles where coalesce(to_jsonb(profiles)->>'account_domain','consumer')='consumer' and created_at>=(date_trunc('day',now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai')) as today_users,
   (select count(*) from public.ai_generation_jobs where created_at>=(date_trunc('day',now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai')) as today_generations,
   (select count(*) from public.ai_generation_jobs where status='failed' and created_at>=(date_trunc('day',now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai')) as today_generation_failures
 ) metrics;
 RETURN report;
END $scope$;
REVOKE ALL ON FUNCTION ido_management_book.dashboard_actor(text),ido_store_book.dashboard(uuid,uuid),ido_platform_book.dashboard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_book.dashboard_actor(text),ido_store_book.dashboard(uuid,uuid),ido_platform_book.dashboard() TO :"management_role";
-- management-operations.sql
SET LOCAL lock_timeout = '5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$
DECLARE r pg_roles%ROWTYPE; marker text;
BEGIN
 SELECT * INTO STRICT r FROM pg_roles WHERE rolname=current_setting('ido.setup.ops');
 IF current_database()<>current_setting('ido.setup.db') OR current_user<>session_user
 OR NOT r.rolcanlogin OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls
 OR EXISTS(SELECT FROM pg_auth_members WHERE r.oid IN(member,roleid))
 OR has_database_privilege(r.oid,current_database(),'CREATE') OR has_schema_privilege(r.oid,'public','CREATE')
 OR has_function_privilege(r.oid,'ido_management_book.capability(text)','EXECUTE')
 OR EXISTS(SELECT FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind IN('r','p','v')
  AND (has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE') OR has_table_privilege(r.oid,c.oid,'DELETE,TRUNCATE,TRIGGER')))
 THEN RAISE EXCEPTION 'Invalid isolated management operations role'; END IF;
 marker:='ido-management-operations-v1:'||r.oid;
 IF to_regnamespace('ido_management_ops') IS NULL THEN
  CREATE SCHEMA ido_management_ops;
  EXECUTE format('COMMENT ON SCHEMA ido_management_ops IS %L',marker);
 ELSIF NOT EXISTS(SELECT FROM pg_namespace n WHERE n.oid='ido_management_ops'::regnamespace
   AND n.nspowner=current_user::regrole AND obj_description(n.oid,'pg_namespace')=marker) THEN
  RAISE EXCEPTION 'Management operations schema binding mismatch';
 END IF;
END $guard$;
REVOKE ALL ON SCHEMA ido_management_ops FROM PUBLIC;
CREATE OR REPLACE FUNCTION ido_management_ops.actor(scope text)
RETURNS TABLE(actor_id uuid,store_id uuid,roles text[]) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT a.id,a.store_id,ARRAY[]::text[]
 FROM public.management_accounts a JOIN public.profiles p ON p.id=a.id
  AND (p.account_domain,p.identity_subject,p.identity_issuer)=(a.account_domain,a.identity_subject,a.identity_issuer)
 JOIN public.stores s ON s.id=a.store_id AND s.status='active'
 WHERE a.status='active' AND p.account_status='active' AND a.account_domain='store'
  AND a.id=nullif(current_setting('ido.book.actor',true),'')::uuid
  AND (a.identity_issuer,a.identity_subject,a.account_domain)=(current_setting('ido.book.issuer',true),
       current_setting('ido.book.subject',true),current_setting('ido.book.domain',true))
  AND scope=current_setting('ido.book.scope',true)
  AND (scope NOT IN ('store.crowdfunding.read','store.crowdfunding.edit') OR s.qualification_expires_at>statement_timestamp())
  AND scope IN ('store.profile.read','store.profile.edit','store.manufacturing.read','store.manufacturing.edit',
    'store.template.read','store.template.edit','store.catalog.read','store.catalog.preflight','store.catalog.import','store.catalog.rollback',
    'store.products.read','store.products.create','store.products.edit','store.inventory.read','store.variants.manage','store.fulfillment.manage','store.policy.read',
    'store.crowdfunding.read','store.crowdfunding.edit','store.photo.upload','store.delivery.read',
    'store.inbox.read','store.inbox.write','store.reviews.read','store.reviews.reply');
$sql$;
CREATE OR REPLACE FUNCTION ido_management_ops.store_delivery(item_id uuid)
RETURNS TABLE(order_id uuid,order_item_id uuid,user_id uuid,design_version_id uuid,store_id uuid,snapshot_json text,snapshot_sha256 text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT d.order_id,d.order_item_id,d.user_id,d.design_version_id,i.store_id,d.snapshot_json,d.snapshot_sha256
 FROM ido_management_ops.actor('store.delivery.read') a
 JOIN public.order_items i ON i.store_id=a.store_id AND i.id=item_id
 JOIN public.orders o ON o.id=i.order_id AND o.payment_status='paid' AND o.status IN ('paid','processing','shipped','completed')
 JOIN public.order_fulfillments f ON f.id=i.fulfillment_id AND f.store_id=i.store_id AND f.order_id=o.id AND f.status IN ('paid','processing','shipped','completed')
 JOIN public.designer_order_deliveries d ON (d.order_id,d.order_item_id,d.user_id)=(o.id,i.id,o.user_id)
$sql$;
REVOKE ALL ON FUNCTION ido_management_ops.store_delivery(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.store_delivery(uuid) TO :"operations_role";
CREATE OR REPLACE FUNCTION ido_management_ops.owned_store()
RETURNS SETOF public.stores LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT s.* FROM public.stores s JOIN ido_management_ops.actor(current_setting('ido.book.scope',true)) a ON a.store_id=s.id;
$sql$;
CREATE OR REPLACE FUNCTION ido_management_ops.edit_profile(display_name text,introduction text,logo text)
RETURNS SETOF public.stores LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
 UPDATE public.stores s SET name=display_name,description=introduction,logo_url=logo,profile_version=profile_version+1,updated_at=now()
 FROM ido_management_ops.actor('store.profile.edit') a WHERE s.id=a.store_id AND s.status='active'
 AND char_length(display_name) BETWEEN 2 AND 80 AND (introduction IS NOT DISTINCT FROM s.description OR char_length(introduction) BETWEEN 4 AND 500)
 AND (logo IS NOT DISTINCT FROM s.logo_url OR logo IS NULL OR logo LIKE 'https://%') RETURNING s.*;
$sql$;
CREATE OR REPLACE FUNCTION ido_management_ops.edit_profile(display_name text,introduction text,logo text,ret_addr jsonb,update_ret_addr boolean)
RETURNS SETOF public.stores LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
 UPDATE public.stores s SET name=display_name,description=introduction,logo_url=logo,
  application=CASE
   WHEN NOT coalesce(update_ret_addr,false) THEN s.application
   WHEN ret_addr IS NULL THEN coalesce(s.application,'{}'::jsonb) - 'return_address'
   ELSE jsonb_set(coalesce(s.application,'{}'::jsonb),'{return_address}',ret_addr,true)
  END,
  profile_version=profile_version+1,updated_at=now()
 FROM ido_management_ops.actor('store.profile.edit') a WHERE s.id=a.store_id AND s.status='active'
 AND char_length(display_name) BETWEEN 2 AND 80 AND (introduction IS NOT DISTINCT FROM s.description OR char_length(introduction) BETWEEN 4 AND 500)
 AND (logo IS NOT DISTINCT FROM s.logo_url OR logo IS NULL OR logo LIKE 'https://%')
 AND (NOT coalesce(update_ret_addr,false) OR ret_addr IS NULL OR jsonb_typeof(ret_addr)='object') RETURNING s.*;
$sql$;
CREATE OR REPLACE FUNCTION ido_management_ops.manufacturing()
RETURNS SETOF public.manufacturing_profiles LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT m.* FROM public.manufacturing_profiles m JOIN ido_management_ops.actor(current_setting('ido.book.scope',true)) a ON m.store_id=a.store_id
 WHERE current_setting('ido.book.scope',true) IN ('store.manufacturing.read','store.manufacturing.edit');
$sql$;
CREATE OR REPLACE FUNCTION ido_management_ops.edit_manufacturing(input jsonb)
RETURNS TABLE(profile jsonb,deactivated integer) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
DECLARE shop uuid; saved public.manufacturing_profiles%ROWTYPE; field text;
BEGIN
 SELECT a.store_id INTO shop FROM ido_management_ops.actor('store.manufacturing.edit') a JOIN public.stores s ON s.id=a.store_id FOR UPDATE OF s;
 IF shop IS NULL THEN RETURN; END IF;
 IF input IS NULL OR input->>'status' IS NULL OR input->>'status' NOT IN ('active','draft') THEN RAISE invalid_parameter_value; END IF;
 FOREACH field IN ARRAY ARRAY['equipment','materials','process','limitations','quality_checks'] LOOP
  IF jsonb_typeof(input->field) IS DISTINCT FROM 'array' OR EXISTS(SELECT FROM jsonb_array_elements(input->field) v WHERE jsonb_typeof(v)<>'string') THEN
   RAISE invalid_parameter_value; END IF;
 END LOOP;
 INSERT INTO public.manufacturing_profiles AS m(store_id,equipment,materials,process,limitations,quality_checks,status)
 VALUES(shop,input->'equipment',input->'materials',input->'process',input->'limitations',input->'quality_checks',input->>'status')
 ON CONFLICT(store_id) DO UPDATE SET equipment=excluded.equipment,materials=excluded.materials,process=excluded.process,
 limitations=excluded.limitations,quality_checks=excluded.quality_checks,status=excluded.status,version=m.version+1,updated_at=now() RETURNING * INTO saved;
 UPDATE public.product_templates t SET status='draft',version=t.version+1,updated_at=now()
 WHERE t.store_id=shop AND t.status='active' AND (
  EXISTS(SELECT FROM jsonb_array_elements_text(t.manufacturing_rules->'allowed_processes') p WHERE NOT ((input->'process') ? p))
  OR EXISTS(SELECT FROM jsonb_array_elements_text(t.manufacturing_rules->'required_materials') m WHERE NOT ((input->'materials') ? m)));
 GET DIAGNOSTICS deactivated=ROW_COUNT;
 profile:=to_jsonb(saved);RETURN NEXT;
END $sql$;
REVOKE ALL ON FUNCTION ido_management_ops.actor(text),ido_management_ops.owned_store(),ido_management_ops.edit_profile(text,text,text),
 ido_management_ops.edit_profile(text,text,text,jsonb,boolean),ido_management_ops.manufacturing(),ido_management_ops.edit_manufacturing(jsonb) FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_management_ops TO :"operations_role";
GRANT EXECUTE ON FUNCTION ido_management_ops.actor(text),ido_management_ops.owned_store(),ido_management_ops.edit_profile(text,text,text),
 ido_management_ops.edit_profile(text,text,text,jsonb,boolean),ido_management_ops.manufacturing(),ido_management_ops.edit_manufacturing(jsonb) TO :"operations_role";
CREATE OR REPLACE FUNCTION ido_management_ops.template_context(product_id uuid)
RETURNS TABLE(product jsonb, manufacturing jsonb, template jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT jsonb_build_object('id',p.id,'store_id',p.store_id,'name',p.name,'category',p.category,'category_id',p.category_id,
   'status',p.status,'customizable',p.customizable,'variants',coalesce((SELECT jsonb_agg(jsonb_build_object('manufacturing_spec',v.manufacturing_spec)
   ORDER BY v.id) FROM public.product_variants v WHERE v.product_id=p.id),'[]'::jsonb)),to_jsonb(m),to_jsonb(t)
 FROM ido_management_ops.actor(current_setting('ido.book.scope',true)) a
 JOIN public.products p ON p.store_id=a.store_id AND p.id=$1
 LEFT JOIN public.manufacturing_profiles m ON m.store_id=p.store_id
 LEFT JOIN public.product_templates t ON t.store_id=p.store_id AND t.product_id=p.id
 WHERE current_setting('ido.book.scope',true) IN ('store.template.read','store.template.edit');
$sql$;
CREATE OR REPLACE FUNCTION ido_management_ops.save_template(target uuid,input jsonb)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
DECLARE shop uuid; item public.products%ROWTYPE; profile public.manufacturing_profiles%ROWTYPE; rules jsonb:=input->'manufacturing_rules';
BEGIN
 SELECT a.store_id INTO shop FROM ido_management_ops.actor('store.template.edit') a
 JOIN public.stores s ON s.id=a.store_id FOR UPDATE OF s;
 SELECT p.* INTO item FROM public.products p WHERE p.store_id=shop AND p.id=target FOR SHARE;
 IF NOT FOUND THEN RETURN 'missing';END IF;
 IF item.status IN ('pending_review','suspended') THEN RETURN 'locked';END IF;
 IF (input->>'status') IS NULL OR (input->>'status') NOT IN ('draft','active','archived') OR
  coalesce(char_length(input->>'title'),0) NOT BETWEEN 2 AND 120 OR coalesce(char_length(input->>'base_model'),0) NOT BETWEEN 1 AND 160
  OR jsonb_typeof(input->'fixed_attributes') IS DISTINCT FROM 'array' OR jsonb_typeof(input->'editable_attributes') IS DISTINCT FROM 'array'
  OR jsonb_typeof(rules) IS DISTINCT FROM 'object' THEN RAISE invalid_parameter_value; END IF;
 IF input->>'status'='active' THEN
  IF item.status<>'active' OR NOT item.customizable THEN RETURN 'inactive'; END IF;
  SELECT m.* INTO profile FROM public.manufacturing_profiles m WHERE m.store_id=shop FOR SHARE;
  IF NOT FOUND OR profile.status<>'active' THEN RETURN 'profile'; END IF;
  IF jsonb_typeof(rules->'allowed_processes') IS DISTINCT FROM 'array' OR jsonb_typeof(rules->'required_materials') IS DISTINCT FROM 'array' OR
    jsonb_array_length(input->'fixed_attributes')=0 OR jsonb_array_length(input->'editable_attributes')=0 OR
    NOT (profile.process @> (rules->'allowed_processes') AND profile.materials @> (rules->'required_materials')) THEN RETURN 'mismatch';END IF;
 END IF;
 INSERT INTO public.product_templates AS t(store_id,product_id,template_key,title,category,base_model,fixed_attributes,editable_attributes,manufacturing_rules,status)
 VALUES(shop,target,'merchant-product:'||target,input->>'title',item.category,input->>'base_model',input->'fixed_attributes',input->'editable_attributes',rules,input->>'status')
 ON CONFLICT(store_id,product_id) DO UPDATE SET title=excluded.title,base_model=excluded.base_model,fixed_attributes=excluded.fixed_attributes,
  editable_attributes=excluded.editable_attributes,manufacturing_rules=CASE WHEN excluded.manufacturing_rules ? 'design_zones' OR NOT (t.manufacturing_rules ? 'design_zones')
  THEN excluded.manufacturing_rules ELSE excluded.manufacturing_rules||jsonb_build_object('design_zones',t.manufacturing_rules->'design_zones') END,
  status=excluded.status,version=t.version+1,updated_at=now();
 RETURN 'ok';
END $sql$;
CREATE OR REPLACE VIEW ido_management_ops.merchant_catalog_tasks WITH(security_barrier=true) AS
 SELECT t.id,t.store_id,t.deployment_scope,t.task_type,t.status,t.item_count,t.success_count,t.failure_count,t.created_at,t.updated_at
 FROM public.merchant_catalog_tasks t JOIN ido_management_ops.actor('store.catalog.read') a ON t.store_id=a.store_id;
CREATE OR REPLACE VIEW ido_management_ops.merchant_catalog_task_items WITH(security_barrier=true) AS
 SELECT i.id,i.task_id,i.source_row,i.target_type,i.target_id,i.status,i.error_code,i.error_message,i.created_at,i.updated_at
 FROM public.merchant_catalog_task_items i JOIN ido_management_ops.merchant_catalog_tasks t ON t.id=i.task_id;
CREATE OR REPLACE VIEW ido_management_ops.product_categories WITH(security_barrier=true) AS
 SELECT c.id,c.name,c.status,c.allows_products FROM public.product_categories c
 WHERE c.status='active' AND c.allows_products AND current_setting('ido.book.scope',true) IN ('store.catalog.preflight','store.catalog.import')
 AND EXISTS(SELECT FROM ido_management_ops.actor(current_setting('ido.book.scope',true)));
REVOKE ALL ON FUNCTION ido_management_ops.template_context(uuid),ido_management_ops.save_template(uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.template_context(uuid),ido_management_ops.save_template(uuid,jsonb) TO :"operations_role";
GRANT SELECT ON ido_management_ops.merchant_catalog_tasks,ido_management_ops.merchant_catalog_task_items,ido_management_ops.product_categories TO :"operations_role";
-- management-store-review.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$ BEGIN
 IF EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) acl
  WHERE n.nspname='public' AND acl.privilege_type='CREATE' AND NOT EXISTS(SELECT FROM pg_roles r WHERE r.oid=acl.grantee AND
  (r.rolsuper OR r.oid=n.nspowner OR r.oid=(SELECT datdba FROM pg_database WHERE datname=current_database()) OR r.rolname='pg_database_owner')))
 OR current_database()<>current_setting('ido.setup.db') OR NOT EXISTS(SELECT FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_setting('ido.setup.ops')
    WHERE n.nspname='ido_management_ops' AND n.nspowner=current_user::regrole AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)
 THEN RAISE EXCEPTION 'Invalid store review binding'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION ido_management_ops.platform_actor(scope text)
RETURNS TABLE(actor_id uuid,store_id uuid,roles text[]) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT a.id,NULL::uuid,rights.roles FROM public.management_accounts a JOIN public.profiles p ON p.id=a.id AND
 (p.account_domain,p.identity_issuer,p.identity_subject)=(a.account_domain,a.identity_issuer,a.identity_subject)
 CROSS JOIN LATERAL (SELECT array_agg(r.role::text) roles FROM public.platform_admin_role_assignments r WHERE r.user_id=a.id AND r.status='active'
   AND (r.expires_at IS NULL OR r.expires_at>now())) rights
 WHERE a.account_domain='platform' AND a.status='active' AND p.account_status='active' AND current_setting('ido.book.assurance',true)='aal2'
 AND a.id=nullif(current_setting('ido.book.actor',true),'')::uuid AND scope=current_setting('ido.book.scope',true)
 AND (a.account_domain,a.identity_issuer,a.identity_subject)=(current_setting('ido.book.domain',true),current_setting('ido.book.issuer',true),current_setting('ido.book.subject',true))
 AND ((scope='platform.merchant.read' AND rights.roles && ARRAY['super_admin','merchant_reviewer','auditor'])
   OR (scope IN ('platform.merchant.review','platform.merchant.govern') AND rights.roles && ARRAY['super_admin','merchant_reviewer'])
   OR (scope='platform.catalog.read' AND rights.roles && ARRAY['super_admin','catalog_reviewer','catalog_operator','auditor'])
   OR (scope='platform.catalog.review' AND rights.roles && ARRAY['super_admin','catalog_reviewer'])
   OR (scope IN ('platform.audit.read','platform.directory.read') AND rights.roles && ARRAY['super_admin','auditor'])
   OR (scope IN ('platform.assignments.read','platform.directory.manage','platform.assignments.manage') AND rights.roles && ARRAY['super_admin'])
   OR (scope='platform.users.read' AND rights.roles && ARRAY['super_admin','auditor','ai_operator'])
   OR (scope='platform.trust.read' AND rights.roles && ARRAY['super_admin','auditor'])
   OR (scope='platform.trust.review' AND rights.roles && ARRAY['super_admin'])
   OR (scope='platform.tasks.limit' AND rights.roles && ARRAY['super_admin','ai_operator'])
   OR (scope='platform.users.manage' AND rights.roles && ARRAY['super_admin'])
   OR (scope IN ('platform.ai.read','platform.ai.tickets.read','platform.ai.experience.read') AND rights.roles && ARRAY['super_admin','ai_operator','auditor'])
   OR (scope IN ('platform.ai.manage','platform.ai.tickets.manage','platform.ai.experience.edit') AND rights.roles && ARRAY['super_admin','ai_operator'])
   OR (scope='platform.orders.manage' AND rights.roles && ARRAY['super_admin','order_operator'])
   OR (scope='platform.after_sales.read' AND rights.roles && ARRAY['super_admin','order_operator','finance_operator','auditor'])
   OR (scope='platform.store_options.read' AND rights.roles && ARRAY['super_admin','merchant_reviewer','catalog_reviewer','catalog_operator','finance_operator','order_operator','auditor'])
   OR (scope='platform.inventory.effects.manage' AND rights.roles && ARRAY['super_admin','order_operator'])
   OR (scope='platform.inventory.effects.read' AND rights.roles && ARRAY['super_admin','order_operator','auditor'])
   OR (scope='platform.observability.read' AND rights.roles && ARRAY['super_admin','ai_operator','auditor'])
   OR (scope='platform.observability.manage' AND rights.roles && ARRAY['super_admin','ai_operator'])
   OR (scope IN ('platform.market.read','platform.market.manage','platform.crowdfunding.review') AND rights.roles && ARRAY['super_admin','catalog_operator'])
   OR (scope='platform.catalog.manage' AND rights.roles && ARRAY['super_admin','catalog_operator'])
   OR (scope='platform.policy.read' AND rights.roles && ARRAY['super_admin','catalog_operator','catalog_reviewer','auditor'])
   OR (scope='platform.policy.manage' AND rights.roles && ARRAY['super_admin','catalog_operator'])
   OR (scope='platform.publications.read' AND rights.roles && ARRAY['super_admin','content_moderator','auditor'])
   OR (scope='platform.publications.review' AND rights.roles && ARRAY['super_admin','content_moderator'])
   OR (scope='platform.cases.read' AND rights.roles && ARRAY['super_admin','content_moderator','auditor'])
   OR (scope='platform.cases.manage' AND rights.roles && ARRAY['super_admin','content_moderator'])
   OR (scope='platform.publications.configure' AND rights.roles && ARRAY['super_admin']));
$sql$;
CREATE OR REPLACE VIEW ido_management_ops.stores WITH(security_barrier=true) AS
 SELECT s.id,s.owner_id,s.name,s.slug,s.store_type,s.logo_url,s.description,s.status,s.application,s.rejection_reason,s.suspension_reason,
 s.submitted_at,s.reviewed_at,s.reviewed_by,s.qualification_type,s.qualification_number,s.qualification_expires_at,s.qualification_verified_at,
 s.qualification_updated_by,s.created_at,s.updated_at,encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex') review_revision FROM public.stores s
 WHERE EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.merchant.read'));
CREATE OR REPLACE VIEW ido_management_ops.products WITH(security_barrier=true) AS
 SELECT p.store_id,p.status FROM public.products p WHERE EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.merchant.read'));
CREATE OR REPLACE VIEW ido_management_ops.store_governance_events WITH(security_barrier=true) AS
 SELECT id,store_id,action,from_status,to_status,reason,created_at FROM public.store_governance_events
 WHERE EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.merchant.read'));
CREATE OR REPLACE FUNCTION ido_management_ops.review_store(command text, raw text)
RETURNS TABLE(outcome text,store jsonb,replayed boolean) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $func$
DECLARE payload jsonb:=raw::jsonb; acting record; target uuid; idem uuid; fp text; eventkey text; perm text; note text; next_status text;
 before public.stores%ROWTYPE; changed public.stores%ROWTYPE; event public.store_governance_events%ROWTYPE; meta jsonb:='{}';
 metadata_audit jsonb; owner_profile public.profiles%ROWTYPE; account public.management_accounts%ROWTYPE; identity_bytes bytea;
BEGIN
 IF command NOT IN ('qualification_update','approve','reject','disable','restore') OR command IS NULL THEN RAISE invalid_parameter_value; END IF;
 perm:=CASE WHEN command IN('approve','reject') THEN 'platform.merchant.review' ELSE 'platform.merchant.govern' END;
 SELECT * INTO acting FROM ido_management_ops.platform_actor(current_setting('ido.book.scope',true));
 IF NOT FOUND OR (command='qualification_update' AND current_setting('ido.book.scope',true)<>'platform.merchant.govern') OR
    (command<>'qualification_update' AND current_setting('ido.book.scope',true)<>'platform.merchant.review') THEN
   RETURN QUERY SELECT 'permission',NULL::jsonb,false;RETURN; END IF;
 target:=(payload->>'storeId')::uuid; idem:=(payload->>'idempotencyKey')::uuid;note:=payload->>'reason';
 eventkey:=(CASE WHEN command='qualification_update' THEN 'store-qualification:' ELSE 'store-governance:' END)||acting.actor_id||':'||idem; fp:=encode(sha256(convert_to(raw,'UTF8')),'hex');
 IF target IS NULL OR idem IS NULL OR (payload->>'actorId')::uuid IS DISTINCT FROM acting.actor_id OR payload->>'sourceEventKey' IS DISTINCT FROM eventkey
 OR payload->>'expectedRevision' IS NULL OR (payload->>'expectedRevision')!~'^[a-f0-9]{64}$'
 OR note IS NULL OR (command<>'approve' AND char_length(btrim(note))<4) OR (command<>'qualification_update' AND payload->>'decision' IS DISTINCT FROM command)
 THEN RETURN QUERY SELECT 'invalid',NULL::jsonb,false;RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(eventkey,0));
 SELECT e.* INTO event FROM public.store_governance_events e WHERE e.source_event_key=eventkey;
 IF FOUND THEN
  IF event.request_fingerprint<>fp OR event.store_id<>target OR event.actor_id<>acting.actor_id OR event.action<>command THEN
   RETURN QUERY SELECT 'conflict',NULL::jsonb,false;RETURN; END IF;
  IF NOT EXISTS(SELECT FROM public.platform_admin_audit_events e WHERE e.source_event_key='merchant-store-audit:'||event.id AND e.actor_id=acting.actor_id
   AND e.permission=perm AND e.action='merchant_store.'||command AND e.resource_type='merchant_store' AND e.resource_id=target::text
   AND e.before_state->>'store_status'=event.from_status AND e.after_state->>'store_status'=event.to_status
   AND e.metadata->>'store_governance_event_id'=event.id::text AND e.metadata->>'request_fingerprint'=fp AND e.metadata->>'idempotency_key'=idem::text
   AND coalesce(e.metadata->>'qualification_type','')=coalesce(event.metadata#>>'{after,type}','')
   AND coalesce(e.metadata->>'qualification_expires_at','')=coalesce(event.metadata#>>'{after,expires_at}',''))
  THEN RETURN QUERY SELECT 'audit',NULL::jsonb,false;RETURN; END IF;
  RETURN QUERY SELECT 'ok',to_jsonb(s),true FROM public.stores s WHERE s.id=target;RETURN;
 END IF;
 SELECT s.* INTO before FROM public.stores s WHERE s.id=target FOR UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb,false;RETURN; END IF;
 IF encode(sha256(convert_to(to_jsonb(before)::text,'UTF8')),'hex')<>payload->>'expectedRevision'
 THEN RETURN QUERY SELECT 'revision',NULL::jsonb,false;RETURN; END IF;
 IF command='qualification_update' THEN
  IF coalesce(char_length(payload->>'qualificationType'),0) NOT BETWEEN 2 AND 80 OR coalesce(char_length(payload->>'qualificationNumber'),0) NOT BETWEEN 4 AND 120
  OR payload->>'expiresAt' IS NULL OR (payload->>'expiresAt')::timestamptz<=clock_timestamp() THEN RETURN QUERY SELECT 'invalid',NULL::jsonb,false;RETURN; END IF;
  UPDATE public.stores s SET qualification_type=payload->>'qualificationType',qualification_number=payload->>'qualificationNumber',
  qualification_expires_at=(payload->>'expiresAt')::timestamptz,qualification_verified_at=now(),qualification_updated_by=acting.actor_id,updated_at=now()
  WHERE s.id=target RETURNING s.* INTO changed;
  meta:=jsonb_build_object('before',jsonb_build_object('type',before.qualification_type,'number',before.qualification_number,'expires_at',
    to_char(before.qualification_expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
   'after',jsonb_build_object('type',payload->>'qualificationType','number',payload->>'qualificationNumber','expires_at',payload->>'expiresAt'));
 ELSE
  IF before.status <> (CASE command WHEN 'approve' THEN 'pending' WHEN 'reject' THEN 'pending' WHEN 'disable' THEN 'active' ELSE 'disabled' END)
  THEN RETURN QUERY SELECT 'state',NULL::jsonb,false;RETURN; END IF;
  IF command IN('approve','restore') AND (before.qualification_expires_at IS NULL OR before.qualification_expires_at<=clock_timestamp() OR
   (command='approve' AND (before.qualification_verified_at IS NULL OR before.submitted_at IS NULL OR before.qualification_verified_at<before.submitted_at))) THEN RETURN QUERY SELECT 'qualification',NULL::jsonb,false;RETURN; END IF;
  IF command='approve' AND before.owner_id IS NOT NULL THEN
   SELECT p.* INTO owner_profile FROM public.profiles p WHERE p.id=before.owner_id FOR UPDATE;
   IF FOUND AND owner_profile.account_domain='store' THEN
    SELECT m.* INTO account FROM public.management_accounts m WHERE m.id=before.owner_id FOR UPDATE;
    IF FOUND AND (account.status<>'active' OR account.store_id IS DISTINCT FROM target OR owner_profile.account_status<>'active') THEN
      RETURN QUERY SELECT 'account_conflict',NULL::jsonb,false;RETURN;
    ELSIF NOT FOUND THEN
     IF owner_profile.account_status<>'active' THEN RETURN QUERY SELECT 'account_conflict',NULL::jsonb,false;RETURN; END IF;
     IF NOT ('super_admin'=ANY(acting.roles) OR 'merchant_reviewer'=ANY(acting.roles)) THEN RETURN QUERY SELECT 'permission',NULL::jsonb,false;RETURN; END IF;
     identity_bytes:=substring(sha256(convert_to('["ido-account-domain-v1","store",'||to_json(rtrim(owner_profile.identity_issuer,'/'))::text||','||
       to_json(owner_profile.identity_subject)::text||']','UTF8')) from 1 for 16);
     identity_bytes:=set_byte(set_byte(identity_bytes,6,(get_byte(identity_bytes,6)&15)|80),8,(get_byte(identity_bytes,8)&63)|128);
     IF encode(identity_bytes,'hex')::uuid IS DISTINCT FROM before.owner_id THEN RETURN QUERY SELECT 'permission',NULL::jsonb,false;RETURN; END IF;
     INSERT INTO public.management_accounts(id,account_domain,identity_issuer,identity_subject,display_name,store_id)
      VALUES(before.owner_id,'store',owner_profile.identity_issuer,owner_profile.identity_subject,owner_profile.display_name,target) RETURNING * INTO account;
     INSERT INTO public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,after_state,metadata)
      VALUES(acting.actor_id,CASE WHEN 'super_admin'=ANY(acting.roles) THEN 'platform.roles.manage' ELSE 'platform.merchant.review' END,'management_account.update','management_account',account.id::text,eventkey||':account','店铺入驻审核通过并开通管理权限',
       to_jsonb(account),jsonb_build_object('fingerprint',encode(sha256(convert_to('["'||account.id||'","'||target||'"]','UTF8')),'hex')));
    END IF;
   END IF;
  END IF;
  next_status:=CASE command WHEN 'disable' THEN 'disabled' WHEN 'reject' THEN 'rejected' ELSE 'active' END;
  UPDATE public.stores s SET status=next_status,rejection_reason=CASE WHEN command='reject' THEN note END,suspension_reason=CASE WHEN command='disable' THEN note END,
   suspended_at=CASE WHEN command='disable' THEN now() ELSE s.suspended_at END,restored_at=CASE WHEN command='restore' THEN now() ELSE s.restored_at END,
   reviewed_at=CASE WHEN command IN('approve','reject') THEN now() ELSE s.reviewed_at END,reviewed_by=acting.actor_id,updated_at=now()
  WHERE s.id=target RETURNING s.* INTO changed;
  IF command='approve' AND before.owner_id IS NOT NULL AND to_regclass('public.trust_private_files') IS NOT NULL THEN
   IF coalesce(before.application->>'license_file_id','') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
    UPDATE public.trust_private_files SET store_id=target
    WHERE id=(before.application->>'license_file_id')::uuid AND owner_id=before.owner_id AND purpose='business_license' AND store_id IS NULL;
   END IF;
  END IF;
 END IF;
 INSERT INTO public.store_governance_events(store_id,actor_id,action,from_status,to_status,reason,source_event_key,request_fingerprint,metadata)
 VALUES(target,acting.actor_id,command,before.status,changed.status,note,eventkey,fp,meta) RETURNING * INTO event;
 metadata_audit:=jsonb_build_object('request_fingerprint',fp,'store_governance_event_id',event.id,'idempotency_key',idem);
 IF command='qualification_update' THEN metadata_audit:=metadata_audit||jsonb_build_object('qualification_type',payload->>'qualificationType','qualification_expires_at',payload->>'expiresAt');END IF;
 INSERT INTO public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata,created_at)
 VALUES(acting.actor_id,perm,'merchant_store.'||command,'merchant_store',target::text,'merchant-store-audit:'||event.id,note,
 jsonb_build_object('store_status',before.status),jsonb_build_object('store_status',changed.status),metadata_audit,event.created_at);
 -- Run the existing deferred evidence checks while their tables are visible to this function.
 SET CONSTRAINTS public.store_governance_platform_audit_required, public.store_status_governance_event_required,
  public.store_qualification_governance_event_required IMMEDIATE;
 SET CONSTRAINTS public.store_governance_platform_audit_required, public.store_status_governance_event_required,
  public.store_qualification_governance_event_required DEFERRED;
 RETURN QUERY SELECT 'ok',to_jsonb(changed),false;
END $func$;
CREATE OR REPLACE FUNCTION ido_management_ops.active_store_options()
RETURNS TABLE(id uuid, name text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET row_security=off AS $sql$
 SELECT s.id, s.name FROM public.stores s
 WHERE s.status='active' AND EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.store_options.read'))
 ORDER BY s.updated_at DESC, s.id DESC LIMIT 200;
$sql$;
REVOKE ALL ON FUNCTION ido_management_ops.platform_actor(text),ido_management_ops.review_store(text,text),ido_management_ops.active_store_options() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.platform_actor(text),ido_management_ops.review_store(text,text),ido_management_ops.active_store_options() TO :"operations_role";
GRANT SELECT ON ido_management_ops.stores,ido_management_ops.products,ido_management_ops.store_governance_events TO :"operations_role";
-- management-catalog.sql
SET LOCAL lock_timeout = '5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$
DECLARE s text; marker text;
BEGIN
 SELECT obj_description(n.oid,'pg_namespace') INTO marker FROM pg_namespace n
 JOIN pg_roles r ON r.rolname=current_setting('ido.setup.ops')
 WHERE n.nspname='ido_management_ops' AND n.nspowner=current_user::regrole
 AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid;
 IF marker IS NULL OR current_database()<>current_setting('ido.setup.db') THEN RAISE EXCEPTION 'Incorrect catalog binding'; END IF;
 FOREACH s IN ARRAY ARRAY['ido_store_catalog','ido_catalog_review','ido_moderation_cases','ido_ai_tasks','ido_observation','ido_refund_inventory'] LOOP
  IF to_regnamespace(s) IS NULL THEN
    EXECUTE format('CREATE SCHEMA %I',s);
    EXECUTE format('COMMENT ON SCHEMA %I IS %L',s,marker);
  ELSIF NOT EXISTS(SELECT FROM pg_namespace n WHERE n.nspname=s AND n.nspowner=current_user::regrole AND obj_description(n.oid,'pg_namespace')=marker) THEN
    RAISE EXCEPTION 'Existing catalog binding mismatch';
  END IF;
 END LOOP;
END $guard$;
REVOKE ALL ON SCHEMA ido_store_catalog,ido_catalog_review FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_store_catalog,ido_catalog_review TO :"operations_role";

CREATE OR REPLACE FUNCTION ido_store_catalog.shop() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT a.store_id FROM ido_management_ops.actor(current_setting('ido.book.scope',true)) a
 WHERE current_setting('ido.book.scope',true) IN ('store.products.read','store.products.edit','store.inventory.read');
$sql$;
REVOKE ALL ON FUNCTION ido_store_catalog.shop() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_store_catalog.shop() TO :"operations_role";
CREATE OR REPLACE VIEW ido_store_catalog.products WITH (security_barrier=true) AS
 SELECT p.id,p.store_id,p.sku,p.name,p.category,p.category_id,p.brand_id,p.ip_license_id,p.catalog_attributes,p.resource_type,
  p.description,p.cover_url,p.gallery,p.base_price,p.currency,p.delivery_min_days,p.delivery_max_days,p.after_sales_summary,
  p.shipping_method,p.shipping_fee,p.price_version,p.price_updated_at,p.customizable,p.customization_schema,p.status,p.metadata,
  p.submitted_at,p.reviewed_at,p.reviewed_by,p.review_reason,p.current_review_version_id,p.approved_review_version_id,p.created_at,p.updated_at,
  (SELECT v.status FROM public.product_review_versions v WHERE v.product_id=p.id AND v.status IN ('approved','rejected') ORDER BY v.reviewed_at DESC NULLS LAST,v.version DESC,v.id DESC LIMIT 1) AS latest_review_status
 FROM public.products p WHERE p.store_id=(SELECT ido_store_catalog.shop());
CREATE OR REPLACE VIEW ido_store_catalog.product_variants WITH (security_barrier=true) AS
 SELECT v.id,v.product_id,v.name,v.sku,v.barcode,v.image_url,v.attributes,v.price,v.price_version,v.price_updated_at,
  v.stock,v.low_stock_threshold,v.weight_grams,v.manufacturing_spec,v.created_at,v.updated_at
 FROM public.product_variants v JOIN public.products p ON p.id=v.product_id WHERE p.store_id=(SELECT ido_store_catalog.shop());
CREATE OR REPLACE VIEW ido_store_catalog.inventory_movements WITH (security_barrier=true) AS
 SELECT m.id,m.store_id,m.product_id,m.variant_id,m.event_type,m.previous_stock,m.new_stock,m.delta,m.source,m.reason,
  jsonb_build_object('product_name',m.metadata->'product_name','variant_name',m.metadata->'variant_name','sku',m.metadata->'sku') metadata,m.created_at
 FROM public.inventory_movements m JOIN ido_management_ops.actor('store.inventory.read') a ON a.store_id=m.store_id;
GRANT SELECT ON ido_store_catalog.products,ido_store_catalog.product_variants,ido_store_catalog.inventory_movements TO :"operations_role";

CREATE OR REPLACE VIEW ido_catalog_review.products WITH (security_barrier=true) AS
 SELECT p.id,p.store_id,p.sku,p.name,p.category,p.description,p.cover_url,p.base_price,p.customizable,p.status,
  p.submitted_at,p.reviewed_at,p.review_reason,p.current_review_version_id,p.updated_at,
  p.category_id,p.brand_id,p.ip_license_id,p.gallery,p.resource_type,p.currency,p.catalog_attributes,p.customization_schema,p.metadata
 FROM public.products p WHERE EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.catalog.read'));
CREATE OR REPLACE VIEW ido_catalog_review.stores WITH (security_barrier=true) AS
 SELECT s.id,s.name FROM public.stores s WHERE EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.catalog.read'));
CREATE OR REPLACE VIEW ido_catalog_review.product_variants WITH (security_barrier=true) AS
 SELECT v.id,v.product_id,v.name,v.sku,v.price,v.created_at,v.stock,v.attributes,v.image_url,v.manufacturing_spec
 FROM public.product_variants v WHERE EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.catalog.read'));
CREATE OR REPLACE VIEW ido_catalog_review.product_review_versions WITH (security_barrier=true) AS
 SELECT v.id,v.product_id,v.store_id,v.status,jsonb_build_object('product',jsonb_build_object(
  'id',p.value->'id','store_id',p.value->'store_id','sku',p.value->'sku','name',p.value->'name','category',p.value->'category',
  'category_id',p.value->'category_id','brand_id',p.value->'brand_id','ip_license_id',p.value->'ip_license_id',
  'resource_type',p.value->'resource_type','currency',p.value->'currency','gallery',p.value->'gallery',
  'catalog_attributes',p.value->'catalog_attributes','metadata',p.value->'metadata',
  'description',p.value->'description','cover_url',p.value->'cover_url','base_price',p.value->'base_price','customizable',p.value->'customizable',
  'customization_schema',coalesce(p.value->'customization_schema','{}'::jsonb)),
  'variants',coalesce(v.snapshot->'variants','[]'::jsonb)) AS snapshot
 FROM public.product_review_versions v JOIN public.products item ON item.current_review_version_id=v.id AND item.store_id=v.store_id AND item.id=v.product_id
 CROSS JOIN LATERAL (SELECT v.snapshot->'product' AS value) p
 WHERE EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.catalog.read'));
GRANT SELECT ON ido_catalog_review.products,ido_catalog_review.stores,ido_catalog_review.product_variants,ido_catalog_review.product_review_versions TO :"operations_role";
-- management-variants.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.setup.db') OR NOT EXISTS(SELECT FROM pg_namespace n JOIN pg_roles r
 ON r.rolname=current_setting('ido.setup.ops') WHERE n.nspname='ido_store_catalog' AND n.nspowner=current_user::regrole
 AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)
 OR EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) acl
 WHERE n.nspname='public' AND acl.privilege_type='CREATE' AND NOT EXISTS(SELECT FROM pg_roles r WHERE r.oid=acl.grantee AND
 (r.rolsuper OR r.oid=n.nspowner OR r.oid=(SELECT datdba FROM pg_database WHERE datname=current_database()) OR r.rolname='pg_database_owner')))
 THEN RAISE EXCEPTION 'Incorrect catalog writer binding'; END IF;
END $guard$;

CREATE OR REPLACE FUNCTION ido_store_catalog.change_variants(command text, product_id uuid, variant_id uuid, expected text,
  idem uuid, fingerprint text, historical text, candidates jsonb)
RETURNS TABLE(outcome text,item jsonb,replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $function$
<<request>>
DECLARE actor record; product public.products%ROWTYPE; old public.product_variants%ROWTYPE; saved public.product_variants%ROWTYPE;
 prior public.product_mutation_idempotency%ROWTYPE; entry jsonb; result jsonb; items jsonb:='[]'; skipped integer:=0;
 old_stock integer; event_name text; note text; stamp timestamptz; source text; baseline_variant_price numeric; next_variant_price numeric;
 live_product jsonb; base_product jsonb; live_variants jsonb; base_variants jsonb; live_template jsonb; prior_snap jsonb;
 staged_new jsonb:='[]'; staged_entry jsonb; pending_change boolean; approved_version uuid; current_version uuid; next_version integer;
 new_vid uuid; new_pver uuid; stamped_ms text; stamped_us text; cand_sku text; cand_barcode text;
BEGIN
 IF command IS NULL OR command NOT IN ('variant.create','variant.update','variant.generate','variant.delete') OR idem IS NULL OR product_id IS NULL
 OR fingerprint IS NULL OR fingerprint!~'^[a-f0-9]{64}$' OR historical IS NULL OR historical!~'^[a-f0-9]{64}$'
 OR (command IN ('variant.update','variant.delete'))<>(variant_id IS NOT NULL AND expected IS NOT NULL) OR jsonb_typeof(candidates) IS DISTINCT FROM 'array'
 OR (command='variant.delete' AND jsonb_array_length(candidates)<>0)
 OR (command IN ('variant.create','variant.update') AND jsonb_array_length(candidates)<>1)
 OR (command='variant.generate' AND jsonb_array_length(candidates) NOT BETWEEN 1 AND 100)
 THEN RAISE invalid_parameter_value; END IF;
 SELECT * INTO actor FROM ido_management_ops.actor('store.variants.manage');
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb,false;RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor.actor_id||':'||command||':'||idem,0));
 SELECT * INTO prior FROM public.product_mutation_idempotency m WHERE m.actor_id=actor.actor_id AND m.action=command AND m.idempotency_key=idem;
 IF FOUND THEN
   IF prior.store_id<>actor.store_id OR prior.product_id IS DISTINCT FROM product_id OR prior.request_fingerprint NOT IN (fingerprint,historical)
   THEN RETURN QUERY SELECT 'conflict',NULL::jsonb,false;ELSE RETURN QUERY SELECT 'ok',prior.response_payload,true; END IF;RETURN;
 END IF;
 SELECT p.* INTO product FROM public.products p WHERE p.id=product_id AND p.store_id=actor.store_id FOR UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb,false;RETURN; END IF;
 IF product.status='suspended' OR (product.status='pending_review' AND command<>'variant.update') THEN RETURN QUERY SELECT 'locked',NULL::jsonb,false;RETURN; END IF;
 IF product.status='active' AND command IN ('variant.create','variant.generate') THEN
   -- Active products stage new/generated SKUs into a pending product_review_versions snapshot; they never write live product_variants until platform approval.
   SELECT coalesce(jsonb_object_agg(k,CASE WHEN k=ANY(ARRAY['created_at','updated_at','submitted_at','reviewed_at','price_updated_at']) AND v<>'null'::jsonb
     THEN to_jsonb(to_char((v#>>'{}')::timestamptz AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ELSE v END),'{}'::jsonb) INTO live_product
   FROM jsonb_each(to_jsonb(product)) AS e(k,v)
   WHERE k=ANY(ARRAY['id','store_id','sku','name','category','category_id','brand_id','ip_license_id','catalog_attributes','resource_type','description',
     'cover_url','gallery','base_price','currency','delivery_min_days','delivery_max_days','after_sales_summary','shipping_method','shipping_fee','price_version',
     'customizable','customization_schema','status','metadata','reviewed_by','review_reason','current_review_version_id','approved_review_version_id',
     'created_at','updated_at','submitted_at','reviewed_at','price_updated_at']);
   SELECT coalesce(jsonb_agg(jsonb_build_object(
     'id',v.id,'product_id',v.product_id,'name',v.name,'sku',v.sku,'barcode',v.barcode,'image_url',v.image_url,'attributes',v.attributes,
     'price',v.price,'price_version',v.price_version,'stock',v.stock,'low_stock_threshold',v.low_stock_threshold,'weight_grams',v.weight_grams,
     'manufacturing_spec',v.manufacturing_spec,
     'price_updated_at',to_char(v.price_updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
     'created_at',to_char(v.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
     'updated_at',to_char(v.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ORDER BY v.created_at,v.id),'[]'::jsonb)
   INTO live_variants FROM public.product_variants v WHERE v.product_id=product.id;
   SELECT (SELECT jsonb_object_agg(f.key,CASE WHEN col.typname IN ('timestamptz','timestamp') AND f.value<>'null' THEN '{}'::jsonb ELSE f.value END)
     FROM public.product_templates t CROSS JOIN LATERAL jsonb_each(to_jsonb(t)) f
     JOIN pg_attribute att ON att.attrelid='public.product_templates'::regclass AND att.attname=f.key
     JOIN pg_type col ON col.oid=att.atttypid WHERE t.store_id=product.store_id AND t.product_id=product.id) INTO live_template;
   approved_version:=product.approved_review_version_id;
   pending_change:=product.current_review_version_id IS NOT NULL AND product.current_review_version_id IS DISTINCT FROM approved_version;
   base_product:=live_product;
   base_variants:=live_variants;
   IF pending_change THEN
     SELECT rv.snapshot INTO prior_snap FROM public.product_review_versions rv
     WHERE rv.id=product.current_review_version_id AND rv.product_id=product.id AND rv.status='pending';
     IF prior_snap IS NOT NULL THEN
       IF jsonb_typeof(prior_snap->'product')='object' THEN base_product:=prior_snap->'product'; END IF;
       IF jsonb_typeof(prior_snap->'variants')='array' THEN base_variants:=prior_snap->'variants'; END IF;
     END IF;
   END IF;
   stamp:=clock_timestamp();
   stamped_ms:=to_char(stamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
   stamped_us:=to_char(stamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
   FOR entry IN SELECT value FROM jsonb_array_elements(candidates) LOOP
     IF jsonb_typeof(entry->'name') IS DISTINCT FROM 'string' OR char_length(btrim(entry->>'name')) NOT BETWEEN 1 AND 100 OR
      char_length(entry->>'sku')>80 OR char_length(entry->>'barcode')>80 OR
      (entry->>'image_url' IS NOT NULL AND (char_length(entry->>'image_url')>2048 OR (entry->>'image_url'!~*'^https://[^[:space:]]+$' AND entry->>'image_url'!~'^/[A-Za-z0-9._~!$&''()*+,;=:@%/-]+([?][A-Za-z0-9._~!$&''()*+,;=:@%/?-]+)?$'))) OR
      jsonb_typeof(entry->'price') IS DISTINCT FROM 'number' OR (entry->>'price')::numeric NOT BETWEEN 0 AND 99999999 OR
      jsonb_typeof(entry->'stock') IS DISTINCT FROM 'number' OR (entry->>'stock')::integer NOT BETWEEN 0 AND 1000000 OR
      jsonb_typeof(entry->'low_stock_threshold') IS DISTINCT FROM 'number' OR (entry->>'low_stock_threshold')::integer NOT BETWEEN 0 AND 1000000 OR
      (entry->>'weight_grams')::integer NOT BETWEEN 0 AND 10000000 OR jsonb_typeof(entry->'attributes') IS DISTINCT FROM 'object'
      OR jsonb_typeof(entry->'manufacturing_spec') IS DISTINCT FROM 'object' THEN RAISE invalid_parameter_value; END IF;
     cand_sku:=nullif(lower(btrim(coalesce(entry->>'sku',''))),'');
     cand_barcode:=nullif(lower(btrim(coalesce(entry->>'barcode',''))),'');
     IF entry->'attributes'<>'{}'::jsonb AND EXISTS(
       SELECT 1 FROM jsonb_array_elements(base_variants||staged_new) existing_v WHERE existing_v->'attributes'=entry->'attributes'
     ) THEN
       IF command='variant.generate' THEN skipped:=skipped+1; CONTINUE;
       ELSE RETURN QUERY SELECT 'duplicate',NULL::jsonb,false; RETURN; END IF;
     END IF;
     IF (cand_sku IS NOT NULL AND EXISTS(SELECT 1 FROM jsonb_array_elements(base_variants||staged_new) existing_v WHERE lower(btrim(coalesce(existing_v->>'sku','')))=cand_sku))
       OR (cand_barcode IS NOT NULL AND EXISTS(SELECT 1 FROM jsonb_array_elements(base_variants||staged_new) existing_v WHERE lower(btrim(coalesce(existing_v->>'barcode','')))=cand_barcode))
     THEN RETURN QUERY SELECT 'duplicate',NULL::jsonb,false; RETURN; END IF;
     IF jsonb_array_length(base_variants)+jsonb_array_length(staged_new)>=500 THEN
       RETURN QUERY SELECT 'limit',NULL::jsonb,false; RETURN;
     END IF;
     new_vid:=gen_random_uuid();
     new_pver:=gen_random_uuid();
     staged_entry:=jsonb_build_object(
       'id',new_vid,'product_id',product.id,'name',entry->>'name','sku',entry->>'sku','barcode',entry->>'barcode','image_url',entry->>'image_url',
       'attributes',entry->'attributes','price',(entry->>'price')::numeric,'stock',(entry->>'stock')::integer,
       'low_stock_threshold',(entry->>'low_stock_threshold')::integer,'weight_grams',(entry->>'weight_grams')::integer,
       'manufacturing_spec',entry->'manufacturing_spec','price_version',new_pver,
       'price_updated_at',stamped_ms,'created_at',stamped_ms,'updated_at',stamped_us);
     staged_new:=staged_new||jsonb_build_array(staged_entry);
   END LOOP;
   IF jsonb_array_length(staged_new)=0 THEN
     item:=jsonb_build_object('items','[]'::jsonb,'skipped',skipped);
     INSERT INTO public.product_mutation_idempotency(actor_id,store_id,action,idempotency_key,request_fingerprint,product_id,response_payload)
     VALUES(actor.actor_id,actor.store_id,command,idem,fingerprint,product.id,item);
     outcome:='ok';replayed:=false;RETURN NEXT;RETURN;
   END IF;
   SELECT coalesce(max(v.version),0)+1 INTO next_version FROM public.product_review_versions v WHERE v.product_id=product.id;
   IF pending_change THEN
     UPDATE public.product_review_versions v SET status='withdrawn' WHERE v.id=product.current_review_version_id AND v.product_id=product.id AND v.status='pending';
   END IF;
   IF approved_version IS NULL THEN
     INSERT INTO public.product_review_versions(product_id,store_id,version,status,snapshot,submitted_by,submitted_at,reviewed_by,reviewed_at)
     VALUES(product.id,actor.store_id,next_version,'approved',jsonb_build_object('product',live_product,'variants',live_variants,'template',live_template),actor.actor_id,product.created_at,product.reviewed_by,product.reviewed_at)
     RETURNING id INTO approved_version;
     next_version:=next_version+1;
   END IF;
   INSERT INTO public.product_review_versions(product_id,store_id,version,base_version_id,status,snapshot,submitted_by,submitted_at)
   VALUES(product.id,actor.store_id,next_version,approved_version,'pending',
     jsonb_build_object('product',base_product||jsonb_build_object('status','pending_review','submitted_at',stamped_ms),'variants',base_variants||staged_new,'template',live_template),
     actor.actor_id,stamp)
   RETURNING id INTO current_version;
   UPDATE public.products p SET current_review_version_id=current_version,approved_review_version_id=approved_version,review_reason=NULL,updated_at=now() WHERE p.id=product.id;
   SELECT coalesce(jsonb_agg(elem||jsonb_build_object('review_status','pending_review','review_version_id',current_version)),'[]'::jsonb) INTO items
   FROM jsonb_array_elements(staged_new) elem;
   item:=CASE WHEN command='variant.generate' THEN jsonb_build_object('items',items,'skipped',skipped,'review_status','pending_review','review_version_id',current_version) ELSE items->0 END;
   INSERT INTO public.product_mutation_idempotency(actor_id,store_id,action,idempotency_key,request_fingerprint,product_id,response_payload)
   VALUES(actor.actor_id,actor.store_id,command,idem,fingerprint,product.id,item);
   outcome:='ok';replayed:=false;RETURN NEXT;RETURN;
 END IF;
 IF command IN ('variant.update','variant.delete') THEN
   SELECT v.* INTO old FROM public.product_variants v WHERE v.id=variant_id AND v.product_id=product.id FOR UPDATE;
   IF NOT FOUND THEN RETURN QUERY SELECT 'variant',NULL::jsonb,false;RETURN; END IF;
   IF to_char(old.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')<>expected
   THEN RETURN QUERY SELECT 'stale',NULL::jsonb,false;RETURN; END IF;
   IF command='variant.delete' THEN
     IF EXISTS(SELECT FROM public.inventory_movements m WHERE m.variant_id=old.id) OR EXISTS(SELECT FROM public.order_items i WHERE i.variant_id=old.id)
     THEN RETURN QUERY SELECT 'has_history',NULL::jsonb,false;
     ELSIF product.status IN ('draft','rejected') THEN
       DELETE FROM public.cart_items WHERE variant_id=old.id;
       DELETE FROM public.product_variants WHERE id=old.id AND product_id=product.id;
       item:=jsonb_build_object('id',old.id);
       INSERT INTO public.product_mutation_idempotency(actor_id,store_id,action,idempotency_key,request_fingerprint,product_id,response_payload)
       VALUES(actor.actor_id,actor.store_id,command,idem,fingerprint,product.id,item);
       outcome:='ok';replayed:=false;RETURN NEXT;RETURN;
     ELSE RETURN QUERY SELECT 'retained',NULL::jsonb,false; END IF;
     RETURN;
   END IF;
   old_stock:=old.stock;
 END IF;
 FOR entry IN SELECT value FROM jsonb_array_elements(candidates) LOOP
   IF jsonb_typeof(entry->'name') IS DISTINCT FROM 'string' OR char_length(btrim(entry->>'name')) NOT BETWEEN 1 AND 100 OR
    char_length(entry->>'sku')>80 OR char_length(entry->>'barcode')>80 OR
    (entry->>'image_url' IS NOT NULL AND (char_length(entry->>'image_url')>2048 OR (entry->>'image_url'!~*'^https://[^[:space:]]+$' AND entry->>'image_url'!~'^/[A-Za-z0-9._~!$&''()*+,;=:@%/-]+([?][A-Za-z0-9._~!$&''()*+,;=:@%/?-]+)?$'))) OR
    jsonb_typeof(entry->'price') IS DISTINCT FROM 'number' OR (entry->>'price')::numeric NOT BETWEEN 0 AND 99999999 OR
    jsonb_typeof(entry->'stock') IS DISTINCT FROM 'number' OR (entry->>'stock')::integer NOT BETWEEN 0 AND 1000000 OR
    jsonb_typeof(entry->'low_stock_threshold') IS DISTINCT FROM 'number' OR (entry->>'low_stock_threshold')::integer NOT BETWEEN 0 AND 1000000 OR
    (entry->>'weight_grams')::integer NOT BETWEEN 0 AND 10000000 OR jsonb_typeof(entry->'attributes') IS DISTINCT FROM 'object'
    OR jsonb_typeof(entry->'manufacturing_spec') IS DISTINCT FROM 'object' THEN RAISE invalid_parameter_value; END IF;
   IF command='variant.update' AND product.status='pending_review' AND (
    old.name IS DISTINCT FROM (entry->>'name') OR old.sku IS DISTINCT FROM (entry->>'sku') OR old.barcode IS DISTINCT FROM (entry->>'barcode')
    OR old.image_url IS DISTINCT FROM (entry->>'image_url') OR old.attributes IS DISTINCT FROM (entry->'attributes')
    OR old.price IS DISTINCT FROM (entry->>'price')::numeric OR old.weight_grams IS DISTINCT FROM (entry->>'weight_grams')::integer
    OR (coalesce(old.manufacturing_spec,'{}'::jsonb) - 'sale_paused' - 'pre_pause_stock') IS DISTINCT FROM (coalesce(entry->'manufacturing_spec','{}'::jsonb) - 'sale_paused' - 'pre_pause_stock')
   ) THEN RETURN QUERY SELECT 'locked',NULL::jsonb,false;RETURN; END IF;
   IF command='variant.update' AND product.status='active' THEN
    next_variant_price:=(entry->>'price')::numeric;
    baseline_variant_price:=NULL;
    IF product.approved_review_version_id IS NOT NULL THEN
      SELECT nullif(elem->>'price','')::numeric INTO baseline_variant_price
      FROM public.product_review_versions rv,
        LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(rv.snapshot->'variants')='array' THEN rv.snapshot->'variants' ELSE '[]'::jsonb END) elem
      WHERE rv.id=product.approved_review_version_id AND rv.product_id=product.id AND elem->>'id'=old.id::text LIMIT 1;
    END IF;
    IF old.name IS DISTINCT FROM (entry->>'name') OR old.sku IS DISTINCT FROM (entry->>'sku') OR old.barcode IS DISTINCT FROM (entry->>'barcode')
     OR old.image_url IS DISTINCT FROM (entry->>'image_url') OR old.attributes IS DISTINCT FROM (entry->'attributes')
     OR old.weight_grams IS DISTINCT FROM (entry->>'weight_grams')::integer
     OR (coalesce(old.manufacturing_spec,'{}'::jsonb) - 'sale_paused' - 'pre_pause_stock') IS DISTINCT FROM (coalesce(entry->'manufacturing_spec','{}'::jsonb) - 'sale_paused' - 'pre_pause_stock')
     OR (next_variant_price IS DISTINCT FROM old.price AND (baseline_variant_price IS NULL OR baseline_variant_price<=0 OR next_variant_price<=0 OR abs(next_variant_price-baseline_variant_price) > baseline_variant_price * 0.200000001))
    THEN RETURN QUERY SELECT 'review_required',NULL::jsonb,false;RETURN; END IF;
   END IF;
   IF command='variant.generate' AND entry->'attributes'<>'{}'::jsonb AND EXISTS(SELECT FROM public.product_variants v
      WHERE v.product_id=product.id AND v.attributes=entry->'attributes') THEN skipped:=skipped+1;CONTINUE; END IF;
   stamp:=clock_timestamp();
   IF command='variant.update' THEN
     UPDATE public.product_variants v SET name=entry->>'name',sku=entry->>'sku',barcode=entry->>'barcode',image_url=entry->>'image_url',
      attributes=entry->'attributes',price=(entry->>'price')::numeric,stock=(entry->>'stock')::integer,low_stock_threshold=(entry->>'low_stock_threshold')::integer,
      weight_grams=(entry->>'weight_grams')::integer,manufacturing_spec=entry->'manufacturing_spec',updated_at=stamp,
      price_version=CASE WHEN old.price<>(entry->>'price')::numeric THEN gen_random_uuid() ELSE old.price_version END,
      price_updated_at=CASE WHEN old.price<>(entry->>'price')::numeric THEN stamp ELSE old.price_updated_at END
     WHERE v.id=old.id RETURNING v.* INTO STRICT saved;
   ELSE
     INSERT INTO public.product_variants(id,product_id,name,sku,barcode,image_url,attributes,price,stock,low_stock_threshold,weight_grams,manufacturing_spec)
     VALUES(gen_random_uuid(),product.id,entry->>'name',entry->>'sku',entry->>'barcode',entry->>'image_url',entry->'attributes',(entry->>'price')::numeric,
      (entry->>'stock')::integer,(entry->>'low_stock_threshold')::integer,(entry->>'weight_grams')::integer,entry->'manufacturing_spec') RETURNING * INTO saved;
   END IF;
   IF saved.stock IS DISTINCT FROM old_stock THEN
     event_name:=CASE WHEN old_stock IS NULL THEN 'initial' WHEN saved.stock>old_stock THEN 'increase' ELSE 'decrease' END;
     source:=CASE WHEN command='variant.generate' THEN 'variant_generation' ELSE 'manual' END;
     note:=CASE command WHEN 'variant.generate' THEN '批量生成商品规格' WHEN 'variant.update' THEN '商家编辑规格库存' ELSE '新增商品规格' END;
     INSERT INTO public.inventory_movements(store_id,product_id,variant_id,event_type,previous_stock,new_stock,delta,source,reason,created_by,metadata)
     VALUES(actor.store_id,product.id,saved.id,event_name,old_stock,saved.stock,saved.stock-coalesce(old_stock,0),source,note,actor.actor_id,
      jsonb_build_object('sku',saved.sku,'variant_name',saved.name,'product_name',product.name));
   END IF;
   result:=jsonb_build_object('id',saved.id,'product_id',saved.product_id,'name',saved.name,'sku',saved.sku,'barcode',saved.barcode,
     'image_url',saved.image_url,'attributes',saved.attributes,'price',saved.price,'stock',saved.stock,'low_stock_threshold',saved.low_stock_threshold,
     'weight_grams',saved.weight_grams,'manufacturing_spec',saved.manufacturing_spec,'price_version',saved.price_version,
     'price_updated_at',to_char(saved.price_updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
     'created_at',to_char(saved.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
     'updated_at',to_char(saved.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
   items:=items||jsonb_build_array(result);
 END LOOP;
 IF jsonb_array_length(items)>0 AND (command<>'variant.update' OR old.attributes IS DISTINCT FROM saved.attributes OR (coalesce(old.manufacturing_spec,'{}'::jsonb) - 'sale_paused' - 'pre_pause_stock') IS DISTINCT FROM (coalesce(saved.manufacturing_spec,'{}'::jsonb) - 'sale_paused' - 'pre_pause_stock')) THEN
   UPDATE public.product_templates t SET status='draft',version=t.version+1,updated_at=now()
   WHERE t.store_id=actor.store_id AND t.product_id=product.id AND t.status='active';
 END IF;
 item:=CASE WHEN command='variant.generate' THEN jsonb_build_object('items',items,'skipped',skipped) ELSE result END;
 INSERT INTO public.product_mutation_idempotency(actor_id,store_id,action,idempotency_key,request_fingerprint,product_id,response_payload)
 VALUES(actor.actor_id,actor.store_id,command,idem,fingerprint,product.id,item);
 outcome:='ok';replayed:=false;RETURN NEXT;
EXCEPTION WHEN unique_violation THEN RETURN QUERY SELECT 'duplicate',NULL::jsonb,false;
 WHEN raise_exception THEN
  IF SQLERRM='PRODUCT_VARIANT_LIMIT_EXCEEDED' THEN RETURN QUERY SELECT 'limit',NULL::jsonb,false; ELSE RAISE; END IF;
END $function$;
REVOKE ALL ON FUNCTION ido_store_catalog.change_variants(text,uuid,uuid,text,uuid,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_store_catalog.change_variants(text,uuid,uuid,text,uuid,text,text,jsonb) TO :"operations_role";
-- management-publications.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.setup.db') OR NOT EXISTS (
  SELECT FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_setting('ido.setup.ops')
  WHERE n.nspname='ido_management_ops' AND n.nspowner=current_user::regrole AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)
 OR EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) p
  WHERE n.nspname='public' AND p.privilege_type='CREATE' AND p.grantee NOT IN (n.nspowner,current_user::regrole::oid))
 THEN RAISE EXCEPTION 'Unexpected publication review target'; END IF;
END $guard$;

CREATE OR REPLACE VIEW ido_management_ops.creation_projects WITH(security_barrier=true) AS
 SELECT c.id,c.user_id,c.public_title,c.public_body,c.cover_asset_ref,c.video_asset_ref,c.publication_status,c.moderation_status,
 c.publication_version,c.publication_policy_decision,c.updated_at,
 (SELECT p.display_name FROM public.profiles p WHERE p.id=c.user_id) AS author_name
 FROM public.creation_projects c
 WHERE c.publication_status<>'draft' AND EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.publications.read'));
CREATE OR REPLACE VIEW ido_management_ops.content_publication_appeals WITH(security_barrier=true) AS
 SELECT a.id,a.status,a.reason,a.creation_id,a.created_at FROM public.content_publication_appeals a
 WHERE a.status='pending' AND EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.publications.read'));
CREATE OR REPLACE VIEW ido_management_ops.platform_content_settings WITH(security_barrier=true) AS
 SELECT singleton,require_publication_review,version,updated_at FROM public.platform_content_settings
 WHERE EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.publications.read'));
GRANT SELECT ON ido_management_ops.creation_projects,ido_management_ops.content_publication_appeals,ido_management_ops.platform_content_settings TO :"operations_role";

CREATE OR REPLACE FUNCTION ido_management_ops.review_publication(kind text, target uuid, decision text, note text, idem text, fp text, expected integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE reviewer uuid; work public.creation_projects%ROWTYPE; appeal public.content_publication_appeals%ROWTYPE;
 event public.content_publication_events%ROWTYPE; audit public.platform_admin_audit_events%ROWTYPE;
 event_key text; audit_key text; before_state jsonb; after_state jsonb; next_status text; old_status text; stamp timestamptz;
BEGIN
 SELECT actor_id INTO reviewer FROM ido_management_ops.platform_actor('platform.publications.review');
 IF reviewer IS NULL THEN RAISE EXCEPTION 'PUBLICATION_REVIEW_DENIED'; END IF;
 IF kind IS NULL OR kind NOT IN ('review','appeal') OR decision IS NULL OR decision NOT IN ('approve','reject') OR target IS NULL
  OR note IS NULL OR length(btrim(note)) NOT BETWEEN 1 AND 500 OR idem IS NULL OR length(idem) NOT BETWEEN 1 AND 200
  OR fp IS NULL OR fp !~ '^[a-f0-9]{64}$' OR expected<0 THEN RAISE EXCEPTION 'PUBLICATION_INPUT'; END IF;
 event_key:=CASE WHEN kind='review' THEN 'content-publication-review' ELSE 'content-publication-appeal-review' END;
 audit_key:=event_key||'-audit:'||reviewer::text||':'||idem;
 event_key:=event_key||':'||reviewer::text||':'||idem;
 PERFORM pg_advisory_xact_lock(hashtextextended(event_key,0));
 SELECT * INTO event FROM public.content_publication_events e WHERE e.source_event_key=event_key;
 SELECT * INTO audit FROM public.platform_admin_audit_events a WHERE a.source_event_key=audit_key;
 IF event.id IS NOT NULL THEN
  IF event.request_fingerprint<>fp OR event.actor_id<>reviewer OR event.action<>kind||'_'||decision OR
   (kind='review' AND event.creation_id<>target) THEN RAISE EXCEPTION 'PUBLICATION_KEY_CONFLICT'; END IF;
  IF audit.id IS NULL OR audit.actor_id<>reviewer OR audit.permission<>'platform.content.moderate' OR audit.action<>'content_publication.'||event.action
   OR audit.resource_type<>'content_creation' OR audit.resource_id<>event.creation_id::text
   OR audit.before_state->>'publication_status' IS DISTINCT FROM event.from_status OR audit.after_state->>'publication_status' IS DISTINCT FROM event.to_status
   OR audit.metadata->>'content_event_id' IS DISTINCT FROM event.id::text OR audit.metadata->>'request_fingerprint' IS DISTINCT FROM fp
   OR (kind='appeal' AND audit.after_state->>'appeal_id' IS DISTINCT FROM target::text) THEN RAISE EXCEPTION 'PUBLICATION_AUDIT_CONFLICT'; END IF;
  IF kind='appeal' THEN SELECT * INTO appeal FROM public.content_publication_appeals WHERE id=target;
  ELSE SELECT * INTO work FROM public.creation_projects WHERE id=target; END IF;
 ELSE
  IF audit.id IS NOT NULL THEN RAISE EXCEPTION 'PUBLICATION_AUDIT_CONFLICT'; END IF;
  IF kind='appeal' THEN
   SELECT * INTO appeal FROM public.content_publication_appeals WHERE id=target FOR UPDATE;
   IF appeal.id IS NULL OR appeal.status<>'pending' THEN RAISE EXCEPTION 'PUBLICATION_STATE_CONFLICT'; END IF;
  END IF;
  SELECT * INTO work FROM public.creation_projects WHERE id=CASE WHEN kind='review' THEN target ELSE appeal.creation_id END FOR UPDATE;
  old_status:=CASE WHEN kind='review' THEN 'pending_review' ELSE 'rejected' END;
  IF work.id IS NULL OR work.publication_status<>old_status OR (kind='review' AND expected IS NOT NULL AND work.publication_version<>expected)
   OR (kind='appeal' AND work.publication_version<>appeal.publication_version) THEN RAISE EXCEPTION 'PUBLICATION_STATE_CONFLICT'; END IF;
  IF decision='approve' THEN
   IF work.content_kind='video' AND nullif(work.video_asset_ref,'') IS NULL THEN RAISE EXCEPTION 'PUBLICATION_VIDEO_REQUIRED'; END IF;
   IF nullif(work.video_asset_ref,'') IS NOT NULL THEN
    PERFORM a.id FROM public.creation_assets a WHERE a.project_id=work.id AND a.url=work.video_asset_ref AND a.asset_type='video' ORDER BY a.id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PUBLICATION_VIDEO_CONFLICT'; END IF;
   END IF;
  END IF;
  stamp:=clock_timestamp(); next_status:=CASE WHEN decision='approve' THEN 'published' ELSE 'rejected' END;
  before_state:=jsonb_build_object('publication_status',old_status,'publication_version',work.publication_version);
  after_state:=jsonb_build_object('publication_status',next_status,'publication_version',work.publication_version);
  IF kind='review' THEN
   UPDATE public.creation_projects SET publication_status=next_status,publication_review_note=note,publication_reviewed_by=reviewer,publication_reviewed_at=stamp,
    published_at=CASE WHEN decision='approve' THEN stamp END,status=CASE WHEN decision='approve' THEN 'published' ELSE 'completed' END,updated_at=stamp
    WHERE id=work.id RETURNING * INTO work;
  ELSE
   UPDATE public.content_publication_appeals SET status=CASE WHEN decision='approve' THEN 'approved' ELSE 'rejected' END,
    reviewed_by=reviewer,reviewed_at=stamp,resolution_note=note,updated_at=stamp WHERE id=target RETURNING * INTO appeal;
   IF decision='approve' THEN UPDATE public.creation_projects SET publication_status=next_status,status='published',published_at=stamp,updated_at=stamp
    WHERE id=work.id RETURNING * INTO work; END IF;
   before_state:=before_state||jsonb_build_object('appeal_id',target,'appeal_status','pending');
   after_state:=after_state||jsonb_build_object('appeal_id',target,'appeal_status',appeal.status);
  END IF;
  INSERT INTO public.content_publication_events(creation_id,actor_id,actor_role,action,from_status,to_status,from_version,to_version,reason,source_event_key,request_fingerprint)
   VALUES(work.id,reviewer,'platform',kind||'_'||decision,old_status,next_status,work.publication_version,work.publication_version,note,event_key,fp) RETURNING * INTO event;
  INSERT INTO public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
   VALUES(reviewer,'platform.content.moderate','content_publication.'||event.action,'content_creation',work.id::text,audit_key,note,before_state,after_state,
    jsonb_build_object('request_fingerprint',fp,'content_event_id',event.id));
  INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
   VALUES(event_key||':notification','notification.content','content',gen_random_uuid(),work.user_id,jsonb_build_object('type','content_publication',
    'title',CASE WHEN kind='appeal' THEN CASE WHEN decision='approve' THEN '你的发布申诉已通过' ELSE '你的发布申诉未通过' END
     ELSE CASE WHEN decision='approve' THEN '你的作品已通过发布审核' ELSE '你的作品发布审核未通过' END END,'body',note,'preference','interaction_enabled',
    'data',jsonb_build_object('creation_id',work.id,'action',decision)||CASE WHEN kind='appeal' THEN jsonb_build_object('appeal_id',target) ELSE '{}'::jsonb END));
  SET CONSTRAINTS public.content_publication_platform_audit_required IMMEDIATE;
  SET CONSTRAINTS public.content_publication_platform_audit_required DEFERRED;
 END IF;
 IF kind='appeal' THEN RETURN to_jsonb(appeal); END IF;
 RETURN jsonb_build_object('id',work.id,'product_id',work.product_id,'public_title',work.public_title,'public_body',work.public_body,'content_kind',work.content_kind,
  'status',work.status,'publication_status',work.publication_status,'moderation_status',work.moderation_status,'visibility',work.visibility,
  'publication_policy_decision',work.publication_policy_decision,'publication_review_note',work.publication_review_note,'publication_version',work.publication_version,
  'cover_asset_ref',work.cover_asset_ref,'video_asset_ref',work.video_asset_ref,'related_product_ids',work.related_product_ids,'published_at',work.published_at,
  'created_at',work.created_at,'updated_at',work.updated_at);
END $fn$;
REVOKE ALL ON FUNCTION ido_management_ops.review_publication(text,uuid,text,text,text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.review_publication(text,uuid,text,text,text,text,integer) TO :"operations_role";
CREATE OR REPLACE FUNCTION ido_management_ops.configure_publications(required boolean, expected integer, note text, idem uuid, fingerprint text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $config$
DECLARE actor uuid; event_key text; prior public.platform_admin_audit_events%ROWTYPE; before_row public.platform_content_settings%ROWTYPE; snapshot jsonb;
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.publications.configure');
 IF actor IS NULL THEN RAISE EXCEPTION 'PUBLICATION_REVIEW_DENIED'; END IF;
 IF required IS NULL OR expected IS NULL OR expected<1 OR note IS NULL OR length(btrim(note)) NOT BETWEEN 1 AND 500 OR idem IS NULL
  OR fingerprint IS NULL OR fingerprint !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'PUBLICATION_INPUT'; END IF;
 event_key:='content-settings:'||actor::text||':'||idem::text;
 PERFORM pg_advisory_xact_lock(hashtextextended(event_key,0));
 SELECT * INTO prior FROM public.platform_admin_audit_events a WHERE a.source_event_key=event_key;
 IF FOUND THEN
  IF prior.actor_id<>actor OR prior.permission<>'platform.content.configure' OR prior.action<>'content.review_policy' OR prior.resource_id<>'global'
   OR prior.metadata->>'fingerprint' IS DISTINCT FROM fingerprint OR prior.metadata->'snapshot' IS DISTINCT FROM prior.after_state THEN RAISE EXCEPTION 'PUBLICATION_KEY_CONFLICT'; END IF;
  RETURN prior.after_state;
 END IF;
 SELECT * INTO before_row FROM public.platform_content_settings WHERE singleton FOR UPDATE;
 IF NOT FOUND OR before_row.version<>expected THEN RAISE EXCEPTION 'PUBLICATION_SETTINGS_CONFLICT'; END IF;
 UPDATE public.platform_content_settings SET require_publication_review=required,version=version+1,updated_at=now() WHERE singleton
  RETURNING jsonb_build_object('require_publication_review',require_publication_review,'version',version,'updated_at',to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) INTO snapshot;
 INSERT INTO public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
  VALUES(actor,'platform.content.configure','content.review_policy','content_settings','global',event_key,note,to_jsonb(before_row),snapshot,jsonb_build_object('fingerprint',fingerprint,'snapshot',snapshot));
 RETURN snapshot;
END $config$;
REVOKE ALL ON FUNCTION ido_management_ops.configure_publications(boolean,integer,text,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.configure_publications(boolean,integer,text,uuid,text) TO :"operations_role";
-- management-categories.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.setup.db') OR NOT EXISTS(SELECT FROM pg_namespace n JOIN pg_roles r
 ON r.rolname=current_setting('ido.setup.ops') WHERE n.nspname='ido_management_ops' AND n.nspowner=current_user::regrole
 AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)
 THEN RAISE EXCEPTION 'Unexpected category governance deployment'; END IF;
END $guard$;

CREATE OR REPLACE VIEW ido_management_ops.managed_categories WITH (security_barrier=true) AS
 SELECT c.id,c.name,c.slug,c.allows_products,c.status,c.sort_order,
 to_char(c.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') updated_at,
 (SELECT count(*) FROM public.products p WHERE p.category_id=c.id) product_count,
 (SELECT count(*) FROM public.products p WHERE p.category_id=c.id AND p.status='active') live_product_count
 FROM public.product_categories c WHERE current_setting('ido.book.scope',true) IN ('platform.catalog.read','platform.catalog.manage')
 AND EXISTS(SELECT FROM ido_management_ops.platform_actor(current_setting('ido.book.scope',true)));
GRANT SELECT ON ido_management_ops.managed_categories TO :"operations_role";

CREATE OR REPLACE FUNCTION ido_management_ops.change_category(command text,target uuid,payload jsonb,fingerprint text)
RETURNS TABLE(result text,item jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE actor uuid; event_id text; existing public.platform_admin_audit_events%ROWTYPE;
 original jsonb; changed jsonb; wanted_name text; wanted_status text; allowed boolean; priority integer;
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.catalog.manage');
 IF actor IS NULL THEN RETURN QUERY SELECT 'denied',NULL::jsonb; RETURN; END IF;
 IF target IS NULL OR command NOT IN ('create','update') OR fingerprint IS NULL OR fingerprint !~ '^[0-9a-f]{64}$'
 OR nullif(trim(payload->>'reason'),'') IS NULL OR nullif(payload->>'idempotencyKey','')::uuid IS NULL THEN
 RETURN QUERY SELECT 'invalid',NULL::jsonb; RETURN; END IF;
 event_id:='category:'||(payload->>'idempotencyKey')::uuid;
 PERFORM pg_advisory_xact_lock(hashtextextended(event_id,0));
 SELECT * INTO existing FROM public.platform_admin_audit_events WHERE source_event_key=event_id;
 IF FOUND THEN
  IF existing.actor_id IS DISTINCT FROM actor OR existing.resource_type IS DISTINCT FROM 'product_category'
   OR existing.resource_id IS DISTINCT FROM target::text OR existing.action IS DISTINCT FROM 'product_category.'||command
   OR existing.metadata->>'fingerprint' IS DISTINCT FROM fingerprint THEN RETURN QUERY SELECT 'conflict',NULL::jsonb; RETURN; END IF;
  SELECT to_jsonb(v) INTO changed FROM ido_management_ops.managed_categories v WHERE v.id=target;
  RETURN QUERY SELECT CASE WHEN changed IS NULL THEN 'missing' ELSE 'ok' END,changed; RETURN;
 END IF;
 IF command='update' THEN
  PERFORM 1 FROM public.product_categories WHERE id=target FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb; RETURN; END IF;
  SELECT to_jsonb(v) INTO STRICT original FROM ido_management_ops.managed_categories v WHERE v.id=target;
  IF (original->>'updated_at') IS DISTINCT FROM (payload->>'expectedUpdatedAt') THEN RETURN QUERY SELECT 'stale',NULL::jsonb; RETURN; END IF;
 END IF;
 wanted_name:=coalesce(payload->>'name',original->>'name');
 wanted_status:=coalesce(payload->>'status',original->>'status','active');
 allowed:=coalesce((payload->>'allowsProducts')::boolean,(original->>'allows_products')::boolean);
 priority:=coalesce((payload->>'sortOrder')::integer,(original->>'sort_order')::integer);
 IF wanted_name IS NULL OR wanted_status NOT IN ('active','disabled') OR allowed IS NULL OR priority IS NULL THEN RETURN QUERY SELECT 'invalid',NULL::jsonb; RETURN; END IF;
 IF command='update' AND wanted_name<>original->>'name' AND (original->>'product_count')::bigint>0 THEN RETURN QUERY SELECT 'rename',original; RETURN; END IF;
 -- Case-insensitive uniqueness is part of the existing service contract.
 PERFORM pg_advisory_xact_lock(hashtextextended('category-name:'||lower(wanted_name),0));
 IF EXISTS(SELECT FROM public.product_categories c WHERE lower(c.name)=lower(wanted_name) AND (command='create' OR c.id<>target)) THEN RETURN QUERY SELECT 'duplicate',NULL::jsonb; RETURN; END IF;
 IF command='update' AND (original->>'live_product_count')::bigint>0 AND ((wanted_status='disabled' AND original->>'status'='active')
 OR (NOT allowed AND (original->>'allows_products')::boolean)) AND NOT coalesce((payload->>'confirmHidesLiveProducts')::boolean,false) THEN
 RETURN QUERY SELECT 'hide',original; RETURN; END IF;
 BEGIN
  IF command='create' THEN
   INSERT INTO public.product_categories(id,name,slug,allows_products,status,sort_order)
   VALUES(target,wanted_name,payload->>'slug',allowed,'active',priority);
  ELSE
   UPDATE public.product_categories SET name=wanted_name,status=wanted_status,allows_products=allowed,sort_order=priority,updated_at=clock_timestamp() WHERE id=target;
  END IF;
 EXCEPTION WHEN unique_violation THEN RETURN QUERY SELECT 'duplicate',NULL::jsonb; RETURN;
 END;
 SELECT to_jsonb(v) INTO STRICT changed FROM ido_management_ops.managed_categories v WHERE v.id=target;
 INSERT INTO public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
 VALUES(actor,'platform.catalog.manage','product_category.'||command,'product_category',target::text,event_id,payload->>'reason',coalesce(original,'{}'),changed,jsonb_build_object('fingerprint',fingerprint));
 RETURN QUERY SELECT 'ok',changed;
END $fn$;
REVOKE ALL ON FUNCTION ido_management_ops.change_category(text,uuid,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.change_category(text,uuid,jsonb,text) TO :"operations_role";
-- management-fulfillment.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$ BEGIN
 IF EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) acl
 WHERE n.nspname='public' AND acl.privilege_type='CREATE' AND NOT EXISTS(SELECT FROM pg_roles r WHERE r.oid=acl.grantee AND
 (r.rolsuper OR r.oid=n.nspowner OR r.oid=(SELECT datdba FROM pg_database WHERE datname=current_database()) OR r.rolname='pg_database_owner')))
 OR current_database()<>current_setting('ido.setup.db') OR NOT EXISTS(SELECT FROM pg_namespace n JOIN pg_roles r
 ON r.rolname=current_setting('ido.setup.ops') WHERE n.nspname='ido_management_ops' AND n.nspowner=current_user::regrole
 AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)
 THEN RAISE EXCEPTION 'Unexpected fulfillment deployment'; END IF;
END $guard$;

CREATE OR REPLACE FUNCTION ido_management_ops.change_fulfillment(target uuid,input jsonb,fp text)
RETURNS TABLE(outcome text,item jsonb,replayed boolean) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE acting record; txn_key uuid:=(input->>'idempotencyKey')::uuid; command text:=input->>'action';
 parent_id uuid; parent public.orders%ROWTYPE; child public.order_fulfillments%ROWTYPE; prior public.commerce_action_idempotency%ROWTYPE;
 next_state text; rolled text; carrier text:=nullif(input->>'trackingCarrier',''); tracking text:=nullif(input->>'trackingNo','');
 note text:=coalesce(input->>'note',''); stamp timestamptz:=date_trunc('milliseconds',clock_timestamp()); payload jsonb;
BEGIN
 SELECT * INTO acting FROM ido_management_ops.actor('store.fulfillment.manage');
 IF NOT FOUND THEN RETURN QUERY SELECT 'denied',NULL::jsonb,false; RETURN; END IF;
 IF target IS NULL OR txn_key IS NULL OR fp IS NULL OR fp !~ '^[0-9a-f]{64}$' OR length(note)>500
 OR length(carrier)>100 OR length(tracking)>120 THEN RETURN QUERY SELECT 'invalid',NULL::jsonb,false; RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('merchant-action:'||acting.actor_id||':'||txn_key,0));
 SELECT f.order_id INTO parent_id FROM public.order_fulfillments f WHERE f.id=target AND f.store_id=acting.store_id;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb,false; RETURN; END IF;
 SELECT * INTO prior FROM public.commerce_action_idempotency r WHERE r.actor_id=acting.actor_id AND r.scope='merchant_fulfillment' AND r.idempotency_key=txn_key;
 IF FOUND THEN
  IF prior.target_id IS DISTINCT FROM target OR prior.request_fingerprint IS DISTINCT FROM fp THEN RETURN QUERY SELECT 'conflict',NULL::jsonb,false; RETURN; END IF;
  RETURN QUERY SELECT 'ok',prior.response_payload,true; RETURN;
 END IF;
 SELECT * INTO parent FROM public.orders WHERE id=parent_id FOR NO KEY UPDATE;
 IF NOT FOUND OR parent.status IN ('refunded','cancelled') OR parent.payment_status='refunded' THEN RETURN QUERY SELECT 'state',NULL::jsonb,false; RETURN; END IF;
 SELECT * INTO child FROM public.order_fulfillments WHERE id=target AND store_id=acting.store_id AND order_id=parent.id FOR NO KEY UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb,false; RETURN; END IF;
 IF command='complete' THEN RETURN QUERY SELECT 'buyer',NULL::jsonb,false; RETURN; END IF;
 IF command IS NULL OR command NOT IN ('start_processing','ship','update_tracking') THEN RETURN QUERY SELECT 'invalid',NULL::jsonb,false; RETURN; END IF;
 IF command IN ('ship','update_tracking') AND (carrier IS NULL OR tracking IS NULL OR length(tracking)<5) THEN RETURN QUERY SELECT 'tracking',NULL::jsonb,false; RETURN; END IF;
 IF command IN ('start_processing','ship') AND EXISTS(SELECT FROM public.after_sale_requests WHERE fulfillment_id=target AND request_type IN ('cancel_refund','refund_only') AND status IN
 ('pending_merchant','awaiting_consumer','merchant_rejected','pending_platform','awaiting_consumer_return','return_in_transit','inspecting_return','approved_pending_refund','replacement_pending','replacement_shipped','refund_processing','refund_failed')) THEN
 RETURN QUERY SELECT 'cancellation',NULL::jsonb,false; RETURN; END IF;
 IF (command='start_processing' AND child.status<>'paid') OR (command='ship' AND child.status<>'processing') OR (command='update_tracking' AND child.status<>'shipped') THEN
 RETURN QUERY SELECT 'state',NULL::jsonb,false; RETURN; END IF;
 IF command='update_tracking' THEN
  IF child.shipped_at IS NULL OR child.shipped_at < stamp - interval '24 hours' THEN
   RETURN QUERY SELECT 'tracking_window',NULL::jsonb,false; RETURN;
  END IF;
  UPDATE public.order_fulfillments SET version=version+1,merchant_note=CASE WHEN note<>'' THEN note ELSE merchant_note END,status_updated_by=acting.actor_id,updated_at=stamp,
  tracking_carrier=carrier,tracking_no=tracking
  WHERE id=target AND store_id=acting.store_id RETURNING * INTO STRICT child;
  INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
  VALUES('fulfillment.tracking:'||target||':'||txn_key,'notification.fulfillment.status','fulfillment',target,parent.user_id,
  jsonb_build_object('type','store_fulfillment','title','物流信息已更新','body',coalesce(nullif(note,''),'物流单号已更新为 '||carrier||' '||tracking),
  'data',jsonb_build_object('order_id',parent_id,'order_no',parent.order_no,'fulfillment_id',target,'store_id',acting.store_id,'status','shipped'))) ON CONFLICT(event_key) DO NOTHING;
  payload:=to_jsonb(child);
  INSERT INTO public.commerce_action_idempotency(actor_id,scope,target_id,idempotency_key,request_fingerprint,response_payload)
  VALUES(acting.actor_id,'merchant_fulfillment',target,txn_key,fp,payload);
  RETURN QUERY SELECT 'ok',payload,false; RETURN;
 END IF;
 next_state:=CASE WHEN command='ship' THEN 'shipped' ELSE 'processing' END;
 UPDATE public.order_fulfillments SET status=next_state,version=version+1,merchant_note=CASE WHEN note<>'' THEN note ELSE merchant_note END,status_updated_by=acting.actor_id,updated_at=stamp,
 processing_at=CASE WHEN next_state='processing' THEN stamp ELSE processing_at END,
 shipped_at=CASE WHEN next_state='shipped' THEN stamp ELSE shipped_at END,
 tracking_carrier=coalesce(carrier,tracking_carrier),tracking_no=coalesce(tracking,tracking_no)
 WHERE id=target AND store_id=acting.store_id RETURNING * INTO STRICT child;
 -- Same aggregation as rollupOrderFulfillments. The changed row is always active here.
 SELECT CASE WHEN bool_and(f.status IN ('completed','shipped')) THEN 'shipped' ELSE 'processing' END INTO rolled
 FROM public.order_fulfillments f WHERE f.order_id=parent_id AND f.status NOT IN ('cancelled','refunded');
 UPDATE public.orders SET status=rolled,version=version+1,updated_at=stamp,
 processing_at=CASE WHEN rolled='processing' THEN coalesce(processing_at,stamp) ELSE processing_at END,
 shipped_at=CASE WHEN rolled='shipped' THEN coalesce(shipped_at,stamp) ELSE shipped_at END WHERE id=parent_id;
 INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
 VALUES('fulfillment.status:'||target||':'||next_state,'notification.fulfillment.status','fulfillment',target,parent.user_id,
 jsonb_build_object('type','store_fulfillment',
  'title',CASE next_state WHEN 'shipped' THEN '商品已发货' WHEN 'processing' THEN '商家正在备货' ELSE '订单进度已更新' END,
  'body',coalesce(nullif(note,''),CASE next_state WHEN 'shipped' THEN '商家已为您发出商品，请注意查收物流' WHEN 'processing' THEN '商家已接单，正在为您准备商品' ELSE '请打开订单详情查看最新进度' END),
  'data',jsonb_build_object('order_id',parent_id,'order_no',parent.order_no,'fulfillment_id',target,'store_id',acting.store_id,'status',next_state))) ON CONFLICT(event_key) DO NOTHING;
 payload:=to_jsonb(child);
 INSERT INTO public.commerce_action_idempotency(actor_id,scope,target_id,idempotency_key,request_fingerprint,response_payload)
 VALUES(acting.actor_id,'merchant_fulfillment',target,txn_key,fp,payload);
 RETURN QUERY SELECT 'ok',payload,false;
END $fn$;
REVOKE ALL ON FUNCTION ido_management_ops.change_fulfillment(uuid,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.change_fulfillment(uuid,jsonb,text) TO :"operations_role";
CREATE OR REPLACE FUNCTION ido_management_ops.merchant_fulfillments_by_ids(target_ids uuid[])
RETURNS SETOF public.order_fulfillments LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT f.* FROM public.order_fulfillments f
 JOIN ido_management_ops.actor('store.fulfillment.manage') a ON a.store_id=f.store_id
 WHERE f.id=ANY(target_ids);
$$;
REVOKE ALL ON FUNCTION ido_management_ops.merchant_fulfillments_by_ids(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.merchant_fulfillments_by_ids(uuid[]) TO :"operations_role";
-- Convert top-level database timestamps and bigint versions to the legacy HTTP receipt representation.
CREATE OR REPLACE FUNCTION ido_management_ops.order_json(row_data jsonb) RETURNS jsonb
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_object_agg(k,CASE WHEN k='version' THEN to_jsonb(v#>>'{}')
 WHEN right(k,3)='_at' AND jsonb_typeof(v)='string' THEN to_jsonb(to_char((v#>>'{}')::timestamptz AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
 ELSE v END) FROM jsonb_each(row_data) entries(k,v)
$$;
CREATE OR REPLACE FUNCTION ido_management_ops.change_order(target uuid,input jsonb,fp text)
RETURNS TABLE(outcome text,item jsonb,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE principal uuid; intent uuid:=(input->>'idempotencyKey')::uuid; action_name text:=input->>'action'; note_text text:=coalesce(input->>'note','');
 carrier text:=nullif(input->>'trackingCarrier',''); tracking text:=nullif(input->>'trackingNo',''); old_state text; next_state text;
 o public.orders%ROWTYPE; previous public.commerce_action_idempotency%ROWTYPE; line public.order_items%ROWTYPE; stock_after int;
 stamp timestamptz:=date_trunc('milliseconds',clock_timestamp()); payload jsonb;
BEGIN
 SELECT actor_id INTO principal FROM ido_management_ops.platform_actor('platform.orders.manage');
 IF principal IS NULL THEN RETURN QUERY SELECT 'denied',NULL::jsonb,false;RETURN;END IF;
 IF target IS NULL OR intent IS NULL OR fp IS NULL OR fp !~ '^[0-9a-f]{64}$' OR length(note_text)>500 OR length(carrier)>100 OR length(tracking)>120
 THEN RETURN QUERY SELECT 'invalid',NULL::jsonb,false;RETURN;END IF;
 IF action_name IS NULL OR action_name NOT IN('start_processing','ship','cancel') THEN RETURN QUERY SELECT 'denied',NULL::jsonb,false;RETURN;END IF;
 IF action_name='ship' AND (carrier IS NULL OR tracking IS NULL OR length(tracking)<5) THEN RETURN QUERY SELECT 'tracking',NULL::jsonb,false;RETURN;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('order-action:'||principal||':'||intent,0));
 SELECT * INTO previous FROM public.commerce_action_idempotency r WHERE r.actor_id=principal AND r.scope='admin_order' AND r.idempotency_key=intent;
 IF FOUND THEN
  IF previous.target_id IS DISTINCT FROM target OR previous.request_fingerprint IS DISTINCT FROM fp THEN RETURN QUERY SELECT 'conflict',NULL::jsonb,false;
  ELSE RETURN QUERY SELECT 'ok',previous.response_payload,true;END IF;RETURN;
 END IF;
 SELECT * INTO o FROM public.orders WHERE id=target FOR NO KEY UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb,false;RETURN;END IF;
 old_state:=CASE action_name WHEN 'cancel' THEN 'pending_payment' WHEN 'start_processing' THEN 'paid' WHEN 'ship' THEN 'processing' END;
 next_state:=CASE action_name WHEN 'cancel' THEN 'cancelled' WHEN 'start_processing' THEN 'processing' WHEN 'ship' THEN 'shipped' END;
 IF o.status<>old_state OR (action_name='cancel' AND o.payment_status NOT IN('unpaid','failed'))
 OR (action_name<>'cancel' AND o.payment_status<>'paid') THEN RETURN QUERY SELECT 'state',NULL::jsonb,false;RETURN;END IF;
 PERFORM id FROM public.order_fulfillments WHERE order_id=target ORDER BY id FOR NO KEY UPDATE;
 IF action_name IN('start_processing','ship') AND EXISTS(SELECT FROM public.after_sale_requests WHERE order_id=target AND request_type IN ('cancel_refund','refund_only')
 AND status IN ('pending_merchant','awaiting_consumer','merchant_rejected','pending_platform','awaiting_consumer_return','return_in_transit','inspecting_return','approved_pending_refund',
 'replacement_pending','replacement_shipped','refund_processing','refund_failed')) THEN RETURN QUERY SELECT 'cancellation',NULL::jsonb,false;RETURN;END IF;
 IF EXISTS(SELECT FROM public.order_fulfillments WHERE order_id=target AND status NOT IN(old_state,next_state,'completed','cancelled','refunded'))
 THEN RETURN QUERY SELECT 'state',NULL::jsonb,false;RETURN;END IF;
 IF action_name='cancel' THEN
  FOR line IN SELECT * FROM public.order_items WHERE order_id=target AND variant_id IS NOT NULL AND inventory_restored_at IS NULL ORDER BY variant_id,id FOR UPDATE LOOP
   UPDATE public.product_variants SET stock=stock+line.quantity,updated_at=stamp WHERE id=line.variant_id AND product_id=line.product_id RETURNING stock INTO STRICT stock_after;
   INSERT INTO public.inventory_movements(store_id,product_id,variant_id,event_type,previous_stock,new_stock,delta,source,reason,reference_type,reference_id,created_by,metadata)
    VALUES(line.store_id,line.product_id,line.variant_id,'increase',stock_after-line.quantity,stock_after,line.quantity,'order_restore',coalesce(nullif(note_text,''),action_name),'order',target::text,principal,'{}');
   UPDATE public.order_items SET inventory_restored_at=stamp,inventory_restore_reason=coalesce(nullif(note_text,''),action_name) WHERE id=line.id;
  END LOOP;
 END IF;
 UPDATE public.orders SET status=next_state,version=version+1,admin_note=note_text,status_updated_by=principal,updated_at=stamp,
 processing_at=CASE WHEN next_state='processing' THEN stamp ELSE processing_at END,shipped_at=CASE WHEN next_state='shipped' THEN stamp ELSE shipped_at END,
 cancelled_at=CASE WHEN next_state='cancelled' THEN stamp ELSE cancelled_at END,tracking_carrier=coalesce(carrier,tracking_carrier),tracking_no=coalesce(tracking,tracking_no)
 WHERE id=target RETURNING * INTO STRICT o;
 UPDATE public.order_fulfillments SET status=next_state,version=version+1,status_updated_by=principal,updated_at=stamp,
 processing_at=CASE WHEN next_state='processing' THEN stamp ELSE processing_at END,shipped_at=CASE WHEN next_state='shipped' THEN stamp ELSE shipped_at END,
 cancelled_at=CASE WHEN next_state='cancelled' THEN stamp ELSE cancelled_at END,tracking_carrier=coalesce(carrier,tracking_carrier),tracking_no=coalesce(tracking,tracking_no)
 WHERE order_id=target AND status=old_state;
 INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
 VALUES('order.status:'||target||':'||next_state,'notification.order.status','order',target,o.user_id,jsonb_build_object('type','order_status',
  'title',CASE next_state WHEN 'shipped' THEN '商品已发货' WHEN 'cancelled' THEN '订单已取消' WHEN 'processing' THEN '商家正在备货' ELSE '订单进度已更新' END,
  'body',coalesce(nullif(note_text,''),CASE next_state WHEN 'shipped' THEN '您的商品已发出，请注意查收物流' WHEN 'cancelled' THEN '您的订单已取消，如需购买可重新下单' WHEN 'processing' THEN '商家已接单，正在为您准备商品' ELSE '订单状态已更新，请查看订单详情' END),
  'data',jsonb_build_object('order_id',target,'order_no',o.order_no,'status',next_state))) ON CONFLICT(event_key) DO NOTHING;
 payload:=ido_management_ops.order_json(to_jsonb(o))||jsonb_build_object('addresses',o.address_snapshot,
 'order_items',(SELECT coalesce(jsonb_agg(ido_management_ops.order_json(to_jsonb(i))||jsonb_build_object('variant_name',v.name) ORDER BY i.created_at,i.id),'[]')
  FROM public.order_items i LEFT JOIN public.product_variants v ON v.id=i.variant_id WHERE i.order_id=target),
 'order_fulfillments',(SELECT coalesce(jsonb_agg(ido_management_ops.order_json(to_jsonb(f)) ORDER BY f.created_at,f.id),'[]') FROM public.order_fulfillments f WHERE f.order_id=target));
 INSERT INTO public.commerce_action_idempotency(actor_id,scope,target_id,idempotency_key,request_fingerprint,response_payload)
 VALUES(principal,'admin_order',target,intent,fp,payload);
 RETURN QUERY SELECT 'ok',payload,false;
END $$;
REVOKE ALL ON FUNCTION ido_management_ops.order_json(jsonb),ido_management_ops.change_order(uuid,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.change_order(uuid,jsonb,text) TO :"operations_role";
-- management-policy.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.setup.db') OR NOT EXISTS(SELECT FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_setting('ido.setup.ops')
 WHERE n.nspname='ido_management_ops' AND n.nspowner=current_user::regrole AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)
 THEN RAISE EXCEPTION 'Unexpected governance deployment'; END IF;
END $guard$;

CREATE OR REPLACE VIEW ido_store_catalog.stores WITH (security_barrier=true) AS
 SELECT s.id,s.status,s.created_at FROM public.stores s JOIN ido_management_ops.actor('store.policy.read') a ON a.store_id=s.id;
CREATE OR REPLACE FUNCTION ido_store_catalog.management_store_can_access(account uuid,store uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT EXISTS(SELECT FROM ido_management_ops.actor('store.policy.read') a WHERE a.actor_id=account AND a.store_id=store);
$sql$;
REVOKE ALL ON FUNCTION ido_store_catalog.management_store_can_access(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_store_catalog.management_store_can_access(uuid,uuid) TO :"operations_role";

-- The shop can read its own active licenses and only the public label of a licensed brand.
CREATE OR REPLACE VIEW ido_store_catalog.policy_governance_resources WITH (security_barrier=true) AS
 SELECT r.id,r.resource_type,r.status,r.version,r.updated_at,
 CASE WHEN r.resource_type='brand' THEN jsonb_build_object('name',r.payload->'name','logo_url',r.payload->'logo_url')
  || CASE WHEN r.payload->>'owner_store_id'=a.store_id::text THEN jsonb_build_object('owner_entity_name',r.payload->'owner_entity_name','owner_store_id',a.store_id) ELSE '{}' END
 ELSE jsonb_build_object('licensee_store_id',a.store_id,'brand_id',r.payload->'brand_id','ip_name',r.payload->'ip_name',
  'license_reference',r.payload->'license_reference','territories',r.payload->'territories','channels',r.payload->'channels',
  'category_ids',r.payload->'category_ids','starts_at',r.payload->'starts_at','expires_at',r.payload->'expires_at') END AS payload
 FROM public.policy_governance_resources r CROSS JOIN ido_management_ops.actor('store.policy.read') a
 WHERE r.status='active' AND (
  (r.resource_type='ip_license' AND r.payload->>'licensee_store_id'=a.store_id::text AND
   r.payload->>'starts_at'<=to_char(statement_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AND
   r.payload->>'expires_at'>to_char(statement_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
  OR (r.resource_type='brand' AND (r.payload->>'owner_store_id'=a.store_id::text OR EXISTS(SELECT FROM public.policy_governance_resources lic
   WHERE lic.resource_type='ip_license' AND lic.status='active' AND lic.payload->>'licensee_store_id'=a.store_id::text AND lic.payload->>'brand_id'=r.id::text
   AND lic.payload->>'starts_at'<=to_char(statement_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
   AND lic.payload->>'expires_at'>to_char(statement_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))));
CREATE OR REPLACE VIEW ido_management_ops.policy_governance_resources WITH (security_barrier=true) AS
 SELECT r.id,r.resource_type,r.status,r.payload,r.version,r.created_by,r.reviewed_by,r.reviewed_at,r.note,r.created_at,r.updated_at
 FROM public.policy_governance_resources r WHERE EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.policy.read'));
GRANT SELECT ON ido_store_catalog.stores,ido_store_catalog.policy_governance_resources,ido_management_ops.policy_governance_resources TO :"operations_role";

CREATE OR REPLACE FUNCTION ido_management_ops.change_policy(command text,kind text,target uuid,input jsonb,fp text)
RETURNS TABLE(outcome text,item jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE actor uuid; idkey text:=input->>'idempotencyKey'; why text:=input->>'reason'; wanted text;
 before public.policy_governance_resources%ROWTYPE; changed public.policy_governance_resources%ROWTYPE; ev public.policy_governance_events%ROWTYPE;
 prev jsonb:='{}'; next jsonb; data jsonb:=input->'payload';
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.policy.manage');
 IF actor IS NULL THEN RETURN QUERY SELECT 'denied',NULL::jsonb; RETURN; END IF;
 IF command IS NULL OR command NOT IN ('create','status_transition') OR kind IS NULL OR kind NOT IN ('brand','ip_license','sensitive_term')
 OR target IS NULL OR fp IS NULL OR fp !~ '^[0-9a-f]{64}$' OR idkey IS NULL OR length(idkey) NOT BETWEEN 8 AND 160 OR why IS NULL OR length(why) NOT BETWEEN 4 AND 500 THEN RETURN QUERY SELECT 'invalid',NULL::jsonb; RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('policy:'||idkey,0));
 SELECT * INTO ev FROM public.policy_governance_events WHERE source_event_key='policy:'||idkey;
 IF FOUND THEN
  IF ev.actor_id IS DISTINCT FROM actor OR ev.resource_id IS DISTINCT FROM target OR ev.resource_type IS DISTINCT FROM kind OR ev.action IS DISTINCT FROM command OR ev.after_state->>'fingerprint' IS DISTINCT FROM fp THEN RETURN QUERY SELECT 'conflict',NULL::jsonb; RETURN; END IF;
  SELECT * INTO STRICT changed FROM public.policy_governance_resources WHERE id=target AND resource_type=kind;
  RETURN QUERY SELECT 'ok',to_jsonb(changed); RETURN;
 END IF;
 IF command='create' THEN
  IF jsonb_typeof(data) IS DISTINCT FROM 'object' THEN RETURN QUERY SELECT 'invalid',NULL::jsonb; RETURN; END IF;
  wanted:=CASE WHEN kind='sensitive_term' THEN 'active' ELSE 'pending' END;
  INSERT INTO public.policy_governance_resources(id,resource_type,status,payload,created_by,note) VALUES(target,kind,wanted,data,actor,why)
  ON CONFLICT(id) DO NOTHING RETURNING * INTO changed;
  IF NOT FOUND THEN RETURN QUERY SELECT 'conflict',NULL::jsonb; RETURN; END IF;
 ELSE
  SELECT * INTO before FROM public.policy_governance_resources WHERE id=target AND resource_type=kind FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb; RETURN; END IF;
  wanted:=input->>'status';
  IF wanted IS NULL OR NOT ((kind='brand' AND wanted IN ('pending','active','suspended','rejected')) OR (kind='ip_license' AND wanted IN ('draft','pending','active','expired','revoked','rejected'))
     OR (kind='sensitive_term' AND wanted IN ('active','disabled'))) THEN RETURN QUERY SELECT 'invalid',NULL::jsonb; RETURN; END IF;
  IF kind='ip_license' AND wanted='active' AND (nullif(before.payload->>'evidence_object_path','') IS NULL OR
   NOT coalesce((before.payload->>'starts_at')::timestamptz<=now() AND (before.payload->>'expires_at')::timestamptz>now(),false)) THEN RETURN QUERY SELECT 'evidence',NULL::jsonb; RETURN; END IF;
  prev:=jsonb_build_object('status',before.status);
  UPDATE public.policy_governance_resources SET status=wanted,version=version+1,reviewed_by=actor,reviewed_at=now(),note=why,updated_at=now() WHERE id=target AND resource_type=kind RETURNING * INTO STRICT changed;
 END IF;
 next:=jsonb_build_object('status',wanted);
 INSERT INTO public.policy_governance_events(resource_type,resource_id,actor_id,action,from_status,to_status,reason,source_event_key,before_state,after_state)
 VALUES(kind,target,actor,command,before.status,wanted,why,'policy:'||idkey,prev,next||jsonb_build_object('fingerprint',fp));
 INSERT INTO public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
 VALUES(actor,'platform.policy.manage',kind||'.'||command,kind,target::text,'policy-audit:'||idkey,why,prev,next,jsonb_build_object('fingerprint',fp));
 RETURN QUERY SELECT 'ok',to_jsonb(changed);
END $fn$;
REVOKE ALL ON FUNCTION ido_management_ops.change_policy(text,text,uuid,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.change_policy(text,text,uuid,jsonb,text) TO :"operations_role";
-- management-onboarding.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$ BEGIN
 IF EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) acl
   WHERE n.nspname='public' AND acl.privilege_type='CREATE' AND NOT EXISTS(SELECT FROM pg_roles r WHERE r.oid=acl.grantee AND
   (r.rolsuper OR r.oid=n.nspowner OR r.oid=(SELECT datdba FROM pg_database WHERE datname=current_database()) OR r.rolname='pg_database_owner')))
 OR current_database()<>current_setting('ido.setup.db') OR NOT EXISTS(
   SELECT FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_setting('ido.setup.ops')
   WHERE n.nspname='ido_management_ops' AND n.nspowner=current_user::regrole
     AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)
 THEN RAISE EXCEPTION 'Unexpected management role or database'; END IF;
END $guard$;

-- Store identity verification uses the same byte representation as managementAccountId.
CREATE OR REPLACE FUNCTION ido_management_ops.applicant(request_scope text) RETURNS TABLE(actor_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
DECLARE issuer text:=current_setting('ido.book.issuer',true); subject text:=current_setting('ido.book.subject',true);
 actor uuid:=nullif(current_setting('ido.book.actor',true),'')::uuid; digest bytea;
BEGIN
 IF request_scope NOT IN ('store.onboarding.read','store.onboarding.submit')
 OR request_scope IS DISTINCT FROM current_setting('ido.book.scope',true)
 OR current_setting('ido.book.domain',true) IS DISTINCT FROM 'store'
 OR coalesce(issuer,'')='' OR coalesce(subject,'')='' OR actor IS NULL THEN RETURN; END IF;
 digest:=substring(sha256(convert_to('["ido-account-domain-v1","store",'||to_json(rtrim(issuer,'/'))::text||','||to_json(subject)::text||']','UTF8')) from 1 for 16);
 digest:=set_byte(set_byte(digest,6,(get_byte(digest,6)&15)|80),8,(get_byte(digest,8)&63)|128);
 IF actor<>encode(digest,'hex')::uuid THEN RETURN;END IF;
 IF EXISTS(SELECT FROM public.profiles p WHERE p.id=actor AND
   (p.account_domain,p.identity_issuer,p.identity_subject,p.account_status) IS DISTINCT FROM ('store'::text,issuer,subject,'active'::text))
 OR EXISTS(SELECT FROM public.profiles p WHERE (p.identity_issuer,p.identity_subject)=(issuer,subject) AND p.id<>actor)
 OR EXISTS(SELECT FROM public.management_accounts m WHERE m.id=actor AND
   (m.account_domain,m.identity_issuer,m.identity_subject,m.status) IS DISTINCT FROM ('store'::text,issuer,subject,'active'::text)) THEN RETURN;END IF;
 RETURN QUERY SELECT actor;
END $sql$;

CREATE OR REPLACE FUNCTION ido_management_ops.onboarding() RETURNS TABLE(outcome text,state jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT 'ok'::text,jsonb_build_object('store',to_jsonb(s),'revision',
   to_char(s.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
   'authorized',coalesce(m.store_id=s.id AND s.status='active',false))
 FROM ido_management_ops.applicant(current_setting('ido.book.scope',true)) a
 LEFT JOIN public.management_accounts m ON m.id=a.actor_id
 LEFT JOIN LATERAL (SELECT t.* FROM public.stores t
   WHERE (m.id IS NOT NULL AND t.id=m.store_id) OR (m.id IS NULL AND t.owner_id=a.actor_id)
   ORDER BY t.created_at DESC,t.id LIMIT 1) s ON true;
$sql$;

CREATE OR REPLACE FUNCTION ido_management_ops.submit_application(display text,input jsonb,expected_revision text,request_key uuid,fingerprint text)
RETURNS TABLE(outcome text,state jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $sql$
DECLARE actor uuid; shop public.stores%ROWTYPE; revision text; receipt jsonb; details jsonb;
BEGIN
 SELECT a.actor_id INTO actor FROM ido_management_ops.applicant('store.onboarding.submit') a;
 IF actor IS NULL THEN RETURN QUERY SELECT 'denied'::text,NULL::jsonb;RETURN;END IF;
 IF request_key IS NULL OR fingerprint IS NULL OR fingerprint !~ '^[0-9a-f]{64}$' OR jsonb_typeof(input->'application') IS DISTINCT FROM 'object' THEN RAISE invalid_parameter_value;END IF;
 SELECT s.* INTO shop FROM public.stores s WHERE s.owner_id=actor ORDER BY s.created_at DESC,s.id LIMIT 1 FOR UPDATE;
 PERFORM 1 FROM public.profiles p WHERE p.id=actor FOR SHARE;
 PERFORM 1 FROM public.management_accounts m WHERE m.id=actor FOR SHARE;
 IF NOT EXISTS(SELECT FROM ido_management_ops.applicant('store.onboarding.submit')) THEN RETURN QUERY SELECT 'denied'::text,NULL::jsonb;RETURN;END IF;
 IF EXISTS(SELECT FROM public.management_accounts m WHERE m.id=actor) THEN RETURN QUERY SELECT 'bound'::text,NULL::jsonb;RETURN;END IF;
 receipt:=shop.application->'_onboarding';
 IF receipt->>'key'=request_key::text THEN
   IF receipt->>'fingerprint' IS DISTINCT FROM fingerprint THEN RETURN QUERY SELECT 'changed'::text,NULL::jsonb;
   ELSE RETURN QUERY SELECT * FROM ido_management_ops.onboarding();END IF;RETURN;
 END IF;
 revision:=to_char(shop.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
 IF revision IS DISTINCT FROM expected_revision THEN RETURN QUERY SELECT 'changed'::text,NULL::jsonb;RETURN;END IF;
 IF shop.id IS NOT NULL AND shop.status NOT IN ('draft','rejected') THEN RETURN QUERY SELECT 'pending'::text,NULL::jsonb;RETURN;END IF;
 IF to_regclass('public.trust_private_files') IS NOT NULL AND nullif(btrim(coalesce(input->'application'->>'license_file_id','')),'') IS NOT NULL THEN
   IF (input->'application'->>'license_file_id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     OR NOT EXISTS (
       SELECT 1 FROM public.trust_private_files f
       WHERE f.id=(input->'application'->>'license_file_id')::uuid AND f.owner_id=actor AND f.purpose='business_license'
     ) THEN
     RAISE EXCEPTION 'TRUST_FILE_NOT_FOUND' USING ERRCODE='P4243';
   END IF;
 END IF;
 INSERT INTO public.profiles(id,account_domain,identity_issuer,identity_subject,display_name)
 VALUES(actor,'store',current_setting('ido.book.issuer'),current_setting('ido.book.subject'),display) ON CONFLICT(id) DO NOTHING;
 details:=(input->'application')||jsonb_build_object('_onboarding',jsonb_build_object('key',request_key,'fingerprint',fingerprint));
 IF shop.id IS NULL THEN
   INSERT INTO public.stores(id,owner_id,name,slug,store_type,logo_url,description,status,application,submitted_at)
   VALUES(gen_random_uuid(),actor,input->>'name','store-'||actor,input->>'store_type',input->>'logo_url',input->>'description','pending',details,now());
 ELSE
   UPDATE public.stores SET name=input->>'name',store_type=input->>'store_type',logo_url=input->>'logo_url',description=input->>'description',
     application=details,status='pending',rejection_reason=null,submitted_at=now(),updated_at=now() WHERE id=shop.id AND owner_id=actor;
 END IF;
 RETURN QUERY SELECT * FROM ido_management_ops.onboarding();
END $sql$;
REVOKE ALL ON FUNCTION ido_management_ops.applicant(text),ido_management_ops.onboarding(),ido_management_ops.submit_application(text,jsonb,text,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.applicant(text),ido_management_ops.onboarding(),ido_management_ops.submit_application(text,jsonb,text,uuid,text) TO :"operations_role";
-- management-product-creation.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.setup.db') OR NOT EXISTS(
   SELECT FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_setting('ido.setup.ops')
   WHERE n.nspname='ido_management_ops' AND n.nspowner=current_user::regrole
   AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)
 OR EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) acl
   WHERE n.nspname='public' AND acl.privilege_type='CREATE' AND NOT EXISTS(SELECT FROM pg_roles r WHERE r.oid=acl.grantee AND
   (r.rolsuper OR r.oid=n.nspowner OR r.oid=(SELECT datdba FROM pg_database WHERE datname=current_database()) OR r.rolname='pg_database_owner')))
 THEN RAISE EXCEPTION 'Unexpected product database or owner';END IF;
END $guard$;
CREATE OR REPLACE FUNCTION ido_management_ops.active_creation_category(target uuid) RETURNS TABLE(id uuid,name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT c.id,c.name FROM public.product_categories c WHERE c.id=target AND c.status='active' AND c.allows_products
 AND EXISTS(SELECT FROM ido_management_ops.actor(current_setting('ido.book.scope',true)))
 AND current_setting('ido.book.scope',true) IN ('store.products.create','store.products.edit');
$sql$;
CREATE OR REPLACE FUNCTION ido_management_ops.create_product(request_actor uuid,shop uuid,idem uuid,fingerprint text,input jsonb)
RETURNS TABLE(outcome text,item jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $sql$
DECLARE candidate public.products%ROWTYPE; saved public.products%ROWTYPE; prior public.product_mutation_idempotency%ROWTYPE;
 dto jsonb; field text; version_id uuid;
BEGIN
 IF NOT EXISTS(SELECT FROM ido_management_ops.actor('store.products.create') a WHERE (a.actor_id,a.store_id)=(request_actor,shop))
 THEN RETURN QUERY SELECT 'denied'::text,NULL::jsonb;RETURN;END IF;
 IF idem IS NULL OR coalesce(fingerprint,'') !~ '^[0-9a-f]{64}$' OR coalesce(input->>'status','') NOT IN ('draft','pending_review') THEN RAISE invalid_parameter_value;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('product-create:'||request_actor||':'||idem,0));
 SELECT * INTO prior FROM public.product_mutation_idempotency r WHERE r.actor_id=request_actor AND r.idempotency_key=idem AND r.action='create';
 IF FOUND THEN
   IF (prior.store_id,prior.request_fingerprint) IS DISTINCT FROM (shop,fingerprint) THEN RETURN QUERY SELECT 'conflict'::text,NULL::jsonb;
   ELSE RETURN QUERY SELECT 'replay'::text,prior.response_payload;END IF;RETURN;
 END IF;
 candidate:=jsonb_populate_record(NULL::public.products,input);
 IF candidate.category_id IS NOT NULL THEN
    SELECT c.name INTO candidate.category FROM public.product_categories c WHERE c.id=candidate.category_id AND c.status='active' AND c.allows_products FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PRODUCT_CATEGORY_NOT_ACTIVE';END IF;
 ELSIF candidate.status='pending_review' THEN RAISE invalid_parameter_value;END IF;
 INSERT INTO public.products(id,store_id,sku,name,category,category_id,brand_id,ip_license_id,catalog_attributes,resource_type,description,cover_url,gallery,base_price,
   currency,delivery_min_days,delivery_max_days,after_sales_summary,shipping_method,shipping_fee,customizable,customization_schema,status,metadata,submitted_at)
 VALUES(gen_random_uuid(),shop,candidate.sku,candidate.name,candidate.category,candidate.category_id,candidate.brand_id,candidate.ip_license_id,candidate.catalog_attributes,
   candidate.resource_type,candidate.description,candidate.cover_url,candidate.gallery,candidate.base_price,candidate.currency,candidate.delivery_min_days,candidate.delivery_max_days,
   candidate.after_sales_summary,candidate.shipping_method,candidate.shipping_fee,candidate.customizable,candidate.customization_schema,candidate.status,candidate.metadata,
   CASE WHEN candidate.status='pending_review' THEN now() END) RETURNING * INTO saved;
 -- Preserve the original merchant DTO in the immutable review version, excluding internal columns.
 SELECT jsonb_object_agg(k,v) INTO dto FROM jsonb_each(to_jsonb(saved)) entry(k,v) WHERE k=ANY(ARRAY[
   'id','store_id','name','category','category_id','brand_id','ip_license_id','catalog_attributes','resource_type','gallery','base_price','currency',
   'delivery_min_days','delivery_max_days','after_sales_summary','shipping_method','shipping_fee','price_version','customizable','customization_schema',
   'status','metadata','current_review_version_id','approved_review_version_id','reviewed_by','review_reason']);
 dto:=dto||jsonb_build_object('sku',nullif(saved.sku,''),'cover_url',nullif(saved.cover_url,''),'description',nullif(saved.description,''));
 FOREACH field IN ARRAY ARRAY['created_at','updated_at','submitted_at','reviewed_at','price_updated_at'] LOOP
   dto:=dto||jsonb_build_object(field,to_char((to_jsonb(saved)->>field)::timestamptz AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
 END LOOP;
 IF saved.status='pending_review' THEN
   INSERT INTO public.product_review_versions(product_id,store_id,version,status,snapshot,submitted_by,submitted_at)
   VALUES(saved.id,shop,1,'pending',jsonb_build_object('product',dto,'variants','[]'::jsonb,'template',NULL),request_actor,saved.submitted_at) RETURNING id INTO version_id;
   UPDATE public.products p SET current_review_version_id=version_id WHERE p.id=saved.id RETURNING p.* INTO saved;
 END IF;
 dto:=dto||jsonb_build_object('current_review_version_id',version_id,'updated_at',to_char(saved.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
 INSERT INTO public.product_mutation_idempotency(actor_id,store_id,action,idempotency_key,request_fingerprint,product_id,response_payload)
 VALUES(request_actor,shop,'create',idem,fingerprint,saved.id,dto);
 RETURN QUERY SELECT 'created'::text,dto;
END $sql$;
REVOKE ALL ON FUNCTION ido_management_ops.active_creation_category(uuid),ido_management_ops.create_product(uuid,uuid,uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.active_creation_category(uuid),ido_management_ops.create_product(uuid,uuid,uuid,text,jsonb) TO :"operations_role";
-- management-product-changes.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true), set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.setup.db') OR NOT EXISTS(
   SELECT FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_setting('ido.setup.ops')
   WHERE n.nspname='ido_management_ops' AND n.nspowner=current_user::regrole
   AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)
 OR EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) acl
 WHERE n.nspname='public' AND acl.privilege_type='CREATE' AND NOT EXISTS(SELECT FROM pg_roles r WHERE r.oid=acl.grantee AND
 (r.rolsuper OR r.oid=n.nspowner OR r.oid=(SELECT datdba FROM pg_database WHERE datname=current_database()) OR r.rolname='pg_database_owner')))
 THEN RAISE EXCEPTION 'Unexpected product installation binding'; END IF;
END $guard$;

-- Reproduce the stored merchant product projection (including millisecond UTC timestamps).
CREATE OR REPLACE FUNCTION ido_management_ops.dto(data jsonb,fields text[],dates text[]) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(jsonb_object_agg(k,CASE WHEN k=ANY(dates) THEN to_jsonb(to_char((v#>>'{}')::timestamptz AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ELSE v END),'{}'::jsonb)
 FROM jsonb_each(data) AS e(k,v) WHERE k=ANY(fields||dates)
$$;
CREATE OR REPLACE FUNCTION ido_management_ops.product_dto(p public.products) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT ido_management_ops.dto(to_jsonb(p),ARRAY['id','store_id','sku','name','category','category_id','brand_id','ip_license_id','catalog_attributes','resource_type','description',
 'cover_url','gallery','base_price','currency','delivery_min_days','delivery_max_days','after_sales_summary','shipping_method','shipping_fee','price_version','customizable','customization_schema',
 'status','metadata','reviewed_by','review_reason','current_review_version_id','approved_review_version_id'],ARRAY['created_at','updated_at','submitted_at','reviewed_at','price_updated_at'])
$$;
CREATE OR REPLACE FUNCTION ido_management_ops.catalog_snapshot(p public.products,changes jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('product',ido_management_ops.product_dto(p)||changes,
 'variants',coalesce((SELECT jsonb_agg(ido_management_ops.dto(to_jsonb(v),ARRAY['id','product_id','name','sku','barcode','image_url','attributes','price','price_version',
 'stock','low_stock_threshold','weight_grams','manufacturing_spec'],ARRAY['created_at','updated_at','price_updated_at']) ORDER BY v.created_at,v.id)
 FROM public.product_variants v WHERE v.product_id=p.id),'[]'::jsonb),
 'template',(SELECT jsonb_object_agg(f.key,CASE WHEN col.typname IN ('timestamptz','timestamp') AND f.value<>'null' THEN '{}'::jsonb ELSE f.value END)
 FROM public.product_templates t CROSS JOIN LATERAL jsonb_each(to_jsonb(t)) f JOIN pg_attribute att ON att.attrelid='public.product_templates'::regclass AND att.attname=f.key
 JOIN pg_type col ON col.oid=att.atttypid WHERE t.store_id=p.store_id AND t.product_id=p.id))
$$;
-- Apply only reviewed merchant-editable fields. Callers alone choose the allowed transition.
CREATE OR REPLACE FUNCTION ido_management_ops.write_catalog_fields(target uuid,shop uuid,data jsonb,next_status text) RETURNS public.products
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE next public.products%ROWTYPE:=jsonb_populate_record(NULL::public.products,data); saved public.products%ROWTYPE;
BEGIN
 UPDATE public.products AS p SET sku=next.sku,name=next.name,category=next.category,category_id=next.category_id,brand_id=next.brand_id,ip_license_id=next.ip_license_id,
 catalog_attributes=next.catalog_attributes,resource_type=next.resource_type,description=next.description,cover_url=next.cover_url,gallery=next.gallery,base_price=next.base_price,
 currency=next.currency,delivery_min_days=next.delivery_min_days,delivery_max_days=next.delivery_max_days,after_sales_summary=next.after_sales_summary,shipping_method=next.shipping_method,
 shipping_fee=next.shipping_fee,customizable=next.customizable,customization_schema=next.customization_schema,metadata=next.metadata,status=next_status,
 price_version=CASE WHEN p.base_price<>next.base_price THEN gen_random_uuid() ELSE p.price_version END,
 price_updated_at=CASE WHEN p.base_price<>next.base_price THEN now() ELSE p.price_updated_at END,updated_at=now()
 WHERE p.id=target AND p.store_id=shop RETURNING * INTO STRICT saved;
 RETURN saved;
END $$;

CREATE OR REPLACE FUNCTION ido_management_ops.edit_product(target uuid,idem uuid,fingerprint text,expected timestamptz,data jsonb)
RETURNS TABLE(outcome text,item jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE actor uuid; shop uuid; current public.products%ROWTYPE; saved public.products%ROWTYPE; prior public.product_mutation_idempotency%ROWTYPE;
 next_status text:=data->>'status'; changes jsonb; changed boolean; compliance_changed boolean; price_review_needed boolean; exempt_live_update boolean;
 pending_change boolean; current_version uuid; approved_version uuid; next_version integer; category_name text; next_price numeric; baseline_price numeric;
 prior_staged_variants jsonb:='[]'::jsonb; next_snapshot jsonb;
BEGIN
 SELECT a.actor_id,a.store_id INTO actor,shop FROM ido_management_ops.actor('store.products.edit') a;
 IF actor IS NULL THEN RETURN QUERY SELECT 'denied',NULL::jsonb; RETURN; END IF;
 IF idem IS NULL OR coalesce(fingerprint,'') !~ '^[0-9a-f]{64}$' OR next_status IS NULL OR next_status NOT IN ('draft','pending_review','active','archived')
 THEN RAISE invalid_parameter_value;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('product-edit:'||actor||':'||idem,0));
 SELECT * INTO prior FROM public.product_mutation_idempotency r WHERE (r.actor_id,r.action,r.idempotency_key)=(actor,'update',idem);
 IF FOUND THEN
   IF (prior.product_id,prior.store_id,prior.request_fingerprint) IS DISTINCT FROM (target,shop,fingerprint) THEN RETURN QUERY SELECT 'conflict',NULL::jsonb;
   ELSE RETURN QUERY SELECT 'replay',prior.response_payload; END IF;RETURN;
 END IF;
 SELECT * INTO current FROM public.products p WHERE p.store_id=shop AND p.id=target FOR UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb;RETURN;END IF;
 IF current.status='suspended' THEN RETURN QUERY SELECT 'suspended',NULL::jsonb;RETURN;END IF;
 IF date_trunc('milliseconds',expected) IS DISTINCT FROM date_trunc('milliseconds',current.updated_at) THEN RETURN QUERY SELECT 'stale',NULL::jsonb;RETURN;END IF;
 IF data->>'category_id' IS NOT NULL THEN
   SELECT c.name INTO category_name FROM public.product_categories c WHERE c.id=(data->>'category_id')::uuid AND c.status='active' AND c.allows_products FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'PRODUCT_CATEGORY_NOT_ACTIVE';END IF;
   data:=data||jsonb_build_object('category',category_name);
 ELSIF next_status='pending_review' THEN RAISE EXCEPTION 'PRODUCT_CATEGORY_REQUIRED';END IF;
 SELECT jsonb_object_agg(k,v) INTO changes FROM jsonb_each(data) e(k,v) WHERE k=ANY(ARRAY['sku','name','category','category_id','brand_id','ip_license_id','catalog_attributes',
 'resource_type','description','cover_url','gallery','base_price','currency','delivery_min_days','delivery_max_days','after_sales_summary','shipping_method','shipping_fee','customizable','customization_schema','metadata']);
 changed:=EXISTS(SELECT FROM jsonb_each(changes) e(k,v) WHERE (ido_management_ops.product_dto(current)->k) IS DISTINCT FROM v);
 compliance_changed:=EXISTS(SELECT FROM jsonb_each(changes) e(k,v) WHERE k=ANY(ARRAY['sku','name','category','category_id','brand_id','ip_license_id','catalog_attributes','resource_type','description','cover_url','gallery','currency','customizable','customization_schema','metadata']) AND (ido_management_ops.product_dto(current)->k) IS DISTINCT FROM v);
 next_price:=coalesce((changes->>'base_price')::numeric, current.base_price);
 baseline_price:=NULL;
 IF current.approved_review_version_id IS NOT NULL THEN
   SELECT nullif(rv.snapshot#>>'{product,base_price}','')::numeric INTO baseline_price
   FROM public.product_review_versions rv WHERE rv.id=current.approved_review_version_id AND rv.product_id=target;
 END IF;
 price_review_needed:=next_price IS DISTINCT FROM current.base_price AND (baseline_price IS NULL OR baseline_price<=0 OR next_price<=0 OR abs(next_price-baseline_price) > baseline_price * 0.200000001);
 current_version:=current.current_review_version_id; approved_version:=current.approved_review_version_id;
 pending_change:=current.status='active' AND current_version IS NOT NULL AND current_version IS DISTINCT FROM approved_version;
 exempt_live_update:=current.status='active' AND next_status='active' AND NOT pending_change AND NOT compliance_changed AND NOT price_review_needed;
 IF current.status='pending_review' AND next_status='pending_review' AND changed THEN RETURN QUERY SELECT 'locked',NULL::jsonb;RETURN;END IF;
 IF next_status='active' AND NOT (pending_change AND NOT changed) AND NOT exempt_live_update THEN RETURN QUERY SELECT 'must_review',NULL::jsonb;RETURN;END IF;
 IF exempt_live_update THEN
   UPDATE public.products p SET
     base_price=next_price,
     delivery_min_days=coalesce((changes->>'delivery_min_days')::integer, p.delivery_min_days),
     delivery_max_days=coalesce((changes->>'delivery_max_days')::integer, p.delivery_max_days),
     after_sales_summary=coalesce(changes->>'after_sales_summary', p.after_sales_summary),
     shipping_method=coalesce(changes->>'shipping_method', p.shipping_method),
     shipping_fee=coalesce((changes->>'shipping_fee')::numeric, p.shipping_fee),
     price_version=CASE WHEN p.base_price<>next_price THEN gen_random_uuid() ELSE p.price_version END,
     price_updated_at=CASE WHEN p.base_price<>next_price THEN now() ELSE p.price_updated_at END,
     updated_at=now()
   WHERE p.id=target AND p.store_id=shop RETURNING * INTO STRICT saved;
   item:=ido_management_ops.product_dto(saved);
   INSERT INTO public.product_mutation_idempotency(actor_id,store_id,action,idempotency_key,request_fingerprint,product_id,response_payload) VALUES(actor,shop,'update',idem,fingerprint,target,item);
   outcome:='ok';RETURN NEXT;RETURN;
 END IF;
 IF pending_change AND next_status='pending_review' AND NOT changed THEN
   item:=ido_management_ops.product_dto(current);
   INSERT INTO public.product_mutation_idempotency(actor_id,store_id,action,idempotency_key,request_fingerprint,product_id,response_payload) VALUES(actor,shop,'update',idem,fingerprint,target,item);
   outcome:='ok';RETURN NEXT;RETURN;
 END IF;
 SELECT coalesce(max(v.version),0)+1 INTO next_version FROM public.product_review_versions v WHERE v.product_id=target;
 IF pending_change THEN
   SELECT coalesce(jsonb_agg(elem),'[]'::jsonb) INTO prior_staged_variants
   FROM public.product_review_versions rv,
     LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(rv.snapshot->'variants')='array' THEN rv.snapshot->'variants' ELSE '[]'::jsonb END) elem
   WHERE rv.id=current_version AND rv.product_id=target AND rv.status='pending'
     AND NOT EXISTS(SELECT 1 FROM public.product_variants pv WHERE pv.product_id=target AND pv.id::text=elem->>'id');
 END IF;
 IF pending_change OR (current.status='pending_review' AND next_status<>'pending_review') THEN
   UPDATE public.product_review_versions v SET status='withdrawn' WHERE v.id=current_version AND v.product_id=target AND v.status='pending';
   SELECT v.base_version_id INTO current_version FROM public.product_review_versions v WHERE v.id=current.current_review_version_id AND v.product_id=target;
 END IF;
 IF current.status='active' AND next_status='pending_review' AND approved_version IS NULL THEN
   INSERT INTO public.product_review_versions(product_id,store_id,version,status,snapshot,submitted_by,submitted_at,reviewed_by,reviewed_at)
   VALUES(target,shop,next_version,'approved',ido_management_ops.catalog_snapshot(current,'{}'),actor,current.created_at,current.reviewed_by,current.reviewed_at)
   RETURNING id INTO approved_version;next_version:=next_version+1;
 END IF;
 IF current.status='active' AND next_status='pending_review' AND changed THEN
   next_snapshot:=ido_management_ops.catalog_snapshot(current,changes||jsonb_build_object('status','pending_review',
     'submitted_at',to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
   IF jsonb_array_length(prior_staged_variants)>0 THEN
     next_snapshot:=jsonb_set(next_snapshot,'{variants}',coalesce(next_snapshot->'variants','[]'::jsonb)||prior_staged_variants);
   END IF;
   INSERT INTO public.product_review_versions(product_id,store_id,version,status,snapshot,submitted_by,submitted_at,base_version_id)
   VALUES(target,shop,next_version,'pending',next_snapshot,actor,now(),approved_version) RETURNING id INTO current_version;
   UPDATE public.products p SET current_review_version_id=current_version,approved_review_version_id=approved_version,review_reason=NULL,updated_at=now() WHERE p.id=target RETURNING * INTO saved;
 ELSIF pending_change AND next_status='active' THEN
   UPDATE public.products p SET current_review_version_id=approved_version,review_reason=NULL,updated_at=now() WHERE p.id=target RETURNING * INTO saved;
 ELSE
   PERFORM ido_management_ops.write_catalog_fields(target,shop,changes,next_status);
   UPDATE public.products p SET reviewed_at=NULL,reviewed_by=NULL,review_reason=NULL,submitted_at=CASE WHEN next_status='pending_review' THEN now() END,
   current_review_version_id=current_version,approved_review_version_id=approved_version WHERE p.id=target RETURNING * INTO saved;
   IF next_status='pending_review' AND current.status<>'pending_review' THEN
     INSERT INTO public.product_review_versions(product_id,store_id,version,status,snapshot,submitted_by,submitted_at,base_version_id)
     VALUES(target,shop,next_version,'pending',ido_management_ops.catalog_snapshot(saved,'{}'),actor,now(),coalesce(approved_version,current_version)) RETURNING id INTO current_version;
     UPDATE public.products p SET current_review_version_id=current_version WHERE p.id=target RETURNING * INTO saved;
   END IF;
   IF next_status<>'active' THEN UPDATE public.product_templates t SET status=CASE WHEN next_status='archived' THEN 'archived' ELSE 'draft' END,
    version=t.version+1,updated_at=now() WHERE t.product_id=target AND t.status='active';END IF;
 END IF;
 item:=ido_management_ops.product_dto(saved);
 INSERT INTO public.product_mutation_idempotency(actor_id,store_id,action,idempotency_key,request_fingerprint,product_id,response_payload) VALUES(actor,shop,'update',idem,fingerprint,target,item);
 outcome:='ok';RETURN NEXT;
END $$;
-- Only the review handler may look up a product's store for the existing receipt fingerprint.
CREATE OR REPLACE FUNCTION ido_management_ops.review_shop(target uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT p.store_id FROM public.products p WHERE p.id=target AND EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.catalog.review'))
$$;
-- Private transition used by single and batch reviews in the same transaction as the audit.
CREATE OR REPLACE FUNCTION ido_management_ops.apply_review(actor uuid,target uuid,version_id uuid,decision text,reason text) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p public.products%ROWTYPE; version public.product_review_versions%ROWTYPE; shop public.stores%ROWTYPE; staged boolean; proposal jsonb;
 v_entry jsonb; v_id uuid; v_saved public.product_variants%ROWTYPE; activated_variants integer:=0;
BEGIN
 SELECT * INTO p FROM public.products WHERE id=target FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'PRODUCT_NOT_FOUND';END IF;
 SELECT * INTO shop FROM public.stores WHERE id=p.store_id FOR SHARE;
 IF shop.status IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'PRODUCT_STORE_NOT_ACTIVE';END IF;
 SELECT * INTO version FROM public.product_review_versions v WHERE v.id=version_id AND v.product_id=p.id AND v.store_id=p.store_id AND v.status='pending' FOR UPDATE;
 staged:=p.status='active' AND p.approved_review_version_id IS DISTINCT FROM version_id;
 IF NOT FOUND OR p.current_review_version_id IS DISTINCT FROM version_id OR (p.status<>'pending_review' AND NOT staged) THEN RAISE EXCEPTION 'PRODUCT_REVIEW_VERSION_CONFLICT';END IF;
 IF staged AND decision='approve' THEN
   proposal:=version.snapshot->'product';
   IF (proposal->>'id',proposal->>'store_id') IS DISTINCT FROM (p.id::text,p.store_id::text) THEN RAISE EXCEPTION 'PRODUCT_REVIEW_VERSION_CONFLICT';END IF;
   p:=ido_management_ops.write_catalog_fields(target,p.store_id,proposal,'active');
   FOR v_entry IN SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(version.snapshot->'variants')='array' THEN version.snapshot->'variants' ELSE '[]'::jsonb END) LOOP
     v_id:=nullif(v_entry->>'id','')::uuid;
     IF v_id IS NULL OR EXISTS(SELECT 1 FROM public.product_variants pv WHERE pv.id=v_id AND pv.product_id=p.id) THEN CONTINUE; END IF;
     INSERT INTO public.product_variants(id,product_id,name,sku,barcode,image_url,attributes,price,stock,low_stock_threshold,weight_grams,manufacturing_spec)
     VALUES(v_id,p.id,v_entry->>'name',nullif(v_entry->>'sku',''),nullif(v_entry->>'barcode',''),nullif(v_entry->>'image_url',''),
       coalesce(v_entry->'attributes','{}'::jsonb),(v_entry->>'price')::numeric,coalesce((v_entry->>'stock')::integer,0),
       coalesce((v_entry->>'low_stock_threshold')::integer,5),nullif(v_entry->>'weight_grams','')::integer,
       coalesce(v_entry->'manufacturing_spec','{}'::jsonb))
     RETURNING * INTO v_saved;
     activated_variants:=activated_variants+1;
     INSERT INTO public.inventory_movements(store_id,product_id,variant_id,event_type,previous_stock,new_stock,delta,source,reason,created_by,metadata)
     VALUES(p.store_id,p.id,v_saved.id,'initial',NULL,v_saved.stock,v_saved.stock,'review_approval','商品规格变更审核通过生效',actor,
       jsonb_build_object('sku',v_saved.sku,'variant_name',v_saved.name,'product_name',p.name));
   END LOOP;
   IF activated_variants>0 THEN
     UPDATE public.product_templates t SET status='draft',version=t.version+1,updated_at=now()
     WHERE t.store_id=p.store_id AND t.product_id=p.id AND t.status='active';
   END IF;
 END IF;
 IF decision='approve' AND (shop.qualification_expires_at IS NULL OR shop.qualification_expires_at<=now()
 OR NOT coalesce(p.brand_rights_current AND p.ip_rights_current,false) OR NOT EXISTS(SELECT FROM public.product_categories c
 WHERE c.id=p.category_id AND c.name=p.category AND c.status='active' AND c.allows_products)) THEN RAISE EXCEPTION 'PRODUCT_NOT_MARKET_VISIBLE';END IF;
 UPDATE public.product_review_versions v SET status=CASE decision WHEN 'approve' THEN 'approved' ELSE 'rejected' END,
 reviewed_by=actor,reviewed_at=now(),review_reason=nullif(reason,'') WHERE v.id=version_id RETURNING * INTO version;
 UPDATE public.products AS old SET status=CASE WHEN decision='approve' OR staged THEN 'active' ELSE 'rejected' END,
 approved_review_version_id=CASE WHEN decision='approve' THEN version_id ELSE old.approved_review_version_id END,
 current_review_version_id=CASE WHEN staged AND decision='reject' THEN old.approved_review_version_id ELSE old.current_review_version_id END,
 reviewed_by=actor,reviewed_at=now(),review_reason=CASE WHEN staged AND decision='approve' THEN NULL ELSE nullif(reason,'') END,updated_at=now()
 WHERE old.id=target RETURNING * INTO p;
 RETURN ido_management_ops.product_dto(p)||jsonb_build_object('stores',jsonb_build_object('id',shop.id,'name',shop.name,'status',shop.status),
 'review_version',to_jsonb(version));
END $$;
CREATE OR REPLACE FUNCTION ido_management_ops.review_product(target uuid,version_id uuid,decision text,reason text,idem uuid,fingerprint text)
RETURNS TABLE(outcome text,item jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE actor uuid; shop uuid; audit_key text; prior public.product_mutation_idempotency%ROWTYPE;
 before_data jsonb:=jsonb_build_object('product_status','pending_review','review_version_status','pending'); after_data jsonb; meta jsonb;
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.catalog.review');
 IF actor IS NULL THEN RETURN QUERY SELECT 'denied',NULL::jsonb;RETURN;END IF;
 IF idem IS NULL OR coalesce(fingerprint,'') !~ '^[0-9a-f]{64}$' OR coalesce(decision,'') NOT IN ('approve','reject')
 OR reason IS NULL OR (decision='reject' AND char_length(btrim(reason))<4) THEN RAISE invalid_parameter_value;END IF;
 SELECT p.store_id INTO shop FROM public.products p WHERE p.id=target;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb;RETURN;END IF;
 audit_key:='product-review-audit:'||actor||':'||idem;
 PERFORM pg_advisory_xact_lock(hashtextextended(audit_key,0));
 after_data:=jsonb_build_object('product_status',CASE WHEN decision='approve' THEN 'active' ELSE 'rejected' END,'review_version_status',CASE WHEN decision='approve' THEN 'approved' ELSE 'rejected' END);
 meta:=jsonb_build_object('request_fingerprint',fingerprint,'review_version_id',version_id,'product_review_receipt_key',idem);
 SELECT * INTO prior FROM public.product_mutation_idempotency r WHERE (r.actor_id,r.action,r.idempotency_key)=(actor,'review',idem);
 IF FOUND THEN
   IF (prior.store_id,prior.product_id,prior.request_fingerprint) IS DISTINCT FROM (shop,target,fingerprint) THEN RETURN QUERY SELECT 'conflict',NULL::jsonb;
   ELSIF NOT EXISTS(SELECT FROM public.platform_admin_audit_events a WHERE a.source_event_key=audit_key AND a.actor_id=actor AND a.action='product_review.'||decision
     AND a.resource_type='catalog_product' AND a.resource_id=target::text AND a.permission='platform.catalog.review' AND a.before_state @> before_data AND a.after_state @> after_data AND a.metadata @> meta)
   THEN RETURN QUERY SELECT 'audit',NULL::jsonb;
   ELSE RETURN QUERY SELECT 'replay',prior.response_payload;END IF;RETURN;
 END IF;
 IF EXISTS(SELECT FROM public.platform_admin_audit_events a WHERE a.source_event_key=audit_key) THEN RETURN QUERY SELECT 'audit_conflict',NULL::jsonb;RETURN;END IF;
 item:=ido_management_ops.apply_review(actor,target,version_id,decision,reason);
 INSERT INTO public.product_mutation_idempotency(actor_id,store_id,action,idempotency_key,request_fingerprint,product_id,response_payload) VALUES(actor,shop,'review',idem,fingerprint,target,item);
 INSERT INTO public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
 VALUES(actor,'platform.catalog.review','product_review.'||decision,'catalog_product',target::text,audit_key,reason,before_data,after_data,meta);
 SET CONSTRAINTS public.product_review_transition_audit_required IMMEDIATE;
 SET CONSTRAINTS public.product_review_transition_audit_required DEFERRED;
 outcome:='ok';RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION ido_management_ops.dto(jsonb,text[],text[]),ido_management_ops.product_dto(public.products),
 ido_management_ops.catalog_snapshot(public.products,jsonb),ido_management_ops.write_catalog_fields(uuid,uuid,jsonb,text),
 ido_management_ops.edit_product(uuid,uuid,text,timestamptz,jsonb),ido_management_ops.review_shop(uuid),
 ido_management_ops.apply_review(uuid,uuid,uuid,text,text),ido_management_ops.review_product(uuid,uuid,text,text,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.edit_product(uuid,uuid,text,timestamptz,jsonb),ido_management_ops.review_shop(uuid),
 ido_management_ops.review_product(uuid,uuid,text,text,uuid,text) TO :"operations_role";
-- Batch idempotency and item-level errors use the existing three audit keys.
CREATE OR REPLACE FUNCTION ido_management_ops.review_batch(decision text,reason text,requested jsonb,idem uuid,fingerprint text)
RETURNS TABLE(outcome text,batch jsonb,items jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE actor uuid; current_batch public.platform_product_review_batches%ROWTYPE; entry jsonb; line public.platform_product_review_batch_items%ROWTYPE;
 target uuid; version_id uuid; key text; successes int:=0; failures int:=0; failure_reason text;
 before_item jsonb:=jsonb_build_object('product_status','pending_review','review_version_status','pending'); after_item jsonb; final_state jsonb; summary_meta jsonb;
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.catalog.review');
 IF actor IS NULL THEN RETURN QUERY SELECT 'denied',NULL::jsonb,NULL::jsonb;RETURN;END IF;
 IF idem IS NULL OR coalesce(fingerprint,'') !~ '^[0-9a-f]{64}$' OR coalesce(decision,'') NOT IN ('approve','reject') OR reason IS NULL
 OR (decision='reject' AND char_length(btrim(reason))<4) OR jsonb_typeof(requested) IS DISTINCT FROM 'array' OR jsonb_array_length(requested) NOT BETWEEN 1 AND 50
 THEN RAISE invalid_parameter_value;END IF;
 key:='product-review-batch-audit:'||actor||':'||idem;
 PERFORM pg_advisory_xact_lock(hashtextextended(key,0));
 after_item:=jsonb_build_object('product_status',CASE WHEN decision='approve' THEN 'active' ELSE 'rejected' END,
 'review_version_status',CASE WHEN decision='approve' THEN 'approved' ELSE 'rejected' END);
 SELECT b.* INTO current_batch FROM public.platform_product_review_batches b WHERE (b.actor_id,b.idempotency_key)=(actor,idem);
 IF FOUND THEN
   IF current_batch.request_fingerprint<>fingerprint THEN RETURN QUERY SELECT 'conflict',NULL::jsonb,NULL::jsonb;RETURN;END IF;
   IF NOT EXISTS(SELECT FROM public.platform_admin_audit_events a WHERE a.source_event_key=key AND a.actor_id=actor AND a.action='product_review.batch.'||decision
     AND a.permission='platform.catalog.review' AND a.resource_type='product_review_batch' AND a.resource_id=current_batch.id::text AND a.before_state->>'status'='running'
     AND a.after_state @> jsonb_build_object('status',current_batch.status,'total_count',current_batch.total_count,'succeeded_count',current_batch.succeeded_count,'failed_count',current_batch.failed_count)
     AND a.metadata @> jsonb_build_object('request_fingerprint',fingerprint,'product_review_batch_summary_id',current_batch.id,'idempotency_key',idem))
   THEN RETURN QUERY SELECT 'batch_audit',NULL::jsonb,NULL::jsonb;RETURN;END IF;
   IF EXISTS(SELECT FROM public.platform_product_review_batch_items i WHERE i.batch_id=current_batch.id AND i.status='succeeded' AND NOT EXISTS(
     SELECT FROM public.platform_admin_audit_events a WHERE a.source_event_key='product-review-batch-item-audit:'||i.batch_id||':'||i.id
       AND a.actor_id=actor AND a.permission='platform.catalog.review' AND a.action='product_review.'||decision AND a.resource_type='catalog_product'
       AND a.resource_id=i.product_id::text AND a.before_state @> before_item AND a.after_state @> after_item
       AND a.metadata @> jsonb_build_object('request_fingerprint',fingerprint,'review_version_id',i.review_version_id,'product_review_batch_item_id',i.id)))
   THEN RETURN QUERY SELECT 'batch_item_audit',NULL::jsonb,NULL::jsonb;RETURN;END IF;
   SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.created_at,i.id),'[]') INTO items FROM public.platform_product_review_batch_items i WHERE i.batch_id=current_batch.id;
   batch:=to_jsonb(current_batch);outcome:='replay';RETURN NEXT;RETURN;
 END IF;
 IF EXISTS(SELECT FROM public.platform_admin_audit_events a WHERE a.source_event_key=key) THEN RETURN QUERY SELECT 'audit_conflict',NULL::jsonb,NULL::jsonb;RETURN;END IF;
 INSERT INTO public.platform_product_review_batches(actor_id,decision,reason,idempotency_key,request_fingerprint,total_count)
 VALUES(actor,decision,reason,idem,fingerprint,jsonb_array_length(requested)) RETURNING * INTO current_batch;
 items:='[]';
 FOR entry IN SELECT value FROM jsonb_array_elements(requested) LOOP
   target:=(entry->>'product_id')::uuid;version_id:=(entry->>'review_version_id')::uuid;
   BEGIN
     PERFORM ido_management_ops.apply_review(actor,target,version_id,decision,reason);
     INSERT INTO public.platform_product_review_batch_items(batch_id,product_id,review_version_id,status) VALUES(current_batch.id,target,version_id,'succeeded') RETURNING * INTO line;
     INSERT INTO public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
     VALUES(actor,'platform.catalog.review','product_review.'||decision,'catalog_product',target::text,'product-review-batch-item-audit:'||current_batch.id||':'||line.id,
     reason,before_item,after_item,jsonb_build_object('request_fingerprint',fingerprint,'review_version_id',version_id,'product_review_batch_id',current_batch.id,'product_review_batch_item_id',line.id));
     successes:=successes+1;
   EXCEPTION WHEN raise_exception OR check_violation OR unique_violation OR foreign_key_violation THEN
     failure_reason:=CASE SQLERRM WHEN 'PRODUCT_REVIEW_VERSION_CONFLICT' THEN '商品审核版本已经变化，请刷新后重新核对'
       WHEN 'PRODUCT_NOT_FOUND' THEN '商品不存在' WHEN 'PRODUCT_STORE_NOT_ACTIVE' THEN '商品所属店铺不是正常营业状态'
       WHEN 'PRODUCT_NOT_MARKET_VISIBLE' THEN '请核对店铺资质、商品分类及品牌或 IP 授权后再审核' ELSE NULL END;
     IF failure_reason IS NULL THEN RAISE;END IF;
     INSERT INTO public.platform_product_review_batch_items(batch_id,product_id,review_version_id,status,error_message) VALUES(current_batch.id,target,version_id,'failed',failure_reason) RETURNING * INTO line;
     failures:=failures+1;
   END;
   items:=items||jsonb_build_array(to_jsonb(line));
 END LOOP;
 UPDATE public.platform_product_review_batches b SET status=CASE WHEN failures=0 THEN 'completed' WHEN successes=0 THEN 'failed' ELSE 'partial' END,
 succeeded_count=successes,failed_count=failures,completed_at=now() WHERE b.id=current_batch.id RETURNING * INTO current_batch;
 final_state:=jsonb_build_object('status',current_batch.status,'total_count',current_batch.total_count,'succeeded_count',successes,'failed_count',failures);
 summary_meta:=jsonb_build_object('request_fingerprint',fingerprint,'product_review_batch_summary_id',current_batch.id,'idempotency_key',idem);
 INSERT INTO public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
 VALUES(actor,'platform.catalog.review','product_review.batch.'||decision,'product_review_batch',current_batch.id::text,key,reason,
 jsonb_build_object('status','running','total_count',current_batch.total_count),final_state,summary_meta);
 SET CONSTRAINTS public.product_review_transition_audit_required,public.product_review_batch_item_audit_required,public.product_review_batch_audit_required IMMEDIATE;
 SET CONSTRAINTS public.product_review_transition_audit_required,public.product_review_batch_item_audit_required,public.product_review_batch_audit_required DEFERRED;
 batch:=to_jsonb(current_batch);outcome:='ok';RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION ido_management_ops.review_batch(text,text,jsonb,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.review_batch(text,text,jsonb,uuid,text) TO :"operations_role";
-- management-directory-reads.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.setup.db') OR NOT EXISTS(SELECT FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_setting('ido.setup.ops')
 WHERE n.nspname='ido_management_ops' AND n.nspowner=current_user::regrole AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)
 THEN RAISE EXCEPTION 'Unexpected directory binding';END IF;
END $guard$;
CREATE OR REPLACE FUNCTION ido_management_ops.sanitize_audit(data jsonb,depth integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 CASE jsonb_typeof(data)
 WHEN 'string' THEN RETURN to_jsonb(left(data#>>'{}',500));
 WHEN 'object' THEN
   IF depth>=4 THEN RETURN '"[truncated]"';END IF;
   SELECT coalesce(jsonb_object_agg(k,CASE WHEN k~*'(password|passcode|secret|token|authorization|cookie|phone|mobile|email|address|credential|totp|otp|key)$'
     THEN '"[redacted]"'::jsonb ELSE ido_management_ops.sanitize_audit(v,depth+1) END),'{}') INTO result FROM (SELECT * FROM jsonb_each(data) LIMIT 40) e(k,v);
 WHEN 'array' THEN
   IF depth>=4 THEN RETURN '"[truncated]"';END IF;
   SELECT coalesce(jsonb_agg(ido_management_ops.sanitize_audit(v,depth+1) ORDER BY n),'[]') INTO result
   FROM jsonb_array_elements(data) WITH ORDINALITY e(v,n) WHERE n<=20;
 ELSE RETURN data;
 END CASE;
 RETURN result;
END $$;
CREATE OR REPLACE VIEW ido_management_ops.platform_admin_audit_events WITH (security_barrier=true) AS
 SELECT e.id,e.actor_id,e.permission,e.action,e.resource_type,e.resource_id,e.source_event_key,e.reason,e.trace_id,e.created_at,
 ido_management_ops.sanitize_audit(e.before_state) before_state,ido_management_ops.sanitize_audit(e.after_state) after_state,
 ido_management_ops.sanitize_audit(e.metadata) metadata FROM public.platform_admin_audit_events e
 WHERE EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.audit.read'));
CREATE OR REPLACE VIEW ido_management_ops.platform_admin_role_assignments WITH (security_barrier=true) AS
 SELECT r.id,r.user_id,r.role,r.status,r.assigned_by,r.reason,r.expires_at,r.revoked_at,r.created_at,r.updated_at
 FROM public.platform_admin_role_assignments r WHERE EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.assignments.read'));
CREATE OR REPLACE VIEW ido_management_ops.profiles WITH (security_barrier=true) AS
 SELECT p.id,p.display_name,p.avatar_url FROM public.profiles p WHERE EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.assignments.read'))
 AND EXISTS(SELECT FROM public.platform_admin_role_assignments r WHERE r.user_id=p.id);
CREATE OR REPLACE FUNCTION ido_management_ops.directory_page(domain text,cursor_id uuid) RETURNS TABLE(
 id uuid,account_domain text,identity_issuer text,identity_subject text,display_name text,store_id uuid,status text,version bigint,
 created_at timestamptz,updated_at timestamptz,store_name text,roles jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT a.id,a.account_domain,a.identity_issuer,a.identity_subject,a.display_name,a.store_id,a.status,a.version,a.created_at,a.updated_at,s.name,
 coalesce((SELECT jsonb_agg(jsonb_build_object('role',r.role,'status',r.status)) FROM public.platform_admin_role_assignments r WHERE r.user_id=a.id),'[]')
 FROM public.management_accounts a LEFT JOIN public.stores s ON s.id=a.store_id WHERE a.account_domain=domain AND domain IN ('store','platform')
 AND (cursor_id IS NULL OR a.id<cursor_id) AND EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.directory.read'))
 ORDER BY a.id DESC LIMIT 31;
$$;
REVOKE ALL ON FUNCTION ido_management_ops.sanitize_audit(jsonb,integer),ido_management_ops.directory_page(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.sanitize_audit(jsonb,integer),ido_management_ops.directory_page(text,uuid) TO :"operations_role";
GRANT SELECT ON ido_management_ops.platform_admin_audit_events,ido_management_ops.platform_admin_role_assignments,ido_management_ops.profiles TO :"operations_role";
-- management-crowdfunding.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.setup.db') OR NOT EXISTS(SELECT FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_setting('ido.setup.ops')
 WHERE n.nspname='ido_management_ops' AND n.nspowner=current_user::regrole AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)
 THEN RAISE EXCEPTION 'Unexpected crowdfunding binding';END IF;
END $guard$;
CREATE OR REPLACE FUNCTION ido_management_ops.campaign_view(c public.crowdfunding_campaigns,s public.stores) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('id',c.id,'status',c.status,'origin',c.origin,'title',c.title,
  'description',c.description,'category',c.category,'cover_url',c.cover_url,'image_urls',c.image_urls,
  'target_quantity',c.target_quantity,'reserved_quantity',c.reserved_quantity,'price_min',c.price_min,'price_max',c.price_max,
  'currency',c.currency,'duration_days',c.duration_days,'ship_days',c.ship_days,'per_user_limit',c.per_user_limit,'options',c.options,
  'starts_at',c.starts_at,'ends_at',c.ends_at,'pricing_deadline',c.pricing_deadline,'final_price',c.final_price,
  'product_id',c.product_id,'priority_until',c.priority_until,'version',c.version,
  'store',jsonb_build_object('id',s.id,'name',s.name,'logo_url',s.logo_url))||jsonb_build_object('review_note',c.review_note,'reviewed_at',c.reviewed_at,'created_at',c.created_at,
  'updated_at',c.updated_at,'rules',c.rules,
  'selection_counts',coalesce((select jsonb_agg(jsonb_build_object('selection',grouped.selection,'quantity',grouped.quantity) order by grouped.quantity desc)
    from (select reservation.selection,sum(reservation.quantity)::int quantity from public.crowdfunding_reservations reservation
      where reservation.campaign_id=c.id group by reservation.selection) grouped),'[]'::jsonb))
$$;
CREATE OR REPLACE FUNCTION ido_management_ops.store_campaigns(target uuid) RETURNS TABLE(item jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT ido_management_ops.campaign_view(c,s) FROM public.crowdfunding_campaigns c JOIN public.stores s ON s.id=c.store_id
 JOIN ido_management_ops.actor(current_setting('ido.book.scope',true)) a ON a.store_id=c.store_id
 WHERE current_setting('ido.book.scope',true) IN ('store.crowdfunding.read','store.crowdfunding.edit')
 AND (target IS NULL OR c.id=target) ORDER BY c.created_at DESC,c.id DESC LIMIT 100
$$;
CREATE OR REPLACE FUNCTION ido_management_ops.campaign_queue() RETURNS TABLE(item jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT ido_management_ops.campaign_view(c,s)||jsonb_build_object('checks',jsonb_build_object(
 'store_open',s.status='active' AND s.qualification_expires_at>statement_timestamp(),
 'category_open',EXISTS(SELECT FROM public.product_categories k WHERE k.name=c.category AND k.status='active' AND k.allows_products),
 'store_live',(SELECT count(*) FROM public.crowdfunding_campaigns other WHERE other.store_id=c.store_id AND other.status='live')))
 FROM public.crowdfunding_campaigns c JOIN public.stores s ON s.id=c.store_id
 WHERE c.status='reviewing' AND EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.market.read'))
 ORDER BY c.updated_at,c.id LIMIT 100
$$;
CREATE OR REPLACE FUNCTION ido_management_ops.community_rules() RETURNS TABLE(settings jsonb,version integer,updated_at text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT s.settings,s.version,s.updated_at::text FROM public.community_settings s WHERE s.id=1 AND
 ((current_setting('ido.book.scope',true) IN ('store.crowdfunding.read','store.crowdfunding.edit') AND EXISTS(SELECT FROM ido_management_ops.actor(current_setting('ido.book.scope',true))))
 OR (current_setting('ido.book.scope',true) IN ('platform.market.read','platform.market.manage','platform.crowdfunding.review')
 AND EXISTS(SELECT FROM ido_management_ops.platform_actor(current_setting('ido.book.scope',true)))))
$$;
CREATE OR REPLACE FUNCTION ido_management_ops.save_community_rules(proposal jsonb,expected integer,reason text) RETURNS TABLE(version integer,updated_at text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid; active_version integer;
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.market.manage');
 IF actor IS NULL OR reason IS NULL OR char_length(btrim(reason)) NOT BETWEEN 2 AND 200 OR expected IS NULL OR expected<0 OR
 jsonb_typeof(proposal->'crowdfunding') IS DISTINCT FROM 'object' OR jsonb_typeof(proposal->'creator') IS DISTINCT FROM 'object' THEN RAISE invalid_parameter_value;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('community-settings',0));
 SELECT s.version INTO active_version FROM public.community_settings s WHERE id=1 FOR UPDATE;
 IF coalesce(active_version,0)<>expected THEN RETURN;END IF;
 INSERT INTO public.community_settings AS s(id,settings,version,updated_by,updated_at) VALUES(1,proposal,expected+1,actor,now())
 ON CONFLICT(id) DO UPDATE SET settings=excluded.settings,version=excluded.version,updated_by=excluded.updated_by,updated_at=now()
 RETURNING s.version,s.updated_at::text INTO version,updated_at;
 INSERT INTO public.community_settings_events(version,settings,reason,actor_id) VALUES(version,proposal,reason,actor);
 RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION ido_management_ops.campaign_view(public.crowdfunding_campaigns,public.stores),ido_management_ops.store_campaigns(uuid),
 ido_management_ops.campaign_queue(),ido_management_ops.community_rules(),ido_management_ops.save_community_rules(jsonb,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.store_campaigns(uuid),ido_management_ops.campaign_queue(),ido_management_ops.community_rules(),
 ido_management_ops.save_community_rules(jsonb,integer,text) TO :"operations_role";
CREATE OR REPLACE FUNCTION ido_management_ops.campaign_draft(target uuid,request_key uuid,expected integer,draft jsonb)
RETURNS TABLE(outcome text,item jsonb) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE merchant record; saved public.crowdfunding_campaigns%ROWTYPE; fields public.crowdfunding_campaigns%ROWTYPE; current_draft jsonb;
BEGIN
 SELECT * INTO merchant FROM ido_management_ops.actor('store.crowdfunding.edit');
 IF merchant.actor_id IS NULL THEN RAISE insufficient_privilege; END IF;
 IF (target IS NULL)=(request_key IS NULL) OR jsonb_typeof(draft) IS DISTINCT FROM 'object'
 OR (draft - ARRAY['title','description','category','cover_url','image_urls','target_quantity','price_min','price_max','duration_days','ship_days','per_user_limit','options'])<>'{}'::jsonb THEN RAISE invalid_parameter_value;END IF;
 fields:=jsonb_populate_record(NULL::public.crowdfunding_campaigns,draft);
 IF target IS NULL THEN
   INSERT INTO public.crowdfunding_campaigns(store_id,create_key,title,description,category,cover_url,image_urls,target_quantity,price_min,price_max,duration_days,ship_days,per_user_limit,options,status)
   VALUES(merchant.store_id,request_key,fields.title,fields.description,fields.category,fields.cover_url,fields.image_urls,fields.target_quantity,fields.price_min,fields.price_max,fields.duration_days,fields.ship_days,fields.per_user_limit,fields.options,'draft')
   ON CONFLICT(store_id,create_key) DO NOTHING RETURNING * INTO saved;
   IF FOUND THEN
     INSERT INTO public.crowdfunding_events(campaign_id,actor_id,actor_role,action,from_status,to_status) VALUES(saved.id,merchant.actor_id,'store','create',NULL,'draft');outcome:='created';
   ELSE
     SELECT * INTO STRICT saved FROM public.crowdfunding_campaigns WHERE store_id=merchant.store_id AND create_key=request_key;
     SELECT jsonb_object_agg(k,to_jsonb(saved)->k) INTO current_draft FROM jsonb_object_keys(draft) k;
     IF current_draft IS DISTINCT FROM draft THEN RETURN QUERY SELECT 'key_conflict',NULL::jsonb;RETURN;END IF;
     outcome:='replay';
   END IF;
 ELSE
   SELECT * INTO saved FROM public.crowdfunding_campaigns WHERE id=target AND store_id=merchant.store_id FOR UPDATE;
   IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb;RETURN;END IF;
   IF saved.version IS DISTINCT FROM expected THEN RETURN QUERY SELECT 'stale',NULL::jsonb;RETURN;END IF;
   IF saved.status NOT IN ('draft','rejected') THEN RETURN QUERY SELECT 'state',NULL::jsonb;RETURN;END IF;
   UPDATE public.crowdfunding_campaigns SET title=fields.title,description=fields.description,category=fields.category,
     cover_url=fields.cover_url,image_urls=fields.image_urls,target_quantity=fields.target_quantity,price_min=fields.price_min,price_max=fields.price_max,
     duration_days=fields.duration_days,ship_days=fields.ship_days,per_user_limit=fields.per_user_limit,options=fields.options,version=version+1,updated_at=now()
     WHERE id=target RETURNING * INTO saved;
   outcome:='ok';
 END IF;
 SELECT ido_management_ops.campaign_view(saved,s) INTO item FROM public.stores s WHERE s.id=merchant.store_id;RETURN NEXT;
END $$;
CREATE OR REPLACE FUNCTION ido_management_ops.campaign_transition(target uuid,expected integer,operation text,product uuid,note text,submitted_rules jsonb)
RETURNS TABLE(outcome text,item jsonb) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid; shop uuid; c public.crowdfunding_campaigns%ROWTYPE; s public.stores%ROWTYPE; p public.products%ROWTYPE;
  current_rules jsonb; next_state text; event_name text; actor_domain text;
BEGIN
 IF operation IN ('approve','reject') THEN
   SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.crowdfunding.review');
   actor_domain:='platform';
 ELSIF operation IN ('submit','withdraw','end','price') THEN
   SELECT a.actor_id,a.store_id INTO actor,shop FROM ido_management_ops.actor('store.crowdfunding.edit') a;
   actor_domain:='store';
 ELSE RAISE invalid_parameter_value;END IF;
 IF actor IS NULL THEN RAISE insufficient_privilege;END IF;
 IF operation='price' THEN PERFORM pg_advisory_xact_lock(hashtextextended('crowdfunding-purchase:'||product,0));END IF;
 IF operation IN ('approve','submit') THEN PERFORM pg_advisory_xact_lock(hashtextextended('community-settings',0));END IF;
 SELECT * INTO c FROM public.crowdfunding_campaigns WHERE id=target AND (actor_domain='platform' OR store_id=shop) FOR UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb;RETURN;END IF;
 IF c.version IS DISTINCT FROM expected THEN RETURN QUERY SELECT 'stale',NULL::jsonb;RETURN;END IF;
 SELECT * INTO STRICT s FROM public.stores WHERE id=c.store_id FOR UPDATE;
 IF (operation='submit' AND c.status NOT IN ('draft','rejected')) OR (operation IN ('withdraw','approve','reject') AND c.status<>'reviewing')
 OR (operation='end' AND c.status<>'live') OR (operation='price' AND c.status<>'succeeded') THEN RETURN QUERY SELECT 'state',NULL::jsonb;RETURN;END IF;
 IF operation IN ('submit','approve') THEN
   SELECT settings->'crowdfunding' INTO current_rules FROM public.community_settings WHERE id=1;
   IF NOT FOUND THEN
     current_rules:='{"reviewRequired":true,"minDurationDays":7,"maxDurationDays":30,"minTargetQuantity":10,"maxTargetQuantity":5000,"maxPriceSpread":1.5,"maxPerUser":5,"maxLivePerStore":3,"priorityHours":48,"pricingDays":7}';
   END IF;
   IF current_rules IS DISTINCT FROM submitted_rules THEN RETURN QUERY SELECT 'rules',NULL::jsonb;RETURN;END IF;
   IF s.status<>'active' OR s.qualification_expires_at IS NULL OR s.qualification_expires_at<=statement_timestamp() THEN RETURN QUERY SELECT 'closed',NULL::jsonb;RETURN;END IF;
   IF operation='submit' AND (current_rules->>'reviewRequired')::boolean THEN next_state:='reviewing';event_name:='submit';
   ELSE
     IF (SELECT count(*) FROM public.crowdfunding_campaigns WHERE store_id=s.id AND status='live')>=(current_rules->>'maxLivePerStore')::integer THEN RETURN QUERY SELECT 'live_limit',NULL::jsonb;RETURN;END IF;
     next_state:='live'; event_name:='go_live';
   END IF;
 ELSIF operation='reject' THEN
   IF note IS NULL OR length(btrim(note)) NOT BETWEEN 2 AND 300 THEN RAISE invalid_parameter_value;END IF;
   next_state:='rejected';event_name:='reject';
 ELSIF operation='withdraw' THEN next_state:='draft';event_name:='withdraw';
 ELSIF operation='end' THEN next_state:=CASE WHEN c.reserved_quantity>=c.target_quantity THEN 'succeeded' ELSE 'cancelled' END;event_name:='end_early';
 ELSE
   IF c.pricing_deadline IS NULL OR c.pricing_deadline<=statement_timestamp() THEN RETURN QUERY SELECT 'expired',NULL::jsonb;RETURN;END IF;
   SELECT * INTO p FROM public.products WHERE id=product AND store_id=c.store_id AND status='active' FOR SHARE;
   IF NOT FOUND THEN RETURN QUERY SELECT 'product',NULL::jsonb;RETURN;END IF;
   IF p.currency<>c.currency OR p.base_price>c.price_max THEN RETURN QUERY SELECT 'price_cap',NULL::jsonb;RETURN;END IF;
   next_state:='priced';event_name:='price';
 END IF;
 UPDATE public.crowdfunding_campaigns AS campaigns SET status=next_state,
   review_note=CASE WHEN operation IN ('approve','reject') THEN nullif(note,'') WHEN next_state='reviewing' THEN NULL ELSE review_note END,
   reviewed_by=CASE WHEN actor_domain='platform' THEN actor ELSE reviewed_by END,reviewed_at=CASE WHEN actor_domain='platform' THEN now() ELSE reviewed_at END,
   rules=CASE WHEN next_state='live' THEN current_rules ELSE campaigns.rules END,
   starts_at=CASE WHEN next_state='live' THEN statement_timestamp() ELSE starts_at END,
   ends_at=CASE WHEN next_state='live' THEN statement_timestamp()+make_interval(days=>c.duration_days) WHEN operation='end' THEN statement_timestamp() ELSE ends_at END,
   pricing_deadline=CASE WHEN operation='end' AND next_state='succeeded' THEN statement_timestamp()+make_interval(days=>(c.rules->>'pricingDays')::int) WHEN operation='end' THEN NULL ELSE pricing_deadline END,
   product_id=CASE WHEN operation='price' THEN p.id ELSE product_id END,final_price=CASE WHEN operation='price' THEN p.base_price ELSE final_price END,
   priority_until=CASE WHEN operation='price' THEN statement_timestamp()+make_interval(hours=>(c.rules->>'priorityHours')::int) ELSE priority_until END,
   version=campaigns.version+1,updated_at=now()
 WHERE campaigns.id=c.id;
 INSERT INTO public.crowdfunding_events(campaign_id,actor_id,actor_role,action,from_status,to_status,note)
 VALUES(c.id,actor,actor_domain,event_name,c.status,next_state,CASE WHEN operation='reject' THEN note WHEN operation='price' THEN '¥'||trim_scale(p.base_price)::text END);
 SELECT ido_management_ops.campaign_view(record,s) INTO item FROM public.crowdfunding_campaigns record WHERE record.id=c.id;
 outcome:='ok';RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION ido_management_ops.campaign_draft(uuid,uuid,integer,jsonb),ido_management_ops.campaign_transition(uuid,integer,text,uuid,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.campaign_draft(uuid,uuid,integer,jsonb),ido_management_ops.campaign_transition(uuid,integer,text,uuid,text,jsonb) TO :"operations_role";
-- management-user-limits.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.setup.db') OR NOT EXISTS(SELECT FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_setting('ido.setup.ops')
 WHERE n.nspname='ido_management_ops' AND n.nspowner=current_user::regrole AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)
 THEN RAISE EXCEPTION 'Unexpected task limit role binding';END IF;
END $guard$;
CREATE OR REPLACE FUNCTION ido_management_ops.user_list(search text,page_after uuid,page_size integer) RETURNS TABLE(
 id uuid,display_name text,account_status text,created_at timestamptz,management_version integer,ai_month bigint,order_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT p.id,coalesce(p.display_name,''),p.account_status,p.created_at,p.management_version::integer,
 (SELECT count(*) FROM public.ai_generation_jobs j WHERE j.user_id=p.id AND j.created_at>=date_trunc('month',now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai'),
 (SELECT count(*) FROM public.orders o WHERE o.user_id=p.id)
 FROM public.profiles p WHERE p.account_domain='consumer' AND EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.users.read'))
 AND (page_after IS NULL OR p.id<page_after) AND char_length(search)<=120 AND (search='' OR p.id::text=search OR strpos(lower(p.display_name),lower(search))>0 OR
 (replace(search,'-','') ~* '^[0-9a-f]{6,32}$' AND strpos(replace(p.id::text,'-',''),lower(replace(search,'-','')))=1))
 ORDER BY p.id DESC LIMIT greatest(0,least(page_size,51));
$$;
-- Only aggregate counters for one consumer leave the database. No generation, prompt, purchase or payment rows are exposed.
CREATE OR REPLACE FUNCTION ido_management_ops.user_experience(target uuid,account_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE revision record; policy jsonb; moment timestamptz:=statement_timestamp(); starts timestamptz; ends timestamptz; cycle record;
 zone text; reset_hour integer; used bigint; bonus bigint; active integer; recent integer; first_recent timestamptz; last_admission timestamptz;
 cap integer; daily_total integer; cooldown timestamptz; retry timestamptz; blocked text;
 effective_daily_remaining bigint; trust_unverified integer; trust_verified integer; trust_hash text; trust_is_l2 boolean:=false;
 trust_month_start timestamptz; trust_monthly_used integer:=0; trust_monthly_remaining integer;
BEGIN
 SELECT r.version,r.policy INTO revision FROM ai_experience_policy.releases r WHERE r.cancelled_at IS NULL AND r.effective_at<=moment ORDER BY r.effective_at DESC,r.version DESC LIMIT 1;
 IF NOT FOUND THEN RETURN NULL;END IF;
 policy:=revision.policy;zone:=policy#>>'{reset,timezone}';reset_hour:=(policy#>>'{reset,hour}')::integer;
 daily_total:=CASE WHEN policy ? 'daily' THEN (policy#>>'{daily,total}')::integer
 ELSE (policy#>>'{creation,daily}')::integer+(policy#>>'{display,daily}')::integer END;
 IF daily_total IS NULL OR daily_total<0 OR zone IS NULL OR zone NOT IN ('UTC','Asia/Shanghai')
 OR reset_hour IS NULL OR reset_hour NOT BETWEEN 0 AND 23 THEN RAISE EXCEPTION 'EXPERIENCE_RUNTIME_POLICY_INVALID';END IF;
 starts:=(date_trunc('day',(moment AT TIME ZONE zone)-make_interval(hours=>reset_hour))+make_interval(hours=>reset_hour)) AT TIME ZONE zone;
 ends:=starts+interval '24 hours';
 SELECT c.starts_at,c.ends_at INTO cycle FROM ai_experience_runtime.cycles c WHERE c.user_id=target;
 IF FOUND AND cycle.ends_at>moment THEN starts:=cycle.starts_at;ends:=cycle.ends_at;
 ELSIF FOUND AND cycle.ends_at>starts THEN starts:=cycle.ends_at;END IF;
 SELECT count(*) INTO used FROM ai_experience_runtime.reservations r WHERE r.user_id=target AND r.source='daily' AND r.state<>'released' AND r.admitted_at>=starts;
 SELECT coalesce(sum(greatest(0,g.creation-(SELECT count(*) FROM ai_experience_runtime.reservations r WHERE r.order_id=g.order_id AND r.feature='creation' AND r.state<>'released'))),0)
 INTO bonus FROM ai_experience_runtime.grants g WHERE g.user_id=target AND g.expires_at>moment;
 SELECT count(*) INTO active FROM public.ai_generation_jobs j WHERE j.user_id=target AND j.status IN ('queued','processing','cancel_requested');
 SELECT count(*) FILTER(WHERE r.admitted_at>moment-interval '1 minute'), min(r.admitted_at) FILTER(WHERE r.admitted_at>moment-interval '1 minute'),max(r.admitted_at)
 INTO recent,first_recent,last_admission FROM ai_experience_runtime.reservations r WHERE r.user_id=target;
 cap:=least(account_limit,(policy#>>'{protection,concurrent}')::integer);cooldown:=last_admission+make_interval(secs=>(policy#>>'{protection,cooldownSeconds}')::integer);
 IF active>=cap THEN blocked:='AI_ACTIVE_LIMIT_EXCEEDED';
 ELSIF recent>=(policy#>>'{protection,requestsPerMinute}')::integer OR cooldown>moment THEN
   blocked:='AI_EXPERIENCE_RATE_LIMIT';retry:=greatest(cooldown,CASE WHEN recent>=(policy#>>'{protection,requestsPerMinute}')::integer THEN first_recent+interval '1 minute' END);
 END IF;
 effective_daily_remaining:=greatest(0,daily_total-used);
 IF to_regclass('public.trust_ai_quota_settings') IS NOT NULL AND to_regclass('public.user_identity_verifications') IS NOT NULL THEN
   SELECT coalesce(s.unverified_monthly_limit,10),coalesce(s.verified_monthly_limit,30)
     INTO trust_unverified,trust_verified FROM public.trust_ai_quota_settings s WHERE s.singleton=true;
   IF NOT FOUND THEN trust_unverified:=10; trust_verified:=30; END IF;
   SELECT v.id_number_hash INTO trust_hash FROM public.user_identity_verifications v
     WHERE v.user_id=target AND v.status='approved' ORDER BY v.reviewed_at DESC NULLS LAST,v.updated_at DESC LIMIT 1;
   trust_is_l2:=FOUND;
   trust_month_start:=date_trunc('month',moment AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai';
   IF to_regclass('ai_experience_runtime.reservations') IS NOT NULL THEN
     IF trust_is_l2 THEN
       SELECT count(DISTINCT r.generation_id)::integer INTO trust_monthly_used
         FROM ai_experience_runtime.reservations r
         WHERE r.source='daily' AND r.state<>'released' AND r.admitted_at>=trust_month_start
           AND NOT EXISTS (SELECT 1 FROM public.ai_generation_jobs j WHERE j.id=r.generation_id AND j.status IN ('cancelled','failed'))
           AND (r.user_id=target OR r.user_id IN (SELECT v.user_id FROM public.user_identity_verifications v WHERE v.id_number_hash=trust_hash AND v.status='approved'));
     ELSE
       SELECT count(DISTINCT r.generation_id)::integer INTO trust_monthly_used
         FROM ai_experience_runtime.reservations r
         WHERE r.user_id=target AND r.source='daily' AND r.state<>'released' AND r.admitted_at>=trust_month_start
           AND NOT EXISTS (SELECT 1 FROM public.ai_generation_jobs j WHERE j.id=r.generation_id AND j.status IN ('cancelled','failed'));
     END IF;
   ELSE
     IF trust_is_l2 THEN
       SELECT count(*)::integer INTO trust_monthly_used FROM public.ai_generation_jobs j
         JOIN public.ai_credit_accounts a ON a.user_id=j.user_id AND coalesce(a.plan_key,'')<>'paid'
         WHERE j.created_at>=trust_month_start AND j.status NOT IN ('cancelled','failed')
           AND (j.user_id=target OR j.user_id IN (SELECT v.user_id FROM public.user_identity_verifications v WHERE v.id_number_hash=trust_hash AND v.status='approved'));
     ELSE
       SELECT count(*)::integer INTO trust_monthly_used FROM public.ai_generation_jobs j
         JOIN public.ai_credit_accounts a ON a.user_id=j.user_id AND coalesce(a.plan_key,'')<>'paid'
         WHERE j.user_id=target AND j.created_at>=trust_month_start AND j.status NOT IN ('cancelled','failed');
     END IF;
   END IF;
   trust_monthly_remaining:=greatest(0,(CASE WHEN trust_is_l2 THEN trust_verified ELSE trust_unverified END)-trust_monthly_used);
   effective_daily_remaining:=least(effective_daily_remaining,trust_monthly_remaining);
 END IF;
 RETURN jsonb_build_object('version',revision.version,'feature','creation','dailyLimit',daily_total,
 'dailyRemaining',effective_daily_remaining,'bonusRemaining',bonus,
 'resetsAt',to_char(ends AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'activeCount',active,'activeLimit',cap,'blockedReason',blocked,
 'retryAt',to_char(retry AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
END $$;
CREATE OR REPLACE FUNCTION ido_management_ops.user_detail(target uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE person public.profiles%ROWTYPE; funds public.ai_credit_accounts%ROWTYPE; quota jsonb; availability jsonb; roles jsonb; deletion jsonb; scope text:=current_setting('ido.book.scope',true);
BEGIN
 IF scope NOT IN ('platform.users.read','platform.tasks.limit','platform.users.manage') OR NOT EXISTS(SELECT FROM ido_management_ops.platform_actor(scope)) THEN RETURN NULL;END IF;
 SELECT * INTO person FROM public.profiles p WHERE p.id=target AND p.account_domain='consumer';
 IF NOT FOUND THEN RETURN NULL;END IF;
 SELECT * INTO funds FROM public.ai_credit_accounts c WHERE c.user_id=target;
 IF FOUND THEN
   quota:=jsonb_build_object('available_credits',funds.available_credits,'reserved_credits',funds.reserved_credits,'lifetime_charged_credits',funds.lifetime_charged_credits,
   'daily_limit',funds.daily_limit,'active_limit',funds.active_limit,'quota_version',funds.quota_version,'cycle_ends_at',to_char(funds.cycle_ends_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
   'daily_used',(SELECT count(*) FROM public.ai_generation_jobs j WHERE j.user_id=target AND j.created_at>=date_trunc('day',now())),
   'active_count',(SELECT count(*) FROM public.ai_generation_jobs j WHERE j.user_id=target AND j.status IN ('queued','processing','cancel_requested')),'plan_key',funds.plan_key);
   IF person.account_status NOT IN ('deletion_executing','deleted') THEN availability:=ido_management_ops.user_experience(target,funds.active_limit);END IF;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('role',r.role,'status',r.status,'expires_at',r.expires_at) ORDER BY r.role),'[]') INTO roles
 FROM public.platform_admin_role_assignments r WHERE r.user_id=target;
 SELECT jsonb_build_object('id',d.id,'status',d.status,'scheduled_for',d.scheduled_for) INTO deletion FROM public.account_deletion_requests d WHERE d.user_id=target ORDER BY d.requested_at DESC LIMIT 1;
 RETURN jsonb_build_object('user',jsonb_build_object('id',person.id,'display_name',coalesce(person.display_name,''),'account_status',person.account_status,
 'created_at',person.created_at,'management_version',person.management_version),'quota',quota,'platform_roles',roles,'deletion',deletion,'checked_at',statement_timestamp(),
 'quota_controls',jsonb_build_object('paid_adjustments',false,'account_status_controls',true))||CASE WHEN availability IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('experience',availability) END;
END $$;
CREATE OR REPLACE FUNCTION ido_management_ops.set_user_account_status(target uuid,idem uuid,expected_version integer,next_action text,reason text,fingerprint text)
RETURNS TABLE(outcome text,snapshot jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE acting record; person public.profiles%ROWTYPE; event_key text; prior jsonb; before_user jsonb; next_status text; scope text:=current_setting('ido.book.scope',true);
BEGIN
 SELECT * INTO acting FROM ido_management_ops.platform_actor(scope);
 IF NOT FOUND OR scope NOT IN ('platform.tasks.limit','platform.users.manage') OR NOT ('super_admin'=ANY(acting.roles)) THEN RETURN QUERY SELECT 'denied',NULL::jsonb;RETURN; END IF;
 IF target IS NULL OR idem IS NULL OR coalesce(fingerprint,'') !~ '^[a-f0-9]{64}$' OR expected_version IS NULL OR expected_version<1
  OR next_action IS NULL OR next_action NOT IN ('suspend','restore') OR reason IS NULL OR char_length(btrim(reason)) NOT BETWEEN 4 AND 500
 THEN RAISE invalid_parameter_value;END IF;
 IF target=acting.actor_id THEN RETURN QUERY SELECT 'self',NULL::jsonb;RETURN;END IF;
 event_key:='platform-user:'||acting.actor_id||':'||idem;
 PERFORM pg_advisory_xact_lock(hashtextextended(event_key,0));
 SELECT e.metadata INTO prior FROM public.platform_admin_audit_events e WHERE e.source_event_key=event_key;
 IF FOUND THEN
   IF prior->>'fingerprint' IS DISTINCT FROM fingerprint OR prior->>'account_status_only' IS DISTINCT FROM 'true' THEN RETURN QUERY SELECT 'conflict',NULL::jsonb;
   ELSE RETURN QUERY SELECT 'replay',prior->'snapshot';END IF;RETURN;
 END IF;
 SELECT p.* INTO person FROM public.profiles p WHERE p.id=target AND p.account_domain='consumer' FOR NO KEY UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb;RETURN;END IF;
 IF person.management_version<>expected_version THEN RETURN QUERY SELECT 'stale',NULL::jsonb;RETURN;END IF;
 IF person.account_status<>(CASE WHEN next_action='suspend' THEN 'active' ELSE 'suspended' END) THEN RETURN QUERY SELECT 'state',NULL::jsonb;RETURN;END IF;
 IF EXISTS(SELECT 1 FROM public.platform_admin_role_assignments r WHERE r.user_id=target AND r.status='active' AND (r.expires_at IS NULL OR r.expires_at>now()))
  OR EXISTS(SELECT 1 FROM public.account_roles ar WHERE ar.user_id=target AND ar.role='admin' AND ar.active) THEN
   RETURN QUERY SELECT 'privileged',NULL::jsonb;RETURN;
 END IF;
 before_user:=ido_management_ops.user_detail(target)->'user';
 next_status:=CASE WHEN next_action='suspend' THEN 'suspended' ELSE 'active' END;
 UPDATE public.profiles SET account_status=next_status,management_version=management_version+1,updated_at=now() WHERE id=target AND account_domain='consumer';
 snapshot:=ido_management_ops.user_detail(target);
 INSERT INTO public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
 VALUES(acting.actor_id,'platform.users.manage','user.'||next_action,'user_account',target::text,event_key,reason,before_user,snapshot->'user',
 jsonb_build_object('fingerprint',fingerprint,'account_status_only',true,'snapshot',snapshot));
 outcome:='ok';RETURN NEXT;
END $$;
CREATE OR REPLACE FUNCTION ido_management_ops.set_task_limits(target uuid,idem uuid,expected_version integer,daily integer,active integer,original_expiry timestamptz,reason text,fingerprint text)
RETURNS TABLE(outcome text,snapshot jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid; credit public.ai_credit_accounts%ROWTYPE; account_state text; event_key text; prior jsonb; before_quota jsonb;
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.tasks.limit');
 IF actor IS NULL OR idem IS NULL OR coalesce(fingerprint,'') !~ '^[a-f0-9]{64}$' OR expected_version IS NULL OR expected_version<1 OR daily IS NULL OR daily NOT BETWEEN 0 AND 10000
 OR active IS NULL OR active NOT BETWEEN 0 AND 10 OR reason IS NULL OR char_length(btrim(reason)) NOT BETWEEN 4 AND 500 THEN RAISE invalid_parameter_value;END IF;
 event_key:='platform-user:'||actor||':'||idem;
 PERFORM pg_advisory_xact_lock(hashtextextended(event_key,0));
 SELECT e.metadata INTO prior FROM public.platform_admin_audit_events e WHERE e.source_event_key=event_key;
 IF FOUND THEN
   IF prior->>'fingerprint' IS DISTINCT FROM fingerprint OR prior->>'task_limits_only' IS DISTINCT FROM 'true' THEN RETURN QUERY SELECT 'conflict',NULL::jsonb;
   ELSE RETURN QUERY SELECT 'replay',prior->'snapshot';END IF;RETURN;
 END IF;
 SELECT c.* INTO credit FROM public.ai_credit_accounts c WHERE c.user_id=target FOR UPDATE;
 SELECT p.account_status INTO account_state FROM public.profiles p WHERE p.id=target AND p.account_domain='consumer' FOR NO KEY UPDATE;
 IF account_state IS NULL THEN RETURN QUERY SELECT 'missing',NULL::jsonb;RETURN;END IF;
 IF account_state<>'active' THEN RETURN QUERY SELECT 'inactive',NULL::jsonb;RETURN;END IF;
 IF credit.user_id IS NULL THEN RETURN QUERY SELECT 'no_credit_record',NULL::jsonb;RETURN;END IF;
 -- The old HTML form echoes the expiration to the minute. It never supplies a new stored value.
 IF original_expiry IS NOT NULL AND original_expiry IS DISTINCT FROM date_trunc('milliseconds',credit.cycle_ends_at)
 AND original_expiry IS DISTINCT FROM date_trunc('minute',credit.cycle_ends_at) THEN RETURN QUERY SELECT 'paid',NULL::jsonb;RETURN;END IF;
 IF credit.quota_version<>expected_version THEN RETURN QUERY SELECT 'stale',NULL::jsonb;RETURN;END IF;
 IF daily<>credit.daily_limit THEN
   PERFORM 1 FROM ai_experience_policy.state WHERE singleton=true FOR SHARE;
   IF EXISTS(SELECT FROM ai_experience_policy.releases WHERE cancelled_at IS NULL AND effective_at<=clock_timestamp()) THEN RETURN QUERY SELECT 'policy',NULL::jsonb;RETURN;END IF;
 END IF;
 before_quota:=ido_management_ops.user_detail(target)->'quota';
 UPDATE public.ai_credit_accounts SET active_limit=active,daily_limit=daily,quota_version=quota_version+1,updated_at=now() WHERE user_id=target;
 snapshot:=ido_management_ops.user_detail(target);
 INSERT INTO public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
 VALUES(actor,'platform.ai.manage','user.quota','user_account',target::text,event_key,reason,before_quota,snapshot->'quota',
 jsonb_build_object('fingerprint',fingerprint,'task_limits_only',true,'snapshot',snapshot));
 outcome:='ok';RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION ido_management_ops.user_list(text,uuid,integer),ido_management_ops.user_experience(uuid,integer),ido_management_ops.user_detail(uuid),
 ido_management_ops.set_user_account_status(uuid,uuid,integer,text,text,text),
 ido_management_ops.set_task_limits(uuid,uuid,integer,integer,integer,timestamptz,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.user_list(text,uuid,integer),ido_management_ops.user_detail(uuid),
 ido_management_ops.set_user_account_status(uuid,uuid,integer,text,text,text),
 ido_management_ops.set_task_limits(uuid,uuid,integer,integer,integer,timestamptz,text,text) TO :"operations_role";
-- management-catalog-import.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.setup.db') OR NOT EXISTS(SELECT FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_setting('ido.setup.ops')
 WHERE n.nspname='ido_management_ops' AND n.nspowner=current_user::regrole AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)
 OR EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) acl
   WHERE n.nspname='public' AND acl.privilege_type='CREATE' AND NOT EXISTS(SELECT FROM pg_roles r WHERE r.oid=acl.grantee AND
   (r.rolsuper OR r.oid=n.nspowner OR r.oid=(SELECT datdba FROM pg_database WHERE datname=current_database()) OR r.rolname='pg_database_owner')))
 THEN RAISE EXCEPTION 'Unexpected catalog import binding'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION ido_management_ops.import_receipt(request_key uuid,fingerprint text)
RETURNS TABLE(outcome text,task jsonb) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE shop uuid; t public.merchant_catalog_tasks%ROWTYPE;
BEGIN
 SELECT store_id INTO shop FROM ido_management_ops.actor('store.catalog.import');
 IF shop IS NULL OR request_key IS NULL THEN RAISE insufficient_privilege;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('catalog-import:'||shop||':'||request_key,0));
 SELECT * INTO t FROM public.merchant_catalog_tasks WHERE store_id=shop AND idempotency_key=request_key;
 IF FOUND THEN
   outcome:=CASE WHEN t.request_fingerprint=fingerprint THEN 'replay' ELSE 'conflict' END;
   task:=to_jsonb(t)-ARRAY['request_fingerprint','rollback_request_fingerprint','lease_owner'];RETURN NEXT;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION ido_management_ops.import_products(request_key uuid,fingerprint text,items jsonb)
RETURNS TABLE(outcome text,task jsonb) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a record; previous record; task_id uuid; input jsonb; data jsonb; imported public.products%ROWTYPE; row_count integer; category_name text;
BEGIN
 SELECT * INTO a FROM ido_management_ops.actor('store.catalog.import');
 IF a.actor_id IS NULL THEN RAISE insufficient_privilege;END IF;
 IF coalesce(fingerprint,'') !~ '^[a-f0-9]{64}$' OR jsonb_typeof(items) IS DISTINCT FROM 'array' OR jsonb_array_length(items) NOT BETWEEN 1 AND 500 THEN RAISE invalid_parameter_value;END IF;
 SELECT * INTO previous FROM ido_management_ops.import_receipt(request_key,fingerprint);
 IF FOUND THEN RETURN QUERY SELECT previous.outcome,previous.task;RETURN;END IF;
 row_count:=jsonb_array_length(items);
 INSERT INTO public.merchant_catalog_tasks(store_id,created_by,deployment_scope,task_type,status,idempotency_key,request_fingerprint,item_count,lease_owner,lease_expires_at,attempt_count)
 VALUES(a.store_id,a.actor_id,'production','product_import','running',request_key,fingerprint,row_count,'inline:'||a.actor_id,now()+interval '2 minutes',1) RETURNING id INTO task_id;
 FOR input IN SELECT value FROM jsonb_array_elements(items) LOOP
   data:=input->'payload';
   IF data->>'status' IS NULL OR data->>'status' NOT IN ('draft','pending_review') OR input->>'target_type' IS DISTINCT FROM 'product' THEN RAISE invalid_parameter_value;END IF;
   SELECT name INTO STRICT category_name FROM public.product_categories WHERE id=(data->>'category_id')::uuid AND status='active' AND allows_products FOR SHARE;
   INSERT INTO public.products(id,store_id,sku,name,category,category_id,resource_type,description,cover_url,gallery,base_price,currency,delivery_min_days,delivery_max_days,
     after_sales_summary,shipping_method,shipping_fee,customizable,customization_schema,status,metadata)
   VALUES(gen_random_uuid(),a.store_id,data->>'sku',data->>'name',category_name,(data->>'category_id')::uuid,data->>'resource_type',data->>'description',data->>'cover_url',
     data->'gallery',(data->>'base_price')::numeric,'CNY',(data->>'delivery_min_days')::integer,(data->>'delivery_max_days')::integer,
     coalesce(data->>'after_sales_summary','质量问题可申请售后复核'),coalesce(data->>'shipping_method','标准可追踪配送'),coalesce((data->>'shipping_fee')::numeric,0),
     data->'customizable' IS DISTINCT FROM 'false'::jsonb,data->'customization_schema',data->>'status',data->'metadata') RETURNING * INTO imported;
   INSERT INTO public.merchant_catalog_task_items(task_id,source_row,target_type,target_id,payload,before_state,after_state,status,attempt_count)
   VALUES(task_id,(input->>'source_row')::integer,'product',imported.id,data,NULL,to_jsonb(imported)||jsonb_build_object('updated_at',to_char(imported.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),'succeeded',1);
 END LOOP;
 UPDATE public.merchant_catalog_tasks t SET status='completed',success_count=row_count,failure_count=0,
   result=jsonb_build_object('count',row_count,'preview',false),lease_owner=NULL,lease_expires_at=NULL,updated_at=now()
 WHERE id=task_id RETURNING to_jsonb(t) INTO task;
 outcome:='ok';RETURN NEXT;
END $$;
CREATE OR REPLACE FUNCTION ido_management_ops.rollback_import(target uuid,request_key uuid,fingerprint text)
RETURNS TABLE(outcome text,task jsonb) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a record;t public.merchant_catalog_tasks%ROWTYPE;i public.merchant_catalog_task_items%ROWTYPE; deleted_product uuid;
BEGIN
 SELECT * INTO a FROM ido_management_ops.actor('store.catalog.rollback');
 IF a.actor_id IS NULL OR request_key IS NULL OR coalesce(fingerprint,'') !~ '^[0-9a-f]{64}$' THEN RAISE insufficient_privilege;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('catalog-rollback:'||a.store_id||':'||request_key,0));
 SELECT * INTO t FROM public.merchant_catalog_tasks WHERE store_id=a.store_id AND id=target FOR UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb;RETURN;END IF;
 IF t.task_type<>'product_import' THEN RETURN QUERY SELECT 'type',NULL::jsonb;RETURN;END IF;
 IF t.status='rolled_back' THEN
   outcome:=CASE WHEN (t.rollback_idempotency_key,t.rollback_request_fingerprint)=(request_key,fingerprint) THEN 'replay' ELSE 'rollback_key' END;
   task:=to_jsonb(t);RETURN NEXT;RETURN;
 END IF;
 IF t.status<>'completed' THEN RETURN QUERY SELECT 'state',NULL::jsonb;RETURN;END IF;
 IF EXISTS(SELECT FROM public.merchant_catalog_tasks x WHERE x.store_id=a.store_id AND x.rollback_idempotency_key=request_key AND x.id<>target)
 THEN RETURN QUERY SELECT 'rollback_key',NULL::jsonb;RETURN;END IF;
 IF t.success_count<>(SELECT count(*) FROM public.merchant_catalog_task_items WHERE task_id=target AND status='succeeded') OR t.success_count=0
 THEN RAISE EXCEPTION 'CATALOG_TASK_ROLLBACK_TARGET_DRIFT';END IF;
 FOR i IN SELECT * FROM public.merchant_catalog_task_items WHERE task_id=target AND status='succeeded' ORDER BY source_row DESC,id DESC FOR UPDATE LOOP
   IF coalesce(i.before_state,'{}')<>'{}' OR i.target_type<>'product' OR (i.after_state->>'id') IS DISTINCT FROM i.target_id::text OR (i.after_state->>'updated_at') IS NULL THEN RAISE EXCEPTION 'CATALOG_TASK_ROLLBACK_TARGET_DRIFT';END IF;
   SELECT p.id INTO deleted_product FROM public.products p WHERE p.id=i.target_id AND p.store_id=a.store_id
     AND p.updated_at=(i.after_state->>'updated_at')::timestamptz AND p.status IN ('draft','pending_review','rejected') FOR UPDATE;
   IF NOT FOUND OR EXISTS(SELECT FROM public.order_items WHERE product_id=i.target_id)
   OR EXISTS(SELECT FROM public.cart_items WHERE product_id=i.target_id) OR EXISTS(SELECT FROM public.inventory_movements WHERE product_id=i.target_id)
   THEN RAISE EXCEPTION 'CATALOG_TASK_ROLLBACK_TARGET_DRIFT';END IF;
   DELETE FROM public.products WHERE id=deleted_product;
   UPDATE public.merchant_catalog_task_items SET status='rolled_back',updated_at=now() WHERE id=i.id;
 END LOOP;
 UPDATE public.merchant_catalog_tasks x SET status='rolled_back',rollback_idempotency_key=request_key,rollback_request_fingerprint=fingerprint,rolled_back_by=a.actor_id,
   rolled_back_at=now(),updated_at=now(),result=jsonb_build_object('count',t.success_count,'preview',t.deployment_scope='preview','rolled_back',true) WHERE id=target RETURNING to_jsonb(x) INTO task;
 outcome:='ok';RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION ido_management_ops.import_receipt(uuid,text),ido_management_ops.import_products(uuid,text,jsonb),ido_management_ops.rollback_import(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.import_receipt(uuid,text),ido_management_ops.import_products(uuid,text,jsonb),ido_management_ops.rollback_import(uuid,uuid,text) TO :"operations_role";
-- management-ai-operations.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.setup.db') OR NOT EXISTS(SELECT FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_setting('ido.setup.ops')
 WHERE n.nspname='ido_management_ops' AND n.nspowner=current_user::regrole AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)
 THEN RAISE EXCEPTION 'Unexpected AI operations binding';END IF;
END $guard$;
CREATE OR REPLACE FUNCTION ido_management_ops.ai_operations_status(schema_hash text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('settings',to_jsonb(s),'usage',coalesce((SELECT jsonb_agg(to_jsonb(u) ORDER BY u.capability)
 FROM (SELECT c.capability,count(*)::integer reserved_calls,max(c.reserved_at) last_reserved_at FROM ai_operations.calls c
 WHERE c.month=date_trunc('month',statement_timestamp() AT TIME ZONE 'Asia/Shanghai')::date GROUP BY c.capability) u),'[]'),
 'bound_capabilities',(SELECT coalesce(jsonb_agg(b.capability ORDER BY b.capability),'[]') FROM ai_operations.bindings b),
 'checked_at',statement_timestamp(),'month',to_char(statement_timestamp() AT TIME ZONE 'Asia/Shanghai','YYYY-MM'),
 'timezone','Asia/Shanghai','accounting','reserved_calls','monetary_budget_enforced',false)
 FROM ai_operations.settings s WHERE singleton AND current_setting('ido.book.scope',true) IN ('platform.ai.read','platform.ai.manage')
 AND EXISTS(SELECT FROM ido_management_ops.platform_actor(current_setting('ido.book.scope',true)))
 AND EXISTS(SELECT FROM ai_operations.schema_version v WHERE v.version=1 AND v.checksum=schema_hash)
$$;
CREATE OR REPLACE FUNCTION ido_management_ops.ai_operations_save(proposal jsonb,fingerprint text,schema_hash text)
RETURNS TABLE(outcome text,snapshot jsonb) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid; old ai_operations.settings%ROWTYPE; prior jsonb; event_key text;
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.ai.manage');
 IF actor IS NULL THEN RAISE insufficient_privilege;END IF;
 IF (proposal->>'idempotency_key')::uuid IS NULL OR char_length(btrim(proposal->>'reason')) NOT BETWEEN 4 AND 500 OR coalesce(fingerprint,'') !~ '^[a-f0-9]{64}$'
 OR NOT EXISTS(SELECT FROM ai_operations.schema_version v WHERE v.version=1 AND v.checksum=schema_hash) THEN RAISE invalid_parameter_value;END IF;
 event_key:='ai-operations:'||actor||':'||(proposal->>'idempotency_key');
 PERFORM pg_advisory_xact_lock(hashtextextended(event_key,0));
 SELECT metadata INTO prior FROM public.platform_admin_audit_events WHERE source_event_key=event_key;
 IF FOUND THEN
   IF prior->>'fingerprint' IS DISTINCT FROM fingerprint THEN RETURN QUERY SELECT 'conflict',NULL::jsonb;ELSE RETURN QUERY SELECT 'replay',prior->'snapshot';END IF;RETURN;
 END IF;
 SELECT * INTO old FROM ai_operations.settings WHERE singleton FOR UPDATE;
 IF NOT FOUND OR old.version IS DISTINCT FROM (proposal->>'expected_version')::integer THEN RETURN QUERY SELECT 'stale',NULL::jsonb;RETURN;END IF;
 PERFORM 1 FROM ai_operations.bindings FOR SHARE;
 IF (proposal->>'enabled')::boolean AND (SELECT count(*) FROM ai_operations.bindings WHERE capability IN ('image','vision','dialogue','review'))<>4 THEN RETURN QUERY SELECT 'unbound',NULL::jsonb;RETURN;END IF;
 UPDATE ai_operations.settings SET enabled=(proposal->>'enabled')::boolean,dialogue_limit=(proposal->>'dialogue_limit')::integer,image_limit=(proposal->>'image_limit')::integer,
   vision_limit=(proposal->>'vision_limit')::integer,review_limit=(proposal->>'review_limit')::integer,alert_percent=(proposal->>'alert_percent')::integer,version=version+1,updated_at=clock_timestamp() WHERE singleton;
 snapshot:=ido_management_ops.ai_operations_status(schema_hash);
 INSERT INTO public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
 VALUES(actor,'platform.ai.manage','ai.operations.update','ai_operations','global',event_key,proposal->>'reason',to_jsonb(old),snapshot->'settings',jsonb_build_object('fingerprint',fingerprint,'snapshot',snapshot));
 outcome:='ok';RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION ido_management_ops.ai_operations_status(text),ido_management_ops.ai_operations_save(jsonb,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.ai_operations_status(text),ido_management_ops.ai_operations_save(jsonb,text,text) TO :"operations_role";
-- management-directory-writes.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.setup.db') OR NOT EXISTS(SELECT FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_setting('ido.setup.ops')
 WHERE n.nspname='ido_management_ops' AND n.nspowner=current_user::regrole AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)
 OR EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) p
 WHERE n.nspname='public' AND p.privilege_type='CREATE' AND p.grantee NOT IN (n.nspowner,current_user::regrole::oid))
 THEN RAISE EXCEPTION 'Unexpected management directory binding';END IF;
END $guard$;
CREATE OR REPLACE FUNCTION ido_management_ops.manage_account(operation text,target uuid,proposal jsonb,idem uuid,fingerprint text)
RETURNS TABLE(outcome text,item jsonb) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor uuid; event_key text; previous record; account public.management_accounts%ROWTYPE; target_store uuid;
  domain text:=proposal->>'domain';issuer text:=proposal->>'issuer';subject text:=proposal->>'subject';identity_digest bytea;
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.directory.manage');
 IF actor IS NULL OR idem IS NULL OR target IS NULL OR coalesce(fingerprint,'') !~ '^[0-9a-f]{64}$'
 OR coalesce(char_length(btrim(proposal->>'reason')),0) NOT BETWEEN 4 AND 500 THEN RAISE insufficient_privilege;END IF;
 event_key:='management-account:'||actor||':'||idem;
 PERFORM pg_advisory_xact_lock(hashtextextended('ido-platform-directory-governance',0));
 IF NOT EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.directory.manage')) THEN RAISE insufficient_privilege;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(event_key,0));
 SELECT e.metadata,e.after_state INTO previous FROM public.platform_admin_audit_events e WHERE e.source_event_key=event_key;
 IF FOUND THEN
   IF previous.metadata->>'fingerprint' IS DISTINCT FROM fingerprint THEN RETURN QUERY SELECT 'conflict',NULL::jsonb;
   ELSE RETURN QUERY SELECT 'replay',previous.after_state;END IF;RETURN;
 END IF;
 IF operation='register' THEN
   IF domain IS NULL OR domain NOT IN ('store','platform') OR coalesce(char_length(subject),0) NOT BETWEEN 1 AND 255 OR subject ~ '[[:cntrl:]]'
   OR coalesce(char_length(btrim(proposal->>'displayName')),0) NOT BETWEEN 1 AND 40 OR coalesce(issuer,'')='' THEN RAISE invalid_parameter_value;END IF;
   identity_digest:=substring(sha256(convert_to('["ido-account-domain-v1",'||to_json(domain)::text||','||to_json(rtrim(issuer,'/'))::text||','||to_json(subject)::text||']','UTF8')) from 1 for 16);
   identity_digest:=set_byte(set_byte(identity_digest,6,(get_byte(identity_digest,6)&15)|80),8,(get_byte(identity_digest,8)&63)|128);
   IF target<>encode(identity_digest,'hex')::uuid THEN RAISE invalid_parameter_value;END IF;
   target_store:=(proposal->>'storeId')::uuid;
   IF (domain='store' AND target_store IS NULL) OR (domain='platform' AND target_store IS NOT NULL) THEN RAISE invalid_parameter_value;END IF;
   IF target_store IS NOT NULL THEN PERFORM 1 FROM public.stores WHERE id=target_store AND status='active' FOR SHARE;IF NOT FOUND THEN RETURN QUERY SELECT 'store',NULL::jsonb;RETURN;END IF;END IF;
   IF EXISTS(SELECT FROM public.profiles p WHERE p.id=target OR (p.identity_issuer,p.identity_subject)=(issuer,subject)) THEN RETURN QUERY SELECT 'identity',NULL::jsonb;RETURN;END IF;
   INSERT INTO public.profiles(id,account_domain,identity_issuer,identity_subject,display_name) VALUES(target,domain,issuer,subject,proposal->>'displayName');
   INSERT INTO public.management_accounts(id,account_domain,identity_issuer,identity_subject,display_name,store_id) VALUES(target,domain,issuer,subject,proposal->>'displayName',target_store) RETURNING * INTO account;
 ELSIF operation='status' THEN
   IF target=actor THEN RETURN QUERY SELECT 'self',NULL::jsonb;RETURN;END IF;
   IF proposal->>'status' IS NULL OR proposal->>'status' NOT IN ('active','suspended') THEN RAISE invalid_parameter_value;END IF;
   SELECT * INTO account FROM public.management_accounts WHERE id=target FOR UPDATE;
   IF NOT FOUND OR account.version IS DISTINCT FROM (proposal->>'version')::integer THEN RETURN QUERY SELECT 'version',NULL::jsonb;RETURN;END IF;
   IF EXISTS(SELECT FROM public.platform_admin_role_assignments WHERE user_id=target AND role='super_admin' AND status='active') THEN RETURN QUERY SELECT 'protected',NULL::jsonb;RETURN;END IF;
   UPDATE public.management_accounts SET status=proposal->>'status',version=version+1,updated_at=now() WHERE id=target RETURNING * INTO account;
 ELSE RAISE invalid_parameter_value;END IF;
 item:=to_jsonb(account);
 INSERT INTO public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,after_state,metadata)
 VALUES(actor,'platform.roles.manage','management_account.update','management_account',target::text,event_key,proposal->>'reason',item,jsonb_build_object('fingerprint',fingerprint));
 outcome:='ok';RETURN NEXT;
END $$;
CREATE OR REPLACE FUNCTION ido_management_ops.change_registered_role(proposal jsonb,fingerprint text) RETURNS TABLE(outcome text,item jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE actor uuid; target uuid:=(proposal->>'userId')::uuid; assignment text:=proposal->>'role'; verb text:=proposal->>'action';
 expiry timestamptz:=(proposal->>'expiresAt')::timestamptz; key uuid:=(proposal->>'idempotencyKey')::uuid; event_key text; prior jsonb; account_state text;
 original public.platform_admin_role_assignments%ROWTYPE; changed public.platform_admin_role_assignments%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('ido-platform-directory-governance',0));
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.assignments.manage');
 IF actor IS NULL THEN RAISE insufficient_privilege;END IF;
 IF verb IS NULL OR verb NOT IN ('assign','revoke') OR key IS NULL OR assignment IS NULL
 OR assignment NOT IN ('super_admin','merchant_reviewer','catalog_reviewer','catalog_operator','order_operator','finance_operator','content_moderator','ai_operator','auditor')
 OR coalesce(char_length(btrim(proposal->>'reason')),0) NOT BETWEEN 4 AND 500 OR coalesce(fingerprint,'') !~ '^[0-9a-f]{64}$' THEN RAISE invalid_parameter_value;END IF;
 event_key:='platform-role:'||key;
 PERFORM pg_advisory_xact_lock(hashtextextended(event_key,0));
 SELECT metadata INTO prior FROM public.platform_admin_audit_events WHERE source_event_key=event_key;
 IF FOUND THEN
   IF prior->>'fingerprint' IS DISTINCT FROM fingerprint THEN RETURN QUERY SELECT 'conflict',NULL::jsonb;RETURN;END IF;
   SELECT * INTO changed FROM public.platform_admin_role_assignments WHERE user_id=target AND role=assignment;
   IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb;ELSE RETURN QUERY SELECT 'replay',to_jsonb(changed);END IF;RETURN;
 END IF;
 IF verb='assign' THEN
   PERFORM 1 FROM public.management_accounts WHERE id=target AND account_domain='platform' AND status='active' FOR SHARE;
   IF NOT FOUND THEN RETURN QUERY SELECT 'registration',NULL::jsonb;RETURN;END IF;
   IF expiry<=clock_timestamp() THEN RAISE invalid_parameter_value;END IF;
 END IF;
 SELECT account_status INTO account_state FROM public.profiles WHERE id=target FOR SHARE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb;RETURN;END IF;
 IF verb='assign' AND account_state<>'active' THEN RETURN QUERY SELECT 'inactive',NULL::jsonb;RETURN;END IF;
 SELECT * INTO original FROM public.platform_admin_role_assignments WHERE user_id=target AND role=assignment FOR UPDATE;
 IF verb='revoke' THEN
   IF original.user_id IS NULL OR original.status<>'active' THEN RETURN QUERY SELECT 'state',NULL::jsonb;RETURN;END IF;
   IF assignment='super_admin' AND NOT EXISTS(SELECT FROM public.platform_admin_role_assignments r JOIN public.management_accounts a ON a.id=r.user_id JOIN public.profiles p ON p.id=a.id
     WHERE r.role='super_admin' AND r.user_id<>target AND r.status='active' AND (r.expires_at IS NULL OR r.expires_at>now()) AND a.status='active' AND a.account_domain='platform' AND p.account_status='active')
   THEN RETURN QUERY SELECT 'last',NULL::jsonb;RETURN;END IF;
   UPDATE public.platform_admin_role_assignments SET status='revoked',reason=proposal->>'reason',revoked_at=now(),updated_at=now() WHERE user_id=target AND role=assignment RETURNING * INTO changed;
 ELSE
   INSERT INTO public.platform_admin_role_assignments(user_id,role,status,assigned_by,reason,expires_at) VALUES(target,assignment,'active',actor,proposal->>'reason',expiry)
   ON CONFLICT(user_id,role) DO UPDATE SET status='active',assigned_by=excluded.assigned_by,reason=excluded.reason,expires_at=excluded.expires_at,revoked_at=NULL,updated_at=now() RETURNING * INTO changed;
 END IF;
 item:=to_jsonb(changed);
 INSERT INTO public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
 VALUES(actor,'platform.roles.manage','admin_role.'||verb,'platform_admin',target::text,event_key,proposal->>'reason',
 CASE WHEN original.user_id IS NULL THEN '{}'::jsonb ELSE to_jsonb(original) END,item,jsonb_build_object('role',assignment,'fingerprint',fingerprint));
 outcome:='ok';RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION ido_management_ops.manage_account(text,uuid,jsonb,uuid,text),ido_management_ops.change_registered_role(jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.manage_account(text,uuid,jsonb,uuid,text),ido_management_ops.change_registered_role(jsonb,text) TO :"operations_role";
-- management-content-cases.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.setup.db') OR
 (SELECT count(*) FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_setting('ido.setup.ops') WHERE
 n.nspname IN ('ido_management_ops','ido_moderation_cases') AND n.nspowner=current_user::regrole AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)<>2
 OR EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) p
 WHERE n.nspname='public' AND p.privilege_type='CREATE' AND p.grantee NOT IN (n.nspowner,current_user::regrole::oid))
 THEN RAISE EXCEPTION 'Unexpected moderation schema'; END IF;
END $guard$;
REVOKE ALL ON SCHEMA ido_moderation_cases FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_moderation_cases TO :"operations_role";
CREATE OR REPLACE VIEW ido_moderation_cases.content_reports WITH(security_barrier=true) AS
 SELECT id,resource_type,resource_id,category,details,status,resolution,created_at,updated_at,resolved_at FROM public.content_reports
 WHERE EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.cases.read'));
CREATE OR REPLACE VIEW ido_moderation_cases.creation_projects WITH(security_barrier=true) AS
 SELECT c.id,c.moderation_status,c.user_id,c.public_title,c.title,c.public_body,c.cover_asset_ref,c.video_asset_ref FROM public.creation_projects c
 WHERE EXISTS(SELECT FROM ido_moderation_cases.content_reports r WHERE r.resource_type='creation' AND r.resource_id=c.id);
CREATE OR REPLACE VIEW ido_moderation_cases.content_comments WITH(security_barrier=true) AS
 SELECT c.id,c.moderation_status,c.user_id,c.body FROM public.content_comments c
 WHERE EXISTS(SELECT FROM ido_moderation_cases.content_reports r WHERE r.resource_type='comment' AND r.resource_id=c.id);
CREATE OR REPLACE VIEW ido_moderation_cases.content_moderation_appeals WITH(security_barrier=true) AS
 SELECT a.id,a.reason,a.resource_type,a.resource_id,a.created_at,a.status FROM public.content_moderation_appeals a
 WHERE a.status='pending' AND EXISTS(SELECT FROM ido_moderation_cases.content_reports r WHERE (r.resource_type,r.resource_id)=(a.resource_type,a.resource_id));
CREATE OR REPLACE VIEW ido_moderation_cases.content_moderation_events WITH(security_barrier=true) AS
 SELECT id,resource_type,resource_id,actor_role,action,from_status,to_status,reason,report_id,appeal_id,created_at FROM public.content_moderation_events
 WHERE EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.cases.read'));
GRANT SELECT ON ido_moderation_cases.content_reports,ido_moderation_cases.creation_projects,ido_moderation_cases.content_comments,
 ido_moderation_cases.content_moderation_appeals,ido_moderation_cases.content_moderation_events TO :"operations_role";
CREATE OR REPLACE FUNCTION ido_management_ops.moderate_case(kind text,target uuid,proposal jsonb,idem text,fp text)
RETURNS TABLE(outcome text,item jsonb) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE actor uuid; act text:=proposal->>'action';note text:=proposal->>'reason'; report uuid:=(proposal->>'reportId')::uuid;appeal uuid:=(proposal->>'appealId')::uuid;
 k text; ak text; old_state text;next_state text;user_id_target uuid; pub text; video text; media_kind text; report_state text; appeal_state text;
 e public.content_moderation_events%ROWTYPE; a public.platform_admin_audit_events%ROWTYPE;
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.cases.manage');
 IF actor IS NULL THEN RAISE insufficient_privilege;END IF;
 IF kind IS NULL OR kind NOT IN ('creation','comment') OR target IS NULL OR coalesce(length(idem),0) NOT BETWEEN 1 AND 200
 OR coalesce(fp,'') !~ '^[a-f0-9]{64}$' OR coalesce(length(btrim(note)),0) NOT BETWEEN 4 AND 1000 THEN RAISE invalid_parameter_value;END IF;
 k:='content-moderation:'||actor||':'||idem;ak:='content-moderation-audit:'||actor||':'||idem;
 PERFORM pg_advisory_xact_lock(hashtextextended(k,0));
 SELECT * INTO e FROM public.content_moderation_events WHERE source_event_key=k;
 SELECT * INTO a FROM public.platform_admin_audit_events WHERE source_event_key=ak;
 IF e.id IS NOT NULL THEN
   IF (e.actor_id,e.resource_type,e.resource_id,e.action,e.report_id,e.appeal_id,e.reason,e.metadata->>'request_fingerprint')
      IS DISTINCT FROM (actor,kind,target,act,report,appeal,note,fp) THEN RETURN QUERY SELECT 'key',NULL::jsonb;RETURN; END IF;
   IF (a.actor_id,a.permission,a.action,a.resource_type,a.resource_id,a.before_state->>'moderation_status',a.after_state->>'moderation_status',
       a.metadata->>'content_event_id',a.metadata->>'request_fingerprint') IS DISTINCT FROM
      (actor,'platform.content.moderate'::text,'content_moderation.'||act,'content_'||kind,target::text,e.from_status,e.to_status,e.id::text,fp)
   THEN RETURN QUERY SELECT 'audit',NULL::jsonb;RETURN; END IF;
 ELSE
   IF a.id IS NOT NULL THEN RETURN QUERY SELECT 'audit',NULL::jsonb;RETURN;END IF;
   IF kind='creation' THEN SELECT c.user_id,c.moderation_status,c.publication_status,c.video_asset_ref,c.content_kind
     INTO user_id_target,old_state,pub,video,media_kind FROM public.creation_projects c WHERE c.id=target FOR UPDATE;
   ELSE SELECT c.user_id,c.moderation_status INTO user_id_target,old_state FROM public.content_comments c WHERE c.id=target FOR UPDATE; END IF;
   IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::jsonb;RETURN;END IF;
   IF act IN ('start_review','hide','dismiss') AND old_state IN ('active','reviewing') AND report IS NOT NULL AND appeal IS NULL THEN
     PERFORM 1 FROM public.content_reports r WHERE r.id=report AND (r.resource_type,r.resource_id)=(kind,target) AND r.status IN ('pending','under_review') FOR UPDATE;
     IF NOT FOUND THEN RETURN QUERY SELECT 'state',NULL::jsonb;RETURN; END IF;
     next_state:=CASE act WHEN 'start_review' THEN 'reviewing' WHEN 'hide' THEN 'hidden' ELSE 'active' END;
     report_state:=CASE act WHEN 'start_review' THEN 'under_review' WHEN 'hide' THEN 'resolved' ELSE 'dismissed' END;
   ELSIF act IN ('restore','appeal_reject') AND old_state='hidden' AND report IS NULL AND (appeal IS NOT NULL OR act='restore') THEN
     IF appeal IS NOT NULL THEN
       PERFORM 1 FROM public.content_moderation_appeals s WHERE s.id=appeal AND (s.resource_type,s.resource_id,s.submitted_by)=(kind,target,user_id_target) AND s.status='pending' FOR UPDATE;
       IF NOT FOUND THEN RETURN QUERY SELECT 'state',NULL::jsonb;RETURN;END IF;
       appeal_state:=CASE act WHEN 'restore' THEN 'approved' ELSE 'rejected' END;
     END IF;
     next_state:=CASE act WHEN 'restore' THEN 'active' ELSE 'hidden' END;
   ELSE RETURN QUERY SELECT 'state',NULL::jsonb;RETURN; END IF;
   IF kind='creation' AND pub='published' AND next_state='active' THEN
     IF media_kind='video' AND nullif(video,'') IS NULL THEN RETURN QUERY SELECT 'video',NULL::jsonb;RETURN;END IF;
     IF nullif(video,'') IS NOT NULL THEN
       PERFORM 1 FROM public.creation_assets f WHERE f.project_id=target AND f.url=video AND f.asset_type='video' ORDER BY f.id FOR SHARE;
       IF NOT FOUND THEN RETURN QUERY SELECT 'video',NULL::jsonb;RETURN;END IF;
     END IF;
   END IF;
   IF kind='creation' THEN UPDATE public.creation_projects SET moderation_status=next_state,moderation_reason=note,updated_at=now() WHERE id=target;
   ELSE UPDATE public.content_comments SET moderation_status=next_state,updated_at=now() WHERE id=target;END IF;
   IF report IS NOT NULL THEN UPDATE public.content_reports SET status=report_state,assigned_to=actor,resolution=note,
     resolved_at=CASE WHEN report_state IN ('resolved','dismissed') THEN now() END,updated_at=now() WHERE id=report; END IF;
   IF appeal IS NOT NULL THEN UPDATE public.content_moderation_appeals SET status=appeal_state,reviewed_by=actor,reviewed_at=now(),resolution_note=note,updated_at=now() WHERE id=appeal;END IF;
   INSERT INTO public.content_moderation_events(resource_type,resource_id,actor_id,actor_role,action,from_status,to_status,reason,report_id,appeal_id,source_event_key,metadata)
     VALUES(kind,target,actor,'platform',act,old_state,next_state,note,report,appeal,k,jsonb_build_object('request_fingerprint',fp)) RETURNING * INTO e;
   INSERT INTO public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
     VALUES(actor,'platform.content.moderate','content_moderation.'||act,'content_'||kind,target::text,ak,note,
       jsonb_build_object('moderation_status',old_state,'report_id',report,'appeal_id',appeal),
       jsonb_build_object('moderation_status',next_state,'report_status',report_state,'appeal_status',appeal_state),jsonb_build_object('request_fingerprint',fp,'content_event_id',e.id));
   IF actor<>user_id_target AND act IN ('hide','restore','appeal_reject') THEN
      INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
      VALUES(k||':notification','notification.content','content',gen_random_uuid(),user_id_target,jsonb_build_object('type','content_moderation',
        'title',CASE act WHEN 'hide' THEN '你的内容已被隐藏' WHEN 'restore' THEN '你的内容已恢复' ELSE '你的内容申诉未通过' END,
        'body',note,'preference','interaction_enabled','data',jsonb_build_object('resource_type',kind,'resource_id',target,'action',act))) ON CONFLICT(event_key) DO NOTHING;
   END IF;
   IF kind='comment' AND old_state<>'active' AND next_state='active' THEN
      INSERT INTO public.commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload)
      SELECT c.source_event_key||':notification','notification.content','content',c.id,coalesce(parent.user_id,w.user_id),jsonb_build_object(
        'type',CASE WHEN c.parent_id IS NULL THEN 'content_comment' ELSE 'content_reply' END,'title',CASE WHEN c.parent_id IS NULL THEN '你的作品收到评论' ELSE '你的评论收到回复' END,
        'body',left(c.body,120),'preference','interaction_enabled','data',jsonb_build_object('actor_id',c.user_id,'creation_id',c.creation_id,'comment_id',c.id))
        FROM public.content_comments c JOIN public.creation_projects w ON w.id=c.creation_id
        LEFT JOIN public.content_comments parent ON parent.id=c.parent_id AND parent.creation_id=c.creation_id
        WHERE c.id=target AND c.status='published' AND c.moderation_status='active' AND w.publication_status='published' AND w.moderation_status='active' AND w.visibility='public'
          AND (c.parent_id IS NULL OR (parent.status='published' AND parent.moderation_status='active')) AND coalesce(parent.user_id,w.user_id)<>c.user_id ON CONFLICT(event_key) DO NOTHING;
   END IF;
   SET CONSTRAINTS public.content_moderation_platform_audit_required IMMEDIATE;
   SET CONSTRAINTS public.content_moderation_platform_audit_required DEFERRED;
 END IF;
 RETURN QUERY SELECT 'ok',jsonb_build_object('id',e.id,'resource_type',e.resource_type,'resource_id',e.resource_id,'actor_role',e.actor_role,'action',e.action,
  'from_status',e.from_status,'to_status',e.to_status,'reason',e.reason,'report_id',e.report_id,'appeal_id',e.appeal_id,'created_at',e.created_at);
END $fn$;
REVOKE ALL ON FUNCTION ido_management_ops.moderate_case(text,uuid,jsonb,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.moderate_case(text,uuid,jsonb,text,text) TO :"operations_role";
-- management-ai-tickets.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.setup.db') OR
   (SELECT count(*) FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_setting('ido.setup.ops')
    WHERE n.nspname IN ('ido_management_ops','ido_ai_tasks') AND n.nspowner=current_user::regrole
    AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)<>2
 THEN RAISE EXCEPTION 'Unexpected AI case binding';END IF;
END $guard$;

CREATE OR REPLACE FUNCTION ido_ai_tasks.can_view() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT current_setting('ido.book.scope',true) IN ('platform.ai.tickets.read','platform.ai.tickets.manage')
 AND EXISTS(SELECT FROM ido_management_ops.platform_actor(current_setting('ido.book.scope',true)))
$$;
CREATE OR REPLACE VIEW ido_ai_tasks.ai_manual_tasks WITH (security_barrier=true) AS
 SELECT id,generation_id,user_id,task_type,source_type,source_id,title,priority,status,assigned_to,reason,resolution,version,created_at,updated_at,resolved_at
 FROM public.ai_manual_tasks WHERE ido_ai_tasks.can_view();
CREATE OR REPLACE VIEW ido_ai_tasks.ai_manual_task_events WITH (security_barrier=true) AS
 SELECT id,task_id,actor_id,action,from_status,to_status,reason,idempotency_key,created_at,request_fingerprint,receipt_version,expected_task_version,
 result_task_version,expected_generation_status,expected_generation_attempt_count,result_generation_status,result_generation_attempt_count,result_generation_updated_at
 FROM public.ai_manual_task_events WHERE ido_ai_tasks.can_view();
CREATE OR REPLACE VIEW ido_ai_tasks.ai_generation_jobs WITH (security_barrier=true) AS
 SELECT j.id,user_id,project_id,kind,status,provider,model,mode,input_fingerprint,billing_price_version,estimated_credits,provider_invoked,attempt_count,max_attempts,
 available_at,lease_owner,lease_until,error_code,retryable,cancel_requested_at,started_at,completed_at,created_at,updated_at,
 coalesce(to_jsonb(j)->>'billing_failure_policy','provider_invoked') billing_failure_policy,
 jsonb_build_object(
   'title', coalesce(
     nullif(j.input->>'title',''),
     nullif(j.input#>>'{creative_agent,creative,title}',''),
     nullif(j.input#>>'{display_agent,selection,headline}',''),
     (SELECT p.name FROM public.products p WHERE (j.input#>>'{designer_origin,product_id}') ~* '^[0-9a-f-]{36}$' AND p.id=(j.input#>>'{designer_origin,product_id}')::uuid LIMIT 1),
     nullif(CASE WHEN coalesce(j.input->>'vehicle_product_source','') LIKE '{%' THEN (j.input->>'vehicle_product_source')::jsonb->>'title' END,'')
   ),
   'productType', coalesce(
     nullif(j.input->>'productType',''),
     nullif(j.input#>>'{creative_agent,creative,product_type}',''),
     nullif(j.input#>>'{display_agent,mode}','')
   ),
   'taskMode', coalesce(
     nullif(j.input#>>'{display_agent,mode}',''),
     CASE WHEN j.input ? 'creative_agent' THEN 'creative' WHEN j.kind='scene' THEN 'display' ELSE j.kind END
   )
 ) input,
 nullif(image_url IS NOT NULL,false) image_url,nullif(storage_path IS NOT NULL,false) storage_path
 FROM public.ai_generation_jobs j WHERE ido_ai_tasks.can_view();
CREATE OR REPLACE VIEW ido_ai_tasks.profiles WITH (security_barrier=true) AS
 SELECT p.id,p.display_name FROM public.profiles p WHERE ido_ai_tasks.can_view() AND EXISTS(SELECT FROM public.ai_generation_jobs j WHERE j.user_id=p.id);
CREATE OR REPLACE VIEW ido_ai_tasks.ai_worker_heartbeats WITH (security_barrier=true) AS
 SELECT worker_id,runtime_name,deployment_scope,release_sha,status,processed_count,failed_count,last_job_at,last_error_at,heartbeat_at
 FROM public.ai_worker_heartbeats WHERE ido_ai_tasks.can_view();
CREATE OR REPLACE VIEW ido_ai_tasks.ai_generation_cost_events WITH (security_barrier=true) AS
 SELECT id,generation_id,attempt_count,provider,model,status,estimated_cost_micros,provider_invoked,error_code,started_at,finished_at
 FROM public.ai_generation_cost_events WHERE ido_ai_tasks.can_view();
CREATE OR REPLACE VIEW ido_ai_tasks.ai_generation_safety_events WITH (security_barrier=true) AS
 SELECT id,generation_id,request_type,stage,decision,policy_version,categories,rule_ids,input_fingerprint,created_at
 FROM public.ai_generation_safety_events WHERE ido_ai_tasks.can_view();
CREATE OR REPLACE VIEW ido_ai_tasks.ai_guide_commands WITH (security_barrier=true) AS
 SELECT idempotency_key,user_id,request_fingerprint,status,provider,model,provider_invoked,failure_code,created_at,completed_at,updated_at
 FROM public.ai_guide_commands WHERE ido_ai_tasks.can_view();

CREATE OR REPLACE FUNCTION ido_management_ops.process_ai_ticket(ticket_id uuid,operation text,memo text,expected_version integer,
 expected_status text,request_key uuid,fingerprint text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE actor uuid; ticket public.ai_manual_tasks%ROWTYPE; receipt public.ai_manual_task_events%ROWTYPE;
 gen_status text; gen_attempt integer; gen_updated timestamptz; next_status text;
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.ai.tickets.manage');
 IF actor IS NULL THEN RAISE insufficient_privilege;END IF;
 IF operation IS NULL OR operation NOT IN ('claim','resolve','dismiss') THEN RETURN 'excluded';END IF;
 IF request_key IS NULL OR ticket_id IS NULL OR expected_version IS NULL OR expected_version<1 OR expected_status IS NULL OR expected_status NOT IN ('open','in_progress')
   OR coalesce(char_length(btrim(memo)),0) NOT BETWEEN 4 AND 500 OR coalesce(fingerprint,'') !~ '^[a-f0-9]{64}$' THEN RAISE invalid_parameter_value;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ai-manual-task:'||actor||':'||request_key,0));
 SELECT * INTO ticket FROM public.ai_manual_tasks WHERE id=ticket_id FOR UPDATE;
 IF NOT FOUND THEN RETURN 'missing';END IF;
 IF ticket.generation_id IS NOT NULL THEN
   SELECT status,attempt_count,updated_at INTO STRICT gen_status,gen_attempt,gen_updated FROM public.ai_generation_jobs WHERE id=ticket.generation_id FOR SHARE;
 END IF;
 SELECT * INTO receipt FROM public.ai_manual_task_events WHERE actor_id=actor AND idempotency_key=request_key AND request_fingerprint IS NOT NULL;
 IF FOUND THEN
   IF (receipt.task_id,receipt.request_fingerprint) IS DISTINCT FROM (ticket_id,fingerprint) THEN RETURN 'key';END IF;
   IF receipt.receipt_version IS DISTINCT FROM 2 OR
    (ticket.version,ticket.status,ticket.assigned_to,ticket.updated_at,ticket.resolution,ticket.resolved_at) IS DISTINCT FROM
    (receipt.result_task_version,receipt.to_status,actor,receipt.created_at,
     CASE WHEN receipt.to_status IN ('resolved','dismissed') THEN receipt.reason END,
     CASE WHEN receipt.to_status IN ('resolved','dismissed') THEN receipt.created_at END) OR
    (gen_status,gen_attempt,gen_updated) IS DISTINCT FROM (receipt.result_generation_status,receipt.result_generation_attempt_count,receipt.result_generation_updated_at)
   THEN RETURN 'superseded';END IF;
   RETURN 'replayed';
 END IF;
 IF EXISTS(SELECT FROM public.ai_manual_task_events WHERE task_id=ticket_id AND idempotency_key=request_key) THEN RETURN 'key';END IF;
 IF ticket.version<>expected_version OR ticket.status<>expected_status OR (operation='claim' AND ticket.status<>'open') THEN RETURN 'stale';END IF;
 IF operation<>'claim' AND (ticket.status<>'in_progress' OR ticket.assigned_to IS DISTINCT FROM actor) THEN RETURN 'owner';END IF;
 next_status:=CASE operation WHEN 'claim' THEN 'in_progress' WHEN 'resolve' THEN 'resolved' ELSE 'dismissed' END;
 UPDATE public.ai_manual_tasks SET status=next_status,version=version+1,assigned_to=actor,
   resolution=CASE WHEN operation<>'claim' THEN memo ELSE resolution END,resolved_at=CASE WHEN operation<>'claim' THEN now() ELSE resolved_at END,
   updated_at=now() WHERE id=ticket_id;
 INSERT INTO public.ai_manual_task_events(task_id,actor_id,action,from_status,to_status,reason,idempotency_key,expected_task_version,result_task_version,
 result_generation_status,result_generation_attempt_count,result_generation_updated_at,receipt_version,request_fingerprint)
 VALUES(ticket_id,actor,operation,ticket.status,next_status,memo,request_key,ticket.version,ticket.version+1,gen_status,gen_attempt,gen_updated,2,fingerprint);
 SET CONSTRAINTS public.ai_manual_task_operation_transition_exact IMMEDIATE;
 RETURN 'ok';
END $$;
REVOKE ALL ON SCHEMA ido_ai_tasks FROM PUBLIC;
REVOKE ALL ON FUNCTION ido_ai_tasks.can_view(),ido_management_ops.process_ai_ticket(uuid,text,text,integer,text,uuid,text) FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_ai_tasks TO :"operations_role";
GRANT SELECT ON ido_ai_tasks.ai_manual_tasks,ido_ai_tasks.ai_manual_task_events,ido_ai_tasks.ai_generation_jobs,ido_ai_tasks.profiles,
 ido_ai_tasks.ai_worker_heartbeats,ido_ai_tasks.ai_generation_cost_events,ido_ai_tasks.ai_generation_safety_events,ido_ai_tasks.ai_guide_commands TO :"operations_role";
GRANT EXECUTE ON FUNCTION ido_ai_tasks.can_view(),ido_management_ops.process_ai_ticket(uuid,text,text,integer,text,uuid,text) TO :"operations_role";
-- management-observation.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.setup.db') OR
   (SELECT count(*) FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_setting('ido.setup.ops')
    WHERE n.nspname IN ('ido_management_ops','ido_observation') AND n.nspowner=current_user::regrole
    AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)<>2
 THEN RAISE EXCEPTION 'Unexpected observation binding';END IF;
END $guard$;


CREATE OR REPLACE FUNCTION ido_observation.can_view() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
 SELECT current_setting('ido.book.scope',true) IN ('platform.observability.read','platform.observability.manage')
 AND EXISTS(SELECT FROM ido_management_ops.platform_actor(current_setting('ido.book.scope',true)))
$$;
CREATE OR REPLACE VIEW ido_observation.operational_totals WITH (security_barrier=true) AS
select
 (select count(*) from public.ai_worker_heartbeats where heartbeat_at>now()-interval '2 minutes') worker_fresh,
 (select count(*) from public.ai_worker_heartbeats where heartbeat_at<=now()-interval '2 minutes') worker_stale,
 (select count(*) from public.ai_generation_jobs where status='queued') ai_queued,
 coalesce((select extract(epoch from now()-min(created_at)) from public.ai_generation_jobs where status='queued'),0) ai_oldest,
 (select count(*) from public.ai_credit_reservations where status='reserved') credit_reserved,
 (select count(*) from public.ai_credit_reservations where status='reserved' and created_at<now()-interval '30 minutes') credit_stale,
 (select count(*) from public.after_sale_requests where status not in('refund_confirmed','resolved','rejected','withdrawn')) after_backlog,
 coalesce((select extract(epoch from now()-min(created_at)) from public.after_sale_requests where status not in('refund_confirmed','resolved','rejected','withdrawn')),0) after_oldest,
 (select count(*) from public.payment_refunds where status in('pending','processing')) refund_processing,
 (select count(*) from public.payment_refunds where status in('pending','processing') and updated_at<now()-interval '30 minutes') refund_stale,
 (select count(*) from public.payment_refunds where status='failed' and updated_at>now()-interval '24 hours') refund_failed,
 (select count(*) from public.merchant_catalog_tasks where status in('queued','running','retry_wait')) catalog_active,
 (select count(*) from public.merchant_catalog_tasks where status='failed' and updated_at>now()-interval '24 hours') catalog_failed WHERE ido_observation.can_view();
CREATE OR REPLACE VIEW ido_observation.experience_metric_minute_rollups WITH (security_barrier=true) AS
 SELECT deployment_scope,bucket_started_at,name,value_bucket,rating,outcome,sample_count FROM public.experience_metric_minute_rollups t WHERE ido_observation.can_view() AND t.deployment_scope=current_setting('ido.book.deployment',true);
CREATE OR REPLACE VIEW ido_observation.conversion_funnel_daily_rollups WITH (security_barrier=true) AS
 SELECT deployment_scope,bucket_started_on,event_name,quantity FROM public.conversion_funnel_daily_rollups t WHERE ido_observation.can_view() AND t.deployment_scope IN (current_setting('ido.book.deployment',true),'server');
CREATE OR REPLACE VIEW ido_observation.conversion_funnel_rollup_state WITH (security_barrier=true) AS
 SELECT singleton,coverage_started_on FROM public.conversion_funnel_rollup_state t WHERE ido_observation.can_view() AND true;
CREATE OR REPLACE VIEW ido_observation.platform_alert_delivery_jobs WITH (security_barrier=true) AS
 SELECT id,alert_event_id,refund_inventory_remediation_event_id,operational_event_id,deployment_scope,provider_code,objective_code,severity,status,attempt_count,max_attempts,next_attempt_at,updated_at,last_error_code,created_at FROM public.platform_alert_delivery_jobs t WHERE ido_observation.can_view() AND t.deployment_scope=current_setting('ido.book.deployment',true);
CREATE OR REPLACE VIEW ido_observation.platform_alert_delivery_attempts WITH (security_barrier=true) AS
 SELECT id,job_id,attempt_no,result,error_code,duration_ms,attempted_at FROM public.platform_alert_delivery_attempts t WHERE ido_observation.can_view() AND EXISTS(SELECT FROM ido_observation.platform_alert_delivery_jobs j WHERE j.id=t.job_id);
CREATE OR REPLACE VIEW ido_observation.platform_refund_inventory_remediation_alert_events WITH (security_barrier=true) AS
 SELECT id,event_type,compensation_id,refund_id,sla_minutes,pending_since,observed_at,source_fingerprint,created_at FROM public.platform_refund_inventory_remediation_alert_events t WHERE ido_observation.can_view() AND EXISTS(SELECT FROM ido_observation.platform_alert_delivery_jobs j WHERE j.refund_inventory_remediation_event_id=t.id);
CREATE OR REPLACE VIEW ido_observation.platform_operational_alert_events WITH (security_barrier=true) AS
 SELECT id,event_type,outcome,provider,source_provider_event_id,order_id,payment_id,created_at FROM public.platform_operational_alert_events t WHERE ido_observation.can_view() AND EXISTS(SELECT FROM ido_observation.platform_alert_delivery_jobs j WHERE j.operational_event_id=t.id);
CREATE OR REPLACE VIEW ido_observation.platform_slo_alert_events WITH (security_barrier=true) AS
 SELECT id,objective_code,from_status,to_status,actual,target,unit,release_sha,created_at FROM public.platform_slo_alert_events t WHERE ido_observation.can_view() AND EXISTS(SELECT FROM ido_observation.platform_alert_delivery_jobs j WHERE j.alert_event_id=t.id);

CREATE OR REPLACE FUNCTION ido_observation.experience_metric_bucket_upper_bound(text,smallint) RETURNS numeric
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,pg_temp AS $$ SELECT public.experience_metric_bucket_upper_bound($1,$2) $$;
REVOKE ALL ON SCHEMA ido_observation FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_observation TO :"operations_role";
REVOKE ALL ON FUNCTION ido_observation.can_view(),ido_observation.experience_metric_bucket_upper_bound(text,smallint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_observation.can_view(),ido_observation.experience_metric_bucket_upper_bound(text,smallint) TO :"operations_role";
GRANT SELECT ON ido_observation.operational_totals,
 ido_observation.experience_metric_minute_rollups,
 ido_observation.conversion_funnel_daily_rollups,
 ido_observation.conversion_funnel_rollup_state,
 ido_observation.platform_alert_delivery_jobs,
 ido_observation.platform_alert_delivery_attempts,
 ido_observation.platform_refund_inventory_remediation_alert_events,
 ido_observation.platform_operational_alert_events,
 ido_observation.platform_slo_alert_events TO :"operations_role";
CREATE OR REPLACE FUNCTION ido_management_ops.requeue_alert(deployment text,job_id_in uuid,provider text,request_key uuid,
 memo text,expected_at timestamptz,fingerprint text,legacy_fingerprint text)
RETURNS TABLE(outcome text,item jsonb,receipt jsonb) LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE actor uuid; prior public.platform_alert_requeue_events%ROWTYPE; job public.platform_alert_delivery_jobs%ROWTYPE;
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.observability.manage');
 IF actor IS NULL OR deployment IS DISTINCT FROM current_setting('ido.book.deployment',true) THEN RAISE insufficient_privilege;END IF;
 IF coalesce(provider,'') !~ '^[a-z0-9][a-z0-9_-]{1,62}$' OR expected_at IS NULL OR request_key IS NULL OR
    coalesce(char_length(btrim(memo)),0) NOT BETWEEN 4 AND 500 OR coalesce(fingerprint,'') !~ '^[a-f0-9]{64}$' OR
    coalesce(legacy_fingerprint,'') !~ '^[a-f0-9]{64}$' THEN RAISE invalid_parameter_value;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('alert-requeue:'||request_key,0));
 SELECT * INTO prior FROM public.platform_alert_requeue_events e WHERE e.idempotency_key=request_key OR
   (e.receipt_version=1 AND e.source_event_key='alert-requeue:'||request_key) ORDER BY e.receipt_version DESC LIMIT 1;
 SELECT * INTO job FROM public.platform_alert_delivery_jobs j WHERE j.id=job_id_in AND j.deployment_scope=deployment FOR UPDATE;
 IF prior.id IS NOT NULL THEN
   IF job.id IS NULL OR (prior.job_id,prior.actor_id) IS DISTINCT FROM (job_id_in,actor) OR
     (prior.receipt_version=2 AND (prior.deployment_scope,prior.provider_code,prior.request_fingerprint) IS DISTINCT FROM (deployment,provider,fingerprint)) OR
     (prior.receipt_version=1 AND (job.provider_code IS DISTINCT FROM provider OR substring(prior.reason from E'\\n\\[fingerprint:([^\\]]+)\\]$') IS DISTINCT FROM legacy_fingerprint))
     THEN outcome:='key'; RETURN NEXT; RETURN;END IF;
   IF prior.receipt_version=2 THEN receipt:=jsonb_build_object('provider_code',prior.provider_code,'result_status',prior.result_status,
     'result_attempt_count',prior.result_attempt_count,'result_max_attempts',prior.result_max_attempts,
     'result_next_attempt_at',prior.result_next_attempt_at,'result_job_updated_at',prior.result_job_updated_at);END IF;
   outcome:='replay';
 ELSE
   IF job.id IS NULL THEN outcome:='missing';
   ELSIF job.status NOT IN ('dead_letter','retry') OR date_trunc('milliseconds',job.updated_at) IS DISTINCT FROM expected_at THEN outcome:='stale';
   ELSIF job.provider_code NOT IN ('unconfigured',provider) THEN outcome:='provider';
   ELSIF job.attempt_count>=job.max_attempts THEN outcome:='limit';END IF;
   IF outcome IS NOT NULL THEN RETURN NEXT;RETURN;END IF;
   UPDATE public.platform_alert_delivery_jobs SET provider_code=provider,status='queued',next_attempt_at=date_trunc('milliseconds',now()),
    lease_owner=NULL,lease_expires_at=NULL,last_error_code=NULL,updated_at=date_trunc('milliseconds',now()) WHERE id=job_id_in RETURNING * INTO job;
   INSERT INTO public.platform_alert_requeue_events(job_id,actor_id,reason,source_event_key,receipt_version,deployment_scope,provider_code,
     idempotency_key,request_fingerprint,expected_job_updated_at,result_status,result_attempt_count,result_max_attempts,result_next_attempt_at,result_job_updated_at)
   VALUES(job_id_in,actor,memo,'alert-requeue:v2:'||request_key,2,deployment,provider,request_key,fingerprint,expected_at,job.status,
     job.attempt_count,job.max_attempts,job.next_attempt_at,job.updated_at);
   outcome:='ok';
 END IF;
 SELECT to_jsonb(v) INTO STRICT item FROM ido_observation.platform_alert_delivery_jobs v WHERE v.id=job_id_in;
 RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION ido_management_ops.requeue_alert(text,uuid,text,uuid,text,timestamptz,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.requeue_alert(text,uuid,text,uuid,text,timestamptz,text,text) TO :"operations_role";
-- management-experience-policy.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.setup.db') OR NOT EXISTS(SELECT FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_setting('ido.setup.ops')
 WHERE n.nspname='ido_management_ops' AND n.nspowner=current_user::regrole AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)
 THEN RAISE EXCEPTION 'Unexpected policy deployment';END IF;
END $guard$;

-- One stable statement provides a consistent configuration, active release and next scheduled release.
CREATE OR REPLACE FUNCTION ido_management_ops.experience_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
DECLARE result jsonb; runtime_checksum text; checked timestamptz:=clock_timestamp();
BEGIN
 IF NOT EXISTS(SELECT FROM ido_management_ops.platform_actor(current_setting('ido.book.scope',true)))
 OR current_setting('ido.book.scope',true) NOT IN ('platform.ai.experience.read','platform.ai.experience.edit') THEN RAISE insufficient_privilege; END IF;
 IF to_regclass('ai_experience_policy.schema_version') IS NULL THEN RETURN NULL; END IF;
 IF to_regnamespace('ai_experience_runtime') IS NOT NULL THEN
   SELECT checksum INTO STRICT runtime_checksum FROM ai_experience_runtime.schema_version WHERE version=1;
 END IF;
 SELECT jsonb_build_object('revision',s.revision,'draft',s.draft,'checked',checked,'runtimeChecksum',runtime_checksum,
 'policyChecksum',(SELECT checksum FROM ai_experience_policy.schema_version WHERE version=1),
 'active',(SELECT to_jsonb(r) FROM ai_experience_policy.releases r WHERE cancelled_at IS NULL AND effective_at<=checked ORDER BY effective_at DESC,version DESC LIMIT 1),
 'scheduled',(SELECT to_jsonb(r) FROM ai_experience_policy.releases r WHERE cancelled_at IS NULL AND effective_at>checked ORDER BY effective_at,version LIMIT 1),
 'history',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY version DESC) FROM
  (SELECT * FROM ai_experience_policy.releases WHERE cancelled_at IS NULL ORDER BY version DESC LIMIT 50) r),'[]'::jsonb))
 INTO STRICT result FROM ai_experience_policy.state s WHERE singleton;
 RETURN result;
END $body$;
REVOKE ALL ON FUNCTION ido_management_ops.experience_state() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.experience_state() TO :"operations_role";
-- Internal projections also preserve the response shape of receipts created before this deployment.
CREATE OR REPLACE FUNCTION ido_management_ops.experience_normalize(p jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT CASE WHEN p ? 'creation' AND p ? 'display' AND NOT p ? 'daily' THEN
   (p-'creation'-'display')||jsonb_build_object('daily',jsonb_build_object('total',(p#>>'{creation,daily}')::int+(p#>>'{display,daily}')::int))
 ELSE p END
$$;
CREATE OR REPLACE FUNCTION ido_management_ops.experience_iso(t timestamptz) RETURNS text
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog,pg_temp AS $$
 SELECT to_char(t AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$$;
CREATE OR REPLACE FUNCTION ido_management_ops.experience_revision(r jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT CASE WHEN r->>'version' IS NOT NULL THEN jsonb_build_object('version',r->'version','policy',ido_management_ops.experience_normalize(r->'policy'),
 'createdAt',ido_management_ops.experience_iso((r->>'created_at')::timestamptz),'effectiveAt',ido_management_ops.experience_iso((r->>'effective_at')::timestamptz),
 'actor',r->'actor','reason',r->'reason','restoredFrom',r->'restored_from') END
$$;
CREATE OR REPLACE FUNCTION ido_management_ops.experience_snapshot(raw jsonb) RETURNS jsonb
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('revision',raw->'revision','draft',ido_management_ops.experience_normalize(raw->'draft'),
 'current',ido_management_ops.experience_revision(raw->'active'),'scheduled',ido_management_ops.experience_revision(raw->'scheduled'),
 'history',coalesce((SELECT jsonb_agg(ido_management_ops.experience_revision(r) ORDER BY n) FROM jsonb_array_elements(raw->'history') WITH ORDINALITY h(r,n)),'[]'),
 'checkedAt',ido_management_ops.experience_iso((raw->>'checked')::timestamptz),'application',CASE WHEN raw->>'runtimeChecksum' IS NULL THEN 'configuration_only' ELSE 'generation_runtime' END)
$$;
CREATE OR REPLACE FUNCTION ido_management_ops.experience_change(cmd jsonb, intent text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
<<experience_change>>
DECLARE actor uuid; rights text[]; action text:=cmd->>'action'; key_id uuid:=(cmd->>'idempotencyKey')::uuid;
 reason text:=cmd->>'reason'; st ai_experience_policy.state%ROWTYPE; prior ai_experience_policy.requests%ROWTYPE;
 raw jsonb; before_state jsonb; after_state jsonb; purchase jsonb; candidate jsonb; restored int; next_revision int;
 effective timestamptz; clock_at timestamptz; future jsonb; part record; num numeric;
BEGIN
 SELECT a.actor_id,a.roles INTO actor,rights FROM ido_management_ops.platform_actor('platform.ai.experience.edit') a;
 IF actor IS NULL OR action IS NULL OR action NOT IN ('save_draft','publish','restore','cancel_scheduled')
 OR (action IN ('publish','cancel_scheduled') AND NOT 'super_admin'=ANY(rights)) THEN RETURN '{"error":"forbidden"}'; END IF;
 IF key_id IS NULL OR intent IS NULL OR intent !~ '^[a-f0-9]{64}$' OR reason IS NULL OR length(trim(reason)) NOT BETWEEN 4 AND 500 THEN RETURN '{"error":"invalid"}'; END IF;
 SELECT * INTO STRICT st FROM ai_experience_policy.state WHERE singleton FOR UPDATE;
 SELECT * INTO prior FROM ai_experience_policy.requests WHERE requests.actor=experience_change.actor AND requests.key=key_id;
 IF FOUND THEN
  IF prior.fingerprint<>intent THEN RETURN '{"error":"conflict"}'; END IF;
  RETURN jsonb_build_object('replayed',true,'snapshot',prior.response);
 END IF;
 IF st.revision IS DISTINCT FROM (cmd->>'expectedRevision')::int THEN RETURN '{"error":"stale"}'; END IF;
 next_revision:=st.revision+1; raw:=ido_management_ops.experience_state();
 before_state:=ido_management_ops.experience_snapshot(raw); future:=raw->'scheduled'; clock_at:=(raw->>'checked')::timestamptz;
 purchase:=coalesce(raw#>'{active,policy,purchase}','{"enabled":false,"minimumPaidFen":10000,"creation":5,"display":10,"monthlyOrderCap":3,"expiresDays":30}'::jsonb);
 IF action='save_draft' THEN candidate:=cmd->'policy';
 ELSIF action='restore' THEN
  restored:=(cmd->>'sourceVersion')::int;
  SELECT ido_management_ops.experience_normalize(policy) INTO candidate FROM ai_experience_policy.releases WHERE version=restored AND cancelled_at IS NULL;
  IF NOT FOUND THEN RETURN '{"error":"missing"}'; END IF;
  candidate:=jsonb_set(candidate,'{purchase}',purchase);
 ELSIF action='publish' THEN
  IF st.draft IS NULL THEN RETURN '{"error":"draft"}'; END IF;
  IF future->>'version' IS NOT NULL THEN RETURN '{"error":"scheduled"}'; END IF;
  candidate:=ido_management_ops.experience_normalize(st.draft);
  effective:=(cmd->>'effectiveAt')::timestamptz;
  IF effective IS NOT NULL AND (effective<clock_at+interval '1 minute' OR effective>clock_at+interval '90 days') THEN RETURN '{"error":"time"}'; END IF;
  IF raw->>'runtimeChecksum' IS NOT NULL AND to_regprocedure('public.enforce_platform_ai_admission()') IS NOT NULL THEN
   IF NOT EXISTS (SELECT FROM public.app_schema_migrations WHERE id='0149_ai_experience_admission' AND checksum='c4ccd5b82fb671e5b5a04b7112f5261b51bfaf6e58a8aa9cf74dd86171ef6adc') OR
    NOT EXISTS(SELECT FROM pg_proc WHERE oid=to_regprocedure('public.enforce_platform_ai_admission()') AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='826b05f7fc855f0d465b0e483cbb0a9df414aea1f10351057d210a3c60f2e810') THEN RETURN '{"error":"admission"}'; END IF;
  END IF;
 ELSE
  IF future->>'version' IS NULL THEN RETURN '{"error":"no_schedule"}'; END IF;
  IF future#>'{policy,purchase}' IS DISTINCT FROM purchase THEN RETURN '{"error":"purchase"}'; END IF;
 END IF;
 IF action<>'cancel_scheduled' THEN
  IF candidate->'purchase' IS DISTINCT FROM purchase THEN RETURN '{"error":"purchase"}'; END IF;
  IF jsonb_typeof(candidate)<>'object' OR candidate-ARRAY['daily','reset','protection','purchase']<>'{}'
   OR (candidate->'daily')-'total'<>'{}' OR (candidate->'reset')-ARRAY['hour','timezone']<>'{}'
   OR (candidate->'protection')-ARRAY['concurrent','requestsPerMinute','cooldownSeconds']<>'{}'
   OR coalesce(candidate#>>'{reset,timezone}','') NOT IN('UTC','Asia/Shanghai') THEN RETURN '{"error":"invalid"}'; END IF;
  FOR part IN SELECT * FROM (VALUES ('daily','total',0,1000),('reset','hour',0,23),('protection','concurrent',1,10),
      ('protection','requestsPerMinute',1,60),('protection','cooldownSeconds',0,3600)) v(grp,field,minimum,maximum) LOOP
   IF jsonb_typeof(candidate#>ARRAY[part.grp,part.field]) IS DISTINCT FROM 'number' THEN RETURN '{"error":"invalid"}'; END IF;
   num:=(candidate#>>ARRAY[part.grp,part.field])::numeric;
   IF trunc(num)<>num OR num NOT BETWEEN part.minimum AND part.maximum THEN RETURN '{"error":"invalid"}'; END IF;
  END LOOP;
 END IF;
 IF action IN('save_draft','restore') THEN
  UPDATE ai_experience_policy.state SET draft=candidate,restored_from=restored,revision=next_revision WHERE singleton;
 ELSIF action='publish' THEN
  INSERT INTO ai_experience_policy.releases(version,policy,effective_at,actor,reason,restored_from)
   VALUES(next_revision,candidate,coalesce(effective,clock_timestamp()),actor,reason,st.restored_from);
  UPDATE ai_experience_policy.state SET revision=next_revision,draft=NULL,restored_from=NULL WHERE singleton;
 ELSE
  UPDATE ai_experience_policy.releases SET cancelled_at=clock_timestamp() WHERE version=(future->>'version')::int AND cancelled_at IS NULL AND effective_at>clock_timestamp();
  IF NOT FOUND THEN RETURN '{"error":"no_schedule"}'; END IF;
  UPDATE ai_experience_policy.state SET revision=next_revision WHERE singleton;
 END IF;
 after_state:=ido_management_ops.experience_snapshot(ido_management_ops.experience_state());
 INSERT INTO public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
 VALUES(actor,CASE WHEN action IN('publish','cancel_scheduled') THEN 'platform.ai.policy.publish' ELSE 'platform.ai.policy.edit' END,
 'ai.experience.'||action,'ai_experience_policy','global','ai-experience:'||actor||':'||key_id,reason,before_state,after_state,jsonb_build_object('fingerprint',intent));
 INSERT INTO ai_experience_policy.requests VALUES(actor,key_id,intent,after_state);
 RETURN jsonb_build_object('replayed',false,'snapshot',after_state);
END $$;
REVOKE ALL ON FUNCTION ido_management_ops.experience_normalize(jsonb),ido_management_ops.experience_iso(timestamptz),
 ido_management_ops.experience_revision(jsonb),ido_management_ops.experience_snapshot(jsonb),ido_management_ops.experience_change(jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_management_ops.experience_change(jsonb,text) TO :"operations_role";
-- management-refund-inventory.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.setup.db',:'expected_db',true),set_config('ido.setup.ops',:'operations_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.setup.db') OR
   (SELECT count(*) FROM pg_namespace n JOIN pg_roles r ON r.rolname=current_setting('ido.setup.ops')
    WHERE n.nspname IN ('ido_management_ops','ido_refund_inventory') AND n.nspowner=current_user::regrole
    AND obj_description(n.oid,'pg_namespace')='ido-management-operations-v1:'||r.oid)<>2
 THEN RAISE EXCEPTION 'Unexpected refund inventory binding';END IF;
END $guard$;


CREATE OR REPLACE FUNCTION ido_refund_inventory.can_read() RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT current_setting('ido.book.scope',true) IN('platform.inventory.effects.read','platform.inventory.effects.manage')
 AND EXISTS(SELECT FROM ido_management_ops.platform_actor(current_setting('ido.book.scope',true)))
$$;
REVOKE ALL ON SCHEMA ido_refund_inventory FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_refund_inventory TO :"operations_role";
REVOKE ALL ON FUNCTION ido_refund_inventory.can_read() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_refund_inventory.can_read() TO :"operations_role";
CREATE OR REPLACE VIEW ido_refund_inventory.payment_refund_inventory_effects WITH(security_barrier=true) AS
 SELECT refund_id,after_sale_id,fulfillment_id,order_item_id,request_type,inventory_action,decision_reason,expected_item_count,target_item_count,restored_item_count,restored_quantity,movement_count,provider_event_id,created_at,inventory_scope_fingerprint FROM public.payment_refund_inventory_effects t
 WHERE ido_refund_inventory.can_read();
CREATE OR REPLACE VIEW ido_refund_inventory.payment_refunds WITH(security_barrier=true) AS
 SELECT id,order_id,payment_id,status,amount,currency FROM public.payment_refunds t
 WHERE ido_refund_inventory.can_read() AND EXISTS(SELECT FROM ido_refund_inventory.payment_refund_inventory_effects e WHERE e.refund_id=t.id);
CREATE OR REPLACE VIEW ido_refund_inventory.payments WITH(security_barrier=true) AS
 SELECT id,status FROM public.payments t
 WHERE ido_refund_inventory.can_read() AND EXISTS(SELECT FROM ido_refund_inventory.payment_refunds r WHERE r.payment_id=t.id);
CREATE OR REPLACE VIEW ido_refund_inventory.orders WITH(security_barrier=true) AS
 SELECT id,order_no,status FROM public.orders t
 WHERE ido_refund_inventory.can_read() AND EXISTS(SELECT FROM ido_refund_inventory.payment_refunds r WHERE r.order_id=t.id);
CREATE OR REPLACE VIEW ido_refund_inventory.after_sale_requests WITH(security_barrier=true) AS
 SELECT id,request_no,status FROM public.after_sale_requests t
 WHERE ido_refund_inventory.can_read() AND EXISTS(SELECT FROM ido_refund_inventory.payment_refund_inventory_effects e WHERE e.after_sale_id=t.id);
CREATE OR REPLACE VIEW ido_refund_inventory.order_fulfillments WITH(security_barrier=true) AS
 SELECT id,status,store_id,store_name FROM public.order_fulfillments t
 WHERE ido_refund_inventory.can_read() AND EXISTS(SELECT FROM ido_refund_inventory.payment_refund_inventory_effects e WHERE e.fulfillment_id=t.id);
CREATE OR REPLACE VIEW ido_refund_inventory.payment_refund_inventory_scope_items WITH(security_barrier=true) AS
 SELECT scope_ordinal,order_item_id,fulfillment_id,store_id,product_id,variant_id,quantity,line_total,was_inventory_restored,refund_id FROM public.payment_refund_inventory_scope_items t
 WHERE ido_refund_inventory.can_read() AND EXISTS(SELECT FROM ido_refund_inventory.payment_refund_inventory_effects e WHERE e.refund_id=t.refund_id);
CREATE OR REPLACE VIEW ido_refund_inventory.refund_inventory_compensations WITH(security_barrier=true) AS
 SELECT id,refund_id,status,reason,inventory_scope_fingerprint,selection_fingerprint,expected_item_count,total_quantity,requested_by,reviewed_by,review_note,created_at,updated_at,reviewed_at,
 CASE WHEN requested_by=nullif(current_setting('ido.book.actor',true),'')::uuid THEN idempotency_key END AS idempotency_key,
 CASE WHEN requested_by=nullif(current_setting('ido.book.actor',true),'')::uuid THEN request_fingerprint END AS request_fingerprint FROM public.refund_inventory_compensations t
 WHERE ido_refund_inventory.can_read();
CREATE OR REPLACE VIEW ido_refund_inventory.refund_inventory_compensation_items WITH(security_barrier=true) AS
 SELECT compensation_id,refund_id,order_item_id FROM public.refund_inventory_compensation_items t
 WHERE ido_refund_inventory.can_read();
CREATE OR REPLACE VIEW ido_refund_inventory.refund_inventory_compensation_events WITH(security_barrier=true) AS
 SELECT id,compensation_id,actor_id,action,from_status,to_status,note,created_at,
 CASE WHEN actor_id=nullif(current_setting('ido.book.actor',true),'')::uuid THEN idempotency_key END AS idempotency_key,
 CASE WHEN actor_id=nullif(current_setting('ido.book.actor',true),'')::uuid THEN request_fingerprint END AS request_fingerprint,
 CASE WHEN actor_id=nullif(current_setting('ido.book.actor',true),'')::uuid THEN source_event_key END AS source_event_key FROM public.refund_inventory_compensation_events t
 WHERE ido_refund_inventory.can_read();
GRANT SELECT ON ido_refund_inventory.payment_refund_inventory_effects,
 ido_refund_inventory.payment_refunds,
 ido_refund_inventory.payments,
 ido_refund_inventory.orders,
 ido_refund_inventory.after_sale_requests,
 ido_refund_inventory.order_fulfillments,
 ido_refund_inventory.payment_refund_inventory_scope_items,
 ido_refund_inventory.refund_inventory_compensations,
 ido_refund_inventory.refund_inventory_compensation_items,
 ido_refund_inventory.refund_inventory_compensation_events TO :"operations_role";
CREATE OR REPLACE FUNCTION ido_refund_inventory.change_compensation(subject uuid, operation text, chosen uuid[], note_text text, intent uuid, fingerprint text)
RETURNS TABLE(outcome text,compensation_id uuid)
-- Original order-item triggers resolve their relations in the protected public schema.
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE acting uuid; ref uuid; cid uuid; event_key text; expected int; quantity int; variant_count int; marked int; bad boolean;
 effect record; prior record; request public.refund_inventory_compensations%ROWTYPE; ids uuid[]; selection_hash text; counts record;
BEGIN
 SELECT actor_id INTO acting FROM ido_management_ops.platform_actor('platform.inventory.effects.manage');
 IF acting IS NULL THEN RETURN QUERY SELECT 'forbidden',NULL::uuid;RETURN;END IF;
 IF subject IS NULL OR intent IS NULL OR operation IS NULL OR operation NOT IN ('create','approve','reject')
 OR fingerprint IS NULL OR fingerprint !~ '^[0-9a-f]{64}$' OR note_text IS NULL OR length(trim(note_text)) NOT BETWEEN 8 AND 500
 OR (operation='create' AND (chosen IS NULL OR cardinality(chosen) NOT BETWEEN 1 AND 50 OR cardinality(chosen)<>(SELECT count(DISTINCT i) FROM unnest(chosen) i)))
 OR (operation<>'create' AND cardinality(chosen)>0) THEN RETURN QUERY SELECT 'invalid',NULL::uuid;RETURN;END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('refund-inventory-compensation:'||acting||':'||intent,0));
 SELECT c.id,c.refund_id,e.action,e.request_fingerprint INTO prior FROM public.refund_inventory_compensation_events e
 JOIN public.refund_inventory_compensations c ON c.id=e.compensation_id WHERE e.actor_id=acting AND e.idempotency_key=intent;
 IF FOUND THEN
  IF prior.action<>operation OR prior.request_fingerprint<>fingerprint OR subject<>(CASE WHEN operation='create' THEN prior.refund_id ELSE prior.id END)
  THEN RETURN QUERY SELECT 'conflict',NULL::uuid;ELSE RETURN QUERY SELECT 'ok',prior.id; END IF; RETURN;
 END IF;
 IF operation='create' THEN ref:=subject;expected:=cardinality(chosen);ids:=chosen;cid:=gen_random_uuid();
 ELSE
  cid:=subject;SELECT * INTO request FROM public.refund_inventory_compensations c WHERE c.id=cid FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'missing',NULL::uuid;RETURN;END IF;
  IF request.status<>'pending' THEN RETURN QUERY SELECT 'state',NULL::uuid;RETURN;END IF;
  IF request.requested_by=acting THEN RETURN QUERY SELECT 'same_actor',NULL::uuid;RETURN;END IF;
  ref:=request.refund_id;expected:=request.expected_item_count;
  SELECT array_agg(i.order_item_id) INTO ids FROM public.refund_inventory_compensation_items i WHERE i.compensation_id=cid AND i.refund_id=ref;
 END IF;
 SELECT e.inventory_scope_fingerprint,r.inventory_scope_fingerprint parent_hash,e.decision_reason,e.inventory_action INTO effect
 FROM public.payment_refund_inventory_effects e JOIN public.payment_refunds r ON r.id=e.refund_id WHERE e.refund_id=ref FOR UPDATE OF e;
 IF NOT FOUND THEN RETURN QUERY SELECT 'effect_missing',NULL::uuid;RETURN;END IF;
 IF effect.inventory_action='none' OR effect.decision_reason NOT IN('inventory_scope_count_mismatch','inventory_scope_item_mismatch',
    'inventory_variant_unavailable','inventory_partially_restored','inventory_partially_restored_at_preparation','inventory_restore_incomplete')
 THEN RETURN QUERY SELECT 'ineligible',NULL::uuid;RETURN;END IF;
 IF effect.inventory_scope_fingerprint IS NULL OR effect.inventory_scope_fingerprint !~ '^[0-9a-f]{64}$' OR effect.parent_hash IS DISTINCT FROM effect.inventory_scope_fingerprint
 OR (operation<>'create' AND request.inventory_scope_fingerprint IS DISTINCT FROM effect.parent_hash) THEN RETURN QUERY SELECT 'authority',NULL::uuid;RETURN;END IF;
 IF operation='create' THEN
  SELECT count(*) attempts,count(*) FILTER(WHERE status IN('pending','approved')) active INTO counts FROM public.refund_inventory_compensations WHERE refund_id=ref;
  IF counts.active>0 THEN RETURN QUERY SELECT 'active',NULL::uuid;RETURN;END IF;
  IF counts.attempts>=20 THEN RETURN QUERY SELECT 'limit',NULL::uuid;RETURN;END IF;
 END IF;
 -- UUIDs, decimal text and primitives have no embedded spaces. This reproduces the original JSON array fingerprint.
 SELECT count(*)::int,sum(s.quantity)::int,count(DISTINCT s.variant_id)::int,bool_or(s.was_inventory_restored OR s.product_id IS NULL OR s.variant_id IS NULL),
 encode(sha256(convert_to('['||string_agg(replace(json_build_array(s.scope_ordinal,s.order_item_id,s.fulfillment_id,s.store_id,
 s.product_id,s.variant_id,s.quantity,(s.line_total::numeric(20,2))::text,s.was_inventory_restored)::text,', ',','),',' ORDER BY s.scope_ordinal)||']','UTF8')),'hex')
 INTO marked,quantity,variant_count,bad,selection_hash FROM public.payment_refund_inventory_scope_items s WHERE s.refund_id=ref AND s.order_item_id=ANY(ids);
 IF marked<>expected OR bad OR expected NOT BETWEEN 1 AND 50 THEN RETURN QUERY SELECT 'items',NULL::uuid;RETURN;END IF;
 IF operation<>'create' AND (selection_hash IS DISTINCT FROM request.selection_fingerprint OR quantity IS DISTINCT FROM request.total_quantity)
 THEN RETURN QUERY SELECT 'authority',NULL::uuid;RETURN;END IF;
 IF operation IN ('create','approve') THEN
  SELECT count(*),bool_or(locked.inventory_restored_at IS NOT NULL) INTO marked,bad FROM
   (SELECT id,inventory_restored_at FROM public.order_items WHERE id=ANY(ids) ORDER BY id FOR UPDATE) locked;
  IF marked<>expected OR bad THEN RETURN QUERY SELECT 'restored',NULL::uuid;RETURN;END IF;
 END IF;
 event_key:='refund-inventory-compensation:'||CASE operation WHEN 'create' THEN 'create:' ELSE 'action:' END||acting||':'||intent;
 IF operation='create' THEN
  INSERT INTO public.refund_inventory_compensations(id,refund_id,inventory_scope_fingerprint,selection_fingerprint,expected_item_count,total_quantity,reason,requested_by,idempotency_key,request_fingerprint)
  VALUES(cid,ref,effect.inventory_scope_fingerprint,selection_hash,expected,quantity,note_text,acting,intent,fingerprint);
  INSERT INTO public.refund_inventory_compensation_items(compensation_id,refund_id,order_item_id) SELECT cid,ref,i FROM unnest(ids) i;
  INSERT INTO public.refund_inventory_compensation_events(compensation_id,actor_id,action,from_status,to_status,note,source_event_key,idempotency_key,request_fingerprint)
  VALUES(cid,acting,'create',NULL,'pending',note_text,event_key,intent,fingerprint);
 ELSIF operation='reject' THEN
  UPDATE public.refund_inventory_compensations SET status='rejected',reviewed_by=acting,review_note=note_text,reviewed_at=now(),updated_at=now() WHERE id=cid AND status='pending';
  INSERT INTO public.refund_inventory_compensation_events(compensation_id,actor_id,action,from_status,to_status,note,source_event_key,idempotency_key,request_fingerprint)
  VALUES(cid,acting,'reject','pending','rejected',note_text,event_key,intent,fingerprint);
 ELSE
  -- Approval uses the existing immutable item evidence and writes the ledger, markers and review event atomically.
  with updated as(
 update public.refund_inventory_compensations set status='approved',reviewed_by=acting::uuid,review_note=note_text,reviewed_at=now(),updated_at=now() where id=cid::uuid and status='pending' returning *
),deltas as materialized(
 select s.store_id,s.product_id,s.variant_id,sum(s.quantity)::integer as delta,count(*)::integer as item_count,jsonb_agg(s.order_item_id order by s.scope_ordinal) as order_item_ids
 from updated u join public.refund_inventory_compensation_items ci on ci.compensation_id=u.id join public.payment_refund_inventory_scope_items s on s.refund_id=ci.refund_id and s.order_item_id=ci.order_item_id
 group by s.store_id,s.product_id,s.variant_id
),updated_variants as(
 update public.product_variants variant set stock=variant.stock+d.delta,updated_at=now() from deltas d where variant.id=d.variant_id and variant.product_id=d.product_id
 returning variant.id,d.store_id,d.product_id,d.delta,d.item_count,d.order_item_ids,variant.stock-d.delta as previous_stock,variant.stock as new_stock
),marked_items as(
 update public.order_items item set inventory_restored_at=now(),inventory_restore_reason='refund_inventory_compensation'
 from updated u join public.refund_inventory_compensation_items ci on ci.compensation_id=u.id
 where item.id=ci.order_item_id and item.inventory_restored_at is null returning item.id
),movements as(
 insert into public.inventory_movements(store_id,product_id,variant_id,event_type,previous_stock,new_stock,delta,source,reason,reference_type,reference_id,created_by,source_event_key,metadata)
 select v.store_id,v.product_id,v.id,'increase',v.previous_stock,v.new_stock,v.delta,'refund_inventory_compensation','退款库存双人复核补偿','refund_inventory_compensation',u.id::text,acting::uuid,'refund-inventory-compensation:'||u.id::text||':'||v.id::text,
 jsonb_build_object('compensation_id',u.id::text,'refund_id',u.refund_id::text,'inventory_scope_fingerprint',u.inventory_scope_fingerprint,'selection_fingerprint',u.selection_fingerprint,'item_count',v.item_count,'order_item_ids',v.order_item_ids)
 from updated_variants v cross join updated u returning id
),event_record as(
 insert into public.refund_inventory_compensation_events(compensation_id,actor_id,action,from_status,to_status,note,source_event_key,idempotency_key,request_fingerprint)
 select id,acting::uuid,'approve','pending','approved',note_text,event_key,intent::uuid,fingerprint from updated returning id
)
select (select count(*)::integer from updated) as updated_count,(select count(*)::integer from updated_variants) as variant_count,(select count(*)::integer from marked_items) as marked_item_count,(select count(*)::integer from movements) as movement_count,(select count(*)::integer from event_record) as event_count INTO counts;
  IF counts.updated_count<>1 OR counts.variant_count<>variant_count OR counts.marked_item_count<>expected OR counts.movement_count<>variant_count OR counts.event_count<>1
  THEN RAISE EXCEPTION 'Incomplete compensation' USING ERRCODE='P0004'; END IF;
 END IF;
 RETURN QUERY SELECT 'ok',cid;
END $$;
REVOKE ALL ON FUNCTION ido_refund_inventory.change_compensation(uuid,text,uuid[],text,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_refund_inventory.change_compensation(uuid,text,uuid[],text,uuid,text) TO :"operations_role";

DO $$
BEGIN
 IF to_regclass('public.order_item_reviews') IS NOT NULL THEN
  ALTER TABLE public.order_item_reviews
   ADD COLUMN IF NOT EXISTS merchant_reply text,
   ADD COLUMN IF NOT EXISTS merchant_replied_at timestamptz,
   ADD COLUMN IF NOT EXISTS merchant_replied_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;
 END IF;
END $$;

CREATE OR REPLACE FUNCTION ido_management_ops.store_inbox_list(filter_name text DEFAULT 'all', search_q text DEFAULT NULL, max_rows integer DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
DECLARE
 shop uuid;
 owner_uid uuid;
 pattern text;
 lim integer := greatest(1, least(coalesce(max_rows, 30), 50));
 items_json jsonb;
 unread_sum integer := 0;
 total_cnt integer := 0;
BEGIN
 SELECT s.id, s.owner_id INTO shop, owner_uid
 FROM ido_management_ops.actor('store.inbox.read') a
 JOIN public.stores s ON s.id=a.store_id AND s.status='active';
 IF shop IS NULL THEN RETURN jsonb_build_object('items','[]'::jsonb,'unread_total',0,'total',0,'schema_ready',false); END IF;
 IF to_regclass('message_center.conversations') IS NULL THEN
  RETURN jsonb_build_object('items','[]'::jsonb,'unread_total',0,'total',0,'schema_ready',false);
 END IF;
 pattern := CASE WHEN search_q IS NULL OR btrim(search_q)='' THEN NULL ELSE '%'||regexp_replace(btrim(search_q),'([%_\\])','\\\1','g')||'%' END;
 WITH store_chats AS (
  SELECT
   c.id,
   c.context_type,
   c.context_id,
   c.next_sequence,
   c.updated_at,
   CASE WHEN c.a=owner_uid THEN c.b ELSE c.a END AS buyer_id,
   coalesce(p.read_sequence, 0) AS read_sequence,
   coalesce(nullif(buyer.display_name,''),'买家') AS buyer_name,
   (buyer.account_status='active') AS can_send,
   coalesce(CASE WHEN c.context_type='order' THEN '订单 '||o_direct.order_no ELSE prod.name END,'店铺咨询') AS context_title,
   CASE WHEN c.context_type='order' THEN o_item.product_image ELSE prod.cover_url END AS context_image,
   coalesce(o_direct.id, o_latest.id) AS order_id,
   coalesce(o_direct.order_no, o_latest.order_no) AS order_no,
   coalesce(f_direct.status, o_latest.fulfillment_status) AS order_status,
   as_active.id AS after_sale_id,
   as_active.request_no AS after_sale_no,
   as_active.status AS after_sale_status,
   coalesce(last_msg.body,'暂无消息') AS last_message,
   (SELECT count(*)::int FROM message_center.messages m WHERE m.conversation_id=c.id AND m.sequence>coalesce(p.read_sequence,0) AND m.sender_id<>owner_uid) AS unread_count
  FROM message_center.conversations c
  LEFT JOIN message_center.participants p ON p.conversation_id=c.id AND p.user_id=owner_uid
  JOIN public.profiles buyer ON buyer.id=CASE WHEN c.a=owner_uid THEN c.b ELSE c.a END
  LEFT JOIN public.products prod ON c.context_type='product' AND prod.id=c.context_id AND prod.store_id=shop
  LEFT JOIN public.orders o_direct ON c.context_type='order' AND o_direct.id=c.context_id
  LEFT JOIN public.order_fulfillments f_direct ON f_direct.order_id=o_direct.id AND f_direct.store_id=shop
  LEFT JOIN LATERAL (SELECT oi.product_image FROM public.order_items oi WHERE oi.order_id=o_direct.id AND oi.store_id=shop ORDER BY oi.created_at ASC LIMIT 1) o_item ON c.context_type='order'
  LEFT JOIN LATERAL (
   SELECT o2.id, o2.order_no, f2.status AS fulfillment_status
   FROM public.orders o2 JOIN public.order_fulfillments f2 ON f2.order_id=o2.id AND f2.store_id=shop
   WHERE o2.user_id=CASE WHEN c.a=owner_uid THEN c.b ELSE c.a END ORDER BY o2.created_at DESC LIMIT 1
  ) o_latest ON c.context_type='product'
  LEFT JOIN LATERAL (
   SELECT asr.id, asr.request_no, asr.status FROM public.after_sale_requests asr
   WHERE asr.store_id=shop AND asr.user_id=CASE WHEN c.a=owner_uid THEN c.b ELSE c.a END
     AND asr.status NOT IN ('refund_confirmed','resolved','rejected','withdrawn')
   ORDER BY asr.updated_at DESC LIMIT 1
  ) as_active ON true
  LEFT JOIN LATERAL (SELECT m.body FROM message_center.messages m WHERE m.conversation_id=c.id ORDER BY m.sequence DESC LIMIT 1) last_msg ON true
  WHERE owner_uid IN (c.a, c.b)
    AND ((c.context_type='product' AND prod.id IS NOT NULL) OR (c.context_type='order' AND f_direct.id IS NOT NULL))
 ),
 filtered AS (
  SELECT * FROM store_chats
  WHERE (coalesce(filter_name,'all')='all' OR (filter_name='unread' AND unread_count>0) OR (filter_name='after_sale' AND after_sale_id IS NOT NULL))
    AND (pattern IS NULL OR buyer_name ILIKE pattern ESCAPE '\' OR context_title ILIKE pattern ESCAPE '\' OR coalesce(order_no,'') ILIKE pattern ESCAPE '\' OR last_message ILIKE pattern ESCAPE '\')
  ORDER BY (unread_count>0) DESC, updated_at DESC, id DESC
  LIMIT lim
 )
 SELECT
  coalesce((SELECT jsonb_agg(jsonb_build_object(
   'id',id,'buyer_id',buyer_id,'buyer_name',buyer_name,'context_type',context_type,'context_id',context_id,
   'context_title',context_title,'context_image',context_image,'order_id',order_id,'order_no',order_no,'order_status',order_status,
   'after_sale_id',after_sale_id,'after_sale_no',after_sale_no,'after_sale_status',after_sale_status,
   'last_message',last_message,'unread_count',unread_count,'next_sequence',next_sequence,'read_sequence',read_sequence,
   'can_send',can_send,'updated_at',updated_at
  )) FROM filtered), '[]'::jsonb),
  coalesce((SELECT sum(unread_count)::int FROM store_chats), 0),
  coalesce((SELECT count(*)::int FROM store_chats), 0)
 INTO items_json, unread_sum, total_cnt;
 RETURN jsonb_build_object('items', items_json, 'unread_total', unread_sum, 'total', total_cnt, 'schema_ready', true);
END $$;

CREATE OR REPLACE FUNCTION ido_management_ops.store_inbox_thread(target_conversation uuid, before_seq bigint DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
DECLARE
 shop uuid;
 owner_uid uuid;
 conv jsonb;
 msgs jsonb;
 ord jsonb := NULL;
 as_ctx jsonb := NULL;
 ord_id uuid;
 as_id uuid;
 max_seq bigint := 0;
 next_before_seq bigint := NULL;
BEGIN
 SELECT s.id, s.owner_id INTO shop, owner_uid
 FROM ido_management_ops.actor('store.inbox.read') a
 JOIN public.stores s ON s.id=a.store_id AND s.status='active';
 IF shop IS NULL THEN RETURN NULL; END IF;
 IF to_regclass('message_center.conversations') IS NULL THEN RAISE EXCEPTION 'STORE_INBOX_SCHEMA_MISSING'; END IF;
 SELECT jsonb_build_object(
   'id',c.id,'buyer_id',CASE WHEN c.a=owner_uid THEN c.b ELSE c.a END,
   'buyer_name',coalesce(nullif(buyer.display_name,''),'买家'),
   'context_type',c.context_type,'context_id',c.context_id,
   'context_title',coalesce(CASE WHEN c.context_type='order' THEN '订单 '||o_direct.order_no ELSE prod.name END,'店铺咨询'),
   'context_image',CASE WHEN c.context_type='order' THEN o_item.product_image ELSE prod.cover_url END,
   'order_id',coalesce(o_direct.id, o_latest.id),
   'order_no',coalesce(o_direct.order_no, o_latest.order_no),
   'order_status',coalesce(f_direct.status, o_latest.fulfillment_status),
   'after_sale_id',as_active.id,'after_sale_no',as_active.request_no,'after_sale_status',as_active.status,
   'last_message',coalesce(last_msg.body,'暂无消息'),
   'unread_count',(SELECT count(*)::int FROM message_center.messages m WHERE m.conversation_id=c.id AND m.sequence>coalesce(p.read_sequence,0) AND m.sender_id<>owner_uid),
   'next_sequence',c.next_sequence,'read_sequence',coalesce(p.read_sequence,0),
   'can_send',(buyer.account_status='active'),'updated_at',c.updated_at
  ), coalesce(o_direct.id, o_latest.id), as_active.id
 INTO conv, ord_id, as_id
 FROM message_center.conversations c
 LEFT JOIN message_center.participants p ON p.conversation_id=c.id AND p.user_id=owner_uid
 JOIN public.profiles buyer ON buyer.id=CASE WHEN c.a=owner_uid THEN c.b ELSE c.a END
 LEFT JOIN public.products prod ON c.context_type='product' AND prod.id=c.context_id AND prod.store_id=shop
 LEFT JOIN public.orders o_direct ON c.context_type='order' AND o_direct.id=c.context_id
 LEFT JOIN public.order_fulfillments f_direct ON f_direct.order_id=o_direct.id AND f_direct.store_id=shop
 LEFT JOIN LATERAL (SELECT oi.product_image FROM public.order_items oi WHERE oi.order_id=o_direct.id AND oi.store_id=shop ORDER BY oi.created_at ASC LIMIT 1) o_item ON c.context_type='order'
 LEFT JOIN LATERAL (
  SELECT o2.id, o2.order_no, f2.status AS fulfillment_status
  FROM public.orders o2 JOIN public.order_fulfillments f2 ON f2.order_id=o2.id AND f2.store_id=shop
  WHERE o2.user_id=CASE WHEN c.a=owner_uid THEN c.b ELSE c.a END ORDER BY o2.created_at DESC LIMIT 1
 ) o_latest ON c.context_type='product'
 LEFT JOIN LATERAL (
  SELECT asr.id, asr.request_no, asr.status FROM public.after_sale_requests asr
  WHERE asr.store_id=shop AND asr.user_id=CASE WHEN c.a=owner_uid THEN c.b ELSE c.a END
    AND asr.status NOT IN ('refund_confirmed','resolved','rejected','withdrawn')
  ORDER BY asr.updated_at DESC LIMIT 1
 ) as_active ON true
 LEFT JOIN LATERAL (SELECT m.body FROM message_center.messages m WHERE m.conversation_id=c.id ORDER BY m.sequence DESC LIMIT 1) last_msg ON true
 WHERE c.id=target_conversation AND owner_uid IN (c.a, c.b)
   AND ((c.context_type='product' AND prod.id IS NOT NULL) OR (c.context_type='order' AND f_direct.id IS NOT NULL));
 IF conv IS NULL THEN RAISE EXCEPTION 'STORE_INBOX_NOT_FOUND'; END IF;
 WITH page_raw AS (
  SELECT id, conversation_id, sequence, sender_id, body, created_at
  FROM message_center.messages
  WHERE conversation_id=target_conversation AND (before_seq IS NULL OR sequence<before_seq)
  ORDER BY sequence DESC LIMIT 51
 ),
 page_sel AS (SELECT * FROM page_raw ORDER BY sequence DESC LIMIT 50)
 SELECT
  coalesce((SELECT jsonb_agg(jsonb_build_object(
   'id',id,'conversation_id',conversation_id,'sequence',sequence,
   'sender_role',CASE WHEN sender_id=owner_uid THEN 'merchant' ELSE 'customer' END,
   'mine',(sender_id=owner_uid),'body',body,'created_at',created_at
  ) ORDER BY sequence ASC) FROM page_sel), '[]'::jsonb),
  coalesce((SELECT max(sequence) FROM page_sel), (conv->>'next_sequence')::bigint),
  CASE WHEN (SELECT count(*) FROM page_raw)>50 THEN (SELECT min(sequence) FROM page_sel) ELSE NULL END
 INTO msgs, max_seq, next_before_seq;
 IF ord_id IS NOT NULL THEN
  SELECT jsonb_build_object(
   'order_id',o.id,'order_no',o.order_no,'fulfillment_id',f.id,'fulfillment_status',f.status,
   'total_amount',f.subtotal::numeric,
   'tracking_company',f.tracking_carrier,'tracking_number',f.tracking_no,'created_at',o.created_at,
   'items',coalesce((SELECT jsonb_agg(jsonb_build_object(
    'product_name',oi.product_name,'product_image',oi.product_image,'quantity',oi.quantity,
    'line_total',oi.line_total,'has_customization',(oi.customization IS NOT NULL AND oi.customization<>'{}'::jsonb)
   ) ORDER BY oi.created_at ASC) FROM public.order_items oi WHERE oi.fulfillment_id=f.id AND oi.store_id=shop),'[]'::jsonb)
  ) INTO ord
  FROM public.orders o JOIN public.order_fulfillments f ON f.order_id=o.id AND f.store_id=shop WHERE o.id=ord_id;
 END IF;
 IF as_id IS NOT NULL THEN
  SELECT jsonb_build_object(
   'id',r.id,'request_no',r.request_no,'request_type',r.request_type,'status',r.status,
   'requested_amount',r.requested_amount,'reason_code',r.reason_code,'created_at',r.created_at
  ) INTO as_ctx FROM public.after_sale_requests r WHERE r.id=as_id AND r.store_id=shop;
 END IF;
 RETURN jsonb_build_object('conversation',conv,'items',msgs,'through_sequence',max_seq,'next_before',next_before_seq,'order_context',ord,'after_sale_context',as_ctx);
END $$;

CREATE OR REPLACE FUNCTION ido_management_ops.store_inbox_send(target_conversation uuid, body_text text, idem_key uuid, fp text)
RETURNS TABLE(item jsonb, replayed boolean) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
DECLARE
 shop uuid;
 owner_uid uuid;
 prev_fp text;
 prev_res jsonb;
 buyer_status text;
 recent_cnt integer;
 next_seq bigint;
 msg record;
 payload jsonb;
BEGIN
 SELECT s.id, s.owner_id INTO shop, owner_uid
 FROM ido_management_ops.actor('store.inbox.write') a
 JOIN public.stores s ON s.id=a.store_id AND s.status='active';
 IF shop IS NULL THEN RAISE EXCEPTION 'STORE_INBOX_NOT_FOUND'; END IF;
 IF to_regclass('message_center.conversations') IS NULL THEN RAISE EXCEPTION 'STORE_INBOX_SCHEMA_MISSING'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('store-inbox:'||owner_uid::text||':'||idem_key::text, 0));
 SELECT r.fingerprint, r.result INTO prev_fp, prev_res FROM message_center.receipts r WHERE r.user_id=owner_uid AND r.key=idem_key;
 IF FOUND THEN
  IF prev_fp IS DISTINCT FROM fp THEN RAISE EXCEPTION 'STORE_INBOX_IDEMPOTENCY_CONFLICT'; END IF;
  RETURN QUERY SELECT prev_res, true; RETURN;
 END IF;
 SELECT buyer.account_status INTO buyer_status
 FROM message_center.conversations c
 JOIN public.profiles buyer ON buyer.id=CASE WHEN c.a=owner_uid THEN c.b ELSE c.a END
 LEFT JOIN public.products prod ON c.context_type='product' AND prod.id=c.context_id AND prod.store_id=shop
 LEFT JOIN public.order_fulfillments f_direct ON c.context_type='order' AND f_direct.order_id=c.context_id AND f_direct.store_id=shop
 WHERE c.id=target_conversation AND owner_uid IN (c.a, c.b)
   AND ((c.context_type='product' AND prod.id IS NOT NULL) OR (c.context_type='order' AND f_direct.id IS NOT NULL))
 FOR UPDATE OF c;
 IF NOT FOUND THEN RAISE EXCEPTION 'STORE_INBOX_NOT_FOUND'; END IF;
 IF buyer_status IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'STORE_INBOX_PEER_UNAVAILABLE'; END IF;
 SELECT count(*)::int INTO recent_cnt FROM message_center.messages WHERE sender_id=owner_uid AND created_at>clock_timestamp()-interval '1 minute';
 IF recent_cnt>=60 THEN RAISE EXCEPTION 'STORE_INBOX_RATE_LIMITED'; END IF;
 UPDATE message_center.conversations SET next_sequence=next_sequence+1, updated_at=clock_timestamp() WHERE id=target_conversation RETURNING next_sequence INTO next_seq;
 INSERT INTO message_center.messages(conversation_id, sequence, sender_id, body) VALUES(target_conversation, next_seq, owner_uid, body_text) RETURNING * INTO msg;
 INSERT INTO message_center.participants(conversation_id, user_id, read_sequence) VALUES(target_conversation, owner_uid, next_seq)
 ON CONFLICT (conversation_id, user_id) DO UPDATE SET read_sequence=greatest(message_center.participants.read_sequence, excluded.read_sequence);
 payload := jsonb_build_object('id',msg.id,'conversation_id',msg.conversation_id,'sequence',msg.sequence,'sender_role','merchant','mine',true,'body',msg.body,'created_at',msg.created_at);
 INSERT INTO message_center.receipts(user_id, key, conversation_id, operation, fingerprint, result)
 VALUES(owner_uid, idem_key, target_conversation, 'store-send', fp, payload);
 RETURN QUERY SELECT payload, false;
END $$;

CREATE OR REPLACE FUNCTION ido_management_ops.store_inbox_read(target_conversation uuid, through_seq bigint DEFAULT NULL)
RETURNS TABLE(id uuid, read_sequence bigint) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
DECLARE
 shop uuid;
 owner_uid uuid;
 max_seq bigint;
 applied_seq bigint;
BEGIN
 SELECT s.id, s.owner_id INTO shop, owner_uid
 FROM ido_management_ops.actor('store.inbox.write') a
 JOIN public.stores s ON s.id=a.store_id AND s.status='active';
 IF shop IS NULL THEN RAISE EXCEPTION 'STORE_INBOX_NOT_FOUND'; END IF;
 IF to_regclass('message_center.conversations') IS NULL THEN RAISE EXCEPTION 'STORE_INBOX_SCHEMA_MISSING'; END IF;
 SELECT c.next_sequence INTO max_seq
 FROM message_center.conversations c
 LEFT JOIN public.products prod ON c.context_type='product' AND prod.id=c.context_id AND prod.store_id=shop
 LEFT JOIN public.order_fulfillments f_direct ON c.context_type='order' AND f_direct.order_id=c.context_id AND f_direct.store_id=shop
 WHERE c.id=target_conversation AND owner_uid IN (c.a, c.b)
   AND ((c.context_type='product' AND prod.id IS NOT NULL) OR (c.context_type='order' AND f_direct.id IS NOT NULL));
 IF NOT FOUND THEN RAISE EXCEPTION 'STORE_INBOX_NOT_FOUND'; END IF;
 applied_seq := CASE WHEN through_seq IS NULL THEN max_seq ELSE least(through_seq, max_seq) END;
 INSERT INTO message_center.participants(conversation_id, user_id, read_sequence) VALUES(target_conversation, owner_uid, applied_seq)
 ON CONFLICT (conversation_id, user_id) DO UPDATE SET read_sequence=greatest(message_center.participants.read_sequence, excluded.read_sequence)
 RETURNING message_center.participants.read_sequence INTO applied_seq;
 RETURN QUERY SELECT target_conversation, applied_seq;
END $$;

CREATE OR REPLACE FUNCTION ido_management_ops.store_inbox_open_order(target_order uuid, idem_key uuid, fp text)
RETURNS TABLE(id uuid, replayed boolean) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
DECLARE
 shop uuid;
 owner_uid uuid;
 prev_fp text;
 prev_res jsonb;
 buyer_uid uuid;
 buyer_status text;
 a_uid uuid;
 b_uid uuid;
 conv_id uuid;
BEGIN
 SELECT s.id, s.owner_id INTO shop, owner_uid
 FROM ido_management_ops.actor('store.inbox.write') a
 JOIN public.stores s ON s.id=a.store_id AND s.status='active';
 IF shop IS NULL THEN RAISE EXCEPTION 'STORE_INBOX_ORDER_NOT_FOUND'; END IF;
 IF to_regclass('message_center.conversations') IS NULL THEN RAISE EXCEPTION 'STORE_INBOX_SCHEMA_MISSING'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('store-inbox-open:'||owner_uid::text||':'||idem_key::text, 0));
 SELECT r.fingerprint, r.result INTO prev_fp, prev_res FROM message_center.receipts r WHERE r.user_id=owner_uid AND r.key=idem_key;
 IF FOUND THEN
  IF prev_fp IS DISTINCT FROM fp THEN RAISE EXCEPTION 'STORE_INBOX_IDEMPOTENCY_CONFLICT'; END IF;
  RETURN QUERY SELECT (prev_res->>'id')::uuid, true; RETURN;
 END IF;
 SELECT o.user_id, p.account_status INTO buyer_uid, buyer_status
 FROM public.orders o
 JOIN public.order_fulfillments f ON f.order_id=o.id AND f.store_id=shop
 JOIN public.profiles p ON p.id=o.user_id
 WHERE o.id=target_order LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'STORE_INBOX_ORDER_NOT_FOUND'; END IF;
 IF buyer_status IS DISTINCT FROM 'active' OR buyer_uid=owner_uid THEN RAISE EXCEPTION 'STORE_INBOX_PEER_UNAVAILABLE'; END IF;
 IF owner_uid::text < buyer_uid::text THEN a_uid:=owner_uid; b_uid:=buyer_uid; ELSE a_uid:=buyer_uid; b_uid:=owner_uid; END IF;
 INSERT INTO message_center.conversations(a, b, context_type, context_id, a_role, b_role)
 VALUES(a_uid, b_uid, 'order', target_order, CASE WHEN a_uid=owner_uid THEN 'merchant' ELSE 'customer' END, CASE WHEN b_uid=owner_uid THEN 'merchant' ELSE 'customer' END)
 ON CONFLICT (a, b, context_type, context_id) DO UPDATE SET updated_at=greatest(message_center.conversations.updated_at, clock_timestamp())
 RETURNING message_center.conversations.id INTO conv_id;
 INSERT INTO message_center.participants(conversation_id, user_id) VALUES(conv_id, a_uid), (conv_id, b_uid) ON CONFLICT DO NOTHING;
 INSERT INTO message_center.receipts(user_id, key, conversation_id, operation, fingerprint, result)
 VALUES(owner_uid, idem_key, conv_id, 'store-open-order', fp, jsonb_build_object('id', conv_id));
 RETURN QUERY SELECT conv_id, false;
END $$;

CREATE OR REPLACE FUNCTION ido_management_ops.store_reviews_list(filter_name text DEFAULT 'all', max_rows integer DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
DECLARE
 shop uuid;
 lim integer := greatest(1, least(coalesce(max_rows, 30), 50));
 summary_json jsonb;
 items_json jsonb;
BEGIN
 SELECT a.store_id INTO shop FROM ido_management_ops.actor('store.reviews.read') a;
 IF shop IS NULL OR to_regclass('public.order_item_reviews') IS NULL THEN
  RETURN jsonb_build_object('items','[]'::jsonb,'summary',jsonb_build_object('total',0,'avg_rating',0,'unreplied_count',0,'positive_rate',100));
 END IF;
 SELECT jsonb_build_object(
  'total', count(*)::int,
  'avg_rating', coalesce(round(avg(pr.rating)::numeric, 1), 0),
  'unreplied_count', count(*) FILTER (WHERE r.merchant_reply IS NULL OR btrim(r.merchant_reply)='')::int,
  'positive_rate', CASE WHEN count(*)>0 THEN round((count(*) FILTER (WHERE pr.rating>=4))::numeric * 100 / count(*))::int ELSE 100 END
 ) INTO summary_json
 FROM public.order_item_reviews r
 JOIN public.product_reviews pr ON pr.id=r.review_id
 JOIN public.order_items oi ON oi.id=r.order_item_id
 WHERE oi.store_id=shop AND r.moderation_status='active' AND pr.status='active';
 SELECT coalesce(jsonb_agg(row_obj), '[]'::jsonb) INTO items_json FROM (
  SELECT jsonb_build_object(
   'id', r.review_id, 'order_id', r.order_id, 'order_no', o.order_no, 'order_item_id', r.order_item_id,
   'product_id', pr.product_id, 'product_name', oi.product_name, 'product_image', oi.product_image,
   'variant_name', pv.name, 'reviewer_name', pr.reviewer_name, 'rating', pr.rating, 'body', coalesce(pr.body,''),
   'status', 'active',
   'moderation_note', r.moderation_note, 'merchant_reply', r.merchant_reply, 'merchant_replied_at', r.merchant_replied_at,
   'published_at', pr.published_at
  ) AS row_obj
  FROM public.order_item_reviews r
  JOIN public.product_reviews pr ON pr.id=r.review_id
  JOIN public.order_items oi ON oi.id=r.order_item_id
  JOIN public.orders o ON o.id=r.order_id
  LEFT JOIN public.product_variants pv ON pv.id=oi.variant_id
  WHERE oi.store_id=shop AND r.moderation_status='active' AND pr.status='active'
    AND (coalesce(filter_name,'all')='all' OR (filter_name='unreplied' AND (r.merchant_reply IS NULL OR btrim(r.merchant_reply)='')) OR (filter_name='low' AND pr.rating<=3))
  ORDER BY pr.published_at DESC, r.review_id DESC
  LIMIT lim
 ) q;
 RETURN jsonb_build_object('items', items_json, 'summary', coalesce(summary_json, jsonb_build_object('total',0,'avg_rating',0,'unreplied_count',0,'positive_rate',100)));
END $$;

CREATE OR REPLACE FUNCTION ido_management_ops.store_reviews_reply(target_review uuid, reply_text text)
RETURNS TABLE(item jsonb, replayed boolean) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET row_security=off AS $$
DECLARE
 actor uuid;
 shop uuid;
 current_row record;
 replied_ts timestamptz;
BEGIN
 SELECT a.actor_id, a.store_id INTO actor, shop FROM ido_management_ops.actor('store.reviews.reply') a;
 IF shop IS NULL OR to_regclass('public.order_item_reviews') IS NULL THEN RAISE EXCEPTION 'ORDER_REVIEW_NOT_FOUND'; END IF;
 SELECT r.review_id, r.order_id, o.order_no, r.order_item_id, pr.product_id, oi.product_name, oi.product_image,
        pv.name AS variant_name, pr.reviewer_name, pr.rating, pr.body, pr.status, r.moderation_status, r.moderation_note,
        r.merchant_reply, r.merchant_replied_at, pr.published_at
 INTO current_row
 FROM public.order_item_reviews r
 JOIN public.product_reviews pr ON pr.id=r.review_id
 JOIN public.order_items oi ON oi.id=r.order_item_id
 JOIN public.orders o ON o.id=r.order_id
 LEFT JOIN public.product_variants pv ON pv.id=oi.variant_id
 WHERE r.review_id=target_review AND oi.store_id=shop
 FOR UPDATE OF r;
 IF NOT FOUND THEN RAISE EXCEPTION 'ORDER_REVIEW_NOT_FOUND'; END IF;
 IF current_row.moderation_status<>'active' OR current_row.status<>'active' THEN
  RAISE EXCEPTION 'ORDER_REVIEW_NOT_PUBLISHED';
 END IF;
 IF current_row.merchant_reply IS NOT NULL AND btrim(current_row.merchant_reply)=reply_text THEN
  RETURN QUERY SELECT jsonb_build_object(
   'id', current_row.review_id, 'order_id', current_row.order_id, 'order_no', current_row.order_no,
   'order_item_id', current_row.order_item_id, 'product_id', current_row.product_id, 'product_name', current_row.product_name,
   'product_image', current_row.product_image, 'variant_name', current_row.variant_name, 'reviewer_name', current_row.reviewer_name,
   'rating', current_row.rating, 'body', coalesce(current_row.body,''), 'status', current_row.status,
   'moderation_note', current_row.moderation_note, 'merchant_reply', current_row.merchant_reply,
   'merchant_replied_at', current_row.merchant_replied_at, 'published_at', current_row.published_at
  ), true;
  RETURN;
 END IF;
 IF current_row.merchant_reply IS NOT NULL AND btrim(current_row.merchant_reply)<>'' THEN
  RAISE EXCEPTION 'ORDER_REVIEW_ALREADY_REPLIED';
 END IF;
 UPDATE public.order_item_reviews SET merchant_reply=reply_text, merchant_replied_at=now(), merchant_replied_by=actor
 WHERE review_id=target_review RETURNING merchant_replied_at INTO replied_ts;
 RETURN QUERY SELECT jsonb_build_object(
  'id', current_row.review_id, 'order_id', current_row.order_id, 'order_no', current_row.order_no,
  'order_item_id', current_row.order_item_id, 'product_id', current_row.product_id, 'product_name', current_row.product_name,
  'product_image', current_row.product_image, 'variant_name', current_row.variant_name, 'reviewer_name', current_row.reviewer_name,
  'rating', current_row.rating, 'body', coalesce(current_row.body,''), 'status', current_row.status,
  'moderation_note', current_row.moderation_note, 'merchant_reply', reply_text,
  'merchant_replied_at', replied_ts, 'published_at', current_row.published_at
 ), false;
END $$;

REVOKE ALL ON FUNCTION
 ido_management_ops.store_inbox_list(text,text,integer),
 ido_management_ops.store_inbox_thread(uuid,bigint),
 ido_management_ops.store_inbox_send(uuid,text,uuid,text),
 ido_management_ops.store_inbox_read(uuid,bigint),
 ido_management_ops.store_inbox_open_order(uuid,uuid,text),
 ido_management_ops.store_reviews_list(text,integer),
 ido_management_ops.store_reviews_reply(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
 ido_management_ops.store_inbox_list(text,text,integer),
 ido_management_ops.store_inbox_thread(uuid,bigint),
 ido_management_ops.store_inbox_send(uuid,text,uuid,text),
 ido_management_ops.store_inbox_read(uuid,bigint),
 ido_management_ops.store_inbox_open_order(uuid,uuid,text),
 ido_management_ops.store_reviews_list(text,integer),
 ido_management_ops.store_reviews_reply(uuid,text) TO :"operations_role";

-- trust-governance.sql
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.trust_db',:'expected_db',true),set_config('ido.trust_web',:'web_role',true),set_config('ido.trust_ops',:'operations_role',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.trust_db')
  OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_setting('ido.trust_web') AND rolcanlogin AND NOT (rolsuper OR rolbypassrls))
  OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_setting('ido.trust_ops') AND rolcanlogin AND NOT (rolsuper OR rolbypassrls))
 THEN RAISE EXCEPTION 'Unexpected trust governance role binding'; END IF;
END $guard$;

CREATE TABLE IF NOT EXISTS public.trust_ai_quota_settings (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 unverified_monthly_limit integer NOT NULL DEFAULT 10 CHECK (unverified_monthly_limit BETWEEN 0 AND 10000),
 verified_monthly_limit integer NOT NULL DEFAULT 30 CHECK (verified_monthly_limit BETWEEN 0 AND 10000),
 version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
 updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK (verified_monthly_limit >= unverified_monthly_limit)
);
INSERT INTO public.trust_ai_quota_settings(singleton, unverified_monthly_limit, verified_monthly_limit)
VALUES (true, 10, 30) ON CONFLICT (singleton) DO NOTHING;
ALTER TABLE public.trust_ai_quota_settings ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.trust_private_files (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 store_id uuid REFERENCES public.stores(id) ON DELETE SET NULL,
 purpose text NOT NULL CHECK (purpose IN ('id_front', 'id_back', 'business_license')),
 file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 160),
 content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
 byte_length integer NOT NULL CHECK (byte_length BETWEEN 16 AND 8388608),
 sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
 bytes bytea NOT NULL CHECK (octet_length(bytes) = byte_length),
 source_event_key text NOT NULL UNIQUE,
 consent_accepted_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.trust_private_files ADD COLUMN IF NOT EXISTS consent_accepted_at timestamptz;
CREATE INDEX IF NOT EXISTS trust_private_files_owner_idx ON public.trust_private_files(owner_id, created_at DESC);
ALTER TABLE public.trust_private_files ENABLE ROW LEVEL SECURITY;
DO $pol$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='public.trust_private_files'::regclass AND polname='trust_private_files_owner') THEN
  CREATE POLICY trust_private_files_owner ON public.trust_private_files
   USING (owner_id = nullif(current_setting('app.account_id', true), '')::uuid)
   WITH CHECK (owner_id = nullif(current_setting('app.account_id', true), '')::uuid);
 END IF;
END $pol$;

CREATE TABLE IF NOT EXISTS public.user_identity_verifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
 masked_real_name text NOT NULL,
 masked_id_number text NOT NULL,
 id_number_hash text NOT NULL CHECK (id_number_hash ~ '^[0-9a-f]{64}$'),
 id_hash_key_version text NOT NULL DEFAULT 'v1',
 compat_id_hashes text[] NOT NULL DEFAULT '{}'::text[],
 front_file_id uuid REFERENCES public.trust_private_files(id) ON DELETE SET NULL,
 back_file_id uuid REFERENCES public.trust_private_files(id) ON DELETE SET NULL,
 provider text NOT NULL DEFAULT 'manual_review',
 provider_ref text,
 consent_accepted_at timestamptz NOT NULL DEFAULT now(),
 submitted_at timestamptz NOT NULL DEFAULT now(),
 reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
 reviewed_at timestamptz,
 reject_reason text,
 version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.user_identity_verifications ADD COLUMN IF NOT EXISTS id_hash_key_version text NOT NULL DEFAULT 'v1';
ALTER TABLE public.user_identity_verifications ADD COLUMN IF NOT EXISTS compat_id_hashes text[] NOT NULL DEFAULT '{}'::text[];
CREATE INDEX IF NOT EXISTS idx_user_identity_compat_hashes
 ON public.user_identity_verifications USING gin(compat_id_hashes);
CREATE UNIQUE INDEX IF NOT EXISTS ux_user_identity_approved_hash
 ON public.user_identity_verifications(id_number_hash) WHERE status = 'approved';
CREATE UNIQUE INDEX IF NOT EXISTS ux_user_identity_active_user
 ON public.user_identity_verifications(user_id) WHERE status IN ('pending', 'approved');
CREATE INDEX IF NOT EXISTS idx_user_identity_status_submitted
 ON public.user_identity_verifications(status, submitted_at DESC, id DESC);
ALTER TABLE public.user_identity_verifications ENABLE ROW LEVEL SECURITY;
DO $pol$
BEGIN
 DROP POLICY IF EXISTS user_identity_verifications_owner ON public.user_identity_verifications;
 CREATE POLICY user_identity_verifications_owner ON public.user_identity_verifications FOR SELECT
  USING (user_id = nullif(current_setting('app.account_id', true), '')::uuid);
END $pol$;

CREATE TABLE IF NOT EXISTS public.creator_certifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
 display_title text NOT NULL CHECK (char_length(display_title) BETWEEN 2 AND 40),
 bio text NOT NULL CHECK (char_length(bio) BETWEEN 8 AND 400),
 specialties text[] NOT NULL DEFAULT '{}'::text[],
 portfolio_note text NOT NULL DEFAULT '',
 submitted_at timestamptz NOT NULL DEFAULT now(),
 reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
 reviewed_at timestamptz,
 reject_reason text,
 version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_creator_certifications_active_user
 ON public.creator_certifications(user_id) WHERE status IN ('pending', 'approved');
CREATE INDEX IF NOT EXISTS idx_creator_certifications_status_submitted
 ON public.creator_certifications(status, submitted_at DESC, id DESC);
ALTER TABLE public.creator_certifications ENABLE ROW LEVEL SECURITY;
DO $pol$
BEGIN
 DROP POLICY IF EXISTS creator_certifications_owner ON public.creator_certifications;
 CREATE POLICY creator_certifications_owner ON public.creator_certifications FOR SELECT
  USING (user_id = nullif(current_setting('app.account_id', true), '')::uuid);
END $pol$;

CREATE TABLE IF NOT EXISTS public.user_risk_controls (
 user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE RESTRICT,
 restrict_review_direct boolean NOT NULL DEFAULT false,
 restrict_fast_refund boolean NOT NULL DEFAULT false,
 restrict_checkout boolean NOT NULL DEFAULT false,
 risk_note text NOT NULL DEFAULT '',
 version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
 updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.user_risk_controls ENABLE ROW LEVEL SECURITY;
DO $pol$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='public.user_risk_controls'::regclass AND polname='user_risk_controls_owner_read') THEN
  CREATE POLICY user_risk_controls_owner_read ON public.user_risk_controls FOR SELECT
   USING (user_id = nullif(current_setting('app.account_id', true), '')::uuid);
 END IF;
END $pol$;

CREATE TABLE IF NOT EXISTS public.store_qualification_renewals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
 submitted_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 entity_type text NOT NULL CHECK (entity_type IN ('company', 'sole_proprietor')),
 entity_name text NOT NULL CHECK (char_length(entity_name) BETWEEN 2 AND 120),
 credit_code text NOT NULL CHECK (char_length(credit_code) = 18),
 legal_rep_name text NOT NULL CHECK (char_length(legal_rep_name) BETWEEN 2 AND 40),
 license_file_id uuid REFERENCES public.trust_private_files(id) ON DELETE SET NULL,
 requested_expires_at timestamptz NOT NULL,
 note text NOT NULL DEFAULT '',
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
 reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
 reviewed_at timestamptz,
 review_reason text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_store_qualification_renewals_pending
 ON public.store_qualification_renewals(store_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_store_qualification_renewals_store
 ON public.store_qualification_renewals(store_id, created_at DESC);
ALTER TABLE public.store_qualification_renewals ENABLE ROW LEVEL SECURITY;
DO $pol$
BEGIN
 DROP POLICY IF EXISTS store_qualification_renewals_submitter ON public.store_qualification_renewals;
 CREATE POLICY store_qualification_renewals_submitter ON public.store_qualification_renewals FOR SELECT
  USING (submitted_by = nullif(current_setting('app.account_id', true), '')::uuid);
END $pol$;
CREATE OR REPLACE VIEW ido_management_ops.store_qualification_renewals WITH(security_barrier=true) AS
 SELECT r.id, r.store_id, r.status, r.created_at
 FROM public.store_qualification_renewals r
 WHERE EXISTS(SELECT FROM ido_management_ops.platform_actor('platform.merchant.read'));
REVOKE ALL ON ido_management_ops.store_qualification_renewals FROM PUBLIC;
GRANT SELECT ON ido_management_ops.store_qualification_renewals TO :"operations_role";

CREATE SCHEMA IF NOT EXISTS ido_trust;
COMMENT ON SCHEMA ido_trust IS 'IDO trust, real-name, creator certification, and risk governance v1';
REVOKE ALL ON SCHEMA ido_trust FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_trust TO :"web_role", :"operations_role";

CREATE OR REPLACE FUNCTION ido_trust.consumer_ai_quota_status()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid := nullif(current_setting('app.account_id', true), '')::uuid;
 cfg public.trust_ai_quota_settings%ROWTYPE;
 id_row public.user_identity_verifications%ROWTYPE;
 month_start timestamptz;
 month_label text;
 used_count integer := 0;
 is_l2 boolean := false;
 effective_limit integer := 10;
BEGIN
 IF actor IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO cfg FROM public.trust_ai_quota_settings WHERE singleton = true;
 IF NOT FOUND THEN
  cfg.unverified_monthly_limit := 10;
  cfg.verified_monthly_limit := 30;
 END IF;
 SELECT * INTO id_row FROM public.user_identity_verifications
 WHERE user_id = actor AND status = 'approved' ORDER BY reviewed_at DESC NULLS LAST, updated_at DESC LIMIT 1;
 is_l2 := FOUND;
 effective_limit := CASE WHEN is_l2 THEN cfg.verified_monthly_limit ELSE cfg.unverified_monthly_limit END;
 month_start := date_trunc('month', clock_timestamp() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai';
 month_label := to_char(clock_timestamp() AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM');
 IF to_regclass('ai_experience_runtime.reservations') IS NOT NULL THEN
  IF is_l2 THEN
   SELECT count(DISTINCT r.generation_id)::integer INTO used_count
   FROM ai_experience_runtime.reservations r
   WHERE r.source = 'daily'
     AND r.state <> 'released'
     AND r.admitted_at >= month_start
     AND NOT EXISTS (
       SELECT 1 FROM public.ai_generation_jobs j
       WHERE j.id = r.generation_id AND j.status IN ('cancelled', 'failed')
     )
     AND (
       r.user_id = actor
       OR r.user_id IN (SELECT v.user_id FROM public.user_identity_verifications v WHERE v.id_number_hash = id_row.id_number_hash AND v.status = 'approved')
     );
  ELSE
   SELECT count(DISTINCT r.generation_id)::integer INTO used_count
   FROM ai_experience_runtime.reservations r
   WHERE r.user_id = actor
     AND r.source = 'daily'
     AND r.state <> 'released'
     AND r.admitted_at >= month_start
     AND NOT EXISTS (
       SELECT 1 FROM public.ai_generation_jobs j
       WHERE j.id = r.generation_id AND j.status IN ('cancelled', 'failed')
     );
  END IF;
 ELSE
  IF is_l2 THEN
   SELECT count(*)::integer INTO used_count
   FROM public.ai_generation_jobs j
   JOIN public.ai_credit_accounts a ON a.user_id = j.user_id AND coalesce(a.plan_key, '') <> 'paid'
   WHERE j.created_at >= month_start
     AND j.status NOT IN ('cancelled', 'failed')
     AND (
       j.user_id = actor
       OR j.user_id IN (SELECT v.user_id FROM public.user_identity_verifications v WHERE v.id_number_hash = id_row.id_number_hash AND v.status = 'approved')
     );
  ELSE
   SELECT count(*)::integer INTO used_count
   FROM public.ai_generation_jobs j
   JOIN public.ai_credit_accounts a ON a.user_id = j.user_id AND coalesce(a.plan_key, '') <> 'paid'
   WHERE j.user_id = actor AND j.created_at >= month_start AND j.status NOT IN ('cancelled', 'failed');
  END IF;
 END IF;
 RETURN jsonb_build_object(
  'level', CASE WHEN is_l2 THEN 'L2' ELSE 'L1' END,
  'monthly_limit', effective_limit,
  'monthly_used', used_count,
  'monthly_remaining', greatest(0, effective_limit - used_count),
  'unverified_monthly_limit', cfg.unverified_monthly_limit,
  'verified_monthly_limit', cfg.verified_monthly_limit,
  'month', month_label,
  'can_upgrade_by_real_name', (NOT is_l2 AND cfg.verified_monthly_limit > cfg.unverified_monthly_limit)
 );
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.consumer_snapshot()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid := nullif(current_setting('app.account_id', true), '')::uuid;
 id_row public.user_identity_verifications%ROWTYPE;
 cr_row public.creator_certifications%ROWTYPE;
 quota_json jsonb;
 pending_orders integer := 0;
 cancels_24h integer := 0;
 last_cancel timestamptz;
 is_l2 boolean := false;
 cooldown_until timestamptz;
BEGIN
 IF actor IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO id_row FROM public.user_identity_verifications
 WHERE user_id = actor ORDER BY CASE status WHEN 'approved' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, submitted_at DESC LIMIT 1;
 is_l2 := FOUND AND id_row.status = 'approved';
 SELECT * INTO cr_row FROM public.creator_certifications
 WHERE user_id = actor ORDER BY CASE status WHEN 'approved' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, submitted_at DESC LIMIT 1;
 quota_json := ido_trust.consumer_ai_quota_status();
 SELECT count(*)::integer INTO pending_orders FROM public.orders o WHERE o.user_id = actor AND o.status = 'pending_payment';
 SELECT count(*)::integer, max(coalesce(o.cancelled_at, o.updated_at)) INTO cancels_24h, last_cancel
 FROM public.orders o
 WHERE o.user_id = actor AND o.status = 'cancelled' AND coalesce(o.cancelled_at, o.updated_at) >= now() - interval '24 hours';
 IF NOT is_l2 AND cancels_24h >= 8 AND last_cancel IS NOT NULL AND last_cancel + interval '30 minutes' > now() THEN
  cooldown_until := last_cancel + interval '30 minutes';
 END IF;
 RETURN jsonb_build_object(
  'identity', CASE WHEN id_row.id IS NULL THEN
    jsonb_build_object('level','L1','status','unverified','masked_real_name',null,'masked_id_number',null,'front_file_id',null,'back_file_id',null,'provider','manual_review','submitted_at',null,'reviewed_at',null,'reject_reason',null,'version',0)
  ELSE
    jsonb_build_object('id',id_row.id,'level',CASE WHEN id_row.status='approved' THEN 'L2' ELSE 'L1' END,'status',id_row.status,'masked_real_name',id_row.masked_real_name,'masked_id_number',id_row.masked_id_number,'front_file_id',id_row.front_file_id,'back_file_id',id_row.back_file_id,'provider',id_row.provider,'submitted_at',id_row.submitted_at,'reviewed_at',id_row.reviewed_at,'reject_reason',id_row.reject_reason,'version',id_row.version)
  END,
  'creator', CASE WHEN cr_row.id IS NULL THEN
    jsonb_build_object('status','none','display_title',null,'bio',null,'specialties','[]'::jsonb,'portfolio_note',null,'submitted_at',null,'reviewed_at',null,'reject_reason',null,'requires_real_name',NOT is_l2)
  ELSE
    jsonb_build_object('id',cr_row.id,'status',cr_row.status,'display_title',cr_row.display_title,'bio',cr_row.bio,'specialties',to_jsonb(cr_row.specialties),'portfolio_note',cr_row.portfolio_note,'submitted_at',cr_row.submitted_at,'reviewed_at',cr_row.reviewed_at,'reject_reason',cr_row.reject_reason,'requires_real_name',NOT is_l2)
  END,
  'ai_quota', quota_json,
  'risk_status', jsonb_build_object(
    'pending_payment_orders', pending_orders,
    'max_pending_payment_orders', 5,
    'cancels_24h', cancels_24h,
    'cancel_cooldown_threshold', 8,
    'cancel_cooldown_active', cooldown_until IS NOT NULL,
    'cooldown_until', cooldown_until,
    'l2_exempts_cooldown', true
  )
 );
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.consumer_upload_file(
 target_purpose text, fname text, ctype text, blen integer, digest text, raw_bytes bytea, event_key text
) RETURNS TABLE(id uuid, purpose text, file_name text, content_type text, byte_length integer, sha256 text, created_at timestamptz, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid := nullif(current_setting('app.account_id', true), '')::uuid;
 prior public.trust_private_files%ROWTYPE;
 created public.trust_private_files%ROWTYPE;
BEGIN
 IF actor IS NULL OR target_purpose NOT IN ('id_front','id_back') OR blen NOT BETWEEN 16 AND 8388608 OR octet_length(raw_bytes)<>blen
  OR digest IS DISTINCT FROM encode(sha256(raw_bytes), 'hex') THEN
  RAISE invalid_parameter_value;
 END IF;
 PERFORM 1 FROM public.profiles p WHERE p.id = actor AND p.account_domain = 'consumer' AND p.account_status = 'active';
 IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_INACTIVE' USING ERRCODE='P4212'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('trust-file:'||actor::text||':'||event_key, 0));
 SELECT * INTO prior FROM public.trust_private_files f WHERE f.source_event_key = event_key;
 IF FOUND THEN
  IF prior.owner_id <> actor OR prior.sha256 <> digest OR prior.purpose <> target_purpose THEN
   RAISE EXCEPTION 'TRUST_FILE_IDEMPOTENCY_CONFLICT' USING ERRCODE='P4241';
  END IF;
  RETURN QUERY SELECT prior.id, prior.purpose, prior.file_name, prior.content_type, prior.byte_length, prior.sha256, prior.created_at, true;
  RETURN;
 END IF;
 INSERT INTO public.trust_private_files(owner_id, purpose, file_name, content_type, byte_length, sha256, bytes, source_event_key, consent_accepted_at)
 VALUES (actor, target_purpose, fname, ctype, blen, digest, raw_bytes, event_key, now())
 RETURNING * INTO created;
 RETURN QUERY SELECT created.id, created.purpose, created.file_name, created.content_type, created.byte_length, created.sha256, created.created_at, false;
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.consumer_read_file(target_file uuid)
RETURNS TABLE(id uuid, purpose text, file_name text, content_type text, byte_length integer, sha256 text, bytes bytea)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
 SELECT f.id, f.purpose, f.file_name, f.content_type, f.byte_length, f.sha256, f.bytes
 FROM public.trust_private_files f
 WHERE f.id = target_file AND f.owner_id = nullif(current_setting('app.account_id', true), '')::uuid
   AND f.purpose IN ('id_front', 'id_back');
$fn$;

CREATE OR REPLACE FUNCTION ido_trust.consumer_submit_real_name(
 masked_name text, masked_id text, id_hash text, front_file uuid, back_file uuid, provider_name text, initial_status text, provider_ref_in text, reject_note text, key_version_in text, compat_hashes_in text[]
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid := nullif(current_setting('app.account_id', true), '')::uuid;
 active_row public.user_identity_verifications%ROWTYPE;
 effective_ver text := coalesce(nullif(btrim(key_version_in), ''), 'v1');
 all_hashes text[];
 h text;
BEGIN
 IF actor IS NULL OR id_hash !~ '^[0-9a-f]{64}$' THEN
  RAISE invalid_parameter_value;
 END IF;
 -- Least-privilege boundary: web_role may only submit pending manual-review requests, never self-approve L2.
 IF initial_status IS DISTINCT FROM 'pending' OR coalesce(nullif(btrim(provider_name),''), 'manual_review') <> 'manual_review' THEN
  RAISE insufficient_privilege;
 END IF;
 PERFORM 1 FROM public.profiles p WHERE p.id = actor AND p.account_domain = 'consumer' AND p.account_status = 'active';
 IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_INACTIVE' USING ERRCODE='P4212'; END IF;
 IF front_file IS NULL OR back_file IS NULL THEN
  RAISE EXCEPTION 'REAL_NAME_EVIDENCE_REQUIRED' USING ERRCODE='P4250';
 END IF;
 SELECT coalesce(array_agg(DISTINCT x ORDER BY x), ARRAY[id_hash]::text[]) INTO all_hashes
 FROM unnest(array_append(coalesce(compat_hashes_in, '{}'::text[]), id_hash)) AS x
 WHERE x ~ '^[0-9a-f]{64}$';
 PERFORM pg_advisory_xact_lock(hashtextextended('trust-real-name:'||actor::text, 0));
 FOREACH h IN ARRAY all_hashes LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('trust-id-hash:'||h, 0));
 END LOOP;
 IF EXISTS (
  SELECT 1 FROM public.user_identity_verifications v
  WHERE v.status = 'approved' AND v.user_id <> actor
    AND (v.id_number_hash = ANY(all_hashes) OR v.compat_id_hashes && all_hashes)
 ) THEN
  RAISE EXCEPTION 'TRUST_ID_ALREADY_BOUND' USING ERRCODE='P4242';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM public.trust_private_files f WHERE f.id = front_file AND f.owner_id = actor AND f.purpose = 'id_front') THEN
  RAISE EXCEPTION 'TRUST_FILE_NOT_FOUND' USING ERRCODE='P4243';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM public.trust_private_files f WHERE f.id = back_file AND f.owner_id = actor AND f.purpose = 'id_back') THEN
  RAISE EXCEPTION 'TRUST_FILE_NOT_FOUND' USING ERRCODE='P4243';
 END IF;
 SELECT * INTO active_row FROM public.user_identity_verifications v WHERE v.user_id = actor AND v.status IN ('pending','approved') LIMIT 1 FOR UPDATE;
 IF FOUND THEN
  IF active_row.status = 'approved' THEN RAISE EXCEPTION 'REAL_NAME_ALREADY_APPROVED' USING ERRCODE='P4244'; END IF;
  RAISE EXCEPTION 'REAL_NAME_ALREADY_PENDING' USING ERRCODE='P4245';
 END IF;
 INSERT INTO public.user_identity_verifications(user_id, status, masked_real_name, masked_id_number, id_number_hash, id_hash_key_version, compat_id_hashes, front_file_id, back_file_id, provider, provider_ref, reviewed_at, reject_reason)
 VALUES (actor, 'pending', masked_name, masked_id, id_hash, effective_ver, all_hashes, front_file, back_file, 'manual_review', NULL, NULL, NULL);
 RETURN ido_trust.consumer_snapshot();
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.consumer_submit_real_name(
 masked_name text, masked_id text, id_hash text, front_file uuid, back_file uuid, provider_name text, initial_status text, provider_ref_in text, reject_note text
) RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
 SELECT ido_trust.consumer_submit_real_name(masked_name, masked_id, id_hash, front_file, back_file, provider_name, initial_status, provider_ref_in, reject_note, 'v1', ARRAY[id_hash]::text[]);
$fn$;

CREATE OR REPLACE FUNCTION ido_trust.consumer_supplement_real_name_evidence(
 front_file uuid, back_file uuid
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid := nullif(current_setting('app.account_id', true), '')::uuid;
 pending_row public.user_identity_verifications%ROWTYPE;
BEGIN
 IF actor IS NULL THEN RAISE invalid_parameter_value; END IF;
 PERFORM 1 FROM public.profiles p WHERE p.id = actor AND p.account_domain = 'consumer' AND p.account_status = 'active';
 IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_INACTIVE' USING ERRCODE='P4212'; END IF;
 IF front_file IS NULL OR back_file IS NULL THEN
  RAISE EXCEPTION 'REAL_NAME_EVIDENCE_REQUIRED' USING ERRCODE='P4250';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('trust-real-name:'||actor::text, 0));
 SELECT * INTO pending_row FROM public.user_identity_verifications v
 WHERE v.user_id = actor AND v.status = 'pending' ORDER BY v.submitted_at DESC LIMIT 1 FOR UPDATE;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'REAL_NAME_PENDING_NOT_FOUND' USING ERRCODE='P4251';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM public.trust_private_files f WHERE f.id = front_file AND f.owner_id = actor AND f.purpose = 'id_front') THEN
  RAISE EXCEPTION 'TRUST_FILE_NOT_FOUND' USING ERRCODE='P4243';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM public.trust_private_files f WHERE f.id = back_file AND f.owner_id = actor AND f.purpose = 'id_back') THEN
  RAISE EXCEPTION 'TRUST_FILE_NOT_FOUND' USING ERRCODE='P4243';
 END IF;
 UPDATE public.user_identity_verifications
 SET front_file_id = front_file, back_file_id = back_file, consent_accepted_at = now(), version = version + 1, updated_at = now()
 WHERE id = pending_row.id;
 RETURN ido_trust.consumer_snapshot();
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.consumer_submit_creator(
 title_in text, bio_in text, specs_in text[], portfolio_in text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid := nullif(current_setting('app.account_id', true), '')::uuid;
 active_row public.creator_certifications%ROWTYPE;
BEGIN
 IF actor IS NULL THEN RAISE invalid_parameter_value; END IF;
 PERFORM 1 FROM public.profiles p WHERE p.id = actor AND p.account_domain = 'consumer' AND p.account_status = 'active';
 IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_INACTIVE' USING ERRCODE='P4212'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('trust-creator:'||actor::text, 0));
 IF NOT EXISTS (SELECT 1 FROM public.user_identity_verifications v WHERE v.user_id = actor AND v.status = 'approved') THEN
  RAISE EXCEPTION 'CREATOR_REAL_NAME_REQUIRED' USING ERRCODE='P4246';
 END IF;
 SELECT * INTO active_row FROM public.creator_certifications c WHERE c.user_id = actor AND c.status IN ('pending','approved') LIMIT 1 FOR UPDATE;
 IF FOUND THEN
  IF active_row.status = 'approved' THEN RAISE EXCEPTION 'CREATOR_ALREADY_APPROVED' USING ERRCODE='P4247'; END IF;
  RAISE EXCEPTION 'CREATOR_ALREADY_PENDING' USING ERRCODE='P4248';
 END IF;
 INSERT INTO public.creator_certifications(user_id, status, display_title, bio, specialties, portfolio_note)
 VALUES (actor, 'pending', title_in, bio_in, coalesce(specs_in, '{}'::text[]), coalesce(portfolio_in, ''));
 RETURN ido_trust.consumer_snapshot();
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.public_store_compliance(target_store uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
 SELECT jsonb_build_object(
  'store_id', s.id,
  'store_name', s.name,
  'store_type', s.store_type,
  'entity_type', coalesce(s.application->>'entity_type', 'company'),
  'entity_name', nullif(btrim(coalesce(s.application->>'entity_name', '')), ''),
  'masked_credit_code', CASE
    WHEN length(btrim(coalesce(s.application->>'credit_code', ''))) = 18
      THEN substr(btrim(s.application->>'credit_code'), 1, 6) || '********' || right(btrim(s.application->>'credit_code'), 4)
    WHEN length(btrim(coalesce(s.qualification_number, ''))) = 18
      THEN substr(btrim(s.qualification_number), 1, 6) || '********' || right(btrim(s.qualification_number), 4)
    WHEN length(btrim(coalesce(s.qualification_number, ''))) >= 6
      THEN substr(btrim(s.qualification_number), 1, 4) || '****' || right(btrim(s.qualification_number), 2)
    ELSE NULL END,
  'qualification_type', s.qualification_type,
  'qualification_expires_at', s.qualification_expires_at,
  'qualification_verified', (s.qualification_expires_at IS NOT NULL AND s.qualification_expires_at > statement_timestamp()),
  'qualification_state', CASE
    WHEN s.qualification_expires_at IS NULL THEN 'missing'
    WHEN s.qualification_expires_at <= statement_timestamp() THEN 'expired'
    WHEN s.qualification_expires_at <= statement_timestamp() + interval '30 days' THEN 'expiring'
    ELSE 'current' END
 )
 FROM public.stores s
 WHERE s.id = target_store AND s.status = 'active';
$fn$;

CREATE OR REPLACE FUNCTION ido_trust.public_creator_badge(target_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
 SELECT COALESCE(
  (SELECT jsonb_build_object(
    'certified', true,
    'display_title', c.display_title,
    'specialties', to_jsonb(c.specialties),
    'certified_at', c.reviewed_at
   )
   FROM public.creator_certifications c
   WHERE c.user_id = target_user AND c.status = 'approved'
   ORDER BY c.reviewed_at DESC NULLS LAST LIMIT 1),
  jsonb_build_object('certified', false, 'display_title', null, 'specialties', '[]'::jsonb, 'certified_at', null)
 );
$fn$;

CREATE OR REPLACE FUNCTION ido_trust.evaluate_checkout_risk(product_ids uuid[])
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid := nullif(current_setting('app.account_id', true), '')::uuid;
 buyer_hash text;
 buyer_hashes text[] := '{}'::text[];
 pending_count integer := 0;
 cancel_count integer := 0;
 latest_cancel timestamptz;
BEGIN
 IF actor IS NULL OR product_ids IS NULL OR cardinality(product_ids) = 0 THEN RETURN; END IF;
 IF EXISTS (SELECT 1 FROM public.user_risk_controls rc WHERE rc.user_id = actor AND rc.restrict_checkout = true) THEN
  RAISE EXCEPTION 'Checkout restricted by risk control' USING ERRCODE='P4220';
 END IF;
 SELECT v.id_number_hash, array_append(coalesce(v.compat_id_hashes, '{}'::text[]), v.id_number_hash)
 INTO buyer_hash, buyer_hashes
 FROM public.user_identity_verifications v WHERE v.user_id = actor AND v.status = 'approved' LIMIT 1;
 IF EXISTS (
  SELECT 1 FROM public.products p JOIN public.stores s ON s.id = p.store_id
  WHERE p.id = ANY(product_ids) AND (
    s.owner_id = actor
    OR EXISTS (SELECT 1 FROM public.management_accounts ma WHERE ma.id = actor AND ma.store_id = s.id AND ma.status = 'active')
    OR (buyer_hash IS NOT NULL AND s.owner_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.user_identity_verifications ov WHERE ov.user_id = s.owner_id AND ov.status = 'approved'
        AND (ov.id_number_hash = ANY(buyer_hashes) OR ov.compat_id_hashes && buyer_hashes)
    ))
  )
 ) THEN
  RAISE EXCEPTION 'Self-dealing order forbidden' USING ERRCODE='P4221';
 END IF;
 SELECT count(*)::integer INTO pending_count FROM public.orders o WHERE o.user_id = actor AND o.status = 'pending_payment';
 IF pending_count >= 5 THEN
  RAISE EXCEPTION 'Too many concurrent pending orders' USING ERRCODE='P4222';
 END IF;
 IF buyer_hash IS NULL THEN
  SELECT count(*)::integer, max(coalesce(o.cancelled_at, o.updated_at)) INTO cancel_count, latest_cancel
  FROM public.orders o
  WHERE o.user_id = actor AND o.status = 'cancelled' AND coalesce(o.cancelled_at, o.updated_at) >= now() - interval '24 hours';
  IF cancel_count >= 8 AND latest_cancel IS NOT NULL AND latest_cancel + interval '30 minutes' > now() THEN
   RAISE EXCEPTION 'Checkout cooldown after repeated cancellations' USING ERRCODE='P4223';
  END IF;
 END IF;
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.evaluate_review_risk(target_order uuid, target_item uuid, stars integer)
RETURNS TABLE(blocked_self_dealing boolean, require_moderation boolean, reasons text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid := nullif(current_setting('app.account_id', true), '')::uuid;
 buyer_hash text;
 buyer_hashes text[] := '{}'::text[];
 item_row record;
 buyer_created timestamptz;
 phone_val text;
 phone_reviews integer := 0;
 admin_restrict boolean := false;
 out_reasons text[] := '{}'::text[];
BEGIN
 IF actor IS NULL THEN RETURN QUERY SELECT false, false, '{}'::text[]; RETURN; END IF;
 SELECT oi.store_id, oi.line_total, o.address_snapshot, s.owner_id
 INTO item_row
 FROM public.order_items oi
 JOIN public.orders o ON o.id = oi.order_id
 LEFT JOIN public.stores s ON s.id = oi.store_id
 WHERE oi.id = target_item AND oi.order_id = target_order AND o.user_id = actor;
 IF NOT FOUND THEN RETURN QUERY SELECT false, false, '{}'::text[]; RETURN; END IF;
 SELECT v.id_number_hash, array_append(coalesce(v.compat_id_hashes, '{}'::text[]), v.id_number_hash)
 INTO buyer_hash, buyer_hashes
 FROM public.user_identity_verifications v WHERE v.user_id = actor AND v.status = 'approved' LIMIT 1;
 IF item_row.owner_id = actor
  OR EXISTS (SELECT 1 FROM public.management_accounts ma WHERE ma.id = actor AND ma.store_id = item_row.store_id AND ma.status = 'active')
  OR (buyer_hash IS NOT NULL AND item_row.owner_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.user_identity_verifications ov WHERE ov.user_id = item_row.owner_id AND ov.status = 'approved'
      AND (ov.id_number_hash = ANY(buyer_hashes) OR ov.compat_id_hashes && buyer_hashes)
  ))
 THEN
  RETURN QUERY SELECT true, true, ARRAY['self_dealing']::text[]; RETURN;
 END IF;
 SELECT coalesce(rc.restrict_review_direct, false) INTO admin_restrict FROM public.user_risk_controls rc WHERE rc.user_id = actor;
 IF admin_restrict THEN out_reasons := array_append(out_reasons, 'admin_review_restriction'); END IF;
 IF coalesce(item_row.line_total, 0) < 1 THEN out_reasons := array_append(out_reasons, 'ultra_low_amount'); END IF;
 phone_val := nullif(btrim(coalesce(item_row.address_snapshot->>'phone', '')), '');
 IF phone_val IS NOT NULL AND item_row.store_id IS NOT NULL THEN
  SELECT count(*)::integer INTO phone_reviews
  FROM public.order_item_reviews r
  JOIN public.order_items ri ON ri.id = r.order_item_id
  JOIN public.orders ro ON ro.id = r.order_id
  WHERE ri.store_id = item_row.store_id
    AND ro.address_snapshot->>'phone' = phone_val
    AND r.created_at >= now() - interval '7 days';
  IF phone_reviews >= 5 THEN out_reasons := array_append(out_reasons, 'same_phone_high_frequency'); END IF;
 END IF;
 SELECT p.created_at INTO buyer_created FROM public.profiles p WHERE p.id = actor;
 IF buyer_hash IS NULL AND stars <= 2 AND buyer_created IS NOT NULL AND buyer_created > now() - interval '3 days' THEN
  out_reasons := array_append(out_reasons, 'new_unverified_low_rating');
 END IF;
 RETURN QUERY SELECT false, (cardinality(out_reasons) > 0), out_reasons;
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.evaluate_after_sale_fast_refund_risk(buyer_id uuid)
RETURNS TABLE(disable_fast_refund boolean, reasons text[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 admin_restrict boolean := false;
 as_count integer := 0;
 ord_count integer := 0;
 out_reasons text[] := '{}'::text[];
BEGIN
 IF buyer_id IS NULL THEN RETURN QUERY SELECT false, '{}'::text[]; RETURN; END IF;
 SELECT coalesce(rc.restrict_fast_refund, false) INTO admin_restrict FROM public.user_risk_controls rc WHERE rc.user_id = buyer_id;
 IF admin_restrict THEN out_reasons := array_append(out_reasons, 'admin_fast_refund_restriction'); END IF;
 SELECT count(*)::integer INTO as_count FROM public.after_sale_requests r
 WHERE r.user_id = buyer_id AND r.created_at >= now() - interval '30 days' AND r.status <> 'withdrawn';
 SELECT count(*)::integer INTO ord_count FROM public.orders o
 WHERE o.user_id = buyer_id AND o.created_at >= now() - interval '30 days' AND o.payment_status IN ('paid','refunding','refunded');
 IF as_count >= 5 AND ord_count >= 5 AND (as_count::numeric / ord_count::numeric) >= 0.6 THEN
  out_reasons := array_append(out_reasons, 'high_frequency_after_sale_rate');
 END IF;
 RETURN QUERY SELECT (cardinality(out_reasons) > 0), out_reasons;
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.store_upload_license(
 display_name_in text, fname text, ctype text, blen integer, digest text, raw_bytes bytea, event_key text
) RETURNS TABLE(id uuid, purpose text, file_name text, content_type text, byte_length integer, sha256 text, created_at timestamptz, replayed boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 scope text := current_setting('ido.book.scope', true);
 actor uuid;
 shop uuid := NULL;
 prior public.trust_private_files%ROWTYPE;
 created public.trust_private_files%ROWTYPE;
BEGIN
 IF scope = 'store.onboarding.submit' THEN
  SELECT a.actor_id INTO actor FROM ido_management_ops.applicant('store.onboarding.submit') a;
  IF actor IS NOT NULL THEN
   INSERT INTO public.profiles(id, account_domain, identity_issuer, identity_subject, display_name)
   VALUES (actor, 'store', current_setting('ido.book.issuer'), current_setting('ido.book.subject'), coalesce(nullif(display_name_in,''), '店铺申请人'))
   ON CONFLICT ON CONSTRAINT profiles_pkey DO NOTHING;
   SELECT m.store_id INTO shop FROM public.management_accounts m WHERE m.id = actor AND m.account_domain = 'store' AND m.status = 'active';
  END IF;
 ELSIF scope = 'store.profile.edit' THEN
  SELECT a.actor_id, a.store_id INTO actor, shop FROM ido_management_ops.actor('store.profile.edit') a;
 END IF;
 IF actor IS NULL THEN RAISE insufficient_privilege; END IF;
 IF blen NOT BETWEEN 16 AND 8388608 OR octet_length(raw_bytes) <> blen OR digest IS DISTINCT FROM encode(sha256(raw_bytes), 'hex') THEN RAISE invalid_parameter_value; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('trust-file:'||actor::text||':'||event_key, 0));
 SELECT * INTO prior FROM public.trust_private_files f WHERE f.source_event_key = event_key;
 IF FOUND THEN
  IF prior.owner_id <> actor OR prior.sha256 <> digest OR prior.purpose <> 'business_license' THEN
   RAISE EXCEPTION 'TRUST_FILE_IDEMPOTENCY_CONFLICT' USING ERRCODE='P4241';
  END IF;
  RETURN QUERY SELECT prior.id, prior.purpose, prior.file_name, prior.content_type, prior.byte_length, prior.sha256, prior.created_at, true;
  RETURN;
 END IF;
 INSERT INTO public.trust_private_files(owner_id, store_id, purpose, file_name, content_type, byte_length, sha256, bytes, source_event_key)
 VALUES (actor, shop, 'business_license', fname, ctype, blen, digest, raw_bytes, event_key)
 RETURNING * INTO created;
 RETURN QUERY SELECT created.id, created.purpose, created.file_name, created.content_type, created.byte_length, created.sha256, created.created_at, false;
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.store_read_file(target_file uuid)
RETURNS TABLE(id uuid, purpose text, file_name text, content_type text, byte_length integer, sha256 text, bytes bytea)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 scope text := current_setting('ido.book.scope', true);
 actor uuid;
 shop uuid := NULL;
BEGIN
 IF scope = 'store.onboarding.read' THEN
  SELECT a.actor_id INTO actor FROM ido_management_ops.applicant('store.onboarding.read') a;
  IF actor IS NOT NULL THEN
   SELECT m.store_id INTO shop FROM public.management_accounts m WHERE m.id = actor AND m.account_domain = 'store' AND m.status = 'active';
  END IF;
 ELSIF scope = 'store.profile.read' THEN
  SELECT a.actor_id, a.store_id INTO actor, shop FROM ido_management_ops.actor('store.profile.read') a;
 END IF;
 IF actor IS NULL THEN RETURN; END IF;
 RETURN QUERY
 SELECT f.id, f.purpose, f.file_name, f.content_type, f.byte_length, f.sha256, f.bytes
 FROM public.trust_private_files f
 WHERE f.id = target_file AND f.purpose = 'business_license'
   AND (f.owner_id = actor OR (shop IS NOT NULL AND f.store_id = shop));
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.store_list_renewals()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 shop uuid;
BEGIN
 SELECT a.store_id INTO shop FROM ido_management_ops.actor('store.profile.read') a;
 IF shop IS NULL THEN RAISE insufficient_privilege; END IF;
 RETURN COALESCE((
  SELECT jsonb_agg(jsonb_build_object(
   'id', r.id, 'store_id', r.store_id, 'entity_type', r.entity_type, 'entity_name', r.entity_name,
   'credit_code', r.credit_code, 'legal_rep_name', r.legal_rep_name, 'license_file_id', r.license_file_id,
   'requested_expires_at', r.requested_expires_at, 'note', r.note, 'status', r.status,
   'reviewed_at', r.reviewed_at, 'review_reason', r.review_reason, 'created_at', r.created_at, 'updated_at', r.updated_at
  ) ORDER BY r.created_at DESC)
  FROM public.store_qualification_renewals r WHERE r.store_id = shop
 ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.store_submit_renewal(
 entity_type_in text, entity_name_in text, credit_code_in text, legal_rep_in text, license_file uuid, expires_in timestamptz, note_in text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid;
 shop uuid;
 created public.store_qualification_renewals%ROWTYPE;
BEGIN
 SELECT a.actor_id, a.store_id INTO actor, shop FROM ido_management_ops.actor('store.profile.edit') a;
 IF actor IS NULL OR shop IS NULL THEN RAISE insufficient_privilege; END IF;
 IF expires_in IS NULL OR expires_in <= clock_timestamp() THEN RAISE invalid_parameter_value; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('store-renewal:'||shop::text, 0));
 IF EXISTS (SELECT 1 FROM public.store_qualification_renewals r WHERE r.store_id = shop AND r.status = 'pending') THEN
  RAISE EXCEPTION 'STORE_RENEWAL_ALREADY_PENDING' USING ERRCODE='P4249';
 END IF;
 IF license_file IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM public.trust_private_files f WHERE f.id = license_file AND f.purpose = 'business_license' AND (f.owner_id = actor OR f.store_id = shop)
 ) THEN
  RAISE EXCEPTION 'TRUST_FILE_NOT_FOUND' USING ERRCODE='P4243';
 END IF;
 INSERT INTO public.store_qualification_renewals(store_id, submitted_by, entity_type, entity_name, credit_code, legal_rep_name, license_file_id, requested_expires_at, note)
 VALUES (shop, actor, entity_type_in, entity_name_in, credit_code_in, legal_rep_in, license_file, expires_in, coalesce(note_in, ''))
 RETURNING * INTO created;
 RETURN jsonb_build_object(
  'id', created.id, 'store_id', created.store_id, 'entity_type', created.entity_type, 'entity_name', created.entity_name,
  'credit_code', created.credit_code, 'legal_rep_name', created.legal_rep_name, 'license_file_id', created.license_file_id,
  'requested_expires_at', created.requested_expires_at, 'note', created.note, 'status', created.status,
  'reviewed_at', created.reviewed_at, 'review_reason', created.review_reason, 'created_at', created.created_at, 'updated_at', created.updated_at
 );
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.admin_get_ai_quota()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 scope text := current_setting('ido.book.scope', true);
 cfg public.trust_ai_quota_settings%ROWTYPE;
BEGIN
 IF scope NOT IN ('platform.ai.read','platform.ai.manage') OR NOT EXISTS(SELECT 1 FROM ido_management_ops.platform_actor(scope)) THEN
  RAISE insufficient_privilege;
 END IF;
 SELECT * INTO cfg FROM public.trust_ai_quota_settings WHERE singleton = true;
 RETURN jsonb_build_object(
  'unverified_monthly_limit', coalesce(cfg.unverified_monthly_limit, 10),
  'verified_monthly_limit', coalesce(cfg.verified_monthly_limit, 30),
  'version', coalesce(cfg.version, 1),
  'updated_at', coalesce(cfg.updated_at, statement_timestamp())
 );
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.admin_update_ai_quota(
 unverified_in integer, verified_in integer, expected_ver integer, reason_in text, idem uuid, fp text
) RETURNS TABLE(outcome text, snapshot jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid;
 old_row public.trust_ai_quota_settings%ROWTYPE;
 new_row public.trust_ai_quota_settings%ROWTYPE;
 audit_key text;
 prior jsonb;
 snap jsonb;
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.ai.manage');
 IF actor IS NULL THEN RAISE insufficient_privilege; END IF;
 IF idem IS NULL OR coalesce(fp,'') !~ '^[a-f0-9]{64}$' OR unverified_in NOT BETWEEN 0 AND 10000 OR verified_in NOT BETWEEN 0 AND 10000 OR verified_in < unverified_in THEN
  RAISE invalid_parameter_value;
 END IF;
 audit_key := 'trust-ai-quota:'||actor||':'||idem;
 PERFORM pg_advisory_xact_lock(hashtextextended(audit_key, 0));
 SELECT metadata INTO prior FROM public.platform_admin_audit_events WHERE source_event_key = audit_key;
 IF FOUND THEN
  IF prior->>'fingerprint' IS DISTINCT FROM fp THEN RETURN QUERY SELECT 'conflict'::text, NULL::jsonb;
  ELSE RETURN QUERY SELECT 'replay'::text, prior->'snapshot'; END IF;
  RETURN;
 END IF;
 SELECT * INTO old_row FROM public.trust_ai_quota_settings WHERE singleton = true FOR UPDATE;
 IF NOT FOUND OR old_row.version <> expected_ver THEN RETURN QUERY SELECT 'stale'::text, NULL::jsonb; RETURN; END IF;
 UPDATE public.trust_ai_quota_settings
 SET unverified_monthly_limit = unverified_in, verified_monthly_limit = verified_in,
     version = version + 1, updated_by = actor, updated_at = now()
 WHERE singleton = true RETURNING * INTO new_row;
 snap := jsonb_build_object('unverified_monthly_limit', new_row.unverified_monthly_limit, 'verified_monthly_limit', new_row.verified_monthly_limit, 'version', new_row.version, 'updated_at', new_row.updated_at);
 INSERT INTO public.platform_admin_audit_events(actor_id, permission, action, resource_type, resource_id, source_event_key, reason, before_state, after_state, metadata)
 VALUES (actor, 'platform.ai.manage', 'trust.ai_quota.update', 'trust_ai_quota', 'global', audit_key, reason_in, to_jsonb(old_row), snap, jsonb_build_object('fingerprint', fp, 'snapshot', snap));
 RETURN QUERY SELECT 'ok'::text, snap;
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.admin_list_real_name(status_filter text DEFAULT 'pending', max_rows integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM ido_management_ops.platform_actor('platform.trust.read')) THEN RAISE insufficient_privilege; END IF;
 RETURN COALESCE((
  SELECT jsonb_agg(item ORDER BY submitted_at DESC) FROM (
   SELECT jsonb_build_object(
    'id', v.id, 'user_id', v.user_id, 'display_name', coalesce(p.display_name, ''),
    'status', v.status, 'masked_real_name', v.masked_real_name, 'masked_id_number', v.masked_id_number,
    'front_file_id', v.front_file_id, 'back_file_id', v.back_file_id, 'provider', v.provider,
    'submitted_at', v.submitted_at, 'reviewed_at', v.reviewed_at, 'reject_reason', v.reject_reason, 'version', v.version
   ) AS item, v.submitted_at
   FROM public.user_identity_verifications v
   JOIN public.profiles p ON p.id = v.user_id
   WHERE status_filter = 'all' OR v.status = status_filter
   ORDER BY v.submitted_at DESC, v.id DESC LIMIT greatest(1, least(coalesce(max_rows, 50), 100))
  ) rows
 ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.admin_review_real_name(
 target_id uuid, decision text, reason_in text, expected_ver integer, idem uuid, fp text
) RETURNS TABLE(outcome text, item jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid;
 rec public.user_identity_verifications%ROWTYPE;
 updated public.user_identity_verifications%ROWTYPE;
 audit_key text;
 prior jsonb;
 next_status text;
 snap jsonb;
 front_sha text;
 back_sha text;
 all_hashes text[];
 h text;
 audit_meta jsonb;
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.trust.review');
 IF actor IS NULL THEN RAISE insufficient_privilege; END IF;
 IF decision NOT IN ('approve','reject') OR idem IS NULL OR coalesce(fp,'') !~ '^[a-f0-9]{64}$' THEN RAISE invalid_parameter_value; END IF;
 audit_key := 'trust-real-name-review:'||actor||':'||idem;
 PERFORM pg_advisory_xact_lock(hashtextextended(audit_key, 0));
 SELECT metadata INTO prior FROM public.platform_admin_audit_events WHERE source_event_key = audit_key;
 IF FOUND THEN
  IF prior->>'fingerprint' IS DISTINCT FROM fp THEN RETURN QUERY SELECT 'conflict'::text, NULL::jsonb;
  ELSE RETURN QUERY SELECT 'replay'::text, prior->'item'; END IF;
  RETURN;
 END IF;
 SELECT * INTO rec FROM public.user_identity_verifications v WHERE v.id = target_id FOR UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text, NULL::jsonb; RETURN; END IF;
 IF rec.version <> expected_ver THEN RETURN QUERY SELECT 'stale'::text, NULL::jsonb; RETURN; END IF;
 IF rec.status <> 'pending' THEN RETURN QUERY SELECT 'state'::text, NULL::jsonb; RETURN; END IF;
 next_status := CASE WHEN decision = 'approve' THEN 'approved' ELSE 'rejected' END;
 IF next_status = 'approved' THEN
  IF rec.front_file_id IS NULL OR rec.back_file_id IS NULL THEN
   RETURN QUERY SELECT 'evidence_missing'::text, NULL::jsonb; RETURN;
  END IF;
  SELECT f.sha256 INTO front_sha FROM public.trust_private_files f WHERE f.id = rec.front_file_id AND f.owner_id = rec.user_id AND f.purpose = 'id_front';
  SELECT f.sha256 INTO back_sha FROM public.trust_private_files f WHERE f.id = rec.back_file_id AND f.owner_id = rec.user_id AND f.purpose = 'id_back';
  IF front_sha IS NULL OR back_sha IS NULL THEN
   RETURN QUERY SELECT 'evidence_missing'::text, NULL::jsonb; RETURN;
  END IF;
  SELECT coalesce(array_agg(DISTINCT x ORDER BY x), ARRAY[rec.id_number_hash]::text[]) INTO all_hashes
  FROM unnest(array_append(coalesce(rec.compat_id_hashes, '{}'::text[]), rec.id_number_hash)) AS x
  WHERE x ~ '^[0-9a-f]{64}$';
  FOREACH h IN ARRAY all_hashes LOOP
   PERFORM pg_advisory_xact_lock(hashtextextended('trust-id-hash:'||h, 0));
  END LOOP;
  IF EXISTS (
   SELECT 1 FROM public.user_identity_verifications v
   WHERE v.status = 'approved' AND v.user_id <> rec.user_id
     AND (v.id_number_hash = ANY(all_hashes) OR v.compat_id_hashes && all_hashes)
  ) THEN RETURN QUERY SELECT 'duplicate_id'::text, NULL::jsonb; RETURN; END IF;
 END IF;
 UPDATE public.user_identity_verifications
 SET status = next_status, reviewed_by = actor, reviewed_at = now(),
     reject_reason = CASE WHEN decision = 'reject' THEN reason_in ELSE NULL END,
     version = version + 1, updated_at = now()
 WHERE id = target_id RETURNING * INTO updated;
 snap := jsonb_build_object(
  'id', updated.id, 'user_id', updated.user_id, 'status', updated.status, 'masked_real_name', updated.masked_real_name,
  'masked_id_number', updated.masked_id_number, 'front_file_id', updated.front_file_id, 'back_file_id', updated.back_file_id,
  'provider', updated.provider, 'submitted_at', updated.submitted_at, 'reviewed_at', updated.reviewed_at,
  'reject_reason', updated.reject_reason, 'version', updated.version
 );
 audit_meta := jsonb_build_object('fingerprint', fp, 'item', snap);
 IF next_status = 'approved' THEN
  audit_meta := audit_meta || jsonb_build_object(
   'verification_evidence', jsonb_build_object(
    'provider', updated.provider,
    'front_file_id', updated.front_file_id,
    'front_sha256', front_sha,
    'back_file_id', updated.back_file_id,
    'back_sha256', back_sha,
    'id_hash_key_version', coalesce(updated.id_hash_key_version, 'v1'),
    'reviewed_by', actor,
    'reviewed_at', updated.reviewed_at
   )
  );
 END IF;
 INSERT INTO public.platform_admin_audit_events(actor_id, permission, action, resource_type, resource_id, source_event_key, reason, before_state, after_state, metadata)
 VALUES (actor, 'platform.trust.review', 'trust.real_name.'||decision, 'user_identity_verification', target_id::text, audit_key, coalesce(nullif(btrim(reason_in),''), '实名认证审核'), jsonb_build_object('status', rec.status, 'version', rec.version), snap, audit_meta);
 INSERT INTO public.commerce_outbox(event_key, event_type, aggregate_type, aggregate_id, user_id, payload)
 VALUES ('trust-real-name-notice:'||target_id||':'||updated.version, 'notification.trust.real_name', 'user_identity_verification', target_id, updated.user_id,
  jsonb_build_object('type','account','title',CASE WHEN decision='approve' THEN '实名认证已通过' ELSE '实名认证未通过' END,
   'body',CASE WHEN decision='approve' THEN '您已完成实名认证，每月免费 AI 体验额度已自动提升。' ELSE '实名认证未通过：'||coalesce(reason_in,'请核对证件照片后重新提交') END,
   'data',jsonb_build_object('verification_id',target_id,'status',next_status)))
 ON CONFLICT (event_key) DO NOTHING;
 RETURN QUERY SELECT 'ok'::text, snap;
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.admin_list_creator_certs(status_filter text DEFAULT 'pending', max_rows integer DEFAULT 50)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM ido_management_ops.platform_actor('platform.trust.read')) THEN RAISE insufficient_privilege; END IF;
 RETURN COALESCE((
  SELECT jsonb_agg(item ORDER BY submitted_at DESC) FROM (
   SELECT jsonb_build_object(
    'id', c.id, 'user_id', c.user_id, 'display_name', coalesce(p.display_name, ''),
    'status', c.status, 'display_title', c.display_title, 'bio', c.bio,
    'specialties', to_jsonb(c.specialties), 'portfolio_note', c.portfolio_note,
    'real_name_verified', EXISTS(SELECT 1 FROM public.user_identity_verifications v WHERE v.user_id = c.user_id AND v.status = 'approved'),
    'submitted_at', c.submitted_at, 'reviewed_at', c.reviewed_at, 'reject_reason', c.reject_reason, 'version', c.version
   ) AS item, c.submitted_at
   FROM public.creator_certifications c
   JOIN public.profiles p ON p.id = c.user_id
   WHERE status_filter = 'all' OR c.status = status_filter
   ORDER BY c.submitted_at DESC, c.id DESC LIMIT greatest(1, least(coalesce(max_rows, 50), 100))
  ) rows
 ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.admin_review_creator_cert(
 target_id uuid, decision text, reason_in text, expected_ver integer, idem uuid, fp text
) RETURNS TABLE(outcome text, item jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid;
 rec public.creator_certifications%ROWTYPE;
 updated public.creator_certifications%ROWTYPE;
 audit_key text;
 prior jsonb;
 next_status text;
 snap jsonb;
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.trust.review');
 IF actor IS NULL THEN RAISE insufficient_privilege; END IF;
 IF decision NOT IN ('approve','reject') OR idem IS NULL OR coalesce(fp,'') !~ '^[a-f0-9]{64}$' THEN RAISE invalid_parameter_value; END IF;
 audit_key := 'trust-creator-review:'||actor||':'||idem;
 PERFORM pg_advisory_xact_lock(hashtextextended(audit_key, 0));
 SELECT metadata INTO prior FROM public.platform_admin_audit_events WHERE source_event_key = audit_key;
 IF FOUND THEN
  IF prior->>'fingerprint' IS DISTINCT FROM fp THEN RETURN QUERY SELECT 'conflict'::text, NULL::jsonb;
  ELSE RETURN QUERY SELECT 'replay'::text, prior->'item'; END IF;
  RETURN;
 END IF;
 SELECT * INTO rec FROM public.creator_certifications c WHERE c.id = target_id FOR UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text, NULL::jsonb; RETURN; END IF;
 IF rec.version <> expected_ver THEN RETURN QUERY SELECT 'stale'::text, NULL::jsonb; RETURN; END IF;
 IF rec.status <> 'pending' THEN RETURN QUERY SELECT 'state'::text, NULL::jsonb; RETURN; END IF;
 next_status := CASE WHEN decision = 'approve' THEN 'approved' ELSE 'rejected' END;
 IF next_status = 'approved' AND NOT EXISTS (SELECT 1 FROM public.user_identity_verifications v WHERE v.user_id = rec.user_id AND v.status = 'approved') THEN
  RETURN QUERY SELECT 'real_name_required'::text, NULL::jsonb; RETURN;
 END IF;
 UPDATE public.creator_certifications
 SET status = next_status, reviewed_by = actor, reviewed_at = now(),
     reject_reason = CASE WHEN decision = 'reject' THEN reason_in ELSE NULL END,
     version = version + 1, updated_at = now()
 WHERE id = target_id RETURNING * INTO updated;
 snap := jsonb_build_object(
  'id', updated.id, 'user_id', updated.user_id, 'status', updated.status, 'display_title', updated.display_title,
  'bio', updated.bio, 'specialties', to_jsonb(updated.specialties), 'portfolio_note', updated.portfolio_note,
  'submitted_at', updated.submitted_at, 'reviewed_at', updated.reviewed_at, 'reject_reason', updated.reject_reason, 'version', updated.version
 );
 INSERT INTO public.platform_admin_audit_events(actor_id, permission, action, resource_type, resource_id, source_event_key, reason, before_state, after_state, metadata)
 VALUES (actor, 'platform.trust.review', 'trust.creator_cert.'||decision, 'creator_certification', target_id::text, audit_key, coalesce(nullif(btrim(reason_in),''), '个人创作者认证审核'), jsonb_build_object('status', rec.status, 'version', rec.version), snap, jsonb_build_object('fingerprint', fp, 'item', snap));
 INSERT INTO public.commerce_outbox(event_key, event_type, aggregate_type, aggregate_id, user_id, payload)
 VALUES ('trust-creator-notice:'||target_id||':'||updated.version, 'notification.trust.creator', 'creator_certification', target_id, updated.user_id,
  jsonb_build_object('type','account','title',CASE WHEN decision='approve' THEN '个人创作者认证已通过' ELSE '个人创作者认证未通过' END,
   'body',CASE WHEN decision='approve' THEN '恭喜成为平台认证创作者，认证徽章已在个人主页展示。' ELSE '创作者认证未通过：'||coalesce(reason_in,'请完善个人简介与代表作说明后重试') END,
   'data',jsonb_build_object('certification_id',target_id,'status',next_status)))
 ON CONFLICT (event_key) DO NOTHING;
 RETURN QUERY SELECT 'ok'::text, snap;
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.admin_read_file(target_file uuid)
RETURNS TABLE(id uuid, purpose text, file_name text, content_type text, byte_length integer, sha256 text, bytes bytea)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 scope text := current_setting('ido.book.scope', true);
 actor uuid;
 linked_verification uuid;
 f public.trust_private_files%ROWTYPE;
BEGIN
 SELECT * INTO f FROM public.trust_private_files WHERE public.trust_private_files.id = target_file;
 IF NOT FOUND THEN RETURN; END IF;
 IF f.purpose IN ('id_front','id_back') THEN
  IF scope <> 'platform.trust.review' THEN RETURN; END IF;
  SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.trust.review');
  IF actor IS NULL THEN RETURN; END IF;
  SELECT v.id INTO linked_verification FROM public.user_identity_verifications v
  WHERE v.front_file_id = f.id OR v.back_file_id = f.id
  ORDER BY v.submitted_at DESC LIMIT 1;
  INSERT INTO public.platform_admin_audit_events(actor_id, permission, action, resource_type, resource_id, source_event_key, reason, before_state, after_state, metadata)
  VALUES (
   actor, 'platform.trust.review', 'trust.identity_file.view', 'trust_private_file', f.id::text,
   'trust-id-file-view:'||actor::text||':'||f.id::text||':'||gen_random_uuid()::text,
   '平台审核员主动查看实名证件原图', '{}'::jsonb, '{}'::jsonb,
   jsonb_build_object('file_id', f.id, 'owner_id', f.owner_id, 'purpose', f.purpose, 'sha256', f.sha256, 'verification_id', linked_verification, 'viewed_at', clock_timestamp())
  );
 ELSIF f.purpose = 'business_license' THEN
  IF scope <> 'platform.merchant.read' OR NOT EXISTS(SELECT 1 FROM ido_management_ops.platform_actor('platform.merchant.read')) THEN RETURN; END IF;
 ELSE RETURN; END IF;
 RETURN QUERY SELECT f.id, f.purpose, f.file_name, f.content_type, f.byte_length, f.sha256, f.bytes;
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.cleanup_orphan_files(older_than_hours integer DEFAULT 24)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid;
 safe_hours integer := greatest(0, least(coalesce(older_than_hours, 24), 8760));
 removed_count integer := 0;
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.trust.review');
 IF actor IS NULL THEN RAISE insufficient_privilege; END IF;
 DELETE FROM public.trust_private_files f
 WHERE f.created_at <= now() - make_interval(hours => safe_hours)
   AND NOT EXISTS (SELECT 1 FROM public.user_identity_verifications v WHERE v.front_file_id = f.id OR v.back_file_id = f.id)
   AND NOT EXISTS (SELECT 1 FROM public.store_qualification_renewals r WHERE r.license_file_id = f.id)
   AND NOT EXISTS (SELECT 1 FROM public.stores s WHERE s.application->>'license_file_id' = f.id::text);
 GET DIAGNOSTICS removed_count = ROW_COUNT;
 RETURN removed_count;
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.admin_user_trust(target_user uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 id_row public.user_identity_verifications%ROWTYPE;
 cr_row public.creator_certifications%ROWTYPE;
 rc_row public.user_risk_controls%ROWTYPE;
 as_30d integer := 0;
 ord_30d integer := 0;
 cancels_24h integer := 0;
 pending_orders integer := 0;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM ido_management_ops.platform_actor('platform.trust.read')) THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO id_row FROM public.user_identity_verifications WHERE user_id = target_user
 ORDER BY CASE status WHEN 'approved' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, submitted_at DESC LIMIT 1;
 SELECT * INTO cr_row FROM public.creator_certifications WHERE user_id = target_user
 ORDER BY CASE status WHEN 'approved' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, submitted_at DESC LIMIT 1;
 SELECT * INTO rc_row FROM public.user_risk_controls WHERE user_id = target_user;
 SELECT count(*)::integer INTO as_30d FROM public.after_sale_requests WHERE user_id = target_user AND created_at >= now() - interval '30 days' AND status <> 'withdrawn';
 SELECT count(*)::integer INTO ord_30d FROM public.orders WHERE user_id = target_user AND created_at >= now() - interval '30 days' AND payment_status IN ('paid','refunding','refunded');
 SELECT count(*)::integer INTO cancels_24h FROM public.orders WHERE user_id = target_user AND status = 'cancelled' AND coalesce(cancelled_at, updated_at) >= now() - interval '24 hours';
 SELECT count(*)::integer INTO pending_orders FROM public.orders WHERE user_id = target_user AND status = 'pending_payment';
 RETURN jsonb_build_object(
  'user_id', target_user,
  'identity', CASE WHEN id_row.id IS NULL THEN jsonb_build_object('level','L1','status','unverified')
    ELSE jsonb_build_object('id',id_row.id,'level',CASE WHEN id_row.status='approved' THEN 'L2' ELSE 'L1' END,'status',id_row.status,'masked_real_name',id_row.masked_real_name,'masked_id_number',id_row.masked_id_number,'front_file_id',id_row.front_file_id,'back_file_id',id_row.back_file_id,'submitted_at',id_row.submitted_at,'reviewed_at',id_row.reviewed_at,'reject_reason',id_row.reject_reason,'version',id_row.version) END,
  'creator', CASE WHEN cr_row.id IS NULL THEN jsonb_build_object('status','none')
    ELSE jsonb_build_object('id',cr_row.id,'status',cr_row.status,'display_title',cr_row.display_title,'specialties',to_jsonb(cr_row.specialties),'submitted_at',cr_row.submitted_at,'reviewed_at',cr_row.reviewed_at,'version',cr_row.version) END,
  'risk_controls', jsonb_build_object(
    'restrict_review_direct', coalesce(rc_row.restrict_review_direct, false),
    'restrict_fast_refund', coalesce(rc_row.restrict_fast_refund, false),
    'restrict_checkout', coalesce(rc_row.restrict_checkout, false),
    'risk_note', coalesce(rc_row.risk_note, ''),
    'version', coalesce(rc_row.version, 1),
    'updated_at', rc_row.updated_at
  ),
  'risk_metrics', jsonb_build_object(
    'after_sales_30d', as_30d,
    'paid_orders_30d', ord_30d,
    'refund_rate_30d', CASE WHEN ord_30d > 0 THEN round((as_30d::numeric / ord_30d::numeric) * 100, 1) ELSE 0 END,
    'cancels_24h', cancels_24h,
    'pending_payment_orders', pending_orders
  )
 );
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.admin_set_user_risk_controls(
 target_user uuid, r_review boolean, r_refund boolean, r_checkout boolean, note_in text, expected_ver integer, reason_in text, idem uuid, fp text
) RETURNS TABLE(outcome text, snapshot jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid;
 old_row public.user_risk_controls%ROWTYPE;
 new_row public.user_risk_controls%ROWTYPE;
 audit_key text;
 prior jsonb;
 snap jsonb;
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.trust.review');
 IF actor IS NULL THEN RAISE insufficient_privilege; END IF;
 IF idem IS NULL OR coalesce(fp,'') !~ '^[a-f0-9]{64}$' THEN RAISE invalid_parameter_value; END IF;
 audit_key := 'trust-user-risk:'||actor||':'||idem;
 PERFORM pg_advisory_xact_lock(hashtextextended(audit_key, 0));
 SELECT metadata INTO prior FROM public.platform_admin_audit_events WHERE source_event_key = audit_key;
 IF FOUND THEN
  IF prior->>'fingerprint' IS DISTINCT FROM fp THEN RETURN QUERY SELECT 'conflict'::text, NULL::jsonb;
  ELSE RETURN QUERY SELECT 'replay'::text, prior->'snapshot'; END IF;
  RETURN;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id = target_user AND p.account_domain = 'consumer') THEN
  RETURN QUERY SELECT 'missing'::text, NULL::jsonb; RETURN;
 END IF;
 INSERT INTO public.user_risk_controls(user_id) VALUES (target_user) ON CONFLICT (user_id) DO NOTHING;
 SELECT * INTO old_row FROM public.user_risk_controls WHERE user_id = target_user FOR UPDATE;
 IF old_row.version <> expected_ver THEN RETURN QUERY SELECT 'stale'::text, NULL::jsonb; RETURN; END IF;
 UPDATE public.user_risk_controls
 SET restrict_review_direct = r_review, restrict_fast_refund = r_refund, restrict_checkout = r_checkout,
     risk_note = coalesce(note_in, ''), version = version + 1, updated_by = actor, updated_at = now()
 WHERE user_id = target_user RETURNING * INTO new_row;
 snap := jsonb_build_object(
  'restrict_review_direct', new_row.restrict_review_direct, 'restrict_fast_refund', new_row.restrict_fast_refund,
  'restrict_checkout', new_row.restrict_checkout, 'risk_note', new_row.risk_note,
  'version', new_row.version, 'updated_at', new_row.updated_at
 );
 INSERT INTO public.platform_admin_audit_events(actor_id, permission, action, resource_type, resource_id, source_event_key, reason, before_state, after_state, metadata)
 VALUES (actor, 'platform.trust.review', 'trust.user_risk.update', 'user_risk_control', target_user::text, audit_key, reason_in, to_jsonb(old_row), snap, jsonb_build_object('fingerprint', fp, 'snapshot', snap));
 RETURN QUERY SELECT 'ok'::text, snap;
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.admin_list_store_renewals(target_store uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM ido_management_ops.platform_actor('platform.merchant.read')) THEN RAISE insufficient_privilege; END IF;
 RETURN COALESCE((
  SELECT jsonb_agg(jsonb_build_object(
   'id', r.id, 'store_id', r.store_id, 'entity_type', r.entity_type, 'entity_name', r.entity_name,
   'credit_code', r.credit_code, 'legal_rep_name', r.legal_rep_name, 'license_file_id', r.license_file_id,
   'requested_expires_at', r.requested_expires_at, 'note', r.note, 'status', r.status,
   'reviewed_at', r.reviewed_at, 'review_reason', r.review_reason, 'created_at', r.created_at, 'updated_at', r.updated_at
  ) ORDER BY r.created_at DESC)
  FROM public.store_qualification_renewals r WHERE r.store_id = target_store
 ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.admin_review_store_renewal(
 target_store uuid, renewal_id uuid, decision text, reason_in text, idem uuid, fp text
) RETURNS TABLE(outcome text, item jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE
 actor uuid;
 rec public.store_qualification_renewals%ROWTYPE;
 updated public.store_qualification_renewals%ROWTYPE;
 before_store public.stores%ROWTYPE;
 after_store public.stores%ROWTYPE;
 gov_event public.store_governance_events%ROWTYPE;
 audit_key text;
 prior jsonb;
 snap jsonb;
 meta_json jsonb;
 audit_meta jsonb;
BEGIN
 SELECT actor_id INTO actor FROM ido_management_ops.platform_actor('platform.merchant.govern');
 IF actor IS NULL THEN RAISE insufficient_privilege; END IF;
 IF decision NOT IN ('approve','reject') OR idem IS NULL OR coalesce(fp,'') !~ '^[a-f0-9]{64}$' THEN RAISE invalid_parameter_value; END IF;
 audit_key := 'store-qualification-renewal:'||actor||':'||idem;
 PERFORM pg_advisory_xact_lock(hashtextextended(audit_key, 0));
 SELECT metadata INTO prior FROM public.platform_admin_audit_events WHERE source_event_key = 'store-renewal-audit:'||actor||':'||idem;
 IF FOUND THEN
  IF prior->>'fingerprint' IS DISTINCT FROM fp THEN RETURN QUERY SELECT 'conflict'::text, NULL::jsonb;
  ELSE RETURN QUERY SELECT 'replay'::text, prior->'item'; END IF;
  RETURN;
 END IF;
 SELECT * INTO rec FROM public.store_qualification_renewals r WHERE r.id = renewal_id AND r.store_id = target_store FOR UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text, NULL::jsonb; RETURN; END IF;
 IF rec.status <> 'pending' THEN RETURN QUERY SELECT 'state'::text, NULL::jsonb; RETURN; END IF;
 IF decision = 'approve' THEN
  IF rec.requested_expires_at IS NULL OR rec.requested_expires_at <= clock_timestamp() THEN
   RETURN QUERY SELECT 'expired'::text, NULL::jsonb; RETURN;
  END IF;
  SELECT * INTO before_store FROM public.stores s WHERE s.id = target_store FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text, NULL::jsonb; RETURN; END IF;
  IF rec.license_file_id IS NOT NULL THEN
   UPDATE public.trust_private_files SET store_id = target_store
   WHERE id = rec.license_file_id AND purpose = 'business_license' AND store_id IS NULL;
  END IF;
  UPDATE public.stores s
  SET qualification_type = '营业执照',
      qualification_number = rec.credit_code,
      qualification_expires_at = rec.requested_expires_at,
      qualification_verified_at = now(),
      qualification_updated_by = actor,
      application = coalesce(s.application, '{}'::jsonb) || jsonb_build_object(
        'entity_type', rec.entity_type,
        'entity_name', rec.entity_name,
        'credit_code', rec.credit_code,
        'legal_rep_name', rec.legal_rep_name
      ) || CASE WHEN rec.license_file_id IS NOT NULL THEN jsonb_build_object('license_file_id', rec.license_file_id) ELSE '{}'::jsonb END,
      updated_at = now()
  WHERE s.id = target_store RETURNING s.* INTO after_store;
  meta_json := jsonb_build_object(
   'before', jsonb_build_object('type', before_store.qualification_type, 'number', before_store.qualification_number, 'expires_at', to_char(before_store.qualification_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
   'after', jsonb_build_object('type', '营业执照', 'number', rec.credit_code, 'expires_at', to_char(rec.requested_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
   'renewal_id', renewal_id
  );
  INSERT INTO public.store_governance_events(store_id, actor_id, action, from_status, to_status, reason, source_event_key, request_fingerprint, metadata)
  VALUES (target_store, actor, 'qualification_update', before_store.status, after_store.status, coalesce(nullif(btrim(reason_in),''), '采纳店铺自助提交的资质续期材料'), audit_key, fp, meta_json)
  RETURNING * INTO gov_event;
  audit_meta := jsonb_build_object('request_fingerprint', fp, 'store_governance_event_id', gov_event.id, 'idempotency_key', idem, 'qualification_type', '营业执照', 'qualification_expires_at', to_char(rec.requested_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'renewal_id', renewal_id);
  INSERT INTO public.platform_admin_audit_events(actor_id, permission, action, resource_type, resource_id, source_event_key, reason, before_state, after_state, metadata, created_at)
  VALUES (actor, 'platform.merchant.govern', 'merchant_store.qualification_update', 'merchant_store', target_store::text, 'merchant-store-audit:'||gov_event.id, coalesce(nullif(btrim(reason_in),''), '采纳店铺资质续期'), jsonb_build_object('store_status', before_store.status), jsonb_build_object('store_status', after_store.status), audit_meta, gov_event.created_at);
  SET CONSTRAINTS public.store_governance_platform_audit_required, public.store_status_governance_event_required, public.store_qualification_governance_event_required IMMEDIATE;
  SET CONSTRAINTS public.store_governance_platform_audit_required, public.store_status_governance_event_required, public.store_qualification_governance_event_required DEFERRED;
 END IF;
 UPDATE public.store_qualification_renewals
 SET status = CASE WHEN decision = 'approve' THEN 'approved' ELSE 'rejected' END,
     reviewed_by = actor, reviewed_at = now(), review_reason = coalesce(nullif(btrim(reason_in),''), CASE WHEN decision='approve' THEN '审核通过并更新店铺资质' ELSE '请补充清晰营业执照后重新提交' END),
     updated_at = now()
 WHERE id = renewal_id RETURNING * INTO updated;
 snap := jsonb_build_object(
  'id', updated.id, 'store_id', updated.store_id, 'entity_type', updated.entity_type, 'entity_name', updated.entity_name,
  'credit_code', updated.credit_code, 'legal_rep_name', updated.legal_rep_name, 'license_file_id', updated.license_file_id,
  'requested_expires_at', updated.requested_expires_at, 'note', updated.note, 'status', updated.status,
  'reviewed_at', updated.reviewed_at, 'review_reason', updated.review_reason, 'created_at', updated.created_at, 'updated_at', updated.updated_at
 );
 INSERT INTO public.platform_admin_audit_events(actor_id, permission, action, resource_type, resource_id, source_event_key, reason, before_state, after_state, metadata)
 VALUES (actor, 'platform.merchant.govern', 'store_renewal.'||decision, 'store_qualification_renewal', renewal_id::text, 'store-renewal-audit:'||actor||':'||idem, coalesce(nullif(btrim(reason_in),''), '店铺资质续期审核'), jsonb_build_object('status', rec.status), snap, jsonb_build_object('fingerprint', fp, 'item', snap));
 RETURN QUERY SELECT 'ok'::text, snap;
END $fn$;

-- product-link-governance.sql
CREATE TABLE IF NOT EXISTS public.store_product_link_policies (
 store_id uuid PRIMARY KEY REFERENCES public.stores(id) ON DELETE CASCADE,
 default_policy text NOT NULL DEFAULT 'buyers_and_authorized'
  CHECK (default_policy IN ('buyers_and_authorized', 'authorized_only', 'open')),
 updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
 version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.store_product_link_policies ENABLE ROW LEVEL SECURITY;
DO $pol$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='public.store_product_link_policies'::regclass AND polname='store_product_link_policies_read') THEN
  CREATE POLICY store_product_link_policies_read ON public.store_product_link_policies FOR SELECT USING (true);
 END IF;
END $pol$;

CREATE TABLE IF NOT EXISTS public.product_link_policy_overrides (
 product_id uuid PRIMARY KEY REFERENCES public.products(id) ON DELETE CASCADE,
 store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
 policy text NOT NULL DEFAULT 'inherit'
  CHECK (policy IN ('inherit', 'buyers_and_authorized', 'authorized_only', 'open', 'disabled')),
 updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_product_link_policy_overrides_store
 ON public.product_link_policy_overrides(store_id);
ALTER TABLE public.product_link_policy_overrides ENABLE ROW LEVEL SECURITY;
DO $pol$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='public.product_link_policy_overrides'::regclass AND polname='product_link_policy_overrides_read') THEN
  CREATE POLICY product_link_policy_overrides_read ON public.product_link_policy_overrides FOR SELECT USING (true);
 END IF;
END $pol$;

CREATE TABLE IF NOT EXISTS public.store_product_link_authorizations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
 product_id uuid REFERENCES public.products(id) ON DELETE CASCADE,
 scope text NOT NULL CHECK (scope IN ('store', 'product')),
 creator_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'revoked')),
 note text NOT NULL DEFAULT '',
 expires_at timestamptz,
 reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
 reviewed_at timestamptz,
 review_reason text,
 version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT store_product_link_auth_scope_check CHECK (
  (scope = 'store' AND product_id IS NULL) OR (scope = 'product' AND product_id IS NOT NULL)
 )
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_store_product_link_auth_active
 ON public.store_product_link_authorizations(
  store_id,
  coalesce(product_id, '00000000-0000-0000-0000-000000000000'::uuid),
  creator_user_id
 )
 WHERE status IN ('pending', 'approved');
CREATE INDEX IF NOT EXISTS idx_store_product_link_auth_store_status
 ON public.store_product_link_authorizations(store_id, status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_store_product_link_auth_creator
 ON public.store_product_link_authorizations(creator_user_id, updated_at DESC, id DESC);
ALTER TABLE public.store_product_link_authorizations ENABLE ROW LEVEL SECURITY;
DO $pol$
BEGIN
 DROP POLICY IF EXISTS store_product_link_auth_creator ON public.store_product_link_authorizations;
 CREATE POLICY store_product_link_auth_creator ON public.store_product_link_authorizations FOR SELECT
  USING (creator_user_id = nullif(current_setting('app.account_id', true), '')::uuid);
END $pol$;

CREATE TABLE IF NOT EXISTS public.store_product_link_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
 actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 action text NOT NULL CHECK (action IN ('policy_update', 'override_update', 'auth_approve', 'auth_reject', 'auth_revoke', 'creation_unlink')),
 target_type text NOT NULL CHECK (target_type IN ('store_policy', 'product_override', 'authorization', 'creation')),
 target_id uuid NOT NULL,
 reason text NOT NULL DEFAULT '',
 source_event_key text UNIQUE,
 request_fingerprint text,
 metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_store_product_link_events_store
 ON public.store_product_link_events(store_id, created_at DESC);
ALTER TABLE public.store_product_link_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION ido_trust.can_link_product(actor uuid, target_product uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 prod record;
 eff_policy text;
 is_member boolean := false;
 has_auth boolean := false;
 is_buyer boolean := false;
BEGIN
 IF actor IS NULL OR target_product IS NULL THEN RETURN false; END IF;
 SELECT p.id, p.store_id, s.owner_id,
        coalesce(sp.default_policy, 'buyers_and_authorized') AS default_policy,
        coalesce(po.policy, 'inherit') AS override_policy
   INTO prod
   FROM public.products p
   JOIN public.stores s ON s.id = p.store_id
   LEFT JOIN public.store_product_link_policies sp ON sp.store_id = s.id
   LEFT JOIN public.product_link_policy_overrides po ON po.product_id = p.id
  WHERE p.id = target_product
    AND p.status = 'active'
    AND p.brand_rights_current
    AND p.ip_rights_current
    AND s.status = 'active'
    AND s.qualification_expires_at IS NOT NULL
    AND s.qualification_expires_at > statement_timestamp()
    AND (
      NOT EXISTS (SELECT 1 FROM public.product_variants va WHERE va.product_id = p.id)
      OR EXISTS (SELECT 1 FROM public.product_variants va WHERE va.product_id = p.id AND coalesce(va.manufacturing_spec->>'sale_paused', 'false') <> 'true')
    );
 IF NOT FOUND THEN RETURN false; END IF;
 is_member := (prod.owner_id = actor)
   OR EXISTS (SELECT 1 FROM public.management_accounts ma WHERE ma.id = actor AND ma.store_id = prod.store_id AND ma.status = 'active');
 IF is_member THEN RETURN true; END IF;
 eff_policy := CASE WHEN prod.override_policy = 'inherit' THEN prod.default_policy ELSE prod.override_policy END;
 IF eff_policy = 'disabled' THEN RETURN false; END IF;
 has_auth := EXISTS (
  SELECT 1 FROM public.store_product_link_authorizations a
  WHERE a.store_id = prod.store_id
    AND a.creator_user_id = actor
    AND a.status = 'approved'
    AND (a.expires_at IS NULL OR a.expires_at > statement_timestamp())
    AND (a.scope = 'store' OR (a.scope = 'product' AND a.product_id = prod.id))
 );
 IF has_auth THEN RETURN true; END IF;
 IF eff_policy = 'open' THEN RETURN true; END IF;
 IF eff_policy = 'buyers_and_authorized' THEN
  is_buyer := EXISTS (
   SELECT 1 FROM public.order_items oi
   JOIN public.orders o ON o.id = oi.order_id
   WHERE oi.product_id = prod.id
     AND o.user_id = actor
     AND o.payment_status = 'paid'
     AND o.status IN ('paid', 'processing', 'shipped', 'completed')
  );
  RETURN is_buyer;
 END IF;
 RETURN false;
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.consumer_linkability(product_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid := nullif(current_setting('app.account_id', true), '')::uuid;
 items jsonb := '[]'::jsonb;
 pid uuid;
 prod record;
 eff_policy text;
 is_member boolean;
 is_buyer boolean;
 has_auth boolean;
 latest_auth text;
 can_link_v boolean;
 reason_v text;
 can_req_v boolean;
 seen uuid[] := '{}'::uuid[];
BEGIN
 IF actor IS NULL OR product_ids IS NULL OR cardinality(product_ids) = 0 THEN RETURN '[]'::jsonb; END IF;
 FOREACH pid IN ARRAY product_ids LOOP
  EXIT WHEN cardinality(seen) >= 50;
  IF pid IS NULL OR pid = ANY(seen) THEN CONTINUE; END IF;
  seen := array_append(seen, pid);
  SELECT p.id, p.store_id, s.name AS store_name, p.name AS product_name, s.owner_id,
         (p.status = 'active' AND s.status = 'active' AND p.brand_rights_current AND p.ip_rights_current
          AND s.qualification_expires_at IS NOT NULL
          AND s.qualification_expires_at > statement_timestamp()
          AND (
            NOT EXISTS (SELECT 1 FROM public.product_variants va WHERE va.product_id = p.id)
            OR EXISTS (SELECT 1 FROM public.product_variants va WHERE va.product_id = p.id AND coalesce(va.manufacturing_spec->>'sale_paused', 'false') <> 'true')
          )) AS available,
         coalesce(sp.default_policy, 'buyers_and_authorized') AS default_policy,
         coalesce(po.policy, 'inherit') AS override_policy
    INTO prod
    FROM public.products p
    JOIN public.stores s ON s.id = p.store_id
    LEFT JOIN public.store_product_link_policies sp ON sp.store_id = s.id
    LEFT JOIN public.product_link_policy_overrides po ON po.product_id = p.id
   WHERE p.id = pid;
  IF NOT FOUND THEN
   items := items || jsonb_build_array(jsonb_build_object(
    'product_id', pid, 'store_id', NULL, 'store_name', NULL, 'product_name', NULL,
    'effective_policy', 'buyers_and_authorized', 'can_link', false, 'reason', 'product_unavailable',
    'can_request_authorization', false, 'auth_status', NULL, 'is_verified_buyer', false, 'is_store_member', false
   ));
   CONTINUE;
  END IF;
  eff_policy := CASE WHEN prod.override_policy = 'inherit' THEN prod.default_policy ELSE prod.override_policy END;
  is_member := (prod.owner_id = actor)
    OR EXISTS (SELECT 1 FROM public.management_accounts ma WHERE ma.id = actor AND ma.store_id = prod.store_id AND ma.status = 'active');
  is_buyer := EXISTS (
   SELECT 1 FROM public.order_items oi JOIN public.orders o ON o.id = oi.order_id
   WHERE oi.product_id = prod.id AND o.user_id = actor AND o.payment_status = 'paid'
     AND o.status IN ('paid', 'processing', 'shipped', 'completed')
  );
  has_auth := EXISTS (
   SELECT 1 FROM public.store_product_link_authorizations a
   WHERE a.store_id = prod.store_id AND a.creator_user_id = actor AND a.status = 'approved'
     AND (a.expires_at IS NULL OR a.expires_at > statement_timestamp())
     AND (a.scope = 'store' OR (a.scope = 'product' AND a.product_id = prod.id))
  );
  SELECT a.status INTO latest_auth
    FROM public.store_product_link_authorizations a
   WHERE a.store_id = prod.store_id AND a.creator_user_id = actor
     AND (a.scope = 'store' OR (a.scope = 'product' AND a.product_id = prod.id))
     AND (a.status <> 'approved' OR a.expires_at IS NULL OR a.expires_at > statement_timestamp())
   ORDER BY CASE a.status WHEN 'approved' THEN 0 WHEN 'pending' THEN 1 WHEN 'rejected' THEN 2 ELSE 3 END,
            a.updated_at DESC
   LIMIT 1;
  IF NOT prod.available THEN
   can_link_v := false; reason_v := 'product_unavailable'; can_req_v := false;
  ELSIF is_member THEN
   can_link_v := true; reason_v := 'store_owner_or_staff'; can_req_v := false;
  ELSIF eff_policy = 'disabled' THEN
   can_link_v := false; reason_v := 'product_disabled'; can_req_v := false;
  ELSIF has_auth THEN
   can_link_v := true; reason_v := 'authorized'; can_req_v := false;
  ELSIF eff_policy = 'open' THEN
   can_link_v := true; reason_v := 'open_policy'; can_req_v := false;
  ELSIF eff_policy = 'buyers_and_authorized' AND is_buyer THEN
   can_link_v := true; reason_v := 'verified_buyer'; can_req_v := false;
  ELSE
   can_link_v := false; reason_v := 'requires_authorization'; can_req_v := true;
  END IF;
  items := items || jsonb_build_array(jsonb_build_object(
   'product_id', prod.id, 'store_id', prod.store_id, 'store_name', prod.store_name, 'product_name', prod.product_name,
   'effective_policy', eff_policy, 'can_link', can_link_v, 'reason', reason_v,
   'can_request_authorization', can_req_v, 'auth_status', latest_auth,
   'is_verified_buyer', is_buyer, 'is_store_member', is_member
  ));
 END LOOP;
 RETURN items;
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.consumer_list_link_requests()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid := nullif(current_setting('app.account_id', true), '')::uuid;
BEGIN
 IF actor IS NULL THEN RETURN '[]'::jsonb; END IF;
 RETURN COALESCE((
  SELECT jsonb_agg(jsonb_build_object(
   'id', a.id, 'store_id', a.store_id, 'store_name', s.name,
   'product_id', a.product_id, 'product_name', p.name,
   'scope', a.scope, 'status', a.status, 'note', a.note,
   'expires_at', a.expires_at, 'reviewed_at', a.reviewed_at, 'review_reason', a.review_reason,
   'version', a.version, 'created_at', a.created_at, 'updated_at', a.updated_at
  ) ORDER BY a.updated_at DESC, a.id DESC)
  FROM public.store_product_link_authorizations a
  JOIN public.stores s ON s.id = a.store_id
  LEFT JOIN public.products p ON p.id = a.product_id
  WHERE a.creator_user_id = actor
 ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.consumer_request_product_link(
 target_store uuid, target_product uuid, scope_in text, note_in text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid := nullif(current_setting('app.account_id', true), '')::uuid;
 shop public.stores%ROWTYPE;
 prod public.products%ROWTYPE;
 prod_override text;
 existing_row public.store_product_link_authorizations%ROWTYPE;
 created public.store_product_link_authorizations%ROWTYPE;
 clean_product uuid := CASE WHEN scope_in = 'store' THEN NULL ELSE target_product END;
BEGIN
 IF actor IS NULL OR target_store IS NULL OR scope_in NOT IN ('store', 'product') THEN RAISE invalid_parameter_value; END IF;
 IF scope_in = 'product' AND clean_product IS NULL THEN RAISE invalid_parameter_value; END IF;
 PERFORM 1 FROM public.profiles p WHERE p.id = actor AND p.account_domain = 'consumer' AND p.account_status = 'active';
 IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_INACTIVE' USING ERRCODE='P4212'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.user_identity_verifications v WHERE v.user_id = actor AND v.status = 'approved')
    OR NOT EXISTS (SELECT 1 FROM public.creator_certifications c WHERE c.user_id = actor AND c.status = 'approved') THEN
  RAISE EXCEPTION 'PRODUCT_LINK_CREATOR_REQUIRED' USING ERRCODE='P4251';
 END IF;
 SELECT * INTO shop FROM public.stores s WHERE s.id = target_store AND s.status = 'active' AND s.qualification_expires_at IS NOT NULL AND s.qualification_expires_at > statement_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'PRODUCT_LINK_STORE_NOT_FOUND' USING ERRCODE='P4252'; END IF;
 IF shop.owner_id = actor OR EXISTS (SELECT 1 FROM public.management_accounts ma WHERE ma.id = actor AND ma.store_id = shop.id AND ma.status = 'active') THEN
  RAISE EXCEPTION 'PRODUCT_LINK_SELF_STORE' USING ERRCODE='P4257';
 END IF;
 IF scope_in = 'product' THEN
  SELECT * INTO prod FROM public.products p
   WHERE p.id = clean_product AND p.store_id = target_store AND p.status = 'active'
     AND p.brand_rights_current AND p.ip_rights_current
     AND (
       NOT EXISTS (SELECT 1 FROM public.product_variants va WHERE va.product_id = p.id)
       OR EXISTS (SELECT 1 FROM public.product_variants va WHERE va.product_id = p.id AND coalesce(va.manufacturing_spec->>'sale_paused', 'false') <> 'true')
     );
  IF NOT FOUND THEN RAISE EXCEPTION 'PRODUCT_LINK_PRODUCT_NOT_FOUND' USING ERRCODE='P4253'; END IF;
  SELECT po.policy INTO prod_override FROM public.product_link_policy_overrides po WHERE po.product_id = clean_product;
  IF prod_override = 'disabled' THEN RAISE EXCEPTION 'PRODUCT_LINK_PRODUCT_DISABLED' USING ERRCODE='P4256'; END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('product-link-req:'||target_store::text||':'||actor::text, 0));
 IF EXISTS (
  SELECT 1 FROM public.store_product_link_authorizations a
  WHERE a.store_id = target_store AND a.creator_user_id = actor AND a.status = 'approved'
    AND (a.expires_at IS NULL OR a.expires_at > statement_timestamp())
    AND (a.scope = 'store' OR (scope_in = 'product' AND a.product_id = clean_product))
 ) THEN
  RAISE EXCEPTION 'PRODUCT_LINK_ALREADY_APPROVED' USING ERRCODE='P4254';
 END IF;
 SELECT * INTO existing_row FROM public.store_product_link_authorizations a
 WHERE a.store_id = target_store
   AND coalesce(a.product_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(clean_product, '00000000-0000-0000-0000-000000000000'::uuid)
   AND a.creator_user_id = actor
   AND a.status IN ('pending', 'approved')
 LIMIT 1 FOR UPDATE;
 IF FOUND THEN
  IF existing_row.status = 'approved' AND (existing_row.expires_at IS NULL OR existing_row.expires_at > statement_timestamp()) THEN
   RAISE EXCEPTION 'PRODUCT_LINK_ALREADY_APPROVED' USING ERRCODE='P4254';
  ELSIF existing_row.status = 'pending' THEN
   RAISE EXCEPTION 'PRODUCT_LINK_ALREADY_PENDING' USING ERRCODE='P4255';
  ELSE
   UPDATE public.store_product_link_authorizations SET status = 'revoked', updated_at = now() WHERE id = existing_row.id;
  END IF;
 END IF;
 INSERT INTO public.store_product_link_authorizations(store_id, product_id, scope, creator_user_id, status, note)
 VALUES (target_store, clean_product, scope_in, actor, 'pending', coalesce(note_in, ''))
 RETURNING * INTO created;
 RETURN jsonb_build_object(
  'id', created.id, 'store_id', created.store_id, 'store_name', shop.name,
  'product_id', created.product_id, 'product_name', CASE WHEN scope_in = 'product' THEN prod.name ELSE NULL END,
  'scope', created.scope, 'status', created.status, 'note', created.note,
  'expires_at', created.expires_at, 'reviewed_at', created.reviewed_at, 'review_reason', created.review_reason,
  'version', created.version, 'created_at', created.created_at, 'updated_at', created.updated_at
 );
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.store_get_link_settings()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 scope_v text := current_setting('ido.book.scope', true);
 shop uuid;
 pol public.store_product_link_policies%ROWTYPE;
 def_pol text := 'buyers_and_authorized';
 pending_n integer := 0;
 active_n integer := 0;
 linked_n integer := 0;
 prods jsonb := '[]'::jsonb;
BEGIN
 IF scope_v NOT IN ('store.profile.read', 'store.profile.edit') THEN RAISE insufficient_privilege; END IF;
 SELECT a.store_id INTO shop FROM ido_management_ops.actor(scope_v) a;
 IF shop IS NULL THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO pol FROM public.store_product_link_policies WHERE store_id = shop;
 IF FOUND THEN def_pol := pol.default_policy; END IF;
 SELECT count(*)::integer INTO pending_n FROM public.store_product_link_authorizations WHERE store_id = shop AND status = 'pending';
 SELECT count(*)::integer INTO active_n FROM public.store_product_link_authorizations WHERE store_id = shop AND status = 'approved' AND (expires_at IS NULL OR expires_at > statement_timestamp());
 SELECT count(*)::integer INTO linked_n
   FROM public.creation_projects c
  WHERE c.publication_status IN ('published', 'pending_review')
    AND EXISTS (SELECT 1 FROM public.products p WHERE p.store_id = shop AND p.id = ANY(c.related_product_ids));
 SELECT COALESCE(jsonb_agg(jsonb_build_object(
  'product_id', p.id,
  'name', p.name,
  'cover_url', p.cover_url,
  'status', p.status,
  'override_policy', coalesce(po.policy, 'inherit'),
  'effective_policy', CASE WHEN coalesce(po.policy, 'inherit') = 'inherit' THEN def_pol ELSE po.policy END,
  'linked_creation_count', (
   SELECT count(*)::integer FROM public.creation_projects c
   WHERE c.publication_status IN ('published', 'pending_review') AND p.id = ANY(c.related_product_ids)
  )
 ) ORDER BY p.updated_at DESC, p.id DESC), '[]'::jsonb)
 INTO prods
 FROM public.products p
 LEFT JOIN public.product_link_policy_overrides po ON po.product_id = p.id
 WHERE p.store_id = shop AND p.status <> 'archived';
 RETURN jsonb_build_object(
  'store_id', shop,
  'default_policy', def_pol,
  'version', coalesce(pol.version, 1),
  'updated_at', pol.updated_at,
  'pending_request_count', pending_n,
  'active_authorization_count', active_n,
  'linked_creation_count', linked_n,
  'products', prods
 );
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.store_set_link_policy(policy_in text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid;
 shop uuid;
BEGIN
 SELECT a.actor_id, a.store_id INTO actor, shop FROM ido_management_ops.actor('store.profile.edit') a;
 IF actor IS NULL OR shop IS NULL THEN RAISE insufficient_privilege; END IF;
 IF policy_in NOT IN ('buyers_and_authorized', 'authorized_only', 'open') THEN RAISE invalid_parameter_value; END IF;
 INSERT INTO public.store_product_link_policies(store_id, default_policy, updated_by, version, updated_at)
 VALUES (shop, policy_in, actor, 1, now())
 ON CONFLICT (store_id) DO UPDATE
 SET default_policy = excluded.default_policy, updated_by = actor,
     version = public.store_product_link_policies.version + 1, updated_at = now();
 INSERT INTO public.store_product_link_events(store_id, actor_id, action, target_type, target_id, reason, metadata)
 VALUES (shop, actor, 'policy_update', 'store_policy', shop, '更新店铺默认商品关联策略', jsonb_build_object('default_policy', policy_in));
 RETURN ido_trust.store_get_link_settings();
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.store_set_product_link_override(target_product uuid, policy_in text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid;
 shop uuid;
BEGIN
 SELECT a.actor_id, a.store_id INTO actor, shop FROM ido_management_ops.actor('store.profile.edit') a;
 IF actor IS NULL OR shop IS NULL THEN RAISE insufficient_privilege; END IF;
 IF target_product IS NULL OR policy_in NOT IN ('inherit', 'buyers_and_authorized', 'authorized_only', 'open', 'disabled') THEN RAISE invalid_parameter_value; END IF;
 PERFORM 1 FROM public.products p WHERE p.id = target_product AND p.store_id = shop;
 IF NOT FOUND THEN RAISE EXCEPTION 'PRODUCT_LINK_PRODUCT_NOT_FOUND' USING ERRCODE='P4253'; END IF;
 INSERT INTO public.product_link_policy_overrides(product_id, store_id, policy, updated_by, updated_at)
 VALUES (target_product, shop, policy_in, actor, now())
 ON CONFLICT (product_id) DO UPDATE
 SET policy = excluded.policy, updated_by = actor, updated_at = now();
 INSERT INTO public.store_product_link_events(store_id, actor_id, action, target_type, target_id, reason, metadata)
 VALUES (shop, actor, 'override_update', 'product_override', target_product, '更新单品关联策略', jsonb_build_object('policy', policy_in));
 RETURN ido_trust.store_get_link_settings();
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.store_list_link_authorizations_page(
 status_filter text DEFAULT 'pending',
 search_q text DEFAULT '',
 cursor_at timestamptz DEFAULT NULL,
 cursor_id uuid DEFAULT NULL,
 max_rows integer DEFAULT 50
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 shop uuid;
 page_limit integer := greatest(1, least(coalesce(max_rows, 50), 100));
 q_norm text := lower(btrim(coalesce(search_q, '')));
 raw_rows jsonb := '[]'::jsonb;
 total_fetched integer := 0;
 has_more_v boolean := false;
 page_items jsonb := '[]'::jsonb;
 last_at text := NULL;
 last_id text := NULL;
BEGIN
 SELECT a.store_id INTO shop FROM ido_management_ops.actor('store.profile.read') a;
 IF shop IS NULL THEN RAISE insufficient_privilege; END IF;
 WITH fetched AS (
  SELECT
   jsonb_build_object(
    'id', a.id, 'store_id', a.store_id, 'product_id', a.product_id, 'product_name', pr.name,
    'scope', a.scope, 'creator_user_id', a.creator_user_id,
    'creator_display_name', coalesce(pf.display_name, 'IDO 创作者'),
    'creator_avatar_url', pf.avatar_url,
    'creator_title', cc.display_title,
    'creator_specialties', coalesce(to_jsonb(cc.specialties), '[]'::jsonb),
    'creator_real_name_verified', EXISTS(SELECT 1 FROM public.user_identity_verifications v WHERE v.user_id = a.creator_user_id AND v.status = 'approved'),
    'creator_certified', (cc.id IS NOT NULL),
    'creator_published_works', (SELECT count(*)::integer FROM public.creation_projects c WHERE c.user_id = a.creator_user_id AND c.publication_status = 'published'),
    'status', a.status, 'note', a.note, 'expires_at', a.expires_at,
    'reviewed_at', a.reviewed_at, 'review_reason', a.review_reason,
    'version', a.version, 'created_at', a.created_at, 'updated_at', a.updated_at
   ) AS item,
   to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at_iso,
   a.created_at,
   a.id,
   row_number() OVER (ORDER BY a.created_at DESC, a.id DESC) AS rn
  FROM public.store_product_link_authorizations a
  JOIN public.profiles pf ON pf.id = a.creator_user_id
  LEFT JOIN public.products pr ON pr.id = a.product_id
  LEFT JOIN LATERAL (
   SELECT c.id, c.display_title, c.specialties
   FROM public.creator_certifications c
   WHERE c.user_id = a.creator_user_id AND c.status = 'approved'
   ORDER BY c.reviewed_at DESC NULLS LAST LIMIT 1
  ) cc ON true
  WHERE a.store_id = shop
    AND (status_filter = 'all' OR a.status = status_filter)
    AND (
      q_norm = ''
      OR strpos(lower(coalesce(pf.display_name, '')), q_norm) > 0
      OR strpos(lower(coalesce(pr.name, '')), q_norm) > 0
      OR strpos(lower(coalesce(cc.display_title, '')), q_norm) > 0
      OR strpos(lower(coalesce(a.note, '')), q_norm) > 0
      OR strpos(lower(a.id::text), q_norm) > 0
      OR strpos(lower(a.creator_user_id::text), q_norm) > 0
    )
    AND (cursor_at IS NULL OR cursor_id IS NULL OR (a.created_at, a.id) < (cursor_at, cursor_id))
  ORDER BY a.created_at DESC, a.id DESC
  LIMIT page_limit + 1
 )
 SELECT
  count(*)::integer,
  coalesce(jsonb_agg(item ORDER BY rn) FILTER (WHERE rn <= page_limit), '[]'::jsonb),
  (SELECT f.cursor_at_iso FROM fetched f WHERE f.rn = page_limit),
  (SELECT f.id::text FROM fetched f WHERE f.rn = page_limit)
 INTO total_fetched, page_items, last_at, last_id
 FROM fetched;
 has_more_v := total_fetched > page_limit;
 RETURN jsonb_build_object(
  'items', page_items,
  'has_more', has_more_v,
  'next_cursor_at', CASE WHEN has_more_v THEN last_at ELSE NULL END,
  'next_cursor_id', CASE WHEN has_more_v THEN last_id ELSE NULL END
 );
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.store_list_link_authorizations(status_filter text DEFAULT 'pending')
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
 SELECT coalesce(ido_trust.store_list_link_authorizations_page(status_filter, '', NULL, NULL, 100)->'items', '[]'::jsonb);
$fn$;

CREATE OR REPLACE FUNCTION ido_trust.store_review_link_authorization(
 auth_id uuid, decision text, reason_in text, expires_days integer, expected_ver integer, idem uuid, fp text
) RETURNS TABLE(outcome text, item jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid;
 shop uuid;
 shop_name text;
 rec public.store_product_link_authorizations%ROWTYPE;
 updated public.store_product_link_authorizations%ROWTYPE;
 prior public.store_product_link_events%ROWTYPE;
 audit_key text;
 next_status text;
 exp_ts timestamptz;
 snap jsonb;
 prod_name text;
 pf_name text;
 pf_avatar text;
 cc_title text;
 cc_specs text[];
BEGIN
 SELECT a.actor_id, a.store_id INTO actor, shop FROM ido_management_ops.actor('store.profile.edit') a;
 IF actor IS NULL OR shop IS NULL THEN RAISE insufficient_privilege; END IF;
 IF auth_id IS NULL OR decision NOT IN ('approve', 'reject', 'revoke') OR idem IS NULL OR coalesce(fp,'') !~ '^[a-f0-9]{64}$'
    OR (expires_days IS NOT NULL AND expires_days NOT BETWEEN 1 AND 1095) THEN
  RAISE invalid_parameter_value;
 END IF;
 audit_key := 'store-product-link-review:'||shop::text||':'||actor::text||':'||idem::text;
 PERFORM pg_advisory_xact_lock(hashtextextended(audit_key, 0));
 SELECT * INTO prior FROM public.store_product_link_events e WHERE e.source_event_key = audit_key;
 IF FOUND THEN
  IF prior.request_fingerprint IS DISTINCT FROM fp THEN RETURN QUERY SELECT 'conflict'::text, NULL::jsonb;
  ELSE RETURN QUERY SELECT 'replay'::text, prior.metadata->'item'; END IF;
  RETURN;
 END IF;
 SELECT * INTO rec FROM public.store_product_link_authorizations a WHERE a.id = auth_id AND a.store_id = shop FOR UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text, NULL::jsonb; RETURN; END IF;
 IF rec.version <> expected_ver THEN RETURN QUERY SELECT 'stale'::text, NULL::jsonb; RETURN; END IF;
 IF (decision IN ('approve', 'reject') AND rec.status <> 'pending')
    OR (decision = 'revoke' AND rec.status <> 'approved') THEN
  RETURN QUERY SELECT 'state'::text, NULL::jsonb; RETURN;
 END IF;
 next_status := CASE decision WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'revoked' END;
 exp_ts := CASE WHEN decision = 'approve' AND expires_days IS NOT NULL THEN now() + make_interval(days => expires_days) ELSE NULL END;
 UPDATE public.store_product_link_authorizations
 SET status = next_status,
     expires_at = CASE WHEN decision = 'approve' THEN exp_ts ELSE expires_at END,
     reviewed_by = actor,
     reviewed_at = now(),
     review_reason = nullif(btrim(coalesce(reason_in, '')), ''),
     version = version + 1,
     updated_at = now()
 WHERE id = auth_id RETURNING * INTO updated;
 SELECT s.name INTO shop_name FROM public.stores s WHERE s.id = shop;
 SELECT p.name INTO prod_name FROM public.products p WHERE p.id = updated.product_id;
 SELECT pf.display_name, pf.avatar_url INTO pf_name, pf_avatar FROM public.profiles pf WHERE pf.id = updated.creator_user_id;
 SELECT c.display_title, c.specialties INTO cc_title, cc_specs FROM public.creator_certifications c
  WHERE c.user_id = updated.creator_user_id AND c.status = 'approved' ORDER BY c.reviewed_at DESC NULLS LAST LIMIT 1;
 snap := jsonb_build_object(
  'id', updated.id, 'store_id', updated.store_id, 'product_id', updated.product_id, 'product_name', prod_name,
  'scope', updated.scope, 'creator_user_id', updated.creator_user_id,
  'creator_display_name', coalesce(pf_name, 'IDO 创作者'), 'creator_avatar_url', pf_avatar,
  'creator_title', cc_title, 'creator_specialties', coalesce(to_jsonb(cc_specs), '[]'::jsonb),
  'creator_real_name_verified', EXISTS(SELECT 1 FROM public.user_identity_verifications v WHERE v.user_id = updated.creator_user_id AND v.status = 'approved'),
  'creator_certified', (cc_title IS NOT NULL),
  'creator_published_works', (SELECT count(*)::integer FROM public.creation_projects c WHERE c.user_id = updated.creator_user_id AND c.publication_status = 'published'),
  'status', updated.status, 'note', updated.note, 'expires_at', updated.expires_at,
  'reviewed_at', updated.reviewed_at, 'review_reason', updated.review_reason,
  'version', updated.version, 'created_at', updated.created_at, 'updated_at', updated.updated_at
 );
 INSERT INTO public.store_product_link_events(store_id, actor_id, action, target_type, target_id, reason, source_event_key, request_fingerprint, metadata)
 VALUES (shop, actor, 'auth_'||decision, 'authorization', auth_id, coalesce(reason_in, ''), audit_key, fp, jsonb_build_object('item', snap));
 INSERT INTO public.commerce_outbox(event_key, event_type, aggregate_type, aggregate_id, user_id, payload)
 VALUES ('product-link-auth-notice:'||auth_id::text||':'||updated.version::text, 'notification.trust.product_link', 'store_product_link_authorization', auth_id, updated.creator_user_id,
  jsonb_build_object(
   'type', 'account',
   'title', CASE decision WHEN 'approve' THEN '店铺商品关联授权已通过' WHEN 'reject' THEN '店铺商品关联授权未通过' ELSE '店铺商品关联授权已撤销' END,
   'body', CASE decision
     WHEN 'approve' THEN '店铺「'||coalesce(shop_name,'合作店铺')||'」已通过您的'||CASE WHEN updated.scope='store' THEN '全店' ELSE '单品「'||coalesce(prod_name,'商品')||'」' END||'关联授权申请，现在可在发布作品时直接关联。'
     WHEN 'reject' THEN '店铺「'||coalesce(shop_name,'合作店铺')||'」未通过您的关联授权申请：'||coalesce(nullif(btrim(reason_in),''),'暂不符合合作要求')
     ELSE '店铺「'||coalesce(shop_name,'合作店铺')||'」已撤销您的商品关联授权：'||coalesce(nullif(btrim(reason_in),''),'授权合作已结束')
   END,
   'data', jsonb_build_object('authorization_id', auth_id, 'store_id', shop, 'product_id', updated.product_id, 'status', next_status)
  ))
 ON CONFLICT (event_key) DO NOTHING;
 RETURN QUERY SELECT 'ok'::text, snap;
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.store_list_linked_creations_page(
 search_q text DEFAULT '',
 cursor_at timestamptz DEFAULT NULL,
 cursor_id uuid DEFAULT NULL,
 cursor_is_null boolean DEFAULT false,
 max_rows integer DEFAULT 50
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 shop uuid;
 shop_owner uuid;
 page_limit integer := greatest(1, least(coalesce(max_rows, 50), 100));
 q_norm text := lower(btrim(coalesce(search_q, '')));
 total_fetched integer := 0;
 has_more_v boolean := false;
 page_items jsonb := '[]'::jsonb;
 last_at text := NULL;
 last_id text := NULL;
BEGIN
 SELECT a.store_id INTO shop FROM ido_management_ops.actor('store.profile.read') a;
 IF shop IS NULL THEN RAISE insufficient_privilege; END IF;
 SELECT s.owner_id INTO shop_owner FROM public.stores s WHERE s.id = shop;
 WITH fetched AS (
  SELECT
   jsonb_build_object(
    'creation_id', c.id,
    'title', coalesce(nullif(btrim(c.public_title), ''), nullif(btrim(c.title), ''), '未命名作品'),
    'cover_url', c.cover_asset_ref,
    'author_id', c.user_id,
    'author_name', coalesce(pf.display_name, 'IDO 创作者'),
    'published_at', c.published_at,
    'store_products', (
     SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) ORDER BY p.name), '[]'::jsonb)
     FROM public.products p
     WHERE p.store_id = shop AND p.id = ANY(c.related_product_ids)
    ),
    'link_source', CASE
     WHEN c.user_id = shop_owner OR EXISTS (SELECT 1 FROM public.management_accounts ma WHERE ma.id = c.user_id AND ma.store_id = shop AND ma.status = 'active') THEN 'store_member'
     WHEN EXISTS (
      SELECT 1 FROM public.store_product_link_authorizations a
      WHERE a.store_id = shop AND a.creator_user_id = c.user_id AND a.status = 'approved'
        AND (a.expires_at IS NULL OR a.expires_at > statement_timestamp())
        AND (a.scope = 'store' OR a.product_id = ANY(c.related_product_ids))
     ) THEN 'authorized'
     WHEN EXISTS (
      SELECT 1 FROM public.order_items oi JOIN public.orders o ON o.id = oi.order_id JOIN public.products p ON p.id = oi.product_id
      WHERE p.store_id = shop AND p.id = ANY(c.related_product_ids) AND o.user_id = c.user_id
        AND o.payment_status = 'paid' AND o.status IN ('paid','processing','shipped','completed')
     ) THEN 'verified_buyer'
     ELSE 'open_or_legacy'
    END
   ) AS item,
   CASE WHEN c.published_at IS NOT NULL THEN to_char(c.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') ELSE NULL END AS cursor_at_iso,
   c.id,
   row_number() OVER (ORDER BY c.published_at DESC NULLS LAST, c.id DESC) AS rn
  FROM public.creation_projects c
  LEFT JOIN public.profiles pf ON pf.id = c.user_id
  WHERE c.publication_status IN ('published', 'pending_review')
    AND EXISTS (SELECT 1 FROM public.products p WHERE p.store_id = shop AND p.id = ANY(c.related_product_ids))
    AND (
      q_norm = ''
      OR strpos(lower(coalesce(c.public_title, '')), q_norm) > 0
      OR strpos(lower(coalesce(c.title, '')), q_norm) > 0
      OR strpos(lower(coalesce(pf.display_name, '')), q_norm) > 0
      OR strpos(lower(c.id::text), q_norm) > 0
      OR EXISTS (
        SELECT 1 FROM public.products p2
        WHERE p2.store_id = shop AND p2.id = ANY(c.related_product_ids) AND strpos(lower(coalesce(p2.name, '')), q_norm) > 0
      )
    )
    AND (
      cursor_id IS NULL
      OR (cursor_is_null AND c.published_at IS NULL AND c.id < cursor_id)
      OR (NOT cursor_is_null AND cursor_at IS NOT NULL AND (c.published_at IS NULL OR (c.published_at, c.id) < (cursor_at, cursor_id)))
    )
  ORDER BY c.published_at DESC NULLS LAST, c.id DESC
  LIMIT page_limit + 1
 )
 SELECT
  count(*)::integer,
  coalesce(jsonb_agg(item ORDER BY rn) FILTER (WHERE rn <= page_limit), '[]'::jsonb),
  (SELECT f.cursor_at_iso FROM fetched f WHERE f.rn = page_limit),
  (SELECT f.id::text FROM fetched f WHERE f.rn = page_limit)
 INTO total_fetched, page_items, last_at, last_id
 FROM fetched;
 has_more_v := total_fetched > page_limit;
 RETURN jsonb_build_object(
  'items', page_items,
  'has_more', has_more_v,
  'next_cursor_at', CASE WHEN has_more_v THEN last_at ELSE NULL END,
  'next_cursor_id', CASE WHEN has_more_v THEN last_id ELSE NULL END
 );
END $fn$;

CREATE OR REPLACE FUNCTION ido_trust.store_list_linked_creations(max_rows integer DEFAULT 50)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
 SELECT coalesce(ido_trust.store_list_linked_creations_page('', NULL, NULL, false, max_rows)->'items', '[]'::jsonb);
$fn$;

CREATE OR REPLACE FUNCTION ido_trust.store_unlink_creation_products(
 target_creation uuid, reason_in text, idem uuid, fp text
) RETURNS TABLE(outcome text, payload jsonb) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
 actor uuid;
 shop uuid;
 shop_name text;
 prior public.store_product_link_events%ROWTYPE;
 work_row public.creation_projects%ROWTYPE;
 removed_ids uuid[];
 remaining_ids uuid[];
 audit_key text;
 res jsonb;
BEGIN
 SELECT a.actor_id, a.store_id INTO actor, shop FROM ido_management_ops.actor('store.profile.edit') a;
 IF actor IS NULL OR shop IS NULL THEN RAISE insufficient_privilege; END IF;
 IF target_creation IS NULL OR idem IS NULL OR coalesce(fp,'') !~ '^[a-f0-9]{64}$' THEN RAISE invalid_parameter_value; END IF;
 audit_key := 'store-product-link-unlink:'||shop::text||':'||actor::text||':'||idem::text;
 PERFORM pg_advisory_xact_lock(hashtextextended(audit_key, 0));
 SELECT * INTO prior FROM public.store_product_link_events e WHERE e.source_event_key = audit_key;
 IF FOUND THEN
  IF prior.request_fingerprint IS DISTINCT FROM fp THEN RETURN QUERY SELECT 'conflict'::text, NULL::jsonb;
  ELSE RETURN QUERY SELECT 'replay'::text, prior.metadata; END IF;
  RETURN;
 END IF;
 SELECT * INTO work_row FROM public.creation_projects c
  WHERE c.id = target_creation
    AND c.publication_status IN ('published', 'pending_review')
    AND c.visibility = 'public'
  FOR UPDATE;
 IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text, NULL::jsonb; RETURN; END IF;
 SELECT coalesce(array_agg(r.pid ORDER BY r.ord) FILTER (WHERE p.store_id = shop), '{}'::uuid[]),
        coalesce(array_agg(r.pid ORDER BY r.ord) FILTER (WHERE p.store_id IS DISTINCT FROM shop), '{}'::uuid[])
   INTO removed_ids, remaining_ids
   FROM unnest(coalesce(work_row.related_product_ids, '{}'::uuid[])) WITH ORDINALITY r(pid, ord)
   LEFT JOIN public.products p ON p.id = r.pid;
 IF cardinality(removed_ids) = 0 THEN
  RETURN QUERY SELECT 'nothing_to_unlink'::text, NULL::jsonb; RETURN;
 END IF;
 UPDATE public.creation_projects SET related_product_ids = remaining_ids, updated_at = now() WHERE id = target_creation;
 SELECT s.name INTO shop_name FROM public.stores s WHERE s.id = shop;
 res := jsonb_build_object('creation_id', target_creation, 'removed_product_ids', to_jsonb(removed_ids));
 INSERT INTO public.store_product_link_events(store_id, actor_id, action, target_type, target_id, reason, source_event_key, request_fingerprint, metadata)
 VALUES (shop, actor, 'creation_unlink', 'creation', target_creation, coalesce(reason_in, ''), audit_key, fp, res);
 INSERT INTO public.commerce_outbox(event_key, event_type, aggregate_type, aggregate_id, user_id, payload)
 VALUES ('product-link-unlink-notice:'||shop::text||':'||target_creation::text||':'||idem::text, 'notification.trust.product_unlink', 'creation_project', target_creation, work_row.user_id,
  jsonb_build_object(
   'type', 'account',
   'title', '作品中的商品关联已被店铺解除',
   'body', '店铺「'||coalesce(shop_name,'相关店铺')||'」已解除作品《'||coalesce(nullif(btrim(work_row.public_title),''), nullif(btrim(work_row.title),''), '未命名作品')||'》对其商品的关联（原因：'||coalesce(nullif(btrim(reason_in),''),'商品授权策略调整')||'），您的作品内容不受影响。',
   'data', jsonb_build_object('creation_id', target_creation, 'store_id', shop, 'removed_product_ids', to_jsonb(removed_ids))
  ))
 ON CONFLICT (event_key) DO NOTHING;
 RETURN QUERY SELECT 'ok'::text, res;
END $fn$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ido_trust FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION ido_trust.evaluate_after_sale_fast_refund_risk(uuid) FROM :"web_role", :"operations_role";
GRANT EXECUTE ON FUNCTION
 ido_trust.consumer_ai_quota_status(),
 ido_trust.consumer_snapshot(),
 ido_trust.consumer_upload_file(text,text,text,integer,text,bytea,text),
 ido_trust.consumer_read_file(uuid),
 ido_trust.consumer_submit_real_name(text,text,text,uuid,uuid,text,text,text,text),
 ido_trust.consumer_submit_real_name(text,text,text,uuid,uuid,text,text,text,text,text,text[]),
 ido_trust.consumer_supplement_real_name_evidence(uuid,uuid),
 ido_trust.consumer_submit_creator(text,text,text[],text),
 ido_trust.public_store_compliance(uuid),
 ido_trust.public_creator_badge(uuid),
 ido_trust.evaluate_checkout_risk(uuid[]),
 ido_trust.evaluate_review_risk(uuid,uuid,integer),
 ido_trust.consumer_linkability(uuid[]),
 ido_trust.consumer_list_link_requests(),
 ido_trust.consumer_request_product_link(uuid,uuid,text,text)
TO :"web_role";

GRANT EXECUTE ON FUNCTION
 ido_trust.store_upload_license(text,text,text,integer,text,bytea,text),
 ido_trust.store_read_file(uuid),
 ido_trust.store_list_renewals(),
 ido_trust.store_submit_renewal(text,text,text,text,uuid,timestamptz,text),
 ido_trust.admin_get_ai_quota(),
 ido_trust.admin_update_ai_quota(integer,integer,integer,text,uuid,text),
 ido_trust.admin_list_real_name(text,integer),
 ido_trust.admin_review_real_name(uuid,text,text,integer,uuid,text),
 ido_trust.admin_list_creator_certs(text,integer),
 ido_trust.admin_review_creator_cert(uuid,text,text,integer,uuid,text),
 ido_trust.admin_read_file(uuid),
 ido_trust.cleanup_orphan_files(integer),
 ido_trust.admin_user_trust(uuid),
 ido_trust.admin_set_user_risk_controls(uuid,boolean,boolean,boolean,text,integer,text,uuid,text),
 ido_trust.admin_list_store_renewals(uuid),
 ido_trust.admin_review_store_renewal(uuid,uuid,text,text,uuid,text),
 ido_trust.store_get_link_settings(),
 ido_trust.store_set_link_policy(text),
 ido_trust.store_set_product_link_override(uuid,text),
 ido_trust.store_list_link_authorizations(text),
 ido_trust.store_list_link_authorizations_page(text,text,timestamptz,uuid,integer),
 ido_trust.store_review_link_authorization(uuid,text,text,integer,integer,uuid,text),
 ido_trust.store_list_linked_creations(integer),
 ido_trust.store_list_linked_creations_page(text,timestamptz,uuid,boolean,integer),
 ido_trust.store_unlink_creation_products(uuid,text,uuid,text)
TO :"operations_role";

DO $grant_owners$
BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ido_consumer_checkout_owner') THEN
  GRANT USAGE ON SCHEMA ido_trust TO ido_consumer_checkout_owner;
  GRANT EXECUTE ON FUNCTION ido_trust.evaluate_checkout_risk(uuid[]) TO ido_consumer_checkout_owner;
 END IF;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ido_consumer_write_owner') THEN
  GRANT USAGE ON SCHEMA ido_trust TO ido_consumer_write_owner;
  GRANT EXECUTE ON FUNCTION ido_trust.evaluate_review_risk(uuid,uuid,integer) TO ido_consumer_write_owner;
  GRANT EXECUTE ON FUNCTION ido_trust.can_link_product(uuid,uuid) TO ido_consumer_write_owner;
 END IF;
END $grant_owners$;
COMMIT;
