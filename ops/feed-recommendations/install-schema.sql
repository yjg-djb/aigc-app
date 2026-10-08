BEGIN;
SET LOCAL search_path=public;
SET LOCAL statement_timeout='45s';
SET LOCAL lock_timeout='3s';
DO $$BEGIN
 IF current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867' THEN RAISE EXCEPTION 'FEED_DATABASE_MISMATCH'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('content-recommendations-schema-v1',0));
 IF EXISTS(SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relname IN('content_recommendation_sessions','content_recommendation_items','content_recommendation_dismissals')) THEN RAISE EXCEPTION 'FEED_SCHEMA_ALREADY_PRESENT'; END IF;
END$$;

create table if not exists content_recommendation_sessions (
 id uuid primary key, viewer_id uuid references profiles(id) on delete cascade,
 personalized boolean not null, analytics boolean not null, preference_version bigint not null,
 created_at timestamptz not null default now(), expires_at timestamptz not null default now()+interval '30 minutes'
);
create index if not exists content_recommendation_sessions_expiry on content_recommendation_sessions(created_at);
create index if not exists content_recommendation_sessions_owner on content_recommendation_sessions(viewer_id,created_at desc);
create table if not exists content_recommendation_items (
 session_id uuid not null references content_recommendation_sessions(id) on delete cascade,
 creation_id uuid not null references creation_projects(id) on delete cascade,
 publication_version bigint not null, position integer not null check(position between 1 and 100),
 served_at timestamptz, watch_ms integer not null default 0 check(watch_ms between 0 and 120000),
 product_opened boolean not null default false,
 primary key(session_id,creation_id), unique(session_id,position)
);
create index if not exists content_recommendation_items_content on content_recommendation_items(creation_id,session_id);
create table if not exists content_recommendation_dismissals (
 user_id uuid not null references profiles(id) on delete cascade,
 creation_id uuid not null references creation_projects(id) on delete cascade,
 created_at timestamptz not null default now(), primary key(user_id,creation_id)
);
alter table content_recommendation_sessions enable row level security;
alter table content_recommendation_items enable row level security;
alter table content_recommendation_dismissals enable row level security;
revoke all on content_recommendation_sessions,content_recommendation_items,content_recommendation_dismissals from public;

COMMIT;
SELECT 'feed-recommendations-installed';
