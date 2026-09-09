-- Operator tooling only; apply explicitly after 0005. Never run at service startup.
CREATE TABLE agent_model_allowance_provisions (
    allowance_id text PRIMARY KEY REFERENCES agent_model_allowances(id),
    plan_sha256 text NOT NULL CHECK (plan_sha256 ~ '^[a-f0-9]{64}$'),
    manifest jsonb NOT NULL CHECK (octet_length(manifest::text) <= 65536),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    revoked_at timestamptz,
    revocation_ref text CHECK (revocation_ref ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$'),
    CHECK ((revoked_at IS NULL) = (revocation_ref IS NULL))
);
