\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.cleanup_db', :'expected_db',true),set_config('ido.cleanup_role', :'ai_worker_role',true) \gset
DO $guard$
DECLARE target name:=current_setting('ido.cleanup_role');
BEGIN
 IF current_database()<>current_setting('ido.cleanup_db')
 OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE worker_role=target)
 OR NOT EXISTS(SELECT FROM pg_roles WHERE rolname=target AND rolcanlogin AND NOT(rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication))
 OR EXISTS(SELECT FROM pg_auth_members WHERE member=target::regrole OR roleid=target::regrole)
 OR has_schema_privilege(target,'public','CREATE') OR has_database_privilege(target,current_database(),'CREATE')
 OR EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
    WHERE n.nspname='public' AND a.privilege_type='CREATE' AND NOT EXISTS(SELECT FROM pg_roles r WHERE r.oid=a.grantee AND
      (r.rolsuper OR r.oid=n.nspowner OR r.oid=(SELECT datdba FROM pg_database WHERE datname=current_database()) OR r.rolname='pg_database_owner')))
 OR (to_regnamespace('ido_agent_asset_cleanup') IS NOT NULL AND NOT EXISTS(SELECT FROM pg_namespace WHERE
    nspname='ido_agent_asset_cleanup' AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')=format('ido-0149-asset-cleanup:%s',target::regrole::oid)))
 THEN RAISE EXCEPTION 'Unexpected AI asset cleanup installation target'; END IF;
END $guard$;
CREATE SCHEMA IF NOT EXISTS ido_agent_asset_cleanup;
DO $bind$ BEGIN EXECUTE format('COMMENT ON SCHEMA ido_agent_asset_cleanup IS %L',format('ido-0149-asset-cleanup:%s',current_setting('ido.cleanup_role')::regrole::oid)); END $bind$;
REVOKE ALL ON SCHEMA ido_agent_asset_cleanup FROM PUBLIC;
-- Source views are the installed originals, including any saved-work retention filter.
CREATE OR REPLACE VIEW ido_agent_asset_cleanup.result_sources AS
 SELECT 'primary'::text kind,s.generation_id,s.user_id,s.object_key,s.eligible_at,
   CASE WHEN p.generation_id IS NOT NULL THEN p.storage_identity ELSE r.storage_identity END storage_identity
 FROM public.ai_private_cleanup_sources s LEFT JOIN public.ai_private_publications p ON p.generation_id=s.generation_id
 LEFT JOIN public.ai_private_results r ON r.generation_id=s.generation_id
 UNION ALL SELECT 'display',d.generation_id,d.user_id,d.object_key,d.eligible_at,d.storage_identity FROM public.ai_display_cleanup_sources d;
CREATE OR REPLACE VIEW ido_agent_asset_cleanup.result_jobs AS
 SELECT 'primary'::text kind,j.generation_id,j.user_id,j.object_key,j.storage_identity,j.state,j.lease_until,j.next_at FROM public.ai_private_cleanup_jobs j
 UNION ALL
 SELECT 'display',j.generation_id,j.user_id,j.object_key,j.storage_identity,j.state,j.lease_until,j.next_at FROM public.ai_display_cleanup_jobs j;
REVOKE ALL ON ido_agent_asset_cleanup.result_sources,ido_agent_asset_cleanup.result_jobs FROM PUBLIC;
CREATE OR REPLACE FUNCTION ido_agent_asset_cleanup.claim_result(lane text,worker text,seconds integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE candidate record; source record; job record; ticket uuid;
BEGIN
 IF lane IS NULL OR lane NOT IN('primary','display') OR worker IS NULL OR char_length(worker) NOT BETWEEN 1 AND 512
    OR worker<>btrim(worker) OR worker~'[[:cntrl:]]' OR seconds IS NULL OR seconds NOT BETWEEN 1 AND 900 THEN RAISE EXCEPTION 'Invalid asset cleanup lease'; END IF;
 FOR candidate IN
   SELECT s.generation_id,s.object_key FROM ido_agent_asset_cleanup.result_sources s LEFT JOIN ido_agent_asset_cleanup.result_jobs j
   ON s.kind=j.kind AND s.generation_id=j.generation_id AND (s.kind='primary' OR s.object_key=j.object_key)
   WHERE s.kind=lane AND s.eligible_at<=clock_timestamp() AND s.storage_identity IS NOT NULL
   AND (j.generation_id IS NULL OR (j.storage_identity=s.storage_identity AND j.next_at<=clock_timestamp() AND (j.state<>'leased' OR j.lease_until<=clock_timestamp())))
   ORDER BY coalesce(j.next_at,s.eligible_at),s.generation_id,s.object_key LIMIT 25
 LOOP
   IF NOT pg_try_advisory_xact_lock(hashtextextended('ai-private-result:'||candidate.generation_id::text,0)) THEN CONTINUE; END IF;
   PERFORM FROM public.ai_generation_jobs g WHERE g.id=candidate.generation_id FOR SHARE;
   SELECT s.* INTO source FROM ido_agent_asset_cleanup.result_sources s WHERE s.kind=lane AND s.generation_id=candidate.generation_id
     AND s.object_key=candidate.object_key AND s.eligible_at<=clock_timestamp() AND s.storage_identity IS NOT NULL;
   IF NOT FOUND THEN CONTINUE; END IF;
   IF lane='primary' THEN
     SELECT j.storage_identity,j.next_at,j.state,j.lease_until INTO job FROM public.ai_private_cleanup_jobs j WHERE j.generation_id=source.generation_id FOR UPDATE;
   ELSE
     SELECT j.storage_identity,j.next_at,j.state,j.lease_until INTO job FROM public.ai_display_cleanup_jobs j WHERE j.object_key=source.object_key FOR UPDATE;
   END IF;
   IF FOUND AND (job.storage_identity IS DISTINCT FROM source.storage_identity OR job.next_at>clock_timestamp() OR (job.state='leased' AND job.lease_until>clock_timestamp())) THEN CONTINUE; END IF;
   IF source.storage_identity!~'^(s3|oss)-v1:[0-9a-f]{64}$' OR source.object_key!~('^ai-private-results/'||source.user_id::text||'/'||source.generation_id::text||'/[0-9a-f]{64}[.](png|jpg|webp)$')
     THEN RAISE EXCEPTION 'Invalid original asset binding'; END IF;
   ticket:=gen_random_uuid();
   IF lane='primary' THEN
     INSERT INTO public.ai_private_cleanup_jobs(generation_id,user_id,object_key,storage_identity,state,token,worker_id,lease_until,attempts,next_at)
     VALUES(source.generation_id,source.user_id,source.object_key,source.storage_identity,'leased',ticket,worker,clock_timestamp()+seconds*interval '1 second',1,clock_timestamp())
     ON CONFLICT(generation_id) DO UPDATE SET state='leased',token=excluded.token,worker_id=excluded.worker_id,lease_until=excluded.lease_until,
        attempts=ai_private_cleanup_jobs.attempts+1,next_at=clock_timestamp();
   ELSE
     INSERT INTO public.ai_display_cleanup_jobs(generation_id,user_id,object_key,storage_identity,state,token,worker_id,lease_until,attempts,next_at)
     VALUES(source.generation_id,source.user_id,source.object_key,source.storage_identity,'leased',ticket,worker,clock_timestamp()+seconds*interval '1 second',1,clock_timestamp())
     ON CONFLICT(object_key) DO UPDATE SET state='leased',token=excluded.token,worker_id=excluded.worker_id,lease_until=excluded.lease_until,
        attempts=ai_display_cleanup_jobs.attempts+1,next_at=clock_timestamp();
   END IF;
   RETURN jsonb_build_object('generationId',source.generation_id,'userId',source.user_id,'objectKey',source.object_key,
      'storageIdentity',source.storage_identity,'workerId',worker,'token',ticket);
 END LOOP;
 RETURN NULL;
END $fn$;

CREATE OR REPLACE FUNCTION ido_agent_asset_cleanup.check_result(lane text,generation uuid,account uuid,object_name text,
 storage_id text,ticket uuid,worker text,outcome text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
BEGIN
 IF lane IS NULL OR lane NOT IN('primary','display') OR (outcome IS NOT NULL AND outcome NOT IN('retry','absence_observed')) THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ai-private-result:'||generation::text,0));
 PERFORM FROM public.ai_generation_jobs g WHERE g.id=generation FOR SHARE;
 IF NOT EXISTS(SELECT FROM ido_agent_asset_cleanup.result_sources s WHERE s.kind=lane AND s.generation_id=generation AND s.user_id=account
  AND s.object_key=object_name AND s.storage_identity=storage_id AND s.eligible_at<=clock_timestamp()) THEN RETURN false; END IF;
 IF lane='primary' THEN
   PERFORM FROM public.ai_private_cleanup_jobs j WHERE j.generation_id=generation AND j.user_id=account AND j.object_key=object_name
     AND j.storage_identity=storage_id AND j.token=ticket AND j.worker_id=worker AND j.state='leased' AND j.lease_until>clock_timestamp() FOR UPDATE;
   IF NOT FOUND THEN RETURN false; END IF;
   IF outcome IS NOT NULL THEN UPDATE public.ai_private_cleanup_jobs SET state=outcome,next_at=clock_timestamp()+CASE outcome WHEN 'retry' THEN interval '60 seconds' ELSE interval '1 day' END WHERE generation_id=generation; END IF;
 ELSE
   PERFORM FROM public.ai_display_cleanup_jobs j WHERE j.generation_id=generation AND j.user_id=account AND j.object_key=object_name
     AND j.storage_identity=storage_id AND j.token=ticket AND j.worker_id=worker AND j.state='leased' AND j.lease_until>clock_timestamp() FOR UPDATE;
   IF NOT FOUND THEN RETURN false; END IF;
   IF outcome IS NOT NULL THEN UPDATE public.ai_display_cleanup_jobs SET state=outcome,next_at=clock_timestamp()+CASE outcome WHEN 'retry' THEN interval '60 seconds' ELSE interval '1 day' END WHERE object_key=object_name; END IF;
 END IF;
 RETURN true;
END $fn$;
CREATE OR REPLACE FUNCTION ido_agent_asset_cleanup.claim_input(lane text) RETURNS TABLE(source_json text,token uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE source record;ticket uuid:=gen_random_uuid();
BEGIN
 IF lane='company' THEN
   SELECT a.id,a.source_json INTO source FROM public.ai_agent_company_assets a JOIN public.profiles p ON p.id=a.user_id
    WHERE a.review_data_id IS NOT NULL AND (a.state='revoked' OR a.expires_at<=clock_timestamp() OR p.account_status<>'active')
    AND a.cleanup_after<=clock_timestamp() ORDER BY a.cleanup_after,a.id FOR UPDATE OF a SKIP LOCKED LIMIT 1;
   IF NOT FOUND THEN RETURN; END IF;
   UPDATE public.ai_agent_company_assets SET state='revoked',cleanup_token=ticket,cleanup_after=clock_timestamp()+interval '2 minutes' WHERE id=source.id;
 ELSIF lane='photo' THEN
   SELECT m.id,m.source_json INTO source FROM public.ai_personal_try_on_media m
    WHERE (m.state='revoked' OR m.expires_at<=clock_timestamp() OR NOT EXISTS(SELECT FROM public.profiles p WHERE p.id=m.owner_id AND p.account_status='active'))
    AND m.cleanup_after<=clock_timestamp() ORDER BY m.cleanup_after,m.id FOR UPDATE OF m SKIP LOCKED LIMIT 1;
   IF NOT FOUND THEN RETURN; END IF;
   UPDATE public.ai_personal_try_on_media SET state='revoked',revoked_at=coalesce(revoked_at,clock_timestamp()),
    cleanup_token=ticket,cleanup_after=clock_timestamp()+interval '2 minutes' WHERE id=source.id;
 ELSE RAISE EXCEPTION 'Unknown AI asset input'; END IF;
 RETURN QUERY SELECT source.source_json::text,ticket;
END $fn$;
CREATE OR REPLACE FUNCTION ido_agent_asset_cleanup.finish_input(lane text,target uuid,snapshot text,ticket uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
BEGIN
 IF lane='company' THEN
   UPDATE public.ai_agent_company_assets a SET cleanup_token=NULL,last_absence_at=clock_timestamp(),
   cleanup_after=CASE WHEN a.last_absence_at IS NOT NULL AND a.last_absence_at<=clock_timestamp()-interval '4 minutes'
    THEN 'infinity'::timestamptz ELSE clock_timestamp()+interval '5 minutes' END
   WHERE a.id=target AND a.source_json=snapshot AND a.cleanup_token=ticket AND a.state='revoked';
 ELSIF lane='photo' THEN
   UPDATE public.ai_personal_try_on_media m SET cleanup_token=NULL,last_absence_at=clock_timestamp(),
   cleanup_after=CASE WHEN m.last_absence_at IS NOT NULL AND m.last_absence_at<=clock_timestamp()-interval '4 minutes'
    THEN 'infinity'::timestamptz ELSE clock_timestamp()+interval '5 minutes' END
   WHERE m.id=target AND m.source_json=snapshot AND m.cleanup_token=ticket AND m.state='revoked';
 ELSE RETURN false; END IF;
 RETURN FOUND;
END $fn$;

CREATE OR REPLACE FUNCTION ido_agent_asset_cleanup.prune_grants(lane text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE changed integer;
BEGIN
 CASE lane WHEN 'media' THEN
   WITH due AS(SELECT g.token_sha256 FROM public.ai_agent_media_grants g WHERE g.expires_at<=clock_timestamp()
    ORDER BY g.expires_at,g.token_sha256 FOR UPDATE SKIP LOCKED LIMIT 1000)
   DELETE FROM public.ai_agent_media_grants g USING due d WHERE g.token_sha256=d.token_sha256 AND g.expires_at<=clock_timestamp();
 WHEN 'designer' THEN
   WITH due AS(SELECT g.token_sha256 FROM public.ai_designer_reference_grants g WHERE g.expires_at<=clock_timestamp()
    ORDER BY g.expires_at,g.token_sha256 FOR UPDATE SKIP LOCKED LIMIT 1000)
   DELETE FROM public.ai_designer_reference_grants g USING due d WHERE g.token_sha256=d.token_sha256 AND g.expires_at<=clock_timestamp();
 WHEN 'tryon' THEN
   WITH due AS(SELECT g.token_sha256 FROM public.ai_try_on_source_grants g WHERE g.expires_at<=clock_timestamp()
    ORDER BY g.expires_at,g.token_sha256 FOR UPDATE SKIP LOCKED LIMIT 1000)
   DELETE FROM public.ai_try_on_source_grants g USING due d WHERE g.token_sha256=d.token_sha256 AND g.expires_at<=clock_timestamp();
 WHEN 'wearable' THEN
   WITH due AS(SELECT g.token_sha256 FROM public.ai_wearable_source_grants g WHERE g.expires_at<=clock_timestamp()
    ORDER BY g.expires_at,g.token_sha256 FOR UPDATE SKIP LOCKED LIMIT 1000)
   DELETE FROM public.ai_wearable_source_grants g USING due d WHERE g.token_sha256=d.token_sha256 AND g.expires_at<=clock_timestamp();
 ELSE RAISE EXCEPTION 'Unknown AI grant'; END CASE;
 GET DIAGNOSTICS changed=ROW_COUNT;
 RETURN changed;
END $fn$;
REVOKE ALL ON FUNCTION ido_agent_asset_cleanup.claim_result(text,text,integer),ido_agent_asset_cleanup.check_result(text,uuid,uuid,text,text,uuid,text,text),
 ido_agent_asset_cleanup.claim_input(text),ido_agent_asset_cleanup.finish_input(text,uuid,text,uuid),ido_agent_asset_cleanup.prune_grants(text) FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_agent_asset_cleanup TO :"ai_worker_role";
GRANT EXECUTE ON FUNCTION ido_agent_asset_cleanup.claim_result(text,text,integer),ido_agent_asset_cleanup.check_result(text,uuid,uuid,text,text,uuid,text,text),
 ido_agent_asset_cleanup.claim_input(text),ido_agent_asset_cleanup.finish_input(text,uuid,text,uuid),ido_agent_asset_cleanup.prune_grants(text) TO :"ai_worker_role";
COMMIT;
