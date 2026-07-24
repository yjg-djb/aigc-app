-- Keep order ownership and store ownership checks in a single SELECT policy so
-- Postgres evaluates only one permissive policy per authenticated request.

create index if not exists order_fulfillments_status_updated_by_idx
  on public.order_fulfillments (status_updated_by)
  where status_updated_by is not null;

drop policy if exists "users read own order fulfillments" on public.order_fulfillments;
drop policy if exists "store owners read own fulfillments" on public.order_fulfillments;

create policy "authenticated read relevant order fulfillments"
on public.order_fulfillments for select
to authenticated
using (
  exists (
    select 1
    from public.orders as customer_order
    where customer_order.id = order_fulfillments.order_id
      and customer_order.user_id = (select auth.uid())
  )
  or exists (
    select 1
    from public.stores as merchant_store
    where merchant_store.id = order_fulfillments.store_id
      and merchant_store.owner_id = (select auth.uid())
      and merchant_store.status = 'active'
  )
);

drop policy if exists "users read own order items" on public.order_items;
drop policy if exists "store owners read own order items" on public.order_items;

create policy "authenticated read relevant order items"
on public.order_items for select
to authenticated
using (
  exists (
    select 1
    from public.orders as customer_order
    where customer_order.id = order_items.order_id
      and customer_order.user_id = (select auth.uid())
  )
  or exists (
    select 1
    from public.stores as merchant_store
    where merchant_store.id = order_items.store_id
      and merchant_store.owner_id = (select auth.uid())
      and merchant_store.status = 'active'
  )
);
