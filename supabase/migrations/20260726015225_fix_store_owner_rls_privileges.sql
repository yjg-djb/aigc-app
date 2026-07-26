-- Keep store ownership checks compatible with the deliberately restricted
-- column-level Data API grant on public.stores.
-- Remote migration version: 20260726015225.

create or replace function public.current_user_owns_active_store(
  p_store_id uuid
) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.stores as owned_store
    where owned_store.id = p_store_id
      and owned_store.owner_id = (select auth.uid())
      and owned_store.status = 'active'
  );
$$;

revoke all on function public.current_user_owns_active_store(uuid)
from public, anon, authenticated, service_role;
grant execute on function public.current_user_owns_active_store(uuid)
to anon, authenticated;

drop policy if exists "read active or owned product templates"
  on public.product_templates;
create policy "read active or owned product templates"
  on public.product_templates for select
  to anon, authenticated
  using (
    status = 'active'
    or (select public.current_user_owns_active_store(product_templates.store_id))
  );

drop policy if exists "store owners insert own product templates"
  on public.product_templates;
create policy "store owners insert own product templates"
  on public.product_templates for insert
  to authenticated
  with check (
    (select public.current_user_owns_active_store(product_templates.store_id))
  );

drop policy if exists "store owners update own product templates"
  on public.product_templates;
create policy "store owners update own product templates"
  on public.product_templates for update
  to authenticated
  using (
    (select public.current_user_owns_active_store(product_templates.store_id))
  )
  with check (
    (select public.current_user_owns_active_store(product_templates.store_id))
  );

drop policy if exists "store owners read own manufacturing profile"
  on public.manufacturing_profiles;
create policy "store owners read own manufacturing profile"
  on public.manufacturing_profiles for select
  to authenticated
  using (
    (select public.current_user_owns_active_store(manufacturing_profiles.shop_id))
  );

drop policy if exists "store owners insert own manufacturing profile"
  on public.manufacturing_profiles;
create policy "store owners insert own manufacturing profile"
  on public.manufacturing_profiles for insert
  to authenticated
  with check (
    (select public.current_user_owns_active_store(manufacturing_profiles.shop_id))
  );

drop policy if exists "store owners update own manufacturing profile"
  on public.manufacturing_profiles;
create policy "store owners update own manufacturing profile"
  on public.manufacturing_profiles for update
  to authenticated
  using (
    (select public.current_user_owns_active_store(manufacturing_profiles.shop_id))
  )
  with check (
    (select public.current_user_owns_active_store(manufacturing_profiles.shop_id))
  );

drop policy if exists "authenticated read relevant order fulfillments"
  on public.order_fulfillments;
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
    or (select public.current_user_owns_active_store(order_fulfillments.store_id))
  );

drop policy if exists "authenticated read relevant order items"
  on public.order_items;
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
    or (select public.current_user_owns_active_store(order_items.store_id))
  );

do $$
begin
  if has_column_privilege(
    'authenticated',
    'public.stores',
    'owner_id',
    'select'
  ) then
    raise exception 'authenticated must not receive direct stores.owner_id access';
  end if;
end;
$$;

comment on function public.current_user_owns_active_store(uuid) is
  'RLS helper: true only when auth.uid() owns the referenced active store.';
