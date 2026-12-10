import type { Database, QueryExecutor } from "../../core/database.ts";
import { orderReviewError } from "../../context/order-reviews.ts";

const PG_ROLE_IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/u;

/** Separately versioned side table linking completed order items to public.product_reviews
 * without altering the frozen 0093/0149 migration ledger.
 * Explicit additive overlay: installed only by installOrderReviewsSchema / scripts/order-reviews-schema.mjs,
 * never via DDL during business requests. */
export const orderReviewsSchemaSql = `
create table if not exists public.order_item_reviews (
  order_item_id uuid primary key references public.order_items(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  review_id uuid not null unique references public.product_reviews(id) on delete cascade,
  moderation_status text not null default 'active' check (moderation_status in ('active', 'pending_review', 'rejected')),
  moderation_note text,
  moderated_by uuid references public.profiles(id) on delete set null,
  moderated_at timestamptz,
  source_event_key text not null unique,
  request_fingerprint text not null check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
alter table public.order_item_reviews
  add column if not exists moderation_status text not null default 'active',
  add column if not exists moderation_note text,
  add column if not exists moderated_by uuid references public.profiles(id) on delete set null,
  add column if not exists moderated_at timestamptz,
  add column if not exists merchant_reply text,
  add column if not exists merchant_replied_at timestamptz,
  add column if not exists merchant_replied_by uuid references public.profiles(id) on delete set null;
-- The previous writer represented reviews awaiting moderation solely as hidden.
-- Also repair rows already upgraded with the active default. A recorded decision
-- or an explicit rejection must survive every subsequent installation.
update public.order_item_reviews r
set moderation_status = 'pending_review'
from public.product_reviews pr
where pr.id = r.review_id and pr.status = 'hidden'
  and r.moderation_status = 'active'
  and r.moderated_at is null and r.moderated_by is null and r.moderation_note is null;
do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.order_item_reviews'::regclass
      and conname = 'order_item_reviews_moderation_status_check'
  ) then
    alter table public.order_item_reviews
      add constraint order_item_reviews_moderation_status_check
      check (moderation_status in ('active', 'pending_review', 'rejected'));
  end if;
end $$;
create index if not exists order_item_reviews_user_idx on public.order_item_reviews(user_id, created_at desc, order_item_id desc);
create index if not exists order_item_reviews_order_idx on public.order_item_reviews(order_id);
create index if not exists order_item_reviews_moderation_idx on public.order_item_reviews(moderation_status, created_at desc, order_item_id desc);
alter table public.order_item_reviews enable row level security;
revoke all on public.order_item_reviews from public;
do $$ begin
  if exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'order_item_reviews' and policyname = 'order_item_reviews_owner'
  ) then
    drop policy order_item_reviews_owner on public.order_item_reviews;
  end if;
  create policy order_item_reviews_owner on public.order_item_reviews
    for all
    using (user_id = nullif(current_setting('app.account_id', true), '')::uuid)
    with check (user_id = nullif(current_setting('app.account_id', true), '')::uuid);
end $$;
do $$ begin
  if to_regnamespace('ido_public_catalog') is not null and to_regclass('ido_public_catalog.products') is not null then
    execute $view$
      create or replace view ido_public_catalog.product_reviews with (security_barrier=true) as
      select r.id,r.product_id,r.reviewer_name,r.rating,r.body,r.status,r.published_at,
        case when oir.moderation_status='active' then nullif(btrim(oir.merchant_reply),'') else null end as merchant_reply,
        case when oir.moderation_status='active' and nullif(btrim(oir.merchant_reply),'') is not null then oir.merchant_replied_at else null end as merchant_replied_at
      from public.product_reviews r join ido_public_catalog.products p on p.id=r.product_id
      left join public.order_item_reviews oir on oir.review_id=r.id
      where r.status='active'
    $view$;
  end if;
end $$;

alter table public.order_item_reviews
  add column if not exists merchant_reply text,
  add column if not exists merchant_replied_at timestamptz;

drop function if exists public.read_order_review_moderation_queue(uuid, text, timestamptz, uuid, integer);
create or replace function public.read_order_review_moderation_queue(
  p_actor_id uuid,
  p_status text,
  p_cursor_at timestamptz,
  p_cursor_id uuid,
  p_limit integer
)
returns table (
  review_id text,
  order_id text,
  order_no text,
  order_item_id text,
  user_id text,
  product_id text,
  product_name text,
  product_image text,
  variant_name text,
  reviewer_name text,
  rating integer,
  body text,
  status text,
  moderation_status text,
  moderation_note text,
  merchant_reply text,
  merchant_replied_at timestamptz,
  created_at timestamptz,
  moderated_at timestamptz,
  published_at timestamptz,
  cursor_at text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
set row_security = off
as $$
declare
  v_actor_id uuid := nullif(current_setting('app.account_id', true), '')::uuid;
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 51));
begin
  if p_actor_id is null or v_actor_id is distinct from p_actor_id then
    return;
  end if;
  if not exists (
    select 1 from public.platform_admin_role_assignments a
    where a.user_id = p_actor_id
      and a.status = 'active'
      and (a.expires_at is null or a.expires_at > now())
      and a.role in ('super_admin', 'content_moderator', 'auditor')
  ) then
    return;
  end if;
  return query
  select
    r.review_id::text,
    r.order_id::text,
    o.order_no,
    r.order_item_id::text,
    r.user_id::text,
    pr.product_id::text,
    oi.product_name,
    oi.product_image,
    pv.name as variant_name,
    pr.reviewer_name,
    pr.rating::integer,
    pr.body,
    pr.status,
    r.moderation_status,
    r.moderation_note,
    r.merchant_reply,
    r.merchant_replied_at,
    r.created_at,
    r.moderated_at,
    pr.published_at,
    to_char(r.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_at
  from public.order_item_reviews r
  join public.product_reviews pr on pr.id = r.review_id
  join public.order_items oi on oi.id = r.order_item_id
  join public.orders o on o.id = r.order_id
  left join public.product_variants pv on pv.id = oi.variant_id
  where (p_status is null or p_status = 'all' or r.moderation_status = p_status)
    and (p_cursor_at is null or p_cursor_id is null or (r.created_at, r.review_id) < (p_cursor_at, p_cursor_id))
  order by r.created_at desc, r.review_id desc
  limit v_limit;
end;
$$;
revoke all on function public.read_order_review_moderation_queue(uuid, text, timestamptz, uuid, integer) from public;

create or replace function public.moderate_order_item_review(
  p_actor_id uuid,
  p_review_id uuid,
  p_action text,
  p_reason text,
  p_event_key text,
  p_fingerprint text
)
returns table (
  replayed boolean,
  review_id text,
  order_id text,
  order_no text,
  order_item_id text,
  product_id text,
  product_name text,
  product_image text,
  variant_name text,
  reviewer_name text,
  rating integer,
  body text,
  status text,
  moderation_status text,
  moderation_note text,
  published_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
set row_security = off
as $$
declare
  v_actor_id uuid := nullif(current_setting('app.account_id', true), '')::uuid;
  v_audit_resource text;
  v_audit_fingerprint text;
  v_current record;
  v_next_moderation text;
  v_next_public text;
begin
  if p_actor_id is null or v_actor_id is distinct from p_actor_id then
    raise exception 'ORDER_REVIEW_MODERATION_FORBIDDEN';
  end if;
  if not exists (
    select 1 from public.platform_admin_role_assignments a
    where a.user_id = p_actor_id
      and a.status = 'active'
      and (a.expires_at is null or a.expires_at > now())
      and a.role in ('super_admin', 'content_moderator')
  ) then
    raise exception 'ORDER_REVIEW_MODERATION_FORBIDDEN';
  end if;
  if p_action not in ('approve', 'reject') then
    raise exception 'ORDER_REVIEW_MODERATION_ACTION_INVALID';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_event_key, 0));

  select a.resource_id::text, a.metadata->>'request_fingerprint'
    into v_audit_resource, v_audit_fingerprint
  from public.platform_admin_audit_events a
  where a.source_event_key = p_event_key;

  if found then
    if v_audit_resource is distinct from p_review_id::text or v_audit_fingerprint is distinct from p_fingerprint then
      raise exception 'ORDER_REVIEW_MODERATION_IDEMPOTENCY_CONFLICT';
    end if;
    return query
    select
      true as replayed,
      r.review_id::text,
      r.order_id::text,
      o.order_no,
      r.order_item_id::text,
      pr.product_id::text,
      oi.product_name,
      oi.product_image,
      pv.name as variant_name,
      pr.reviewer_name,
      pr.rating::integer,
      pr.body,
      pr.status,
      r.moderation_status,
      r.moderation_note,
      pr.published_at
    from public.order_item_reviews r
    join public.product_reviews pr on pr.id = r.review_id
    join public.order_items oi on oi.id = r.order_item_id
    join public.orders o on o.id = r.order_id
    left join public.product_variants pv on pv.id = oi.variant_id
    where r.review_id = p_review_id;
    if not found then
      raise exception 'ORDER_REVIEW_NOT_FOUND';
    end if;
    return;
  end if;

  select
    r.review_id::text as review_id,
    r.order_id::text as order_id,
    o.order_no,
    r.order_item_id::text as order_item_id,
    pr.product_id::text as product_id,
    oi.product_name,
    oi.product_image,
    pv.name as variant_name,
    pr.reviewer_name,
    pr.rating::integer,
    pr.body,
    pr.status,
    r.moderation_status,
    r.moderation_note,
    pr.published_at
  into v_current
  from public.order_item_reviews r
  join public.product_reviews pr on pr.id = r.review_id
  join public.order_items oi on oi.id = r.order_item_id
  join public.orders o on o.id = r.order_id
  left join public.product_variants pv on pv.id = oi.variant_id
  where r.review_id = p_review_id
  for update of r, pr;

  if not found then
    raise exception 'ORDER_REVIEW_NOT_FOUND';
  end if;
  if v_current.moderation_status <> 'pending_review'
     and not (p_action = 'reject' and v_current.moderation_status = 'active') then
    raise exception 'ORDER_REVIEW_MODERATION_STATE_CONFLICT';
  end if;

  v_next_moderation := case when p_action = 'approve' then 'active' else 'rejected' end;
  v_next_public := case when p_action = 'approve' then 'active' else 'hidden' end;

  update public.product_reviews set status = v_next_public where id = p_review_id;
  update public.order_item_reviews
    set moderation_status = v_next_moderation,
        moderation_note = p_reason,
        moderated_by = p_actor_id,
        moderated_at = now()
    where public.order_item_reviews.review_id = p_review_id;
  insert into public.platform_admin_audit_events(
    actor_id, permission, action, resource_type, resource_id, source_event_key, reason, before_state, after_state, metadata
  ) values (
    p_actor_id,
    'platform.content.moderate',
    'order_review.' || p_action,
    'order_review',
    p_review_id::text,
    p_event_key,
    coalesce(p_reason, ''),
    jsonb_build_object('moderation_status', v_current.moderation_status, 'public_status', v_current.status),
    jsonb_build_object('moderation_status', v_next_moderation, 'public_status', v_next_public),
    jsonb_build_object('request_fingerprint', p_fingerprint, 'order_id', v_current.order_id, 'order_item_id', v_current.order_item_id)
  );

  return query
  select
    false as replayed,
    v_current.review_id,
    v_current.order_id,
    v_current.order_no,
    v_current.order_item_id,
    v_current.product_id,
    v_current.product_name,
    v_current.product_image,
    v_current.variant_name,
    v_current.reviewer_name,
    v_current.rating::integer,
    v_current.body,
    v_next_public,
    v_next_moderation,
    p_reason,
    v_current.published_at;
end;
$$;
revoke all on function public.moderate_order_item_review(uuid, uuid, text, text, text, text) from public;
`;

