import { createHash } from "node:crypto";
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
  await database.query("select user_id, author_id, created_at from public.content_blocked_authors where false");
  await database.query("select user_id, creation_id, created_at from public.content_hidden_creations where false");
}
