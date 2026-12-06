\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.preview_db',:'expected_db',true),set_config('ido.preview_web',:'web_role',true),set_config('ido.preview_worker',:'ai_worker_role',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.preview_db') OR NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE web_role=current_setting('ido.preview_web') AND worker_role=current_setting('ido.preview_worker'))
 OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_material_preview' AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')='IDO scoped material preview v1')
 THEN RAISE EXCEPTION 'Invalid material preview rollback binding';END IF;
END $guard$;
DROP FUNCTION ido_material_preview.read_token(text),ido_material_preview.issue_job(uuid,uuid,text,text,text,integer,uuid,text),
 ido_material_preview.issue_owner(uuid,text),ido_material_preview.job_asset(uuid,uuid,text,text,text,integer,uuid),ido_material_preview.owner_asset(uuid);
DROP FUNCTION ido_material_preview.allowed(uuid,uuid),ido_material_preview.fields(public.creative_materials);
DROP SCHEMA ido_material_preview RESTRICT;
COMMIT;

