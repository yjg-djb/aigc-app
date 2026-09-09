-- Explicit migration; the application never creates or alters these tables at startup.
CREATE TABLE agent_runtime_tasks (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL,
    project_id uuid NOT NULL,
    operation varchar(120),
    idempotency_key varchar(128),
    request_sha256 varchar(64),
    task_version bigint NOT NULL CHECK (task_version >= 1),
    status varchar(16) NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed')),
    snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
    trace_sequence bigint NOT NULL DEFAULT 0 CHECK (trace_sequence >= 0),
    UNIQUE (user_id, operation, idempotency_key),
    CHECK ((operation IS NULL AND idempotency_key IS NULL AND request_sha256 IS NULL)
        OR (operation IS NOT NULL AND idempotency_key IS NOT NULL
            AND request_sha256 IS NOT NULL AND request_sha256 ~ '^[a-f0-9]{64}$')),
    CHECK (snapshot->>'task_id' = id::text),
    CHECK ((snapshot->>'task_version')::bigint = task_version),
    CHECK (snapshot->>'status' = status),
    CHECK (snapshot->'context'->>'user_id' = user_id::text),
    CHECK (snapshot->'context'->>'project_id' = project_id::text)
);

CREATE TABLE agent_runtime_task_traces (
    task_id uuid NOT NULL REFERENCES agent_runtime_tasks(id),
    sequence bigint NOT NULL CHECK (sequence >= 1),
    event jsonb NOT NULL CHECK (jsonb_typeof(event) = 'object'),
    PRIMARY KEY (task_id, sequence),
    CHECK ((event->>'sequence')::bigint = sequence)
);

CREATE FUNCTION guard_agent_runtime_task() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (NEW.id, NEW.user_id, NEW.project_id, NEW.operation,
        NEW.idempotency_key, NEW.request_sha256)
        IS DISTINCT FROM (OLD.id, OLD.user_id, OLD.project_id, OLD.operation,
        OLD.idempotency_key, OLD.request_sha256) THEN
        RAISE EXCEPTION 'AGENT_TASK_BINDING_IMMUTABLE';
    END IF;
    IF (NEW.snapshot, NEW.status, NEW.task_version)
        IS DISTINCT FROM (OLD.snapshot, OLD.status, OLD.task_version) THEN
        IF OLD.status IN ('completed', 'failed') OR NEW.task_version <> OLD.task_version + 1
            OR NOT ((OLD.status = 'queued' AND NEW.status IN ('queued', 'running'))
                OR (OLD.status = 'running' AND NEW.status IN ('completed', 'failed'))) THEN
            RAISE EXCEPTION 'AGENT_TASK_VERSION_CONFLICT';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER agent_runtime_task_guard BEFORE UPDATE ON agent_runtime_tasks
    FOR EACH ROW EXECUTE FUNCTION guard_agent_runtime_task();