/** Read-only fail-closed schema check for business requests (no runtime DDL). */
export async function requireOrderReviewsSchema(tx: QueryExecutor): Promise<void> {
  const present = (await tx.query<{ present: boolean }>(
    `select count(*) = 4 as present
     from pg_catalog.pg_attribute
     where attrelid = to_regclass('public.order_item_reviews')
       and attname in ('moderation_status','moderation_note','moderated_by','moderated_at')
       and attnum > 0 and not attisdropped`,
  )).rows[0]?.present;
  if (present !== true) {
    throw orderReviewError("订单评价表结构尚未安装，请联系运维执行安装脚本", 503, "ORDER_REVIEWS_SCHEMA_REQUIRED");
  }
}

export async function orderReviewModerationHelperAvailable(tx: QueryExecutor): Promise<boolean> {
  const row = (await tx.query<{ present: boolean }>(
    `select (
       to_regprocedure('public.read_order_review_moderation_queue(uuid,text,timestamp with time zone,uuid,integer)') is not null
       and to_regprocedure('public.moderate_order_item_review(uuid,uuid,text,text,text,text)') is not null
     ) present`,
  )).rows[0];
  return row?.present === true;
}

export async function isRestrictedOrderReviewRole(tx: QueryExecutor): Promise<boolean> {
  const row = (await tx.query<{ restricted: boolean }>(`
    select (
      not coalesce(r.rolsuper, false)
      and not coalesce(r.rolbypassrls, false)
      and current_user <> coalesce((select tableowner from pg_tables where schemaname = 'public' and tablename = 'order_item_reviews'), current_user)
    ) as restricted
    from pg_roles r
    where r.rolname = current_user
  `)).rows[0];
  return row?.restricted === true;
}

