-- SKU-level low-stock thresholds and an immutable inventory movement ledger.

alter table public.product_variants
  add column if not exists low_stock_threshold integer not null default 5;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'product_variants_low_stock_threshold_check'
  ) then
    alter table public.product_variants
      add constraint product_variants_low_stock_threshold_check
      check (low_stock_threshold between 0 and 999999);
  end if;
end $$;

create table if not exists public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  variant_id uuid references public.product_variants(id) on delete set null,
  event_type text not null check (event_type in ('initial','increase','decrease','deleted')),
  previous_stock integer,
  new_stock integer,
  delta integer not null,
  source text not null default 'database_update',
  reason text,
  reference_type text,
  reference_id text,
  created_by uuid references public.profiles(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists inventory_movements_store_created_idx
  on public.inventory_movements(store_id, created_at desc);
create index if not exists inventory_movements_variant_created_idx
  on public.inventory_movements(variant_id, created_at desc)
  where variant_id is not null;
create index if not exists product_variants_low_stock_idx
  on public.product_variants(stock, low_stock_threshold, product_id);

create or replace function public.capture_inventory_movement()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_product_id uuid;
  v_variant_id uuid;
  v_variant_name text;
  v_variant_sku text;
  v_store_id uuid;
  v_product_name text;
  v_previous integer;
  v_next integer;
  v_event_type text;
begin
  if tg_op = 'INSERT' then
    v_product_id := new.product_id;
    v_variant_id := new.id;
    v_variant_name := new.name;
    v_variant_sku := new.sku;
    v_previous := null;
    v_next := new.stock;
    v_event_type := 'initial';
  elsif tg_op = 'DELETE' then
    v_product_id := old.product_id;
    v_variant_id := null;
    v_variant_name := old.name;
    v_variant_sku := old.sku;
    v_previous := old.stock;
    v_next := null;
    v_event_type := 'deleted';
  else
    if new.stock is not distinct from old.stock then return new; end if;
    v_product_id := new.product_id;
    v_variant_id := new.id;
    v_variant_name := new.name;
    v_variant_sku := new.sku;
    v_previous := old.stock;
    v_next := new.stock;
    v_event_type := case when new.stock > old.stock then 'increase' else 'decrease' end;
  end if;

  select product.store_id, product.name into v_store_id, v_product_name
  from public.products as product
  where product.id = v_product_id;

  if v_store_id is not null then
    insert into public.inventory_movements (
      store_id, product_id, variant_id, event_type,
      previous_stock, new_stock, delta, source, reason, created_by, metadata
    ) values (
      v_store_id,
      v_product_id,
      v_variant_id,
      v_event_type,
      v_previous,
      v_next,
      coalesce(v_next, 0) - coalesce(v_previous, 0),
      coalesce(nullif(current_setting('app.inventory_source', true), ''), 'database_update'),
      nullif(current_setting('app.inventory_reason', true), ''),
      auth.uid(),
      jsonb_build_object(
        'product_name', v_product_name,
        'variant_name', v_variant_name,
        'sku', v_variant_sku,
        'deleted_variant_id', case when tg_op = 'DELETE' then old.id else null end
      )
    );
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists product_variant_inventory_movement_trigger on public.product_variants;
create trigger product_variant_inventory_movement_trigger
after insert or update of stock or delete on public.product_variants
for each row execute function public.capture_inventory_movement();

create or replace function public.prevent_inventory_movement_mutation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  raise exception 'Inventory movements are immutable';
end;
$$;

drop trigger if exists inventory_movements_immutable_trigger on public.inventory_movements;
create trigger inventory_movements_immutable_trigger
before update or delete on public.inventory_movements
for each row execute function public.prevent_inventory_movement_mutation();

alter table public.inventory_movements enable row level security;
revoke all on public.inventory_movements from public, anon, authenticated;
grant select, insert on public.inventory_movements to service_role;
revoke update, delete on public.inventory_movements from service_role;
