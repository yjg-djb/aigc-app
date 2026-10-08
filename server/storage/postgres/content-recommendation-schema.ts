import type { Database } from "../../core/database.ts";
export const contentRecommendationSchema = `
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
`;
/** Explicit installation only; application startup never migrates a live database. */
export async function installContentRecommendationSchema(database: Database): Promise<void> {
 await database.run(async tx => { await tx.query("select pg_advisory_xact_lock(hashtextextended('content-recommendations-schema-v1',0))"); await tx.query(contentRecommendationSchema); });
}
export async function verifyContentRecommendationSchema(database: Database): Promise<void> {
 const security=await database.query<{count:string}>("select count(*)::text count from pg_class where relnamespace=current_schema()::regnamespace and relname in ('content_recommendation_sessions','content_recommendation_items','content_recommendation_dismissals') and relrowsecurity");
 if(security.rows[0]?.count!=="3")throw Object.assign(new Error("Recommendation schema security mismatch"),{code:"CONTENT_RECOMMENDATION_SCHEMA_UNSAFE"});
 await database.query(`select s.id,s.viewer_id,s.personalized,s.analytics,s.preference_version,s.expires_at,
 i.creation_id,i.publication_version,i.position,i.served_at,i.watch_ms,i.product_opened,d.user_id
 from content_recommendation_sessions s join content_recommendation_items i on i.session_id=s.id
 left join content_recommendation_dismissals d on d.creation_id=i.creation_id where false`);
}
export async function pruneContentRecommendations(database: Database): Promise<number> {
 return database.run(async tx => (await tx.query("delete from content_recommendation_sessions where created_at<now()-interval '30 days'")).rowCount);
}
