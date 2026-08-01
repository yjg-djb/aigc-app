-- Keep product promises and checkout decisions server-owned. The preflight is
-- advisory for UX; create_order repeats every price, stock, product, and store
-- qualification check inside the same transaction that creates the order.

alter table public.products
  add column if not exists delivery_min_days smallint not null default 2,
  add column if not exists delivery_max_days smallint not null default 5,
  add column if not exists after_sales_summary text not null default 'Quality issues are eligible for after-sales review',
  add column if not exists shipping_method text not null default 'Standard tracked delivery',
  add column if not exists shipping_fee numeric(12,2) not null default 0,
  add column if not exists price_version uuid not null default gen_random_uuid(),
  add column if not exists price_updated_at timestamptz not null default now();

alter table public.product_variants
  add column if not exists price_version uuid not null default gen_random_uuid(),
  add column if not exists price_updated_at timestamptz not null default now();

alter table public.products
  drop constraint if exists products_delivery_days_check,
  add constraint products_delivery_days_check
    check (delivery_min_days between 0 and 365 and delivery_max_days between delivery_min_days and 365),
  drop constraint if exists products_after_sales_summary_length_check,
  add constraint products_after_sales_summary_length_check
    check (char_length(after_sales_summary) between 1 and 500),
  drop constraint if exists products_shipping_method_length_check,
  add constraint products_shipping_method_length_check
    check (char_length(shipping_method) between 1 and 160),
  drop constraint if exists products_shipping_fee_check,
  add constraint products_shipping_fee_check check (shipping_fee >= 0);

update public.products
set delivery_min_days = 7,
    delivery_max_days = 14,
    updated_at = now()
where customizable = true
  and delivery_min_days = 2
  and delivery_max_days = 5;

create or replace function public.rotate_product_price_version()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.base_price is distinct from old.base_price then
    new.price_version := gen_random_uuid();
    new.price_updated_at := now();
  end if;
  return new;
end;
$$;

create or replace function public.rotate_variant_price_version()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.price is distinct from old.price then
    new.price_version := gen_random_uuid();
    new.price_updated_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists products_price_version_trigger on public.products;
create trigger products_price_version_trigger
before update of base_price on public.products
for each row execute function public.rotate_product_price_version();

drop trigger if exists product_variants_price_version_trigger on public.product_variants;
create trigger product_variants_price_version_trigger
before update of price on public.product_variants
for each row execute function public.rotate_variant_price_version();

create table if not exists public.product_reviews (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  order_item_id uuid unique references public.order_items(id) on delete set null,
  user_id uuid references public.profiles(id) on delete set null,
  reviewer_name text not null default 'IDO user',
  rating smallint not null check (rating between 1 and 5),
  body text not null check (char_length(btrim(body)) between 2 and 1000),
  status text not null default 'active' check (status in ('active','hidden','deleted')),
  published_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (char_length(reviewer_name) between 1 and 80)
);

create index if not exists product_reviews_product_feed_idx
on public.product_reviews(product_id, published_at desc, id desc)
where status = 'active';

create index if not exists product_reviews_user_id_idx
on public.product_reviews(user_id)
where user_id is not null;

alter table public.product_reviews enable row level security;
revoke all on table public.product_reviews from public, anon, authenticated, service_role;
grant select, insert, update on table public.product_reviews to service_role;

