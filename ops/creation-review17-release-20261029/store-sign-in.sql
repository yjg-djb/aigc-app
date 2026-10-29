BEGIN;
SET LOCAL statement_timeout='30s';SET LOCAL lock_timeout='5s';SET LOCAL search_path=pg_catalog,public;
DO $$BEGIN
 IF current_database()<>'keycloak' THEN RAISE EXCEPTION 'STORE_SIGN_IN_DATABASE_MISMATCH'; END IF;
 IF (SELECT count(*) FROM realm WHERE name='ido-store')<>1 THEN RAISE EXCEPTION 'STORE_SIGN_IN_REALM_MISSING'; END IF;
 IF (SELECT count(*) FROM client c JOIN realm r ON r.id=c.realm_id WHERE r.name='ido-store' AND c.client_id='ido-store')<>1 THEN RAISE EXCEPTION 'STORE_SIGN_IN_CLIENT_MISSING'; END IF;
 IF (SELECT count(*) FROM required_action_provider p JOIN realm r ON r.id=p.realm_id WHERE r.name='ido-store' AND p.alias='CONFIGURE_TOTP')<>1 THEN RAISE EXCEPTION 'STORE_SIGN_IN_ACTION_MISSING'; END IF;
END$$;
WITH store_realm AS (SELECT id FROM realm WHERE name='ido-store'),
store_client AS (SELECT c.id FROM client c WHERE c.realm_id=(SELECT id FROM store_realm) AND c.client_id='ido-store'),
acr AS (UPDATE client_attributes SET value='1' WHERE client_id=(SELECT id FROM store_client)
  AND name IN ('minimum.acr.value','default.acr.values') AND value<>'1' RETURNING name),
default_action AS (UPDATE required_action_provider SET default_action=false WHERE realm_id=(SELECT id FROM store_realm)
  AND alias='CONFIGURE_TOTP' AND default_action RETURNING alias),
pending AS (DELETE FROM user_required_action WHERE required_action='CONFIGURE_TOTP'
  AND user_id IN (SELECT id FROM user_entity WHERE realm_id=(SELECT id FROM store_realm)) RETURNING user_id)
SELECT json_build_object('acrUpdated',(SELECT count(*) FROM acr),'defaultActionUpdated',(SELECT count(*) FROM default_action),
  'pendingCleared',(SELECT count(*) FROM pending));
COMMIT;
