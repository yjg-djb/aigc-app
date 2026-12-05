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
  add column if not exists moderated_at timestamptz;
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
`;

/** Read-only fail-closed schema check for business requests (no runtime DDL). */
export async function requireOrderReviewsSchema(tx: QueryExecutor): Promise<void> {
  const present = (await tx.query<{ present: boolean }>(
    "select to_regclass('public.order_item_reviews') is not null present",
  )).rows[0]?.present;
  if (present !== true) {
    throw orderReviewError("订单评价表结构尚未安装，请联系运维执行安装脚本", 503, "ORDER_REVIEWS_SCHEMA_REQUIRED");
  }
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
      await tx.query(`grant select, insert, update(moderation_status, moderation_note, moderated_by, moderated_at) on public.order_item_reviews to "${grantRole}"`);
      await tx.query(`grant select, insert, update(reviewer_name, status) on public.product_reviews to "${grantRole}"`);
    }
  });
}
