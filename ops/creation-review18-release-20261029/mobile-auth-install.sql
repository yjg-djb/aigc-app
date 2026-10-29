BEGIN;
SET LOCAL statement_timeout='30s';SET LOCAL lock_timeout='5s';SET LOCAL search_path=pg_catalog,public;
DO $$BEGIN
 IF current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867' THEN RAISE EXCEPTION 'MOBILE_AUTH_DATABASE_MISMATCH'; END IF;
 IF EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='mobile_auth') THEN RAISE EXCEPTION 'MOBILE_AUTH_ALREADY_PRESENT'; END IF;
END$$;
-- The in-app sign-in's own schema (outside the migration ledger, as creation-review-10's viewing history): SMS
-- challenges hold only an HMAC digest of the code; every quota key is an HMAC, never a phone number or an address.
CREATE SCHEMA mobile_auth;
REVOKE ALL ON SCHEMA mobile_auth FROM PUBLIC;
CREATE TABLE mobile_auth.sms_challenges (
  id text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{43}$'),
  phone text NOT NULL CHECK (phone ~ '^\+861[3-9][0-9]{9}$'),
  digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  binding text NOT NULL CHECK (binding ~ '^[A-Za-z0-9_-]{43}$'),
  expires_at timestamptz NOT NULL,
  attempts_left integer NOT NULL CHECK (attempts_left BETWEEN 0 AND 5)
);
CREATE INDEX sms_challenges_expiry ON mobile_auth.sms_challenges(expires_at);
CREATE TABLE mobile_auth.sms_send_reservations (
  quota_key text NOT NULL CHECK (quota_key ~ '^[0-9a-f]{64}$'),
  reserved_at timestamptz NOT NULL
);
CREATE INDEX sms_reservations_quota_time ON mobile_auth.sms_send_reservations(quota_key, reserved_at);
CREATE INDEX sms_reservations_cleanup ON mobile_auth.sms_send_reservations(reserved_at);
CREATE TABLE mobile_auth.native_login_reservations (
  quota_key text NOT NULL CHECK (quota_key ~ '^[0-9a-f]{64}$'),
  reserved_at timestamptz NOT NULL
);
CREATE INDEX native_login_quota_window ON mobile_auth.native_login_reservations (quota_key, reserved_at);
CREATE INDEX native_login_quota_cleanup ON mobile_auth.native_login_reservations (reserved_at);
REVOKE ALL ON ALL TABLES IN SCHEMA mobile_auth FROM PUBLIC;
SELECT 'mobile-auth-installed';
COMMIT;
