-- Proposed migration. Not included in the candidate installer or executed automatically.
-- Run under a dedicated migration owner; grant only the API role the minimum
-- SELECT/INSERT/UPDATE/DELETE privileges after role names are reviewed.
BEGIN;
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
REVOKE ALL ON ALL TABLES IN SCHEMA mobile_auth FROM PUBLIC;
COMMIT;
-- The service-owned cleanup job must delete expired challenges and reservations
-- older than 24 hours in bounded batches. Never delete unexpired reservations
-- after provider failure: failed delivery still consumes the abuse budget.
-- Rollback: disable SMS traffic, then drop these two tables and this schema only
-- after confirming no other objects have been added. Do not use DROP CASCADE.
