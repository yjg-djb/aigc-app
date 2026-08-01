-- Platform-managed category tree and layered product attributes.

create table if not exists public.product_categories (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid references public.product_categories(id) on delete restrict,
  name text not null,
  slug text not null unique,
  allows_products boolean not null default true,
  status text not null default 'active' check (status in ('active','disabled')),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.category_attributes (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.product_categories(id) on delete cascade,
  key text not null,
  label text not null,
  layer text not null check (layer in ('sales','display','manufacturing','ai_editable')),
  value_type text not null default 'text' check (value_type in ('text','select','number','boolean')),
  required boolean not null default false,
  unit text,
  options jsonb not null default '[]'::jsonb,
  applies_to_descendants boolean not null default true,
  status text not null default 'active' check (status in ('active','disabled')),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (category_id, key)
);

alter table public.products
  add column if not exists category_id uuid references public.product_categories(id) on delete set null,
  add column if not exists catalog_attributes jsonb not null default '{}'::jsonb;

create index if not exists product_categories_parent_sort_idx on public.product_categories(parent_id, sort_order, name);
create index if not exists category_attributes_category_sort_idx on public.category_attributes(category_id, sort_order, label);
create index if not exists products_category_id_status_idx on public.products(category_id, status);

alter table public.product_categories enable row level security;
alter table public.category_attributes enable row level security;

drop policy if exists "public reads active product categories" on public.product_categories;
create policy "public reads active product categories" on public.product_categories for select
  to anon, authenticated using (status = 'active');

drop policy if exists "public reads active category attributes" on public.category_attributes;
create policy "public reads active category attributes" on public.category_attributes for select
  to anon, authenticated using (
    status = 'active'
    and exists (
      select 1 from public.product_categories category
      where category.id = category_id and category.status = 'active'
    )
  );

grant select on public.product_categories, public.category_attributes to anon, authenticated;
grant all privileges on public.product_categories, public.category_attributes to service_role;

insert into public.product_categories (id, parent_id, name, slug, allows_products, status, sort_order)
values
  ('61000000-0000-4000-8000-000000000001', null, '珠宝饰品', 'jewelry', false, 'active', 10),
  ('61000000-0000-4000-8000-000000000002', '61000000-0000-4000-8000-000000000001', '戒指', 'rings', true, 'active', 11),
  ('61000000-0000-4000-8000-000000000003', '61000000-0000-4000-8000-000000000001', '项链', 'necklaces', true, 'active', 12),
  ('61000000-0000-4000-8000-000000000004', null, '服装与运动', 'apparel-sports', false, 'active', 20),
  ('61000000-0000-4000-8000-000000000005', '61000000-0000-4000-8000-000000000004', '服装', 'clothing', true, 'active', 21),
  ('61000000-0000-4000-8000-000000000006', '61000000-0000-4000-8000-000000000004', '滑雪装备', 'ski-equipment', true, 'active', 22),
  ('61000000-0000-4000-8000-000000000007', null, '箱包与礼物', 'bags-gifts', false, 'active', 30),
  ('61000000-0000-4000-8000-000000000008', '61000000-0000-4000-8000-000000000007', '箱包', 'bags', true, 'active', 31),
  ('61000000-0000-4000-8000-000000000009', '61000000-0000-4000-8000-000000000007', '礼物推荐', 'gifts', true, 'active', 32)
on conflict (id) do update set
  parent_id = excluded.parent_id,
  name = excluded.name,
  slug = excluded.slug,
  allows_products = excluded.allows_products,
  status = excluded.status,
  sort_order = excluded.sort_order,
  updated_at = now();
insert into public.category_attributes
  (id, category_id, key, label, layer, value_type, required, options, applies_to_descendants, status, sort_order)
values
  ('62000000-0000-4000-8000-000000000001', '61000000-0000-4000-8000-000000000001', 'size', '销售尺码', 'sales', 'select', true, '["10号","12号","14号","16号","18号"]', true, 'active', 10),
  ('62000000-0000-4000-8000-000000000002', '61000000-0000-4000-8000-000000000001', 'material', '主体材质', 'display', 'select', true, '["925银","18K金","镀金银","玫瑰金色"]', true, 'active', 20),
  ('62000000-0000-4000-8000-000000000003', '61000000-0000-4000-8000-000000000001', 'production_process', '制造工艺', 'manufacturing', 'text', true, '[]', true, 'active', 30),
  ('62000000-0000-4000-8000-000000000004', '61000000-0000-4000-8000-000000000001', 'engraving', '刻字内容', 'ai_editable', 'text', false, '[]', true, 'active', 40),
  ('62000000-0000-4000-8000-000000000005', '61000000-0000-4000-8000-000000000004', 'size', '销售尺码', 'sales', 'select', true, '["XS","S","M","L","XL","XXL"]', true, 'active', 10),
  ('62000000-0000-4000-8000-000000000006', '61000000-0000-4000-8000-000000000004', 'material', '面料与材质', 'display', 'text', true, '[]', true, 'active', 20),
  ('62000000-0000-4000-8000-000000000007', '61000000-0000-4000-8000-000000000004', 'production_process', '生产工艺', 'manufacturing', 'text', true, '[]', true, 'active', 30),
  ('62000000-0000-4000-8000-000000000008', '61000000-0000-4000-8000-000000000004', 'design_color', '可编辑配色', 'ai_editable', 'text', false, '[]', true, 'active', 40),
  ('62000000-0000-4000-8000-000000000009', '61000000-0000-4000-8000-000000000007', 'size', '销售规格', 'sales', 'text', true, '[]', true, 'active', 10),
  ('62000000-0000-4000-8000-000000000010', '61000000-0000-4000-8000-000000000007', 'material', '主体材质', 'display', 'text', true, '[]', true, 'active', 20),
  ('62000000-0000-4000-8000-000000000011', '61000000-0000-4000-8000-000000000007', 'production_process', '生产工艺', 'manufacturing', 'text', true, '[]', true, 'active', 30),
  ('62000000-0000-4000-8000-000000000012', '61000000-0000-4000-8000-000000000007', 'personal_mark', '个性标识', 'ai_editable', 'text', false, '[]', true, 'active', 40)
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
