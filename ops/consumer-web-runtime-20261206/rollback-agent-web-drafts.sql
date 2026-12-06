\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.draft_db',:'expected_db',true),set_config('ido.draft_web',:'web_role',true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.draft_db') OR NOT EXISTS
  (SELECT FROM ido_agent_runtime.binding b JOIN pg_namespace n ON n.nspname='ido_agent_runtime'
   WHERE b.web_role=current_setting('ido.draft_web') AND n.nspowner=current_user::regrole)
 THEN RAISE EXCEPTION 'Incorrect draft rollback target'; END IF;
END $guard$;
DROP FUNCTION ido_agent_runtime.save_viewer_draft(text,uuid,text,text),ido_agent_runtime.retire_viewer_draft(text,uuid);
DROP VIEW ido_agent_runtime.viewer_drafts;
COMMIT;
