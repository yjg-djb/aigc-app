-- Move merchant catalog batches to a leased, retryable background worker queue.

alter table public.merchant_catalog_tasks
  drop constraint if exists merchant_catalog_tasks_status_check;

alter table public.merchant_catalog_tasks
  add constraint merchant_catalog_tasks_status_check
  check (status in ('queued','running','retry_wait','completed','partial','failed','rolled_back'));

alter table public.merchant_catalog_tasks
  add column if not exists idempotency_key uuid,
  add column if not exists request_fingerprint text,
  add column if not exists attempt_count integer not null default 0,
  add column if not exists max_attempts integer not null default 5,
  add column if not exists chunk_size integer not null default 25,
  add column if not exists next_attempt_at timestamptz,
  add column if not exists lease_owner uuid,
  add column if not exists lease_expires_at timestamptz,
  add column if not exists last_error text;

alter table public.merchant_catalog_tasks
  drop constraint if exists merchant_catalog_tasks_request_fingerprint_check,
  drop constraint if exists merchant_catalog_tasks_attempt_count_check,
  drop constraint if exists merchant_catalog_tasks_max_attempts_check,
  drop constraint if exists merchant_catalog_tasks_chunk_size_check;

alter table public.merchant_catalog_tasks
  add constraint merchant_catalog_tasks_request_fingerprint_check
    check (request_fingerprint is null or request_fingerprint ~ '^[0-9a-f]{64}$'),
  add constraint merchant_catalog_tasks_attempt_count_check
    check (attempt_count >= 0),
  add constraint merchant_catalog_tasks_max_attempts_check
    check (max_attempts between 1 and 20),
  add constraint merchant_catalog_tasks_chunk_size_check
    check (chunk_size between 1 and 100);

create unique index if not exists merchant_catalog_tasks_store_idempotency_idx
  on public.merchant_catalog_tasks(deployment_scope, store_id, idempotency_key)
  where idempotency_key is not null;

create index if not exists merchant_catalog_tasks_worker_queue_idx
  on public.merchant_catalog_tasks(
    deployment_scope,
    status,
    next_attempt_at,
    created_at
  )
  where status in ('queued','running','retry_wait');

alter table public.merchant_catalog_task_items
  drop constraint if exists merchant_catalog_task_items_status_check;

alter table public.merchant_catalog_task_items
  add constraint merchant_catalog_task_items_status_check
  check (status in ('pending','processing','succeeded','failed','rolled_back','rollback_failed'));

alter table public.merchant_catalog_task_items
  add column if not exists attempt_count integer not null default 0,
  add column if not exists processing_started_at timestamptz;

alter table public.merchant_catalog_task_items
  drop constraint if exists merchant_catalog_task_items_attempt_count_check;

alter table public.merchant_catalog_task_items
  add constraint merchant_catalog_task_items_attempt_count_check
  check (attempt_count >= 0);

create or replace function public.claim_merchant_catalog_task(
  p_worker_id uuid,
  p_deployment_scope text default 'preview',
  p_lease_seconds integer default 180
)
returns setof public.merchant_catalog_tasks
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_task_id uuid;
  v_lease_seconds integer := greatest(30, least(coalesce(p_lease_seconds, 180), 900));
  v_deployment_scope text := pg_catalog.lower(
    pg_catalog.btrim(
      coalesce(nullif(p_deployment_scope, ''), 'preview')
    )
  );
begin
  if v_deployment_scope !~ '^[a-z0-9][a-z0-9_-]{0,62}$' then
    raise exception using
      errcode = '22023',
      message = 'INVALID_WORKER_DEPLOYMENT_SCOPE';
  end if;

  select task.id
  into v_task_id
  from public.merchant_catalog_tasks task
  where task.deployment_scope = v_deployment_scope
    and (
    task.status = 'queued'
    or (
      task.status = 'retry_wait'
      and coalesce(task.next_attempt_at, pg_catalog.now()) <= pg_catalog.now()
    )
    or (
      task.status = 'running'
      and task.lease_expires_at < pg_catalog.now()
    )
  )
    and exists (
      select 1
      from public.merchant_catalog_task_items item
      where item.task_id = task.id
        and item.status in ('pending','processing')
    )
  order by
    case when task.status = 'running' then 0 else 1 end,
    coalesce(task.next_attempt_at, task.created_at),
    task.created_at
  for update skip locked
  limit 1;

  if v_task_id is null then
    return;
  end if;

  update public.merchant_catalog_task_items
  set status = 'pending',
      processing_started_at = null,
      updated_at = pg_catalog.now()
  where task_id = v_task_id
    and status = 'processing';

  update public.merchant_catalog_tasks
  set status = 'running',
      lease_owner = p_worker_id,
      lease_expires_at = pg_catalog.now() + pg_catalog.make_interval(secs => v_lease_seconds),
      started_at = coalesce(started_at, pg_catalog.now()),
      next_attempt_at = null,
      updated_at = pg_catalog.now()
  where id = v_task_id;

  return query
  select task.*
  from public.merchant_catalog_tasks task
  where task.id = v_task_id;
end;
$$;

revoke all on function public.claim_merchant_catalog_task(uuid, text, integer)
  from public, anon, authenticated;
grant execute on function public.claim_merchant_catalog_task(uuid, text, integer)
  to service_role;

comment on function public.claim_merchant_catalog_task(uuid, text, integer) is
  'Atomically claims one deployment-scoped catalog task, recovers stale item claims, and assigns a bounded worker lease.';
