-- Explicit staging proposal. NOT part of the live 0123 migration ledger.
-- Integrate into a new reviewed canonical migration before activating the service.
CREATE SCHEMA phone_registration;
REVOKE ALL ON SCHEMA phone_registration FROM PUBLIC;
CREATE TABLE phone_registration.quotas (key text NOT NULL, sent_at timestamptz NOT NULL);
CREATE INDEX registration_quota_window ON phone_registration.quotas(key,sent_at);
CREATE TABLE phone_registration.requests (
 id text PRIMARY KEY CHECK(id ~ '^[A-Za-z0-9_-]{43}$'),
 domain text NOT NULL CHECK(domain IN('consumer','store')),
 phone text NOT NULL CHECK(phone ~ '^\+861[3-9][0-9]{9}$'),
 digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL, attempts integer NOT NULL DEFAULT 5 CHECK(attempts BETWEEN 0 AND 5),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN('pending','provisioning','uncertain','registered','cancelled')),
 fingerprint text, policy_version text, consent_at timestamptz, lease uuid, lease_until timestamptz,
 subject uuid, created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((state='registered') = (subject IS NOT NULL))
);
CREATE TABLE phone_registration.bindings (
 domain text NOT NULL CHECK(domain IN('consumer','store')), phone text NOT NULL,
 request_id text NOT NULL UNIQUE REFERENCES phone_registration.requests(id), subject uuid,
 PRIMARY KEY(domain,phone), UNIQUE(domain,subject)
);
REVOKE ALL ON ALL TABLES IN SCHEMA phone_registration FROM PUBLIC;
-- Only the reviewed gateway role gets explicit privileges. No passwords/codes/tokens are stored.
-- Keep bindings and uncertain requests for reconciliation. Cleanup only expired pending/cancelled
-- requests with no binding and quota events older than 24 hours, in bounded batches.
