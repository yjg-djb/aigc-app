-- Reviewed separately before activation. Not an automatic application migration.
CREATE SCHEMA IF NOT EXISTS mobile_auth;
REVOKE ALL ON SCHEMA mobile_auth FROM PUBLIC;
CREATE TABLE IF NOT EXISTS mobile_auth.native_login_reservations (
  quota_key text NOT NULL CHECK (quota_key ~ '^[0-9a-f]{64}$'),
  reserved_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS native_login_quota_window ON mobile_auth.native_login_reservations (quota_key, reserved_at);
CREATE INDEX IF NOT EXISTS native_login_quota_cleanup ON mobile_auth.native_login_reservations (reserved_at);
REVOKE ALL ON mobile_auth.native_login_reservations FROM PUBLIC;
-- An operations job must delete rows older than 10 minutes; never truncate live quotas.
