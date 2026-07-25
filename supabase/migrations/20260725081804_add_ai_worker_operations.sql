-- Track long-running image workers without exposing operational metadata to
-- browser clients. The public schema is used by PostgREST, so keep RLS enabled
-- and remove anon/authenticated privileges even though only the API uses it.
create table if not exists public.ai_worker_heartbeats (
  worker_id uuid primary key,
  runtime_name text not null check (
    char_length(runtime_name) between 1 and 100
  ),
  release_sha text check (
    release_sha is null or char_length(release_sha) <= 64
  ),
  status text not null default 'online' check (
    status in ('online', 'degraded', 'stopping')
  ),
  started_at timestamptz not null,
  heartbeat_at timestamptz not null default now(),
  current_job_id uuid references public.generation_jobs(id)
    on delete set null,
  processed_count bigint not null default 0 check (
    processed_count >= 0
  ),
  failed_count bigint not null default 0 check (
    failed_count >= 0
  ),
  last_job_at timestamptz,
  last_error_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists ai_worker_heartbeats_freshness_idx
  on public.ai_worker_heartbeats(heartbeat_at desc)
  where status in ('online', 'degraded');

alter table public.ai_worker_heartbeats enable row level security;

revoke all on public.ai_worker_heartbeats
  from public, anon, authenticated;
grant all privileges on public.ai_worker_heartbeats to service_role;

comment on table public.ai_worker_heartbeats is
  'Server-only liveness records for independently deployed AI generation workers.';

-- Return one server-only operational snapshot. Queue and worker internals are
-- deliberately not granted to browser roles.
create or replace function public.get_ai_operations_snapshot(
  p_worker_stale_seconds integer default 60
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with parameters as (
    select greatest(
      15,
      least(
        coalesce(p_worker_stale_seconds, 60),
        3600
      )
    ) as stale_seconds
  ),
  worker_summary as (
    select
      pg_catalog.count(*) as worker_count,
      pg_catalog.count(*) filter (
        where worker.status in ('online', 'degraded')
          and worker.heartbeat_at >= pg_catalog.now()
            - pg_catalog.make_interval(secs => parameters.stale_seconds)
      ) as fresh_worker_count,
      pg_catalog.max(worker.heartbeat_at) as last_heartbeat_at,
      coalesce(
        pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'workerId', worker.worker_id,
            'runtimeName', worker.runtime_name,
            'releaseSha', worker.release_sha,
            'status', worker.status,
            'startedAt', worker.started_at,
            'heartbeatAt', worker.heartbeat_at,
            'processedCount', worker.processed_count,
            'failedCount', worker.failed_count,
            'lastJobAt', worker.last_job_at,
            'lastErrorAt', worker.last_error_at
          )
          order by worker.heartbeat_at desc
        ),
        '[]'::jsonb
      ) as workers
    from public.ai_worker_heartbeats worker
    cross join parameters
  ),
  queue_summary as (
    select
      pg_catalog.count(*) filter (
        where job.status = 'queued'
      ) as queued_count,
      pg_catalog.min(job.created_at) filter (
        where job.status = 'queued'
      ) as oldest_queued_at,
      pg_catalog.count(*) filter (
        where job.status in ('processing', 'cancel_requested')
      ) as active_count,
      pg_catalog.count(*) filter (
        where job.status = 'failed'
          and job.completed_at >= pg_catalog.now() - interval '1 hour'
      ) as failed_last_hour,
      pg_catalog.count(*) filter (
        where job.status = 'failed'
          and job.completed_at >= pg_catalog.now() - interval '24 hours'
      ) as failed_last_day
    from public.generation_jobs job
  )
  select pg_catalog.jsonb_build_object(
    'checkedAt', pg_catalog.now(),
    'workerCount', worker_summary.worker_count,
    'freshWorkerCount', worker_summary.fresh_worker_count,
    'lastHeartbeatAt', worker_summary.last_heartbeat_at,
    'workers', worker_summary.workers,
    'queuedCount', queue_summary.queued_count,
    'oldestQueuedAt', queue_summary.oldest_queued_at,
    'activeCount', queue_summary.active_count,
    'failedLastHour', queue_summary.failed_last_hour,
    'failedLastDay', queue_summary.failed_last_day
  )
  from worker_summary
  cross join queue_summary;
$$;

-- Delete only expired recovery pointers and old worker liveness rows. Generated
-- assets and cost/audit records follow their own retention policies.
create or replace function public.cleanup_expired_ai_operational_data(
  p_batch_size integer default 5000
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_batch_size integer := greatest(
    1,
    least(coalesce(p_batch_size, 5000), 10000)
  );
  v_deleted_sessions integer := 0;
  v_deleted_heartbeats integer := 0;
begin
  with expired_sessions as (
    select session.id
    from public.display_generation_sessions session
    where session.expires_at <= pg_catalog.now()
    order by session.expires_at asc
    limit v_batch_size
    for update skip locked
  )
  delete from public.display_generation_sessions session
  using expired_sessions
  where session.id = expired_sessions.id;

  get diagnostics v_deleted_sessions = row_count;

  with stale_workers as (
    select worker.worker_id
    from public.ai_worker_heartbeats worker
    where worker.heartbeat_at < pg_catalog.now() - interval '7 days'
    order by worker.heartbeat_at asc
    limit v_batch_size
    for update skip locked
  )
  delete from public.ai_worker_heartbeats worker
  using stale_workers
  where worker.worker_id = stale_workers.worker_id;

  get diagnostics v_deleted_heartbeats = row_count;

  return pg_catalog.jsonb_build_object(
    'deletedDisplaySessions', v_deleted_sessions,
    'deletedWorkerHeartbeats', v_deleted_heartbeats,
    'completedAt', pg_catalog.now()
  );
end;
$$;

revoke all on function public.get_ai_operations_snapshot(integer)
  from public, anon, authenticated;
revoke all on function public.cleanup_expired_ai_operational_data(integer)
  from public, anon, authenticated;
grant execute on function public.get_ai_operations_snapshot(integer)
  to service_role;
grant execute on function public.cleanup_expired_ai_operational_data(integer)
  to service_role;

-- Supabase Cron uses pg_cron. Scheduling by name updates the existing job, so
-- repeated environment setup does not create duplicate cleanup jobs.
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

select cron.schedule(
  'zdy-cleanup-expired-ai-operational-data',
  '17 * * * *',
  $cron$
    select public.cleanup_expired_ai_operational_data(5000);
  $cron$
);
