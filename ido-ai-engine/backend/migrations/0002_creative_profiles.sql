CREATE TABLE IF NOT EXISTS creative_user_profiles (
    user_id uuid PRIMARY KEY,
    profile jsonb NOT NULL DEFAULT '{}'::jsonb,
    creation_count integer NOT NULL DEFAULT 0,
    revision_count integer NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_creative_user_profiles_updated_at
    ON creative_user_profiles (updated_at DESC);
