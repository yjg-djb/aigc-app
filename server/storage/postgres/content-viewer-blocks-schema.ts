import { createHash } from "node:crypto";
import { presentationStoreSql } from "./presentation-store-sql.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { contentError } from "../../context/content-community.ts";

const PG_ROLE_IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/u;

/** Additive side-schema (outside the frozen 0093/0149 migration ledger) storing account-scoped
 * blocked authors and hidden works so "屏蔽该作者" and "不感兴趣" persist across restarts, pagination,
 * and both recommend/following feeds, with strict RLS and full erasure on account deletion. */
export const contentViewerBlocksSchemaSql = `
create table if not exists public.content_blocked_authors (
  user_id uuid not null references public.profiles(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, author_id),
  check (user_id <> author_id)
);
create index if not exists content_blocked_authors_user_created_idx
  on public.content_blocked_authors(user_id, created_at desc);
create index if not exists content_blocked_authors_author_idx
  on public.content_blocked_authors(author_id);

create table if not exists public.content_hidden_creations (
  user_id uuid not null references public.profiles(id) on delete cascade,
  creation_id uuid not null references public.creation_projects(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, creation_id)
);
create index if not exists content_hidden_creations_user_created_idx
  on public.content_hidden_creations(user_id, created_at desc);

alter table public.content_blocked_authors enable row level security;
alter table public.content_hidden_creations enable row level security;
revoke all on public.content_blocked_authors, public.content_hidden_creations from public;

do $$ begin
  drop policy if exists content_blocked_authors_owner on public.content_blocked_authors;
  create policy content_blocked_authors_owner on public.content_blocked_authors
    for all
    using (user_id = nullif(current_setting('app.account_id', true), '')::uuid)
    with check (user_id = nullif(current_setting('app.account_id', true), '')::uuid);

  drop policy if exists content_hidden_creations_owner on public.content_hidden_creations;
  create policy content_hidden_creations_owner on public.content_hidden_creations
    for all
    using (user_id = nullif(current_setting('app.account_id', true), '')::uuid)
    with check (user_id = nullif(current_setting('app.account_id', true), '')::uuid);
end $$;

create or replace function public.is_public_creation_available(p_creation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
set row_security = off
as $$
  select exists (
    select 1 from public.creation_projects c
    where c.id = p_creation_id
      and c.publication_status = 'published'
      and c.moderation_status = 'active'
      and c.visibility = 'public'
  );
$$;
revoke all on function public.is_public_creation_available(uuid) from public;

create or replace function public.read_visible_creations(
  p_creation_id uuid, p_cursor_at timestamptz, p_cursor_id uuid, p_following boolean, p_limit integer
) returns table (
  id uuid, user_id uuid, content_kind text, public_title text, public_body text,
  cover_asset_ref text, video_asset_ref text, related_product_ids uuid[], publication_version integer,
  published_at timestamptz, like_count integer, comment_count integer, share_count integer,
  save_count bigint, cursor_at text, author_name text, author_avatar_url text, author_store_id text,
  viewer_liked boolean, viewer_saved boolean, viewer_following boolean
)
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
set row_security = off
as $$
  with viewer as (
    select nullif(current_setting('app.account_id', true), '')::uuid as id
  ), page as (
    select c.id, c.user_id, c.content_kind, coalesce(nullif(c.public_title, ''), c.title) as public_title,
           c.public_body, c.cover_asset_ref, c.video_asset_ref, c.related_product_ids, c.publication_version,
           c.published_at, c.like_count, c.comment_count, c.share_count, v.id as viewer_id
    from public.creation_projects c cross join viewer v
    where c.publication_status = 'published' and c.moderation_status = 'active' and c.visibility = 'public'
      and (p_creation_id is null or c.id = p_creation_id)
      and (p_cursor_at is null or (c.published_at, c.id) < (p_cursor_at, p_cursor_id))
      and (not p_following or exists (
        select 1 from public.content_follows f where f.follower_id = v.id and f.creator_id = c.user_id
      ))
      and not exists (select 1 from public.content_blocked_authors b where b.user_id = v.id and b.author_id = c.user_id)
      and not exists (select 1 from public.content_hidden_creations h where h.user_id = v.id and h.creation_id = c.id)
    order by c.published_at desc, c.id desc
    limit greatest(1, least(coalesce(p_limit, 20), 51))
  )
  select w.id, w.user_id, w.content_kind, w.public_title, w.public_body, w.cover_asset_ref, w.video_asset_ref,
         w.related_product_ids, w.publication_version, w.published_at, w.like_count, w.comment_count, w.share_count,
         (select count(*) from public.content_reactions r where r.creation_id = w.id and r.reaction_kind = 'save'),
         to_char(w.published_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
         p.display_name, p.avatar_url, ${presentationStoreSql("p")}::text,
         exists (select 1 from public.content_reactions r where r.creation_id = w.id and r.user_id = w.viewer_id and r.reaction_kind = 'like'),
         exists (select 1 from public.content_reactions r where r.creation_id = w.id and r.user_id = w.viewer_id and r.reaction_kind = 'save'),
         exists (select 1 from public.content_follows f where f.creator_id = w.user_id and f.follower_id = w.viewer_id)
  from page w left join public.profiles p on p.id = w.user_id
  order by w.published_at desc, w.id desc;
$$;
revoke all on function public.read_visible_creations(uuid, timestamptz, uuid, boolean, integer) from public;
`;

