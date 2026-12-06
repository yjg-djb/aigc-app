\set ON_ERROR_STOP ON
BEGIN;
SELECT set_config('ido.agent.rollback_db',:'expected_db',true),set_config('ido.agent.rollback_role',:'ai_worker_role',true),set_config('ido.agent.rollback_web',:'web_role',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.agent.rollback_db') OR
 NOT EXISTS(SELECT FROM ido_agent_runtime.binding WHERE worker_role=current_setting('ido.agent.rollback_role') AND web_role=current_setting('ido.agent.rollback_web'))
 OR NOT EXISTS(SELECT FROM pg_namespace WHERE oid=to_regnamespace('ido_agent_jobs') AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')='IDO 0149 scoped scheduler operations v1')
 THEN RAISE EXCEPTION 'Confirm owned AI scheduler interface before rollback'; END IF;
END $guard$;
DROP FUNCTION ido_agent_jobs.claim(text,text,text,integer),ido_agent_jobs.defer_task(uuid,uuid,text,text,text,integer,text,integer),
 ido_agent_jobs.terminal_state(uuid,uuid,text,text,text,integer),ido_agent_jobs.expire_dispatches(text,text),ido_agent_jobs.prune_drafts(),ido_agent_jobs.prune_previews(),ido_agent_jobs.next_revoked_material(),ido_agent_jobs.revoked_material_removable(uuid,uuid,text),ido_agent_jobs.forget_revoked_material(uuid,uuid,text);
DROP FUNCTION ido_agent_jobs.allowed(text,text),ido_agent_jobs.eligible(text,text),ido_agent_jobs.flush_checks();
DROP TABLE ido_agent_jobs.scopes;
DROP SCHEMA ido_agent_jobs;
COMMIT;
