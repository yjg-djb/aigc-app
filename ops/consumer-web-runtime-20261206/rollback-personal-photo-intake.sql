\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.photo_db',:'expected_db',true),set_config('ido.photo_web',:'web_role',true),set_config('ido.photo_worker',:'ai_worker_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.photo_db') OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding b
   JOIN pg_roles w ON w.rolname=b.web_role JOIN pg_roles a ON a.rolname=b.worker_role
   WHERE b.web_role=current_setting('ido.photo_web') AND b.worker_role=current_setting('ido.photo_worker') AND b.web_role<>b.worker_role
   AND w.rolcanlogin AND a.rolcanlogin AND NOT(w.rolsuper OR w.rolbypassrls OR a.rolsuper OR a.rolbypassrls))
 OR obj_description(to_regnamespace('ido_agent_output'),'pg_namespace') IS DISTINCT FROM 'IDO verified agent publication 0149'
 OR to_regprocedure('ido_agent_runtime.specialist_photo(uuid,uuid,jsonb,text,timestamptz)') IS NULL
 OR EXISTS(SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a WHERE n.nspname='public'
  AND a.privilege_type='CREATE' AND NOT EXISTS(SELECT FROM pg_roles role WHERE role.oid=a.grantee AND
    (role.rolsuper OR role.oid=n.nspowner OR role.oid=(SELECT datdba FROM pg_database WHERE datname=current_database()) OR role.rolname='pg_database_owner')))
 OR EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_personal_photo' AND
   (nspowner<>current_user::regrole OR obj_description(oid,'pg_namespace') IS DISTINCT FROM 'IDO consent-bound personal photo queue 0149'))
 THEN RAISE EXCEPTION 'Unexpected personal photo configuration'; END IF;
END $guard$;
DO $rollback$ BEGIN
 IF to_regnamespace('ido_personal_photo') IS NULL THEN RETURN; END IF;
 LOCK TABLE ido_personal_photo.work IN ACCESS EXCLUSIVE MODE;
 IF EXISTS(SELECT FROM ido_personal_photo.work w JOIN public.ai_personal_try_on_media p ON p.id=w.photo
  WHERE p.state IN('reviewing','publishing') AND p.expires_at>clock_timestamp() AND p.revoked_at IS NULL)
 THEN RAISE EXCEPTION 'Active personal photo reviews must be drained before rollback'; END IF;
END $rollback$;
DROP SCHEMA IF EXISTS ido_personal_photo CASCADE;
COMMIT;
