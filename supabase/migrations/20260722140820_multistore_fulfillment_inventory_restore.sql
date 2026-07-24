-- Split fulfillment by store and make inventory restoration idempotent.

alter table public.order_items
  add column if not exists store_id uuid references public.stores(id) on delete set null,
  add column if not exists inventory_restored_at timestamptz,
  add column if not exists inventory_restore_reason text;

update public.order_items as item
set store_id = product.store_id
from public.products as product
where item.product_id = product.id
  and item.store_id is null;

create table if not exists public.order_fulfillments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete restrict,
  store_name text not null,
  status text not null default 'pending_payment'
    check (status in ('pending_payment','paid','processing','shipped','completed','cancelled','refunded')),
  subtotal numeric(12,2) not null default 0 check (subtotal >= 0),
  tracking_carrier text,
  tracking_no text,
  merchant_note text not null default '',
  processing_at timestamptz,
  shipped_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  refunded_at timestamptz,
  status_updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (order_id, store_id),
  constraint order_fulfillments_tracking_required_check check (
    status not in ('shipped', 'completed')
    or (
      char_length(btrim(coalesce(tracking_carrier, ''))) between 2 and 50
      and char_length(btrim(coalesce(tracking_no, ''))) between 5 and 100
    )
  )
);

alter table public.order_items
  add column if not exists fulfillment_id uuid references public.order_fulfillments(id) on delete set null;

insert into public.order_fulfillments (
  order_id,
  store_id,
  store_name,
  status,
  subtotal,
  tracking_carrier,
  tracking_no,
  processing_at,
  shipped_at,
  completed_at,
  cancelled_at,
  refunded_at,
  status_updated_by,
  created_at,
  updated_at
)
select
  item.order_id,
  item.store_id,
  max(store.name),
  orders.status,
  sum(item.line_total),
  orders.tracking_carrier,
  orders.tracking_no,
  orders.processing_at,
  orders.shipped_at,
  orders.completed_at,
  orders.cancelled_at,
  orders.refunded_at,
  orders.status_updated_by,
  orders.created_at,
  orders.updated_at
from public.order_items as item
join public.orders as orders on orders.id = item.order_id
join public.stores as store on store.id = item.store_id
where item.store_id is not null
group by item.order_id, item.store_id, orders.id
on conflict (order_id, store_id) do update
set store_name = excluded.store_name,
    subtotal = excluded.subtotal,
    updated_at = excluded.updated_at;

update public.order_items as item
set fulfillment_id = fulfillment.id
from public.order_fulfillments as fulfillment
where fulfillment.order_id = item.order_id
  and fulfillment.store_id = item.store_id
  and item.fulfillment_id is null;

-- A parent order can contain multiple tracking numbers, so validity belongs to
-- each store fulfillment rather than the parent order.
alter table public.orders
  drop constraint if exists orders_tracking_required_check;

create index if not exists order_items_store_order_idx
  on public.order_items (store_id, order_id)
  where store_id is not null;

create index if not exists order_items_fulfillment_idx
  on public.order_items (fulfillment_id)
  where fulfillment_id is not null;

create index if not exists order_fulfillments_store_queue_idx
  on public.order_fulfillments (store_id, updated_at desc)
  where status in ('paid', 'processing', 'shipped');

create index if not exists order_fulfillments_order_idx
  on public.order_fulfillments (order_id);

create or replace function public.restore_order_inventory(
  p_order_id uuid,
  p_reason text
) returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_restored_units integer := 0;
begin
  if p_order_id is null then
    raise exception '订单编号不能为空';
  end if;

  with restored as (
    update public.order_items
    set inventory_restored_at = now(),
        inventory_restore_reason = left(btrim(coalesce(p_reason, '订单关闭')), 200)
    where order_id = p_order_id
      and variant_id is not null
      and inventory_restored_at is null
    returning variant_id, quantity
  ), totals as (
    select variant_id, sum(quantity)::integer as quantity
    from restored
    group by variant_id
  ), restocked as (
    update public.product_variants as variant
    set stock = variant.stock + totals.quantity
    from totals
    where variant.id = totals.variant_id
    returning variant.id
  )
  select coalesce(sum(quantity), 0)::integer
  into v_restored_units
  from restored;

  return v_restored_units;
