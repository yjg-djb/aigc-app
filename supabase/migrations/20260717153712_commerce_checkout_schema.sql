create table if not exists public.favorites (
  user_id uuid not null references public.profiles(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, product_id)
);

create table if not exists public.cart_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  variant_id uuid references public.product_variants(id) on delete set null,
  quantity integer not null default 1 check (quantity > 0 and quantity <= 99),
  customization jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, product_id, variant_id)
);

create table if not exists public.addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  recipient text not null,
  phone text not null,
  province text not null default '',
  city text not null default '',
  district text not null default '',
  detail text not null,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_no text unique not null,
  user_id uuid not null references public.profiles(id) on delete restrict,
  address_id uuid references public.addresses(id) on delete set null,
  status text not null default 'pending_payment' check (status in ('pending_payment','paid','processing','shipped','completed','cancelled','refunded')),
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid','paid','refunding','refunded','failed')),
  currency text not null default 'CNY',
  subtotal numeric(12,2) not null default 0,
  shipping_fee numeric(12,2) not null default 0,
  discount numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  note text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  paid_at timestamptz
);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  variant_id uuid references public.product_variants(id) on delete set null,
  product_name text not null,
  product_image text,
  sku text,
  unit_price numeric(12,2) not null,
  quantity integer not null check (quantity > 0),
  customization jsonb not null default '{}'::jsonb,
  line_total numeric(12,2) not null,
  created_at timestamptz not null default now()
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete restrict,
  provider text not null check (provider in ('wechat','alipay','stripe','manual')),
  provider_payment_id text,
  status text not null default 'pending' check (status in ('pending','succeeded','failed','cancelled','refunded')),
  amount numeric(12,2) not null,
  currency text not null default 'CNY',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  type text not null,
  title text not null,
  body text not null default '',
  data jsonb not null default '{}'::jsonb,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists favorites_user_created_idx on public.favorites(user_id, created_at desc);
create index if not exists cart_items_user_updated_idx on public.cart_items(user_id, updated_at desc);
create index if not exists addresses_user_idx on public.addresses(user_id, is_default desc);
create index if not exists orders_user_created_idx on public.orders(user_id, created_at desc);
create index if not exists order_items_order_idx on public.order_items(order_id);
create index if not exists payments_order_idx on public.payments(order_id, created_at desc);
create index if not exists notifications_user_read_idx on public.notifications(user_id, is_read, created_at desc);

alter table public.favorites enable row level security;
alter table public.cart_items enable row level security;
alter table public.addresses enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.payments enable row level security;
alter table public.notifications enable row level security;

create policy "users manage own favorites" on public.favorites for all
  to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "users manage own cart" on public.cart_items for all
  to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "users manage own addresses" on public.addresses for all
  to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "users read own orders" on public.orders for select
  to authenticated using ((select auth.uid()) = user_id);
create policy "users read own order items" on public.order_items for select
  to authenticated using (
    exists (select 1 from public.orders o where o.id = order_id and o.user_id = (select auth.uid()))
  );
create policy "users read own payments" on public.payments for select
  to authenticated using ((select auth.uid()) = user_id);
create policy "users read own notifications" on public.notifications for select
  to authenticated using ((select auth.uid()) = user_id);
create policy "users update own notifications" on public.notifications for update
  to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.favorites, public.cart_items, public.addresses to authenticated;
grant select, update on public.notifications to authenticated;
grant select on public.orders, public.order_items, public.payments to authenticated;
grant all privileges on public.favorites, public.cart_items, public.addresses, public.orders,
  public.order_items, public.payments, public.notifications to service_role;

create or replace function public.create_order(
  p_items jsonb,
  p_address_id uuid default null,
  p_note text default '',
  p_user_id uuid default auth.uid()
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := coalesce(auth.uid(), p_user_id);
  v_order_id uuid := gen_random_uuid();
  v_subtotal numeric(12,2) := 0;
  v_item jsonb;
  v_product products%rowtype;
  v_variant product_variants%rowtype;
  v_quantity integer;
  v_unit_price numeric(12,2);
begin
  if v_user_id is null then raise exception 'Authentication required'; end if;
  if auth.uid() is not null and p_user_id is distinct from auth.uid() then
    raise exception 'Cannot create an order for another user';
  end if;
  if p_address_id is not null and not exists (
    select 1 from addresses where id = p_address_id and user_id = v_user_id
  ) then
    raise exception 'Address does not belong to the current user';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Order items are required';
  end if;

  insert into orders (id, order_no, user_id, address_id, note)
  values (v_order_id, 'OD' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS'), v_user_id, p_address_id, coalesce(p_note, ''));

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_variant := null;
    select * into v_product from products where id = (v_item->>'product_id')::uuid and status = 'active';
    if not found then raise exception 'Product is unavailable'; end if;
    v_quantity := greatest(1, least(99, coalesce((v_item->>'quantity')::integer, 1)));
    v_unit_price := v_product.base_price;

    if nullif(v_item->>'variant_id', '') is not null then
      select * into v_variant from product_variants
      where id = (v_item->>'variant_id')::uuid and product_id = v_product.id;
      if not found then raise exception 'Product variant is unavailable'; end if;
      v_unit_price := v_variant.price;
    end if;

    insert into order_items (
      order_id, product_id, variant_id, product_name, product_image, sku,
      unit_price, quantity, customization, line_total
    ) values (
      v_order_id, v_product.id, nullif(v_item->>'variant_id', '')::uuid,
      v_product.name, v_product.cover_url, coalesce(v_variant.sku, v_product.sku),
      v_unit_price, v_quantity, coalesce(v_item->'customization', '{}'::jsonb), v_unit_price * v_quantity
    );
    v_subtotal := v_subtotal + (v_unit_price * v_quantity);
  end loop;

  update orders set subtotal = v_subtotal, total = v_subtotal, updated_at = now() where id = v_order_id;
  delete from cart_items where user_id = v_user_id and product_id in (
    select (value->>'product_id')::uuid from jsonb_array_elements(p_items)
  );
  insert into notifications (user_id, type, title, body, data)
  values (v_user_id, 'order', '订单已创建', '请完成支付以继续处理订单', jsonb_build_object('order_id', v_order_id));
  return v_order_id;
end;
$$;

revoke all on function public.create_order(jsonb, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.create_order(jsonb, uuid, text, uuid) to authenticated, service_role;
