\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.cleanup_db', :'expected_db',true),set_config('ido.cleanup_role', :'ai_worker_role',true) \gset
DO $guard$ BEGIN
 IF current_database()<>current_setting('ido.cleanup_db') OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_agent_asset_cleanup'
 AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')=format('ido-0149-asset-cleanup:%s',current_setting('ido.cleanup_role')::regrole::oid))
 THEN RAISE EXCEPTION 'Unexpected AI asset cleanup installation target'; END IF;
 IF NOT pg_try_advisory_xact_lock(6296,14901) THEN RAISE EXCEPTION 'Stop the AI scheduler first'; END IF;
END $guard$;
DROP FUNCTION ido_agent_asset_cleanup.claim_result(text,text,integer),ido_agent_asset_cleanup.check_result(text,uuid,uuid,text,text,uuid,text,text),
 ido_agent_asset_cleanup.claim_input(text),ido_agent_asset_cleanup.finish_input(text,uuid,text,uuid),ido_agent_asset_cleanup.prune_grants(text) RESTRICT;
DROP VIEW ido_agent_asset_cleanup.result_jobs,ido_agent_asset_cleanup.result_sources RESTRICT;
DROP SCHEMA ido_agent_asset_cleanup RESTRICT;
COMMIT;
