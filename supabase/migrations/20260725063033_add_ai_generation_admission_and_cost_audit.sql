-- Atomically admit paid AI work and keep one cost/audit event per worker attempt.
-- The remote migration version is kept in the filename to prevent schema drift.
create table if not exists public.ai_generation_admissions (
  id uuid primary key default gen_random_uuid(),
  generation_id uuid not null references public.generation_jobs(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  request_kind text not null check (request_kind in ('new', 'retry')),
  created_at timestamptz not null default now()
);

create index if not exists ai_generation_admissions_user_created_idx
  on public.ai_generation_admissions(user_id, created_at desc);

create index if not exists ai_generation_admissions_generation_idx
  on public.ai_generation_admissions(generation_id);

create table if not exists public.generation_cost_events (
  id uuid primary key default gen_random_uuid(),
  generation_id uuid not null references public.generation_jobs(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  attempt_count integer not null check (attempt_count >= 1),
  provider text not null,
  model text not null,
  status text not null default 'started'
    check (status in ('started', 'completed', 'failed', 'cancelled', 'timeout')),
  provider_invoked boolean not null default false,
  provider_request_id text,
  estimated_cost_micros bigint not null default 0
    check (estimated_cost_micros >= 0),
  currency text not null default 'USD'
    check (currency ~ '^[A-Z]{3}$'),
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (generation_id, attempt_count)
);

create index if not exists generation_cost_events_user_started_idx
  on public.generation_cost_events(user_id, started_at desc);

create index if not exists generation_cost_events_open_idx
  on public.generation_cost_events(started_at)
  where status = 'started';

alter table public.ai_generation_admissions enable row level security;
alter table public.generation_cost_events enable row level security;

revoke all on public.ai_generation_admissions from public, anon, authenticated;
revoke all on public.generation_cost_events from public, anon, authenticated;
grant all privileges on public.ai_generation_admissions to service_role;
grant all privileges on public.generation_cost_events to service_role;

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
  v_latest_admission timestamptz;
  v_retry_after_seconds integer;
begin
  v_user_id := (p_job ->> 'user_id')::uuid;
  if v_user_id is null
    or p_daily_limit < 1
    or p_active_limit < 1
    or p_min_interval_ms < 0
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

create or replace function public.admit_retry_ai_generation_job(
  p_generation_id uuid,
  p_user_id uuid,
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
  v_latest_admission timestamptz;
  v_retry_after_seconds integer;
begin
  if p_user_id is null
    or p_daily_limit < 1
    or p_active_limit < 1
    or p_min_interval_ms < 0
  then
    raise exception using
      errcode = '22023',
      message = 'AI_ADMISSION_INVALID_ARGUMENT';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::text, 0)
  );

  if (
    select count(*)
    from public.ai_generation_admissions admission
    where admission.user_id = p_user_id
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
    where job.user_id = p_user_id
      and job.status in ('queued', 'processing', 'cancel_requested')
  ) >= p_active_limit then
    raise exception using
      errcode = 'P0001',
      message = 'AI_ACTIVE_LIMIT_EXCEEDED';
  end if;

  select admission.created_at
  into v_latest_admission
  from public.ai_generation_admissions admission
  where admission.user_id = p_user_id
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
  with updated_job as (
    update public.generation_jobs job
    set
      status = 'queued',
      error_message = null,
      started_at = null,
      cancel_requested_at = null,
      input = job.input || '{"retryable": false}'::jsonb,
      updated_at = pg_catalog.now(),
      completed_at = null
    where job.id = p_generation_id
      and job.user_id = p_user_id
      and job.status = 'failed'
      and coalesce((job.input ->> 'retryable')::boolean, true)
      and job.input ->> 'generationKind' = 'product'
    returning job.*
  ),
  inserted_admission as (
    insert into public.ai_generation_admissions (
      generation_id,
      user_id,
      request_kind
    )
    select updated_job.id, updated_job.user_id, 'retry'
    from updated_job
    returning generation_id
  )
  select updated_job.*
  from updated_job
  join inserted_admission
    on inserted_admission.generation_id = updated_job.id;

  if not found then
    raise exception using
      errcode = 'P0001',
      message = 'AI_RETRY_NOT_ALLOWED';
  end if;
end;
$$;

revoke all on function public.admit_new_ai_generation_job(
  jsonb,
  integer,
  integer,
  integer
) from public, anon, authenticated;
revoke all on function public.admit_retry_ai_generation_job(
  uuid,
  uuid,
  integer,
  integer,
  integer
) from public, anon, authenticated;

grant execute on function public.admit_new_ai_generation_job(
  jsonb,
  integer,
  integer,
  integer
) to service_role;
grant execute on function public.admit_retry_ai_generation_job(
  uuid,
  uuid,
  integer,
  integer,
  integer
) to service_role;

comment on table public.ai_generation_admissions is
  'Server-only ledger for atomic AI quota, concurrency, and request-interval admission.';

comment on table public.generation_cost_events is
  'Server-only per-attempt AI provider invocation and estimated-cost audit ledger.';
