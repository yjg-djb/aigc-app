-- After importing explicit market version 2, preserve automatic numbering for future editions.
-- Advances only; never lowers a sequence, and never changes a published edition.
BEGIN;
SET LOCAL lock_timeout='10s';
LOCK TABLE market_experience_versions IN SHARE ROW EXCLUSIVE MODE;
DO $sequence$
DECLARE sequence_name regclass; sequence_value bigint; maximum_version bigint;
BEGIN
 IF current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867' THEN RAISE EXCEPTION 'DATABASE_MISMATCH'; END IF;
 IF NOT EXISTS(SELECT 1 FROM market_experience_versions WHERE version_no=2 AND layout->>'source'='experience-sharing-20260916-v1') THEN RAISE EXCEPTION 'SHARING_VERSION_REQUIRED'; END IF;
 sequence_name:=pg_get_serial_sequence('market_experience_versions','version_no')::regclass;
 IF sequence_name IS NULL THEN RAISE EXCEPTION 'MARKET_SEQUENCE_REQUIRED'; END IF;
 EXECUTE format('SELECT last_value FROM %s',sequence_name) INTO sequence_value;
 SELECT max(version_no) INTO maximum_version FROM market_experience_versions;
 IF sequence_value<maximum_version THEN PERFORM setval(sequence_name,maximum_version,true); END IF;
END $sequence$;
COMMIT;
