-- Make order creation safe to replay after duplicate taps, token refreshes, and
-- network timeouts without exposing idempotency records through the Data API.

create schema if not exists private;

create table if not exists private.order_creation_idempotency (
  user_id uuid not null references public.profiles(id) on delete cascade,
  idempotency_key uuid not null,
  request_fingerprint text not null
    check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, idempotency_key)
);

alter table private.order_creation_idempotency enable row level security;
revoke all on table private.order_creation_idempotency
from public, anon, authenticated, service_role;
grant usage on schema private to service_role;
grant select, insert on table private.order_creation_idempotency to service_role;

drop function if exists public.create_order(jsonb, uuid, text, uuid);

create or replace function public.create_order(
  p_items jsonb,
  p_idempotency_key uuid,
  p_request_fingerprint text,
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
  v_existing_order_id uuid;
  v_existing_fingerprint text;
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
  if p_idempotency_key is null then
    raise exception '订单幂等键不能为空';
  end if;
  if p_request_fingerprint is null
    or p_request_fingerprint !~ '^[0-9a-f]{64}$'
  then
    raise exception '订单请求指纹不正确';
  end if;

  -- Serialize only the same user's same checkout attempt. Inventory rows are
  -- still locked later in stable UUID order to avoid cross-cart deadlocks.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      v_user_id::text || ':' || p_idempotency_key::text,
      0
    )
  );

  select record.order_id, record.request_fingerprint
  into v_existing_order_id, v_existing_fingerprint
  from private.order_creation_idempotency as record
  where record.user_id = v_user_id
    and record.idempotency_key = p_idempotency_key;

  if found then
    if v_existing_fingerprint is distinct from p_request_fingerprint then
      raise exception using
        errcode = 'P0001',
        message = 'ORDER_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing_order_id;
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
  values (
    v_order_id,
    'OD' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS'),
    v_user_id,
    p_address_id,
    coalesce(p_note, '')
  );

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

  insert into private.order_creation_idempotency (
    user_id,
    idempotency_key,
    request_fingerprint,
    order_id
  ) values (
    v_user_id,
    p_idempotency_key,
    p_request_fingerprint,
    v_order_id
  );

  delete from public.cart_items as cart
  using jsonb_array_elements(p_items) as ordered(value)
  where cart.user_id = v_user_id
    and cart.product_id = (ordered.value->>'product_id')::uuid
    and cart.variant_id is not distinct from nullif(ordered.value->>'variant_id', '')::uuid;

  insert into public.notifications (user_id, type, title, body, data)
  values (
    v_user_id,
    'order',
    '订单已创建',
    '请完成支付以继续处理订单',
    jsonb_build_object('order_id', v_order_id)
  );

  return v_order_id;
end;
$$;

revoke all on function public.create_order(jsonb, uuid, text, uuid, text, uuid)
from public, anon, authenticated, service_role;
grant execute on function public.create_order(jsonb, uuid, text, uuid, text, uuid)
to service_role;

comment on table private.order_creation_idempotency is
  'Server-only order creation replay ledger; stores request hashes, never raw checkout payloads.';
comment on function public.create_order(jsonb, uuid, text, uuid, text, uuid) is
  'Atomically creates or replays one server-priced order per user idempotency key.';
