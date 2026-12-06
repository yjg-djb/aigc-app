\set ON_ERROR_STOP on
BEGIN TRANSACTION READ ONLY;
SELECT set_config('ido.release.expected_db', :'expected_db',true),
  set_config('ido.release.expected_web', :'expected_web',true),
  set_config('ido.release.expected_sha', :'expected_sha',true),
  set_config('ido.release.expected_issuer', :'expected_issuer',true) \gset
DO $check$
DECLARE matches integer;
BEGIN
  IF current_database()<>current_setting('ido.release.expected_db')
    OR current_user<>session_user OR current_user<>current_setting('ido.release.expected_web')
    OR current_setting('ido.release.expected_sha') !~ '^[a-f0-9]{40}$'
    OR current_setting('ido.release.expected_issuer') !~ '^https://[^/?#]+/[^?#]*realms/[^/?#]+$'
    OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname=current_user AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication))
  THEN RAISE EXCEPTION 'Unexpected issuer, release, or Web login'; END IF;
  SELECT count(*) INTO matches FROM account_deletion_runtime.health()
    WHERE release_sha=current_setting('ido.release.expected_sha')
      AND issuer=current_setting('ido.release.expected_issuer') AND healthy
      AND checked_at BETWEEN clock_timestamp() - interval '45 seconds' AND clock_timestamp();
  IF matches<>1 THEN RAISE EXCEPTION 'Matching fresh worker heartbeat is missing'; END IF;
END $check$;
COMMIT;
SELECT 'matching release and issuer, fresh worker heartbeat' AS verified;