export const CONTENT_VIEWER_BLOCKS_SCHEMA_CHECKSUM = createHash("sha256")
  .update(contentViewerBlocksSchemaSql)
  .digest("hex");

function quoteRole(role: string): string {
  const normalized = role.trim();
  if (!PG_ROLE_IDENTIFIER.test(normalized)) {
    throw contentError(`非法的数据库角色名: ${role}`, 400, "CONTENT_VIEWER_BLOCKS_ROLE_INVALID");
  }
  return `"${normalized}"`;
}

/** Explicit installation only; business HTTP requests never run DDL. */
export async function installContentViewerBlocksSchema(
  database: Database,
  options: { readonly grantRole?: string } = {},
): Promise<void> {
  await database.run(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(hashtextextended('content-viewer-blocks-schema-v1', 0))");
    await tx.query(contentViewerBlocksSchemaSql);
    if (options.grantRole) {
      const role = quoteRole(options.grantRole);
      await tx.query(`grant select, insert, delete on public.content_blocked_authors, public.content_hidden_creations to ${role}`);
      await tx.query(`grant execute on function public.is_public_creation_available(uuid) to ${role}`);
      await tx.query(`grant execute on function public.read_visible_creations(uuid, timestamptz, uuid, boolean, integer) to ${role}`);
    }
  });
}

/** Read-only presence check for feed/recommendation filtering and fail-closed write guards. */
export async function contentViewerBlocksAvailable(tx: QueryExecutor): Promise<boolean> {
  const row = (
    await tx.query<{ readonly blocked: string | null; readonly hidden: string | null }>(
      "select to_regclass('public.content_blocked_authors')::text blocked, to_regclass('public.content_hidden_creations')::text hidden",
    )
  ).rows[0];
  return Boolean(row?.blocked && row?.hidden);
}

/** Fail closed with 503 if an operator has not installed the viewer-blocks side-schema yet. */
export async function requireContentViewerBlocksSchema(tx: QueryExecutor): Promise<void> {
  if (!(await contentViewerBlocksAvailable(tx))) {
    throw contentError(
      "内容屏蔽持久化结构尚未安装，请联系运维执行安装脚本",
      503,
      "CONTENT_VIEWER_BLOCKS_SCHEMA_REQUIRED",
    );
  }
}

export async function verifyContentViewerBlocksSchema(database: Database): Promise<void> {
  const security = await database.query<{ readonly count: string }>(
    `select count(*)::text count from pg_class
      where relnamespace = 'public'::regnamespace
        and relname in ('content_blocked_authors', 'content_hidden_creations')
        and relrowsecurity`,
  );
  if (security.rows[0]?.count !== "2") {
    throw Object.assign(new Error("Content viewer blocks schema RLS mismatch"), {
      code: "CONTENT_VIEWER_BLOCKS_SCHEMA_UNSAFE",
    });
  }
  await database.query("select id from public.read_visible_creations(null, null, null, false, 1) where false");
  await database.query("select user_id, author_id, created_at from public.content_blocked_authors where false");
  await database.query("select user_id, creation_id, created_at from public.content_hidden_creations where false");
}