create or replace function public.preflight_checkout(
  p_items jsonb,
  p_user_id uuid default auth.uid()
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := coalesce((select auth.uid()), p_user_id);
  v_item jsonb;
  v_product public.products%rowtype;
  v_variant public.product_variants%rowtype;
  v_quantity integer;
  v_unit_price numeric(12,2);
  v_stock integer;
  v_price_version uuid;
  v_lines jsonb := '[]'::jsonb;
  v_ready boolean := true;
  v_subtotal numeric(12,2) := 0;
  v_shipping numeric(12,2) := 0;
  v_code text;
  v_message text;
  v_status text;
  v_line_key text;
begin
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'AUTH_REQUIRED';
  end if;
  if jsonb_typeof(p_items) <> 'array'
    or jsonb_array_length(p_items) = 0
    or jsonb_array_length(p_items) > 50
  then
    raise exception using errcode = '22023', message = 'CHECKOUT_ITEMS_INVALID';
  end if;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_product := null;
    v_variant := null;
    v_code := null;
    v_message := null;
    v_status := 'ready';
    v_stock := null;
    v_price_version := null;
    v_line_key := left(coalesce(nullif(v_item->>'line_key',''), v_item->>'product_id'), 180);

    begin
      v_quantity := coalesce((v_item->>'quantity')::integer, 1);
    exception when others then
      v_quantity := 0;
    end;
    if v_quantity < 1 or v_quantity > 99 then
      v_status := 'blocked';
      v_code := 'CHECKOUT_QUANTITY_INVALID';
      v_message := 'Quantity must be between 1 and 99';
    end if;

    if v_code is null then
      select product.* into v_product
      from public.products as product
      join public.stores as store on store.id = product.store_id
      where product.id = (v_item->>'product_id')::uuid
        and product.status = 'active'
        and store.status = 'active'
        and store.qualification_expires_at is not null
        and store.qualification_expires_at > now();
      if not found then
        v_status := 'blocked';
        v_code := 'CHECKOUT_PRODUCT_UNAVAILABLE';
        v_message := 'Product or merchant is currently unavailable';
      end if;
    end if;

    if v_code is null then
      v_unit_price := v_product.base_price;
      v_price_version := v_product.price_version;
      if nullif(v_item->>'variant_id','') is not null then
        select * into v_variant
        from public.product_variants
        where id = (v_item->>'variant_id')::uuid
          and product_id = v_product.id;
        if not found then
          v_status := 'blocked';
          v_code := 'CHECKOUT_VARIANT_UNAVAILABLE';
          v_message := 'Selected variant is no longer available';
        else
          v_unit_price := v_variant.price;
          v_price_version := v_variant.price_version;
          v_stock := v_variant.stock;
          if v_variant.stock < v_quantity then
            v_status := 'blocked';
            v_code := 'CHECKOUT_STOCK_SHORTAGE';
            v_message := 'Selected variant does not have enough stock';
          end if;
        end if;
      elsif exists (
        select 1 from public.product_variants where product_id = v_product.id
      ) then
        v_status := 'blocked';
        v_code := 'CHECKOUT_VARIANT_REQUIRED';
        v_message := 'Select a product variant before checkout';
      end if;
    end if;

    if v_status = 'ready' then
      v_subtotal := v_subtotal + (v_unit_price * v_quantity);
      v_shipping := v_shipping + v_product.shipping_fee;
    else
      v_ready := false;
    end if;

    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'line_key', v_line_key,
      'product_id', v_item->>'product_id',
      'variant_id', nullif(v_item->>'variant_id',''),
      'status', v_status,
      'code', v_code,
      'message', v_message,
      'quantity', v_quantity,
      'unit_price', v_unit_price,
      'line_total', case when v_status = 'ready' then v_unit_price * v_quantity else null end,
      'stock', v_stock,
      'price_version', v_price_version,
      'delivery_min_days', v_product.delivery_min_days,
      'delivery_max_days', v_product.delivery_max_days,
      'after_sales_summary', v_product.after_sales_summary,
      'shipping_method', v_product.shipping_method,
      'shipping_fee', v_product.shipping_fee
    ));
  end loop;

  return jsonb_build_object(
    'ready', v_ready,
    'checked_at', now(),
    'currency', 'CNY',
    'subtotal', v_subtotal,
    'shipping_fee', v_shipping,
    'total', v_subtotal + v_shipping,
    'lines', v_lines
  );
end;
$$;

create or replace function public.get_product_review_summary(p_product_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'average', coalesce(round(avg(review.rating)::numeric, 1), 0),
    'total', count(*)
  )
  from public.product_reviews as review
  where review.product_id = p_product_id
    and review.status = 'active';
$$;

drop function if exists public.create_order(jsonb, uuid, text, uuid, text, uuid);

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
  v_shipping_fee numeric(12,2) := 0;
  v_item jsonb;
  v_product public.products%rowtype;
  v_variant public.product_variants%rowtype;
  v_lock_id uuid;
  v_quantity integer;
  v_unit_price numeric(12,2);
  v_price_version uuid;
