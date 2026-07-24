alter table public.products
  add column if not exists metadata jsonb not null default '{}'::jsonb;

create index if not exists products_status_category_idx
  on public.products (status, category, created_at desc);

create index if not exists products_resource_type_idx
  on public.products (resource_type, created_at desc);
