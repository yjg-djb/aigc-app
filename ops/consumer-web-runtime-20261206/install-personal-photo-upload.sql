\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.photo_db',:'expected_db',true),set_config('ido.photo_web',:'web_role',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.photo_db') OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE web_role=current_setting('ido.photo_web'))
 OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_material_preview' AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')='IDO scoped material preview v1')
 OR to_regprocedure('ido_agent_runtime.viewer_active()') IS NULL OR NOT EXISTS(SELECT FROM ido_agent_execution.media_origin WHERE prefix LIKE '%/api/ai/agent-media/content?access_token=')
 THEN RAISE EXCEPTION 'Unexpected photo upload binding'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION ido_material_preview.reserve_photo(request_key uuid, label text, mime text, bytes integer, md5hex text, fingerprint_hex text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
DECLARE actor uuid:=nullif(current_setting('app.account_id',true),'')::uuid; m public.creative_materials%rowtype; n bigint; used bigint; root text;
BEGIN
 IF NOT ido_agent_runtime.viewer_active() THEN RAISE EXCEPTION USING ERRCODE='P4781',MESSAGE='MATERIAL_ACCOUNT_UNAVAILABLE';END IF;
 IF request_key IS NULL OR label IS NULL OR length(label) NOT BETWEEN 1 AND 120 OR btrim(label)='' OR mime IS NULL
 OR mime NOT IN('image/jpeg','image/png','image/webp') OR bytes IS NULL OR bytes NOT BETWEEN 16 AND 8388608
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
 VALUES(m.id,actor,label,mime,bytes,md5hex,'creation-materials/'||actor::text||'/'||m.id::text||CASE mime WHEN 'image/jpeg' THEN '.jpg' WHEN 'image/png' THEN '.png' ELSE '.webp' END,
   request_key,fingerprint_hex,root||'/api/ai/materials/'||m.id::text||'/public') RETURNING * INTO m;
 RETURN ido_material_preview.fields(m);
END $sql$;
CREATE OR REPLACE FUNCTION ido_material_preview.finish_photo(asset uuid,sha text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $sql$
DECLARE actor uuid:=nullif(current_setting('app.account_id',true),'')::uuid; m public.creative_materials%rowtype;
BEGIN
 IF NOT ido_agent_runtime.viewer_active() OR sha IS NULL OR sha!~'^[a-f0-9]{64}$' THEN RETURN NULL; END IF;
 UPDATE public.creative_materials f SET state='ready',sha256=sha WHERE f.id=asset AND f.owner_id=actor
   AND f.content_type IN('image/jpeg','image/png','image/webp') AND (f.state='reserved' OR f.state='ready' AND f.sha256=sha)
   AND EXISTS(SELECT FROM public.profiles p WHERE p.id=actor AND p.account_domain='consumer' AND p.account_status='active' FOR SHARE)
 RETURNING f.* INTO m;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN ido_material_preview.fields(m);
END $sql$;
REVOKE ALL ON FUNCTION ido_material_preview.reserve_photo(uuid,text,text,integer,text,text),ido_material_preview.finish_photo(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_material_preview.reserve_photo(uuid,text,text,integer,text,text),ido_material_preview.finish_photo(uuid,text) TO :"web_role";
COMMIT;

