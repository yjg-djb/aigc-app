\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.front_db',:'expected_db',true),set_config('ido.front_web',:'web_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.front_db') OR NOT has_function_privilege(current_setting('ido.front_web'),'ido_designer_web.actor()','EXECUTE')
 OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_designer_web' AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')='IDO authenticated consumer designer v1')
 OR EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
   WHERE n.nspname='public' AND a.privilege_type='CREATE' AND NOT EXISTS(SELECT FROM pg_roles r WHERE r.oid=a.grantee AND
      (r.rolsuper OR r.oid=n.nspowner OR r.oid=(SELECT datdba FROM pg_database WHERE datname=current_database()) OR r.rolname='pg_database_owner')))
 THEN RAISE EXCEPTION 'Unexpected private consumer result target'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION ido_designer_web.private_asset(target uuid,retention_checksum text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
DECLARE src regclass:='public.ai_private_results'::regclass; answer jsonb;
BEGIN
 IF to_regnamespace('saved_work') IS NOT NULL THEN
   IF (SELECT count(*) FROM saved_work.schema_version)<>1 OR NOT EXISTS(SELECT FROM saved_work.schema_version WHERE version=1 AND checksum=retention_checksum)
   THEN RAISE EXCEPTION 'SAVED_WORK_SCHEMA_REQUIRED'; END IF;
   src:='saved_work.private_results'::regclass;
 END IF;
 EXECUTE format('select jsonb_build_object(''object_key'',r.object_key,''sha256'',r.sha256,''byte_length'',r.byte_length,''content_type'',r.content_type,
    ''expires_at'',r.expires_at,''storage_identity'',r.storage_identity) from %s r join public.ai_generation_jobs j on j.id=r.generation_id and j.user_id=r.user_id
    where r.generation_id=$1 and r.user_id=ido_designer_web.actor() and r.state=''active'' and r.expires_at>clock_timestamp()
    and j.status=''completed'' and j.image_url=''/api/ai/private-results/''||j.id::text||''/content'' and j.storage_path=r.object_key',src) INTO answer USING target;
 RETURN answer;
END $f$;
CREATE OR REPLACE FUNCTION ido_designer_web.display_manifest(target uuid,retention_checksum text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $f$
 SELECT manifest_json FROM public.ai_display_publications WHERE generation_id=target AND user_id=ido_designer_web.actor() AND state='published'
 AND ido_designer_web.private_asset(target,retention_checksum) IS NOT NULL;
$f$;
CREATE OR REPLACE FUNCTION ido_designer_web.revoke_result(target uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE actor_id uuid:=ido_designer_web.actor();
BEGIN
 IF actor_id IS NULL THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ai-private-result:'||target::text,0));
 PERFORM FROM public.profiles p JOIN public.ai_generation_jobs j ON j.user_id=p.id
 WHERE p.id=actor_id AND p.account_status='active' AND p.account_domain='consumer' AND j.id=target FOR SHARE OF p,j;
 IF NOT FOUND THEN RETURN false; END IF;
 IF EXISTS(SELECT FROM public.ai_private_results WHERE generation_id=target) THEN
   UPDATE public.ai_private_results SET state='revoked',revoked_at=clock_timestamp() WHERE generation_id=target AND user_id=actor_id AND state<>'revoked';
 ELSE
   INSERT INTO public.ai_private_results(generation_id,user_id,state,revoked_at) VALUES(target,actor_id,'revoked',clock_timestamp());
 END IF;
 SET CONSTRAINTS public.agent_held_complete IMMEDIATE;
 SET CONSTRAINTS public.agent_held_complete DEFERRED;
 RETURN true;
END $f$;
REVOKE ALL ON FUNCTION ido_designer_web.private_asset(uuid,text),ido_designer_web.display_manifest(uuid,text),ido_designer_web.revoke_result(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ido_designer_web.private_asset(uuid,text),ido_designer_web.display_manifest(uuid,text),ido_designer_web.revoke_result(uuid) TO :"web_role";
COMMIT;
