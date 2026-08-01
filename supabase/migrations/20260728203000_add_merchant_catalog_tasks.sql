-- Durable merchant batch operations with item-level evidence and guarded rollback.

create table if not exists public.merchant_catalog_tasks (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  created_by uuid references public.profiles(id) on delete set null,
  deployment_scope text not null default 'preview' check (
    deployment_scope ~ '^[a-z0-9][a-z0-9_-]{0,62}$'
  ),
  task_type text not null check (task_type in ('price_adjust','stock_adjust','status_change')),
  status text not null default 'queued' check (status in ('queued','running','completed','partial','failed','rolled_back')),
  input jsonb not null default '{}'::jsonb,
  total_items integer not null default 0,
  processed_items integer not null default 0,
  succeeded_items integer not null default 0,
  failed_items integer not null default 0,
  rollback_supported boolean not null default false,
  rollback_deadline timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  rolled_back_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.merchant_catalog_task_items (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.merchant_catalog_tasks(id) on delete cascade,
  target_type text not null check (target_type in ('product','variant')),
  product_id uuid references public.products(id) on delete set null,
  variant_id uuid references public.product_variants(id) on delete set null,
  label text not null,
  status text not null default 'pending' check (status in ('pending','succeeded','failed','rolled_back','rollback_failed')),
  before_value jsonb not null default '{}'::jsonb,
  after_value jsonb not null default '{}'::jsonb,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists merchant_catalog_tasks_store_created_idx
  on public.merchant_catalog_tasks(deployment_scope, store_id, created_at desc);
create index if not exists merchant_catalog_task_items_task_status_idx
  on public.merchant_catalog_task_items(task_id, status);
create index if not exists merchant_catalog_task_items_product_idx
  on public.merchant_catalog_task_items(product_id)
  where product_id is not null;
create index if not exists merchant_catalog_task_items_variant_idx
  on public.merchant_catalog_task_items(variant_id)
  where variant_id is not null;

alter table public.merchant_catalog_tasks enable row level security;
alter table public.merchant_catalog_task_items enable row level security;

revoke all on public.merchant_catalog_tasks, public.merchant_catalog_task_items from public, anon, authenticated;
grant all privileges on public.merchant_catalog_tasks, public.merchant_catalog_task_items to service_role;