begin
  if v_user_id is null then raise exception using errcode='42501', message='AUTH_REQUIRED'; end if;
  if (select auth.uid()) is not null and p_user_id is distinct from (select auth.uid()) then
    raise exception using errcode='42501', message='ORDER_USER_MISMATCH';
  end if;
  if p_idempotency_key is null then raise exception using errcode='22023', message='ORDER_IDEMPOTENCY_REQUIRED'; end if;
  if p_request_fingerprint is null or p_request_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception using errcode='22023', message='ORDER_FINGERPRINT_INVALID';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_user_id::text || ':' || p_idempotency_key::text, 0)
  );

  select record.order_id, record.request_fingerprint
  into v_existing_order_id, v_existing_fingerprint
  from private.order_creation_idempotency as record
  where record.user_id = v_user_id and record.idempotency_key = p_idempotency_key;

  if found then
    if v_existing_fingerprint is distinct from p_request_fingerprint then
      raise exception using errcode='P0001', message='ORDER_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing_order_id;
  end if;

  if p_address_id is not null and not exists (
    select 1 from public.addresses where id = p_address_id and user_id = v_user_id
  ) then
    raise exception using errcode='42501', message='ORDER_ADDRESS_FORBIDDEN';
  end if;
  if jsonb_typeof(p_items) <> 'array'
    or jsonb_array_length(p_items) = 0
    or jsonb_array_length(p_items) > 50
  then
    raise exception using errcode='22023', message='CHECKOUT_ITEMS_INVALID';
  end if;

  for v_lock_id in
    select variant.id
    from public.product_variants as variant
    join (
      select distinct nullif(item.value->>'variant_id','')::uuid as id
      from jsonb_array_elements(p_items) as item(value)
      where nullif(item.value->>'variant_id','') is not null
    ) as requested on requested.id = variant.id
    order by variant.id
    for update of variant
  loop
    null;
  end loop;

  insert into public.orders(id, order_no, user_id, address_id, note)
  values (
    v_order_id,
    'OD' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS'),
    v_user_id,
    p_address_id,
    left(coalesce(p_note,''), 500)
  );

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_variant := null;
    select product.* into v_product
    from public.products as product
    join public.stores as store on store.id = product.store_id
    where product.id = (v_item->>'product_id')::uuid
      and product.status = 'active'
      and store.status = 'active'
      and store.qualification_expires_at is not null
      and store.qualification_expires_at > now();
    if not found then
      raise exception using errcode='P0001', message='CHECKOUT_PRODUCT_UNAVAILABLE';
    end if;

    v_quantity := coalesce((v_item->>'quantity')::integer, 1);
    if v_quantity < 1 or v_quantity > 99 then
      raise exception using errcode='22023', message='CHECKOUT_QUANTITY_INVALID';
    end if;
    v_unit_price := v_product.base_price;
    v_price_version := v_product.price_version;

    if nullif(v_item->>'variant_id','') is not null then
      select * into v_variant
      from public.product_variants
      where id = (v_item->>'variant_id')::uuid and product_id = v_product.id;
      if not found then raise exception using errcode='P0001', message='CHECKOUT_VARIANT_UNAVAILABLE'; end if;
      if v_variant.stock < v_quantity then raise exception using errcode='P0001', message='CHECKOUT_STOCK_SHORTAGE'; end if;
      v_unit_price := v_variant.price;
      v_price_version := v_variant.price_version;

      update public.product_variants set stock = stock - v_quantity where id = v_variant.id;
    elsif exists (select 1 from public.product_variants where product_id = v_product.id) then
      raise exception using errcode='P0001', message='CHECKOUT_VARIANT_REQUIRED';
    end if;

    if nullif(v_item->>'expected_price_version','') is null
      or (v_item->>'expected_price_version')::uuid is distinct from v_price_version
    then
      raise exception using errcode='P0001', message='CHECKOUT_PRICE_CHANGED';
    end if;

    insert into public.order_items(
      order_id, product_id, variant_id, store_id, product_name, product_image, sku,
      unit_price, quantity, customization, line_total
    ) values (
      v_order_id, v_product.id, v_variant.id, v_product.store_id,
      v_product.name, v_product.cover_url, coalesce(v_variant.sku, v_product.sku),
      v_unit_price, v_quantity, coalesce(v_item->'customization','{}'::jsonb),
      v_unit_price * v_quantity
    );
    v_subtotal := v_subtotal + (v_unit_price * v_quantity);
    v_shipping_fee := v_shipping_fee + v_product.shipping_fee;
  end loop;

  insert into public.order_fulfillments(order_id, store_id, store_name, subtotal)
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
  set subtotal = v_subtotal,
      shipping_fee = v_shipping_fee,
      total = v_subtotal + v_shipping_fee,
      updated_at = now()
  where id = v_order_id;

  insert into private.order_creation_idempotency(
    user_id, idempotency_key, request_fingerprint, order_id
  ) values (v_user_id, p_idempotency_key, p_request_fingerprint, v_order_id);

  delete from public.cart_items as cart
  using jsonb_array_elements(p_items) as ordered(value)
  where cart.user_id = v_user_id
    and cart.product_id = (ordered.value->>'product_id')::uuid
    and cart.variant_id is not distinct from nullif(ordered.value->>'variant_id','')::uuid;

  insert into public.notifications(user_id, type, title, body, data)
  values (
    v_user_id,
    'order',
    'Order created',
    'Complete payment to continue order processing',
    jsonb_build_object('order_id', v_order_id)
  );

  return v_order_id;
end;
$$;

revoke all on function public.rotate_product_price_version(),
  public.rotate_variant_price_version(),
  public.preflight_checkout(jsonb, uuid),
  public.get_product_review_summary(uuid),
  public.create_order(jsonb, uuid, text, uuid, text, uuid)
from public, anon, authenticated, service_role;

grant execute on function public.rotate_product_price_version(),
  public.rotate_variant_price_version(),
  public.preflight_checkout(jsonb, uuid),
  public.get_product_review_summary(uuid),
  public.create_order(jsonb, uuid, text, uuid, text, uuid)
to service_role;

comment on table public.product_reviews is
  'Moderated purchase-linked product reviews. Public responses are projected by the application server.';
comment on function public.preflight_checkout(jsonb, uuid) is
  'Returns advisory per-line checkout readiness using current server price, stock, and store qualification.';
comment on function public.create_order(jsonb, uuid, text, uuid, text, uuid) is
  'Atomically creates or replays a server-priced order and rejects stale price versions.';
