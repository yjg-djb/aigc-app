\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.history_role', :'web_role', true),set_config('ido.history_db', :'expected_db', true) \gset
SELECT pg_advisory_xact_lock(hashtextextended('ido-web-viewing-history-v1',0));
DO $verify$ BEGIN
 IF current_database()<>current_setting('ido.history_db') OR (SELECT count(*) FROM pg_policy WHERE polrelid='public.viewing_history'::regclass
    AND polname IN ('ido_history_viewer','ido_history_viewer_boundary') AND polroles=ARRAY[current_setting('ido.history_role')::regrole::oid]
    AND obj_description(oid,'pg_policy')='ido-viewing-history-v1:'||current_setting('ido.history_role'))<>2
 THEN RAISE EXCEPTION 'Unexpected viewing history role or policy'; END IF;
END $verify$;
REVOKE SELECT(user_id,resource_type,resource_id,viewed_at),INSERT(user_id,resource_type,resource_id,viewed_at),UPDATE(viewed_at),DELETE
 ON public.viewing_history FROM :"web_role";
DROP POLICY ido_history_viewer ON public.viewing_history;
DROP POLICY ido_history_viewer_boundary ON public.viewing_history;
COMMIT;
