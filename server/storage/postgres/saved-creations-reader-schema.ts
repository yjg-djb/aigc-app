import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { contentError } from "../../context/content-community.ts";
import { presentationStoreSql } from "./presentation-store-sql.ts";

const PG_ROLE_IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/u;

const PUBLISHED_WORK = "c.publication_status='published' and c.moderation_status='active' and c.visibility='public'";

// Shared with the legacy owner-operated read path so its visibility rules stay identical.
export const publicInteractionAuthorSql = `
  select c.user_id as author_id from public.creation_projects c
  where $1::text = 'creation' and c.id = $2::uuid and ${PUBLISHED_WORK}
  union all
  select r.user_id as author_id from public.content_comments r
  join public.creation_projects c on c.id = r.creation_id
  where $1::text = 'comment' and r.id = $2::uuid and r.status='published'
    and r.moderation_status='active' and ${PUBLISHED_WORK}`;

/** Additive side-schema installer (outside the frozen 0093/0149 migration ledger) providing a narrowly
 * scoped SECURITY DEFINER reader so non-owner / NOBYPASSRLS runtime roles can list the authenticated
 * viewer's own saved public works (including works authored by other users and accurate total save_count)
 * without relaxing row-level security on creation_projects or content_reactions. */
export const savedCreationsReaderSchemaSql = `
-- Saves and reports need only the author of a currently public work or visible comment.
create or replace function public.read_public_interaction_author_id(text, uuid)
returns uuid
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select visible.author_id from (${publicInteractionAuthorSql}) visible
  where nullif(current_setting('app.account_id', true), '') is not null
$$;
revoke all on function public.read_public_interaction_author_id(text, uuid) from public;

create or replace function public.read_viewer_saved_public_creations(
  p_viewer_id uuid,
  p_cursor_at timestamptz,
  p_cursor_id uuid,
  p_limit integer
)
returns table (
  id uuid,
  user_id uuid,
  content_kind text,
  title text,
  public_title text,
  public_body text,
  cover_asset_ref text,
  video_asset_ref text,
  related_product_ids uuid[],
  publication_version integer,
  published_at timestamptz,
  like_count integer,
  comment_count integer,
  share_count integer,
  save_count bigint,
  saved_at timestamptz,
  cursor_at text,
  author_name text,
  author_avatar_url text,
  author_store_id text,
  viewer_liked boolean,
  viewer_saved boolean,
  viewer_following boolean
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
set row_security = off
as $$
declare
  v_account_id uuid := nullif(current_setting('app.account_id', true), '')::uuid;
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 51));
begin
  if p_viewer_id is null or v_account_id is distinct from p_viewer_id then
    return;
  end if;
  return query
  with saved_page as (
    select
      c.id,
      c.user_id,
      c.content_kind,
      c.title,
      c.public_title,
      c.public_body,
      c.cover_asset_ref,
      c.video_asset_ref,
      c.related_product_ids,
      c.publication_version,
      c.published_at,
      c.like_count,
      c.comment_count,
      c.share_count,
      r.created_at as saved_at,
      to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_at,
      p.display_name as author_name,
      p.avatar_url as author_avatar_url,
      ${presentationStoreSql("p")}::text as author_store_id,
      exists(
        select 1 from public.content_reactions lk
        where lk.creation_id = c.id and lk.user_id = p_viewer_id and lk.reaction_kind = 'like'
      ) as viewer_liked,
      true as viewer_saved,
      exists(
        select 1 from public.content_follows f
        where f.creator_id = c.user_id and f.follower_id = p_viewer_id
      ) as viewer_following
    from public.content_reactions r
    join public.creation_projects c on c.id = r.creation_id
    left join public.profiles p on p.id = c.user_id
    where r.user_id = p_viewer_id
      and r.reaction_kind = 'save'
      and c.publication_status = 'published'
      and c.moderation_status = 'active'
      and c.visibility = 'public'
      and (p_cursor_at is null or p_cursor_id is null or (r.created_at, r.creation_id) < (p_cursor_at, p_cursor_id))
    order by r.created_at desc, r.creation_id desc
    limit v_limit
  ),
  saves as (
    select saved.creation_id, count(*)::bigint as save_count
    from public.content_reactions saved
    join saved_page on saved_page.id = saved.creation_id
    where saved.reaction_kind = 'save'
    group by saved.creation_id
  )
  select
    sp.id,
    sp.user_id,
    sp.content_kind,
    sp.title,
    sp.public_title,
    sp.public_body,
    sp.cover_asset_ref,
    sp.video_asset_ref,
    sp.related_product_ids,
    sp.publication_version,
    sp.published_at,
    sp.like_count,
    sp.comment_count,
    sp.share_count,
    coalesce(sv.save_count, 0)::bigint as save_count,
    sp.saved_at,
    sp.cursor_at,
    sp.author_name,
    sp.author_avatar_url,
    sp.author_store_id,
    sp.viewer_liked,
    sp.viewer_saved,
    sp.viewer_following
  from saved_page sp
  left join saves sv on sv.creation_id = sp.id
  order by sp.saved_at desc, sp.id desc;
end;
$$;
revoke all on function public.read_viewer_saved_public_creations(uuid, timestamptz, uuid, integer) from public;
`;

export const savedCreationsReaderChecksum = createHash("sha256").update(savedCreationsReaderSchemaSql).digest("hex");

export async function savedCreationsReaderAvailable(tx: QueryExecutor): Promise<boolean> {
  const row = (await tx.query<{ present: boolean }>(
    "select to_regprocedure('public.read_viewer_saved_public_creations(uuid,timestamp with time zone,uuid,integer)') is not null present",
  )).rows[0];
  return row?.present === true;
}

export async function isRestrictedCreationReaderRole(tx: QueryExecutor): Promise<boolean> {
  const row = (await tx.query<{ restricted: boolean }>(`
    select (
      not coalesce(r.rolsuper, false)
      and not coalesce(r.rolbypassrls, false)
      and current_user <> coalesce((select tableowner from pg_tables where schemaname = 'public' and tablename = 'creation_projects'), current_user)
    ) as restricted
    from pg_roles r
    where r.rolname = current_user
  `)).rows[0];
  return row?.restricted === true;
}

export async function installSavedCreationsReaderSchema(
  database: Database,
  options: { readonly grantRole?: string } = {},
): Promise<void> {
  const grantRole = options.grantRole?.trim();
  if (grantRole && !PG_ROLE_IDENTIFIER.test(grantRole)) {
    throw contentError("数据库授权角色标识无效", 400, "SAVED_CREATIONS_READER_ROLE_INVALID");
  }
  await database.run(async tx => {
    await tx.query("set local search_path = pg_catalog, public");
    await tx.query("select pg_advisory_xact_lock(hashtextextended('saved-creations-reader-schema-v1', 0))");
    await tx.query(savedCreationsReaderSchemaSql);
    if (grantRole) {
      await tx.query(`grant execute on function public.read_viewer_saved_public_creations(uuid, timestamptz, uuid, integer) to "${grantRole}"`);
      await tx.query(`grant execute on function public.read_public_interaction_author_id(text, uuid) to "${grantRole}"`);
    }
  });
}
