\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('ido.messages_db', :'expected_db', true),set_config('ido.messages_web', :'web_role', true) \gset
DO $guard$
BEGIN
 IF current_database()<>current_setting('ido.messages_db') OR NOT EXISTS(SELECT FROM pg_namespace WHERE nspname='ido_consumer_messages'
 AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')='ido-consumer-members-v1')
 OR NOT has_function_privilege(current_setting('ido.messages_web'),'ido_consumer_messages.start_session()','EXECUTE')
 THEN RAISE EXCEPTION 'Message runtime target mismatch'; END IF;
END $guard$;
DROP FUNCTION ido_consumer_messages.mutate(text,uuid,text,uuid,text,uuid,uuid,uuid,text,bigint),ido_consumer_messages.context(text,uuid,uuid,uuid),ido_consumer_messages.start_session() RESTRICT;
DROP VIEW ido_consumer_messages.notification_preferences,ido_consumer_messages.notifications,ido_consumer_messages.profiles,
 ido_consumer_messages.messages,ido_consumer_messages.participants,ido_consumer_messages.conversations RESTRICT;
DROP FUNCTION ido_consumer_messages.actor() RESTRICT;
DROP SCHEMA ido_consumer_messages RESTRICT;
COMMIT;