end;
$$;

create or replace function public.transition_order(
  p_order_id uuid,
  p_action text,
  p_actor_id uuid,
  p_note text default '',
  p_tracking_carrier text default null,
  p_tracking_no text default null
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_now timestamptz := now();
  v_note text := btrim(coalesce(p_note, ''));
  v_carrier text := btrim(coalesce(p_tracking_carrier, ''));
  v_tracking_no text := btrim(coalesce(p_tracking_no, ''));
begin
  if p_actor_id is null then raise exception '操作人不能为空'; end if;

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;
  if not found then raise exception '订单不存在'; end if;

  if p_action = 'confirm_payment' then
    if v_order.status <> 'pending_payment' then raise exception '只有待付款订单可以确认收款'; end if;
    update public.orders
    set status = 'paid', payment_status = 'paid', paid_at = v_now,
        status_updated_by = p_actor_id, admin_note = v_note, updated_at = v_now
    where id = p_order_id;
    update public.order_fulfillments
    set status = 'paid', status_updated_by = p_actor_id, updated_at = v_now
    where order_id = p_order_id and status = 'pending_payment';
    insert into public.payments (
      order_id, user_id, provider, status, amount, currency, metadata, created_at, updated_at
    )
    select v_order.id, v_order.user_id, 'manual', 'succeeded', v_order.total, v_order.currency,
           jsonb_build_object('confirmed_by', p_actor_id, 'note', v_note), v_now, v_now
    where not exists (
      select 1 from public.payments where order_id = v_order.id and status = 'succeeded'
    );
  elsif p_action = 'start_processing' then
    if v_order.status <> 'paid' or v_order.payment_status <> 'paid' then raise exception '只有已付款订单可以开始生产'; end if;
    update public.orders
    set status = 'processing', processing_at = coalesce(processing_at, v_now),
        status_updated_by = p_actor_id, admin_note = v_note, updated_at = v_now
    where id = p_order_id;
    update public.order_fulfillments
    set status = 'processing', processing_at = coalesce(processing_at, v_now),
        status_updated_by = p_actor_id, updated_at = v_now
    where order_id = p_order_id and status = 'paid';
  elsif p_action = 'ship' then
    if v_order.status <> 'processing' then raise exception '只有生产中的订单可以发货'; end if;
    if char_length(v_carrier) < 2 or char_length(v_tracking_no) < 5 then raise exception '请填写有效物流公司和运单号'; end if;
    update public.orders
    set status = 'shipped', shipped_at = coalesce(shipped_at, v_now),
        tracking_carrier = v_carrier, tracking_no = v_tracking_no,
        status_updated_by = p_actor_id, admin_note = v_note, updated_at = v_now
    where id = p_order_id;
    update public.order_fulfillments
    set status = 'shipped', shipped_at = coalesce(shipped_at, v_now),
        tracking_carrier = v_carrier, tracking_no = v_tracking_no,
        status_updated_by = p_actor_id, updated_at = v_now
    where order_id = p_order_id and status in ('paid', 'processing');
  elsif p_action = 'complete' then
    if v_order.status <> 'shipped' then raise exception '只有已发货订单可以完成'; end if;
    update public.orders
    set status = 'completed', completed_at = coalesce(completed_at, v_now),
        status_updated_by = p_actor_id, admin_note = v_note, updated_at = v_now
    where id = p_order_id;
    update public.order_fulfillments
    set status = 'completed', completed_at = coalesce(completed_at, v_now),
        status_updated_by = p_actor_id, updated_at = v_now
    where order_id = p_order_id and status = 'shipped';
  elsif p_action = 'cancel' then
    if v_order.status <> 'pending_payment' then raise exception '只有待付款订单可以取消'; end if;
    if char_length(v_note) < 4 then raise exception '请填写明确的取消原因'; end if;
    perform public.restore_order_inventory(p_order_id, v_note);
    update public.orders
    set status = 'cancelled', payment_status = 'unpaid', cancelled_at = v_now,
        status_updated_by = p_actor_id, admin_note = v_note, updated_at = v_now
    where id = p_order_id;
    update public.order_fulfillments
    set status = 'cancelled', cancelled_at = v_now,
        status_updated_by = p_actor_id, updated_at = v_now
    where order_id = p_order_id and status = 'pending_payment';
  elsif p_action = 'refund' then
    if v_order.status not in ('paid', 'processing', 'shipped', 'completed') then raise exception '当前订单不能退款'; end if;
    if char_length(v_note) < 4 then raise exception '请填写明确的退款原因'; end if;
    perform public.restore_order_inventory(p_order_id, v_note);
    update public.orders
    set status = 'refunded', payment_status = 'refunded', refunded_at = v_now,
        status_updated_by = p_actor_id, admin_note = v_note, updated_at = v_now
    where id = p_order_id;
    update public.order_fulfillments
    set status = 'refunded', refunded_at = v_now,
        status_updated_by = p_actor_id, updated_at = v_now
    where order_id = p_order_id and status not in ('cancelled', 'refunded');
    update public.payments
    set status = 'refunded',
        metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('refund_reason', v_note, 'refunded_by', p_actor_id),
        updated_at = v_now
    where order_id = p_order_id and status = 'succeeded';
  else
    raise exception '订单处理动作不正确';
  end if;

  return p_order_id;
end;
$$;

create or replace function public.create_order(
  p_items jsonb,
  p_address_id uuid default null,
  p_note text default '',
  p_user_id uuid default auth.uid()
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := coalesce((select auth.uid()), p_user_id);
  v_order_id uuid := gen_random_uuid();
  v_subtotal numeric(12,2) := 0;
  v_item jsonb;
  v_product public.products%rowtype;
  v_variant public.product_variants%rowtype;
  v_lock_id uuid;
  v_quantity integer;
  v_unit_price numeric(12,2);
begin
  if v_user_id is null then raise exception '请先登录'; end if;
  if (select auth.uid()) is not null and p_user_id is distinct from (select auth.uid()) then
    raise exception '不能为其他用户创建订单';
  end if;
  if p_address_id is not null and not exists (
    select 1 from public.addresses where id = p_address_id and user_id = v_user_id
  ) then
    raise exception '收货地址不属于当前用户';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception '订单中没有商品';
  end if;

  for v_lock_id in
    select variant.id
    from public.product_variants as variant
    join (
      select distinct nullif(item.value->>'variant_id', '')::uuid as id
      from jsonb_array_elements(p_items) as item(value)
      where nullif(item.value->>'variant_id', '') is not null
    ) as requested on requested.id = variant.id
    order by variant.id
    for update of variant
  loop
    null;
  end loop;

  insert into public.orders (id, order_no, user_id, address_id, note)
  values (v_order_id, 'OD' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS'), v_user_id, p_address_id, coalesce(p_note, ''));

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_variant := null;
    select product.* into v_product
    from public.products as product
    join public.stores as store on store.id = product.store_id and store.status = 'active'
    where product.id = (v_item->>'product_id')::uuid
      and product.status = 'active';
    if not found then raise exception '商品不存在、店铺未开通或商品已下架'; end if;

    v_quantity := coalesce((v_item->>'quantity')::integer, 1);
    if v_quantity < 1 or v_quantity > 99 then
      raise exception '商品数量必须在 1 到 99 之间';
    end if;
    v_unit_price := v_product.base_price;

    if nullif(v_item->>'variant_id', '') is not null then
      select * into v_variant
      from public.product_variants
      where id = (v_item->>'variant_id')::uuid and product_id = v_product.id;
      if not found then raise exception '商品规格不存在或已失效'; end if;
      if v_variant.stock < v_quantity then raise exception '当前规格库存不足'; end if;
      v_unit_price := v_variant.price;

      update public.product_variants
      set stock = stock - v_quantity
      where id = v_variant.id;
    elsif exists (select 1 from public.product_variants where product_id = v_product.id) then
      raise exception '请选择商品规格';
    end if;

    insert into public.order_items (
      order_id, product_id, variant_id, store_id, product_name, product_image, sku,
      unit_price, quantity, customization, line_total
    ) values (
      v_order_id, v_product.id, v_variant.id, v_product.store_id,
      v_product.name, v_product.cover_url, coalesce(v_variant.sku, v_product.sku),
      v_unit_price, v_quantity, coalesce(v_item->'customization', '{}'::jsonb), v_unit_price * v_quantity
    );
    v_subtotal := v_subtotal + (v_unit_price * v_quantity);
  end loop;

  insert into public.order_fulfillments (order_id, store_id, store_name, subtotal)
  select item.order_id, item.store_id, max(store.name), sum(item.line_total)
  from public.order_items as item
  join public.stores as store on store.id = item.store_id
  where item.order_id = v_order_id
  group by item.order_id, item.store_id;

  update public.order_items as item
  set fulfillment_id = fulfillment.id
  from public.order_fulfillments as fulfillment
  where item.order_id = v_order_id
    and fulfillment.order_id = item.order_id
    and fulfillment.store_id = item.store_id;

  update public.orders
  set subtotal = v_subtotal, total = v_subtotal, updated_at = now()
  where id = v_order_id;

  delete from public.cart_items as cart
  using jsonb_array_elements(p_items) as ordered(value)
  where cart.user_id = v_user_id
    and cart.product_id = (ordered.value->>'product_id')::uuid
    and cart.variant_id is not distinct from nullif(ordered.value->>'variant_id', '')::uuid;

  insert into public.notifications (user_id, type, title, body, data)
  values (v_user_id, 'order', '订单已创建', '请完成支付以继续处理订单', jsonb_build_object('order_id', v_order_id));

  return v_order_id;
end;
$$;

create or replace function public.transition_store_fulfillment(
  p_fulfillment_id uuid,
  p_store_id uuid,
  p_actor_id uuid,
  p_action text,
  p_note text default '',
  p_tracking_carrier text default null,
  p_tracking_no text default null
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_order_id uuid;
  v_order public.orders%rowtype;
  v_fulfillment public.order_fulfillments%rowtype;
  v_parent_status text;
  v_now timestamptz := now();
  v_note text := left(btrim(coalesce(p_note, '')), 500);
  v_carrier text := btrim(coalesce(p_tracking_carrier, ''));
  v_tracking_no text := btrim(coalesce(p_tracking_no, ''));
begin
  if p_actor_id is null then raise exception '操作人不能为空'; end if;

  select order_id into v_order_id
  from public.order_fulfillments
  where id = p_fulfillment_id;
  if v_order_id is null then raise exception '店铺履约单不存在'; end if;

  -- Lock parent first so admin and merchant transitions share one lock order.
  select * into v_order
  from public.orders
  where id = v_order_id
  for update;

  select * into v_fulfillment
  from public.order_fulfillments
  where id = p_fulfillment_id
  for update;

  if v_fulfillment.store_id is distinct from p_store_id then raise exception '不能处理其他店铺的订单'; end if;
  if v_order.payment_status <> 'paid' then raise exception '订单尚未付款，不能履约'; end if;

  if p_action = 'start_processing' then
    if v_fulfillment.status <> 'paid' then raise exception '只有待生产的店铺订单可以开始生产'; end if;
    update public.order_fulfillments
    set status = 'processing', processing_at = coalesce(processing_at, v_now),
        merchant_note = v_note, status_updated_by = p_actor_id, updated_at = v_now
    where id = p_fulfillment_id;
  elsif p_action = 'ship' then
    if v_fulfillment.status <> 'processing' then raise exception '只有生产中的店铺订单可以发货'; end if;
    if char_length(v_carrier) < 2 or char_length(v_tracking_no) < 5 then raise exception '请填写有效物流公司和运单号'; end if;
    update public.order_fulfillments
    set status = 'shipped', shipped_at = coalesce(shipped_at, v_now),
        tracking_carrier = v_carrier, tracking_no = v_tracking_no,
        merchant_note = v_note, status_updated_by = p_actor_id, updated_at = v_now
    where id = p_fulfillment_id;
  elsif p_action = 'complete' then
    if v_fulfillment.status <> 'shipped' then raise exception '只有已发货的店铺订单可以完成'; end if;
    update public.order_fulfillments
    set status = 'completed', completed_at = coalesce(completed_at, v_now),
        merchant_note = v_note, status_updated_by = p_actor_id, updated_at = v_now
    where id = p_fulfillment_id;
  else
    raise exception '店铺订单处理动作不正确';
  end if;

  select case
    when bool_and(status = 'completed') then 'completed'
    when bool_and(status in ('shipped', 'completed')) then 'shipped'
    when bool_or(status in ('processing', 'shipped', 'completed')) then 'processing'
    when bool_and(status = 'paid') then 'paid'
    else v_order.status
  end
  into v_parent_status
  from public.order_fulfillments
  where order_id = v_order_id;

  update public.orders
  set status = v_parent_status,
      processing_at = case when v_parent_status in ('processing','shipped','completed') then coalesce(processing_at, v_now) else processing_at end,
      shipped_at = case when v_parent_status in ('shipped','completed') then coalesce(shipped_at, v_now) else shipped_at end,
      completed_at = case when v_parent_status = 'completed' then coalesce(completed_at, v_now) else completed_at end,
      tracking_carrier = case when p_action = 'ship' and (select count(*) from public.order_fulfillments where order_id = v_order_id) = 1 then v_carrier else tracking_carrier end,
      tracking_no = case when p_action = 'ship' and (select count(*) from public.order_fulfillments where order_id = v_order_id) = 1 then v_tracking_no else tracking_no end,
      status_updated_by = p_actor_id,
      updated_at = v_now
  where id = v_order_id;

  return p_fulfillment_id;
end;
$$;

alter table public.order_fulfillments enable row level security;

drop policy if exists "users read own order fulfillments" on public.order_fulfillments;
create policy "users read own order fulfillments"
on public.order_fulfillments for select
to authenticated
using (
  exists (
    select 1 from public.orders as orders
    where orders.id = order_id and orders.user_id = (select auth.uid())
  )
);

drop policy if exists "store owners read own fulfillments" on public.order_fulfillments;
create policy "store owners read own fulfillments"
on public.order_fulfillments for select
to authenticated
using (
  exists (
    select 1 from public.stores as store
    where store.id = store_id and store.owner_id = (select auth.uid()) and store.status = 'active'
  )
);

drop policy if exists "store owners read own order items" on public.order_items;
create policy "store owners read own order items"
on public.order_items for select
to authenticated
using (
  exists (
    select 1 from public.stores as store
    where store.id = store_id and store.owner_id = (select auth.uid()) and store.status = 'active'
  )
);

revoke all privileges on public.order_fulfillments from anon;
grant select on public.order_fulfillments to authenticated;
grant all privileges on public.order_fulfillments to service_role;

revoke all on function public.restore_order_inventory(uuid, text) from public, anon, authenticated;
grant execute on function public.restore_order_inventory(uuid, text) to service_role;

revoke all on function public.create_order(jsonb, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.create_order(jsonb, uuid, text, uuid) to service_role;

revoke all on function public.transition_order(uuid, text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.transition_order(uuid, text, uuid, text, text, text) to service_role;

revoke all on function public.transition_store_fulfillment(uuid, uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.transition_store_fulfillment(uuid, uuid, uuid, text, text, text, text) to service_role;

comment on table public.order_fulfillments is 'One independently fulfilled sub-order per store in a customer order.';
comment on column public.order_items.store_id is 'Store snapshot used for authorization and settlement even if the product changes later.';
comment on column public.order_items.inventory_restored_at is 'Idempotency marker preventing duplicate stock restoration.';
