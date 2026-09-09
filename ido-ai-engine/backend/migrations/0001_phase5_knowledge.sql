CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS knowledge_items (
    id uuid PRIMARY KEY,
    project_id uuid NULL,
    category varchar(40) NOT NULL,
    title varchar(200) NOT NULL,
    content text NOT NULL,
    tags jsonb NOT NULL DEFAULT '[]'::jsonb,
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    version integer NOT NULL DEFAULT 1,
    embedding vector(256) NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_knowledge_items_project_id
    ON knowledge_items (project_id);

CREATE INDEX IF NOT EXISTS ix_knowledge_items_category
    ON knowledge_items (category);

CREATE INDEX IF NOT EXISTS ix_knowledge_items_embedding_hnsw
    ON knowledge_items USING hnsw (embedding vector_cosine_ops);

CREATE TABLE IF NOT EXISTS prompt_definitions (
    id uuid PRIMARY KEY,
    project_id uuid NULL,
    prompt_key varchar(80) NOT NULL,
    name varchar(160) NOT NULL,
    description text NOT NULL DEFAULT '',
    tags jsonb NOT NULL DEFAULT '[]'::jsonb,
    active_version integer NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    UNIQUE (project_id, prompt_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_prompt_definitions_scope_key
    ON prompt_definitions (
        COALESCE(project_id, '00000000-0000-0000-0000-000000000000'::uuid),
        prompt_key
    );

CREATE TABLE IF NOT EXISTS prompt_versions (
    prompt_id uuid NOT NULL REFERENCES prompt_definitions(id) ON DELETE CASCADE,
    version integer NOT NULL,
    template text NOT NULL,
    variables jsonb NOT NULL DEFAULT '[]'::jsonb,
    status varchar(20) NOT NULL,
    change_note text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL,
    PRIMARY KEY (prompt_id, version)
);

CREATE TABLE IF NOT EXISTS evaluation_rules (
    id uuid PRIMARY KEY,
    name varchar(160) NOT NULL,
    description text NOT NULL DEFAULT '',
    metric_key varchar(120) NOT NULL,
    operator varchar(10) NOT NULL,
    threshold double precision NOT NULL,
    weight double precision NOT NULL,
    enabled boolean NOT NULL DEFAULT true
);
