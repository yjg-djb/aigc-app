-- Extend merchant catalog tasks with product import preflight evidence and row-level rollback.

alter table public.merchant_catalog_tasks
  drop constraint if exists merchant_catalog_tasks_task_type_check;

alter table public.merchant_catalog_tasks
  add constraint merchant_catalog_tasks_task_type_check
  check (task_type in ('price_adjust','stock_adjust','status_change','product_import'));

alter table public.merchant_catalog_task_items
  add column if not exists source_row integer,
  add column if not exists source_data jsonb not null default '{}'::jsonb;

alter table public.merchant_catalog_task_items
  drop constraint if exists merchant_catalog_task_items_source_row_check;

alter table public.merchant_catalog_task_items
  add constraint merchant_catalog_task_items_source_row_check
  check (source_row is null or source_row > 0);

create unique index if not exists merchant_catalog_task_items_source_row_idx
  on public.merchant_catalog_task_items(task_id, source_row)
  where source_row is not null;
