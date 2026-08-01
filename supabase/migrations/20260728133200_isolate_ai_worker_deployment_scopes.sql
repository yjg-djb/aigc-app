-- Isolate long-running AI workers and their generation queues by deployment.
-- Existing rows and older runtimes are assigned to preview so the currently
-- running friends-preview snapshot remains compatible during the rollout.
alter table public.generation_jobs
  add column if not exists deployment_scope text;

alter table public.ai_worker_heartbeats
  add column if not exists deployment_scope text;

update public.generation_jobs
set deployment_scope = 'preview'
where deployment_scope is null;

update public.ai_worker_heartbeats
set deployment_scope = 'preview'
where deployment_scope is null;

alter table public.generation_jobs
  alter column deployment_scope set default 'preview',
  alter column deployment_scope set not null,
  drop constraint if exists generation_jobs_deployment_scope_check,
  add constraint generation_jobs_deployment_scope_check check (
    deployment_scope ~ '^[a-z0-9][a-z0-9_-]{0,62}$'
  );

alter table public.ai_worker_heartbeats
  alter column deployment_scope set default 'preview',
  alter column deployment_scope set not null,
  drop constraint if exists ai_worker_heartbeats_deployment_scope_check,
  add constraint ai_worker_heartbeats_deployment_scope_check check (
    deployment_scope ~ '^[a-z0-9][a-z0-9_-]{0,62}$'
  );

create index if not exists generation_jobs_scope_queue_created_idx
  on public.generation_jobs(deployment_scope, created_at)
  where status = 'queued';

create index if not exists generation_jobs_scope_stale_processing_idx
  on public.generation_jobs(deployment_scope, started_at)
  where status in ('processing', 'cancel_requested');

create index if not exists ai_worker_heartbeats_scope_freshness_idx
  on public.ai_worker_heartbeats(deployment_scope, heartbeat_at desc)
  where status in ('online', 'degraded');

comment on column public.generation_jobs.deployment_scope is
  'Server-assigned deployment boundary that prevents workers from claiming jobs from another runtime environment.';

comment on column public.ai_worker_heartbeats.deployment_scope is
  'Server-assigned deployment boundary used for release-compatible worker health checks.';

-- Keep the original RPC signature for older preview runtimes, but teach it to
-- persist the server-provided scope. Older callers omit the field and continue
-- to receive the preview default.
create or replace function public.admit_new_ai_generation_job(
  p_job jsonb,
  p_daily_limit integer,
  p_active_limit integer,
  p_min_interval_ms integer
)
returns setof public.generation_jobs
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_deployment_scope text;
  v_latest_admission timestamptz;
  v_retry_after_seconds integer;
begin
  v_user_id := (p_job ->> 'user_id')::uuid;
  v_deployment_scope := pg_catalog.lower(
    pg_catalog.btrim(
      coalesce(nullif(p_job ->> 'deployment_scope', ''), 'preview')
    )
  );
  if v_user_id is null
    or p_daily_limit < 1
    or p_active_limit < 1
    or p_min_interval_ms < 0
    or v_deployment_scope !~ '^[a-z0-9][a-z0-9_-]{0,62}$'
  then
    raise exception using
      errcode = '22023',
      message = 'AI_ADMISSION_INVALID_ARGUMENT';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_user_id::text, 0)
  );

  if (
    select count(*)
    from public.ai_generation_admissions admission
    where admission.user_id = v_user_id
      and admission.created_at >= pg_catalog.date_trunc(
        'day',
        pg_catalog.now(),
        'UTC'
      )
  ) >= p_daily_limit then
    raise exception using
      errcode = 'P0001',
      message = 'AI_DAILY_QUOTA_EXCEEDED';
  end if;

  if (
    select count(*)
    from public.generation_jobs job
    where job.user_id = v_user_id
      and job.status in ('queued', 'processing', 'cancel_requested')
  ) >= p_active_limit then
    raise exception using
      errcode = 'P0001',
      message = 'AI_ACTIVE_LIMIT_EXCEEDED';
  end if;

  select admission.created_at
  into v_latest_admission
  from public.ai_generation_admissions admission
  where admission.user_id = v_user_id
  order by admission.created_at desc
  limit 1;

  if v_latest_admission is not null
    and v_latest_admission
      + pg_catalog.make_interval(secs => p_min_interval_ms::double precision / 1000.0)
      > pg_catalog.now()
  then
    v_retry_after_seconds := greatest(
      1,
      ceil(
        extract(
          epoch from (
            v_latest_admission
            + pg_catalog.make_interval(secs => p_min_interval_ms::double precision / 1000.0)
            - pg_catalog.now()
          )
        )
      )::integer
    );
    raise exception using
      errcode = 'P0001',
      message = 'AI_REQUEST_TOO_FAST',
      detail = v_retry_after_seconds::text;
  end if;

  return query
  with inserted_job as (
    insert into public.generation_jobs (
      id,
      project_id,
      user_id,
      deployment_scope,
      status,
      mode,
      model,
      prompt,
      input,
      image_url,
      error_message,
      created_at,
      updated_at,
      started_at,
      cancel_requested_at,
      attempt_count,
      completed_at
    )
    values (
      (p_job ->> 'id')::uuid,
      nullif(p_job ->> 'project_id', '')::uuid,
      v_user_id,
      v_deployment_scope,
      'queued',
      coalesce(nullif(p_job ->> 'mode', ''), 'live'),
      p_job ->> 'model',
      p_job ->> 'prompt',
      coalesce(p_job -> 'input', '{}'::jsonb),
      null,
      null,
      coalesce((p_job ->> 'created_at')::timestamptz, pg_catalog.now()),
      pg_catalog.now(),
      null,
      null,
      0,
      null
    )
    returning *
  ),
  inserted_admission as (
    insert into public.ai_generation_admissions (
      generation_id,
      user_id,
      request_kind
    )
    select inserted_job.id, inserted_job.user_id, 'new'
    from inserted_job
    returning generation_id
  )
  select inserted_job.*
  from inserted_job
  join inserted_admission
    on inserted_admission.generation_id = inserted_job.id;
end;
$$;

-- New runtimes call the scoped snapshot. The original unscoped RPC is retained
-- until every deployed preview has been upgraded.
create or replace function public.get_ai_operations_snapshot_for_scope(
  p_worker_stale_seconds integer default 60,
  p_deployment_scope text default 'preview'
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with parameters as (
    select
      greatest(
        15,
        least(
          coalesce(p_worker_stale_seconds, 60),
          3600
        )
      ) as stale_seconds,
      pg_catalog.lower(
        pg_catalog.btrim(
          coalesce(nullif(p_deployment_scope, ''), 'preview')
        )
      ) as deployment_scope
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
            'deploymentScope', worker.deployment_scope,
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
    where worker.deployment_scope = parameters.deployment_scope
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
    cross join parameters
    where job.deployment_scope = parameters.deployment_scope
  )
  select pg_catalog.jsonb_build_object(
    'checkedAt', pg_catalog.now(),
    'deploymentScope', parameters.deployment_scope,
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
  cross join queue_summary
  cross join parameters;
$$;

revoke all on function public.get_ai_operations_snapshot_for_scope(integer, text)
  from public, anon, authenticated;
grant execute on function public.get_ai_operations_snapshot_for_scope(integer, text)
  to service_role;

-- Reassert the existing admission boundary after replacing the function body.
revoke all on function public.admit_new_ai_generation_job(jsonb, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.admit_new_ai_generation_job(jsonb, integer, integer, integer)
  to service_role;
