import type { Database, QueryExecutor } from "../../core/database.ts";

/** Separately versioned side table linking completed order items to public.product_reviews
 * without altering the frozen 0093/0149 migration ledger. */
export const orderReviewsSchemaSql = `
create table if not exists public.order_item_reviews (
  order_item_id uuid primary key references public.order_items(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  review_id uuid not null unique references public.product_reviews(id) on delete cascade,
  source_event_key text not null unique,
  request_fingerprint text not null check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
create index if not exists order_item_reviews_user_idx on public.order_item_reviews(user_id, created_at desc, order_item_id desc);
create index if not exists order_item_reviews_order_idx on public.order_item_reviews(order_id);
alter table public.order_item_reviews enable row level security;
revoke all on public.order_item_reviews from public;
do $$ begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'order_item_reviews' and policyname = 'order_item_reviews_owner'
  ) then
    create policy order_item_reviews_owner on public.order_item_reviews
      using (user_id = nullif(current_setting('app.account_id', true), '')::uuid);
  end if;
end $$;
`;

export async function ensureOrderReviewsSchema(tx: QueryExecutor): Promise<void> {
  const present = (await tx.query<{ present: boolean }>("select to_regclass('public.order_item_reviews') is not null present")).rows[0]?.present;
  if (present) return;
  await tx.query("select pg_advisory_xact_lock(hashtextextended('order-item-reviews-schema-v1',0))");
  await tx.query(orderReviewsSchemaSql);
}

export async function installOrderReviewsSchema(database: Database): Promise<void> {
  await database.run(async tx => {
    await tx.query("select pg_advisory_xact_lock(hashtextextended('order-item-reviews-schema-v1',0))");
    await tx.query(orderReviewsSchemaSql);
  });
}
