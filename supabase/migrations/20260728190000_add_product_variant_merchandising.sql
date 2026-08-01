-- Complete merchant SKU merchandising fields and add a second apparel sales axis.

alter table public.product_variants
  add column if not exists image_url text,
  add column if not exists barcode text,
  add column if not exists weight_grams integer not null default 0,
  add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'product_variants_weight_grams_check'
  ) then
    alter table public.product_variants
      add constraint product_variants_weight_grams_check
      check (weight_grams between 0 and 1000000);
  end if;
end $$;

create unique index if not exists product_variants_barcode_unique_idx
  on public.product_variants(barcode)
  where barcode is not null;

insert into public.category_attributes
  (id, category_id, key, label, layer, value_type, required, options, applies_to_descendants, status, sort_order)
values
  (
    '62000000-0000-4000-8000-000000000013',
    '61000000-0000-4000-8000-000000000004',
    'color',
    '成品配色',
    'sales',
    'select',
    true,
    '["石墨黑","雾岩灰","冰川白","钴蓝"]',
    true,
    'active',
    15
  )
on conflict (id) do update set
  category_id = excluded.category_id,
  key = excluded.key,
  label = excluded.label,
  layer = excluded.layer,
  value_type = excluded.value_type,
  required = excluded.required,
  options = excluded.options,
  applies_to_descendants = excluded.applies_to_descendants,
  status = excluded.status,
  sort_order = excluded.sort_order,
  updated_at = now();