export async function installOrderReviewsSchema(
  database: Database,
  options: { readonly grantRole?: string } = {},
): Promise<void> {
  const grantRole = options.grantRole?.trim();
  if (grantRole && !PG_ROLE_IDENTIFIER.test(grantRole)) {
    throw orderReviewError("数据库授权角色标识无效", 400, "ORDER_REVIEWS_ROLE_INVALID");
  }
  await database.run(async tx => {
    await tx.query("set local search_path = pg_catalog, public");
    await tx.query("select pg_advisory_xact_lock(hashtextextended('order-item-reviews-schema-v1',0))");
    await tx.query(orderReviewsSchemaSql);
    if (grantRole) {
      // The request role creates reviews. Moderation runs in the checked definer
      // function; account erasure has its own executor. Keep existing grants intact.
      await tx.query(`grant select, insert (order_item_id, order_id, user_id, review_id, moderation_status, source_event_key, request_fingerprint)
        on public.order_item_reviews to "${grantRole}"`);
      await tx.query(`grant select, insert (id, product_id, reviewer_name, rating, body, status)
        on public.product_reviews to "${grantRole}"`);
      await tx.query(`grant execute on function public.read_order_review_moderation_queue(uuid, text, timestamptz, uuid, integer) to "${grantRole}"`);
      await tx.query(`grant execute on function public.moderate_order_item_review(uuid, uuid, text, text, text, text) to "${grantRole}"`);
    }
  });
}
