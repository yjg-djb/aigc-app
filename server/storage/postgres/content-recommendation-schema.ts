import { recommendationAccessSql, recommendationRuntimeFunctions } from "./content-recommendation-access.ts";
import type { Database } from "../../core/database.ts";
export const contentRecommendationSchema = `
create table if not exists public.content_recommendation_sessions (
 id uuid primary key, viewer_id uuid references public.profiles(id) on delete cascade,
 personalized boolean not null, analytics boolean not null, preference_version bigint not null,
 created_at timestamptz not null default now(), expires_at timestamptz not null default now()+interval '30 minutes'
);
create index if not exists content_recommendation_sessions_expiry on public.content_recommendation_sessions(created_at);
create index if not exists content_recommendation_sessions_owner on public.content_recommendation_sessions(viewer_id,created_at desc);
create table if not exists public.content_recommendation_items (
 session_id uuid not null references public.content_recommendation_sessions(id) on delete cascade,
 creation_id uuid not null references public.creation_projects(id) on delete cascade,
 publication_version bigint not null, position integer not null check(position between 1 and 100),
 served_at timestamptz, watch_ms integer not null default 0 check(watch_ms between 0 and 120000),
 product_opened boolean not null default false,
 primary key(session_id,creation_id), unique(session_id,position)
);
create index if not exists content_recommendation_items_content on public.content_recommendation_items(creation_id,session_id);
create table if not exists public.content_recommendation_dismissals (
 user_id uuid not null references public.profiles(id) on delete cascade,
 creation_id uuid not null references public.creation_projects(id) on delete cascade,
 created_at timestamptz not null default now(), primary key(user_id,creation_id)
);
alter table public.content_recommendation_sessions enable row level security;
alter table public.content_recommendation_items enable row level security;
alter table public.content_recommendation_dismissals enable row level security;
revoke all on public.content_recommendation_sessions,public.content_recommendation_items,public.content_recommendation_dismissals from public;
`;
/** Explicit installation only. Existing snapshots and feedback are retained on upgrade. */
export async function installContentRecommendationSchema(database: Database, options: {grantRole?: string} = {}): Promise<void> {
  const role = options.grantRole;
  if (role !== undefined && (!/^[a-z_][a-z0-9_]{0,62}$/u.test(role) || role.startsWith("pg_")
      || ["public","current_user","session_user","current_role"].includes(role))) {
    throw new Error("Invalid recommendation application role");
  }
  await database.run(async tx => {
    await tx.query("set local search_path=pg_catalog,pg_temp");
    await tx.query("select pg_advisory_xact_lock(hashtextextended('content-recommendations-schema-v1',0))");
    await tx.query(contentRecommendationSchema);
    await tx.query(recommendationAccessSql);
    if (role) {
      const target = await tx.query<{eligible:boolean}>(`
        select not (r.rolsuper or r.rolbypassrls or pg_has_role(r.oid,c.relowner,'USAGE')) eligible
        from pg_roles r,pg_class c where r.rolname=$1 and c.oid='public.content_recommendation_sessions'::regclass`, [role]);
      if (!target.rows[0]?.eligible) throw new Error("Expected an existing non-owner recommendation application role");
      const functions = recommendationRuntimeFunctions.map(signature => `public.${signature}`).join(",");
      await tx.query(`grant execute on function ${functions} to "${role}"`);
    }
  });
}
export async function verifyContentRecommendationSchema(database: Database): Promise<void> {
  const security = await database.query<{count:string}>("select count(*)::text count from pg_class where relnamespace='public'::regnamespace and relname in ('content_recommendation_sessions','content_recommendation_items','content_recommendation_dismissals') and relrowsecurity");
  if (security.rows[0]?.count !== "3") throw Object.assign(new Error("Recommendation schema security mismatch"), {code:"CONTENT_RECOMMENDATION_SCHEMA_UNSAFE"});
  const privateSignature = "public.rec_exclusions()";
  const signatures = [...recommendationRuntimeFunctions.map(signature => `public.${signature}`), privateSignature];
  const access = await database.query<{ready:boolean}>(`
    select bool_and(coalesce(p.prosecdef
      and 'search_path=pg_catalog,pg_temp'=any(array(select replace(setting,' ','') from unnest(p.proconfig) setting))
      and 'row_security=off'=any(p.proconfig)
      and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
        where acl.grantee=0 and acl.privilege_type='EXECUTE')
      and case when f.signature=$2 then pg_has_role(p.proowner,'USAGE') or not has_function_privilege(p.oid,'execute')
        else has_function_privilege(p.oid,'execute') end,false)) ready
    from unnest($1::text[]) f(signature) left join pg_proc p on p.oid=to_regprocedure(f.signature)`, [signatures, privateSignature]);
  if (!access.rows[0]?.ready) throw Object.assign(new Error("Recommendation functions missing, unsafe or inaccessible"), {code:"CONTENT_RECOMMENDATION_SCHEMA_UNSAFE"});
}
export async function pruneContentRecommendations(database: Database): Promise<number> {
 return database.run(async tx => (await tx.query("delete from content_recommendation_sessions where created_at<now()-interval '30 days'")).rowCount);
}
