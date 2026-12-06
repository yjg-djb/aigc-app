\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.preview_db',:'expected_db',true),set_config('ido.preview_web',:'web_role',true),set_config('ido.preview_worker',:'ai_worker_role',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.preview_db') OR NOT EXISTS(
   SELECT FROM ido_agent_runtime.binding WHERE web_role=current_setting('ido.preview_web') AND worker_role=current_setting('ido.preview_worker'))
 OR to_regprocedure('ido_agent_execution.assert_lease(uuid,uuid,text,text,text,integer,boolean)') IS NULL
 OR EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_material_preview' AND
   (nspowner<>current_user::regrole OR obj_description(oid,'pg_namespace') IS DISTINCT FROM 'IDO scoped material preview v1'))
 THEN RAISE EXCEPTION 'Invalid material preview release binding'; END IF;
END $guard$;
CREATE SCHEMA IF NOT EXISTS ido_material_preview;
COMMENT ON SCHEMA ido_material_preview IS 'IDO scoped material preview v1';
REVOKE ALL ON SCHEMA ido_material_preview FROM PUBLIC;
CREATE OR REPLACE FUNCTION ido_material_preview.fields(m public.creative_materials) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT jsonb_build_object('id',m.id,'owner_id',m.owner_id,'name',m.name,'content_type',m.content_type,'byte_length',m.byte_length,
   'md5',m.md5,'sha256',m.sha256,'state',m.state,'object_key',m.object_key,'public_url',m.public_url);
$sql$;
CREATE OR REPLACE FUNCTION ido_material_preview.allowed(actor uuid,asset uuid) RETURNS SETOF public.creative_materials
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT m.* FROM public.creative_materials m JOIN public.profiles p ON p.id=actor AND p.account_domain='consumer' AND p.account_status='active'
 WHERE m.id=asset AND m.state='ready' AND (m.owner_id=actor OR EXISTS(SELECT FROM public.platform_ip_materials ip
   WHERE ip.material_id=m.id AND ip.enabled AND ip.rights_expires_at>clock_timestamp()));
$sql$;
CREATE OR REPLACE FUNCTION ido_material_preview.owner_asset(asset uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT ido_material_preview.fields(m) FROM ido_material_preview.allowed(nullif(current_setting('app.account_id',true),'')::uuid,asset) m;
$sql$;
CREATE OR REPLACE FUNCTION ido_material_preview.job_asset(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,asset uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
DECLARE j public.ai_generation_jobs%rowtype; selected jsonb; item public.creative_materials%rowtype;
BEGIN
 IF kind IS DISTINCT FROM 'display' THEN RETURN NULL; END IF;
 j:=ido_agent_execution.assert_lease(target,actor,kind,scope,worker,attempt);
 selected:=j.input#>'{display_agent,vehicle}';
 SELECT m.* INTO item FROM public.creative_materials m JOIN public.profiles p ON p.id=actor AND p.account_domain='consumer' AND p.account_status='active'
 WHERE m.id=asset AND m.owner_id=actor AND m.state='ready' AND m.content_type IN('image/jpeg','image/png','image/webp')
 AND m.sha256 ~ '^[a-f0-9]{64}$' AND m.byte_length BETWEEN 1 AND 8388608
 AND (selected->>'id',selected->>'sha256',selected->>'revision') IS NOT DISTINCT FROM (m.id::text,m.sha256,m.sha256) FOR SHARE OF m,p;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN ido_material_preview.fields(item);
END $sql$;
CREATE OR REPLACE FUNCTION ido_material_preview.issue_owner(asset uuid,digest text) RETURNS timestamptz
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
 INSERT INTO public.creative_material_previews(token_sha256,owner_id,material_id,expires_at)
 SELECT digest, nullif(current_setting('app.account_id',true),'')::uuid, m.id, date_trunc('milliseconds',clock_timestamp()+interval '5 minutes')
 FROM ido_material_preview.allowed(nullif(current_setting('app.account_id',true),'')::uuid,asset) m
 WHERE digest ~ '^[0-9a-f]{64}$' RETURNING expires_at;
$sql$;
CREATE OR REPLACE FUNCTION ido_material_preview.issue_job(target uuid,actor uuid,kind text,scope text,worker text,attempt integer,asset uuid,digest text)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
DECLARE ends timestamptz;
BEGIN
 IF digest IS NULL OR digest !~ '^[0-9a-f]{64}$' OR ido_material_preview.job_asset(target,actor,kind,scope,worker,attempt,asset) IS NULL THEN RETURN NULL; END IF;
 INSERT INTO public.creative_material_previews(token_sha256,owner_id,material_id,expires_at)
 VALUES(digest,actor,asset,date_trunc('milliseconds',clock_timestamp()+interval '5 minutes')) RETURNING expires_at INTO ends;
 RETURN ends;
END $sql$;
CREATE OR REPLACE FUNCTION ido_material_preview.read_token(digest text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
 SELECT ido_material_preview.fields(m) FROM public.creative_material_previews g
 CROSS JOIN LATERAL ido_material_preview.allowed(g.owner_id,g.material_id) m
 WHERE digest ~ '^[a-f0-9]{64}$' AND g.token_sha256=digest AND g.expires_at>clock_timestamp();
$sql$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ido_material_preview FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_material_preview TO :"web_role", :"ai_worker_role";
GRANT EXECUTE ON FUNCTION ido_material_preview.owner_asset(uuid),ido_material_preview.issue_owner(uuid,text),ido_material_preview.read_token(text) TO :"web_role";
GRANT EXECUTE ON FUNCTION ido_material_preview.job_asset(uuid,uuid,text,text,text,integer,uuid),ido_material_preview.issue_job(uuid,uuid,text,text,text,integer,uuid,text) TO :"ai_worker_role";
COMMIT;

