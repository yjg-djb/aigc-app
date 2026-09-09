-- Apply explicitly before enabling the direct Ark adapter. Never run at startup.
CREATE TABLE agent_model_allowances (
    id text PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 100),
    policy_sha256 text NOT NULL CHECK (policy_sha256 ~ '^[a-f0-9]{64}$'),
    image_limit integer NOT NULL CHECK (image_limit BETWEEN 0 AND 10000),
    vision_limit integer NOT NULL CHECK (vision_limit BETWEEN 0 AND 10000),
    image_used integer NOT NULL DEFAULT 0 CHECK (image_used BETWEEN 0 AND image_limit),
    vision_used integer NOT NULL DEFAULT 0 CHECK (vision_used BETWEEN 0 AND vision_limit),
    expires_at timestamptz NOT NULL,
    revoked boolean NOT NULL DEFAULT false
);

CREATE TABLE agent_model_invocations (
    allowance_id text NOT NULL REFERENCES agent_model_allowances(id),
    invocation_sha256 text NOT NULL CHECK (invocation_sha256 ~ '^[a-f0-9]{64}$'),
    task_id uuid NOT NULL,
    user_id uuid NOT NULL,
    project_id uuid NOT NULL,
    capability text NOT NULL CHECK (capability IN ('image', 'vision')),
    request_sha256 text NOT NULL CHECK (request_sha256 ~ '^[a-f0-9]{64}$'),
    claim_token uuid NOT NULL,
    started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    completed_at timestamptz,
    receipt jsonb,
    receipt_sha256 text CHECK (receipt_sha256 ~ '^[a-f0-9]{64}$'),
    PRIMARY KEY (allowance_id, invocation_sha256),
    CHECK ((receipt IS NULL AND receipt_sha256 IS NULL AND completed_at IS NULL)
        OR (receipt IS NOT NULL AND receipt_sha256 IS NOT NULL AND completed_at IS NOT NULL)),
    CHECK (receipt IS NULL OR octet_length(receipt::text) <= 12000000)
);
CREATE INDEX agent_model_unresolved_task ON agent_model_invocations
    (allowance_id, task_id) WHERE receipt IS NULL;
