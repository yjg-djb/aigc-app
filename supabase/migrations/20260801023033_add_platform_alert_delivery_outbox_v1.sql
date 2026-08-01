-- Durable, server-only external alert delivery boundary. Alert transitions are
-- enqueued in the same transaction as the source observability event. Targets,
-- credentials, raw error messages and provider responses are never persisted.

create table if not exists public.platform_alert_delivery_jobs (
  id uuid primary key default gen_random_uuid(),
  alert_event_id uuid not null unique
    references public.platform_observability_alert_events(id)
    on delete cascade,
  deployment_scope text not null
    check (deployment_scope ~ '^[a-z0-9][a-z0-9_-]{0,62}$'),
  delivery_key text not null unique check (
    char_length(delivery_key) between 12 and 180
  ),
  status text not null default 'queued' check (
    status in ('queued','processing','delivered','dead_letter')
  ),
  provider_code text check (
    provider_code is null
    or provider_code ~ '^[a-z0-9][a-z0-9_-]{1,62}$'
  ),
  attempt_count smallint not null default 0 check (
    attempt_count between 0 and 12
  ),
  max_attempts smallint not null default 5 check (
    max_attempts between 1 and 12
    and attempt_count <= max_attempts
  ),
  available_at timestamptz not null default now(),
  lease_owner uuid,
  lease_expires_at timestamptz,
  last_error_code text check (
    last_error_code is null
    or last_error_code ~ '^[A-Z][A-Z0-9_]{2,79}$'
  ),
  last_attempt_at timestamptz,
  delivered_at timestamptz,
  dead_lettered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint platform_alert_delivery_job_state_check check (
    (
      status = 'queued'
      and lease_owner is null
      and lease_expires_at is null
      and delivered_at is null
      and dead_lettered_at is null
    )
    or (
      status = 'processing'
      and provider_code is not null
      and lease_owner is not null
      and lease_expires_at is not null
      and delivered_at is null
      and dead_lettered_at is null
    )
    or (
      status = 'delivered'
      and provider_code is not null
      and lease_owner is null
      and lease_expires_at is null
      and delivered_at is not null
      and dead_lettered_at is null
    )
    or (
      status = 'dead_letter'
      and provider_code is not null
      and lease_owner is null
      and lease_expires_at is null
      and delivered_at is null
      and dead_lettered_at is not null
    )
  )
);

create index if not exists platform_alert_delivery_ready_idx
  on public.platform_alert_delivery_jobs(
    deployment_scope, available_at, created_at, id
  )
  where status = 'queued';
create index if not exists platform_alert_delivery_expired_lease_idx
  on public.platform_alert_delivery_jobs(
    deployment_scope, lease_expires_at, id
  )
  where status = 'processing';
create index if not exists platform_alert_delivery_dead_letter_idx
  on public.platform_alert_delivery_jobs(
    deployment_scope, dead_lettered_at desc, id
  )
  where status = 'dead_letter';

create table if not exists public.platform_alert_delivery_attempts (
  id bigint generated always as identity primary key,
  job_id uuid not null
    references public.platform_alert_delivery_jobs(id)
    on delete cascade,
  attempt_number smallint not null check (
    attempt_number between 1 and 12
  ),
  provider_code text not null check (
    provider_code ~ '^[a-z0-9][a-z0-9_-]{1,62}$'
  ),
  outcome text not null check (
    outcome in ('retry','delivered','dead_letter')
  ),
  error_code text check (
    error_code is null
    or error_code ~ '^[A-Z][A-Z0-9_]{2,79}$'
  ),
  delivery_reference_sha256 text check (
    delivery_reference_sha256 is null
    or delivery_reference_sha256 ~ '^[0-9a-f]{64}$'
  ),
  attempted_at timestamptz not null default now(),
  unique(job_id, attempt_number),
  constraint platform_alert_delivery_attempt_outcome_check check (
    (
      outcome = 'delivered'
      and error_code is null
      and delivery_reference_sha256 is not null
    )
    or (
      outcome in ('retry','dead_letter')
      and error_code is not null
      and delivery_reference_sha256 is null
    )
  )
);

create index if not exists platform_alert_delivery_attempt_job_time_idx
  on public.platform_alert_delivery_attempts(job_id, attempted_at desc);

create table if not exists public.platform_alert_delivery_rate_windows (
  deployment_scope text not null check (
    deployment_scope ~ '^[a-z0-9][a-z0-9_-]{0,62}$'
  ),
  provider_code text not null check (
    provider_code ~ '^[a-z0-9][a-z0-9_-]{1,62}$'
  ),
  window_started_at timestamptz not null,
  claimed_count integer not null default 0 check (
    claimed_count between 0 and 100000
  ),
  updated_at timestamptz not null default now(),
  primary key(deployment_scope, provider_code, window_started_at)
);

alter table public.platform_alert_delivery_jobs enable row level security;
alter table public.platform_alert_delivery_attempts enable row level security;
alter table public.platform_alert_delivery_rate_windows enable row level security;

revoke all on public.platform_alert_delivery_jobs
  from public, anon, authenticated, service_role;
revoke all on public.platform_alert_delivery_attempts
  from public, anon, authenticated, service_role;
revoke all on public.platform_alert_delivery_rate_windows
  from public, anon, authenticated, service_role;
revoke all on sequence public.platform_alert_delivery_attempts_id_seq
  from public, anon, authenticated, service_role;

grant select, insert, update, delete on public.platform_alert_delivery_jobs
  to service_role;
grant select, insert on public.platform_alert_delivery_attempts
  to service_role;
grant select, insert, update, delete
  on public.platform_alert_delivery_rate_windows to service_role;
grant usage, select on sequence public.platform_alert_delivery_attempts_id_seq
  to service_role;

create or replace function public.enqueue_platform_observability_alert_delivery_v1()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  insert into public.platform_alert_delivery_jobs (
    alert_event_id,
    deployment_scope,
    delivery_key,
    max_attempts,
    available_at
  ) values (
    new.id,
    new.deployment_scope,
    new.source_event_key,
    5,
    new.observed_at
  )
  on conflict (alert_event_id) do nothing;
  return new;
end;
$$;

drop trigger if exists enqueue_platform_observability_alert_delivery_v1
  on public.platform_observability_alert_events;
create trigger enqueue_platform_observability_alert_delivery_v1
after insert on public.platform_observability_alert_events
for each row execute function
  public.enqueue_platform_observability_alert_delivery_v1();

create or replace function public.claim_platform_alert_delivery_jobs_v1(
  p_worker_id uuid,
  p_deployment_scope text,
  p_provider_code text,
  p_lease_seconds integer default 120,
  p_batch_size integer default 1,
  p_rate_limit_per_minute integer default 30
)
returns table (
  job_id uuid,
  alert_event_id uuid,
  delivery_key text,
  deployment_scope text,
  provider_code text,
  attempt_count smallint,
  max_attempts smallint,
  release_sha text,
  alert_code text,
  severity text,
  state text,
  actual_value double precision,
  target_value double precision,
  unit text,
  observed_at timestamptz
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_window_started_at timestamptz := pg_catalog.date_trunc(
    'minute', pg_catalog.now()
  );
  v_claimed_count integer := 0;
  v_capacity integer := 0;
  v_rows integer := 0;
begin
  if p_worker_id is null then
    raise exception using
      errcode = '22023', message = 'ALERT_DELIVERY_WORKER_ID_INVALID';
  end if;
  if p_deployment_scope is null
    or p_deployment_scope !~ '^[a-z0-9][a-z0-9_-]{0,62}$' then
    raise exception using
      errcode = '22023', message = 'ALERT_DELIVERY_SCOPE_INVALID';
  end if;
  if p_provider_code is null
    or p_provider_code !~ '^[a-z0-9][a-z0-9_-]{1,62}$' then
    raise exception using
      errcode = '22023', message = 'ALERT_DELIVERY_PROVIDER_INVALID';
  end if;
  if p_lease_seconds not between 30 and 900
    or p_batch_size not between 1 and 20
    or p_rate_limit_per_minute not between 1 and 1000 then
    raise exception using
      errcode = '22023', message = 'ALERT_DELIVERY_LIMIT_INVALID';
  end if;

  with expired as (
    select job.id
    from public.platform_alert_delivery_jobs job
    where job.deployment_scope = p_deployment_scope
      and job.status = 'processing'
      and job.lease_expires_at <= pg_catalog.now()
      and job.attempt_count < job.max_attempts
    order by job.lease_expires_at, job.id
    limit 100
    for update skip locked
  ), recovered as (
    update public.platform_alert_delivery_jobs job
    set
      status = 'queued',
      available_at = pg_catalog.now(),
      lease_owner = null,
      lease_expires_at = null,
      last_error_code = 'ALERT_DELIVERY_LEASE_EXPIRED',
      updated_at = pg_catalog.now()
    from expired
    where job.id = expired.id
    returning job.id, job.attempt_count, job.provider_code
  )
  insert into public.platform_alert_delivery_attempts (
    job_id, attempt_number, provider_code, outcome, error_code
  )
  select
    recovered.id,
    recovered.attempt_count,
    recovered.provider_code,
    'retry',
    'ALERT_DELIVERY_LEASE_EXPIRED'
  from recovered
  where recovered.provider_code is not null
  on conflict (job_id, attempt_number) do nothing;

  with exhausted as (
    select job.id
    from public.platform_alert_delivery_jobs job
    where job.deployment_scope = p_deployment_scope
      and job.status = 'processing'
      and job.lease_expires_at <= pg_catalog.now()
      and job.attempt_count >= job.max_attempts
    order by job.lease_expires_at, job.id
    limit 100
    for update skip locked
  ), dead_letters as (
    update public.platform_alert_delivery_jobs job
    set
      status = 'dead_letter',
      lease_owner = null,
      lease_expires_at = null,
      last_error_code = 'ALERT_DELIVERY_LEASE_EXPIRED',
      dead_lettered_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
    from exhausted
    where job.id = exhausted.id
    returning job.id, job.attempt_count, job.provider_code
  )
  insert into public.platform_alert_delivery_attempts (
    job_id, attempt_number, provider_code, outcome, error_code
  )
  select
    dead_letters.id,
    dead_letters.attempt_count,
    dead_letters.provider_code,
    'dead_letter',
    'ALERT_DELIVERY_LEASE_EXPIRED'
  from dead_letters
  where dead_letters.provider_code is not null
  on conflict (job_id, attempt_number) do nothing;

  insert into public.platform_alert_delivery_rate_windows (
    deployment_scope,
    provider_code,
    window_started_at,
    claimed_count,
    updated_at
  ) values (
    p_deployment_scope,
    p_provider_code,
    v_window_started_at,
    0,
    pg_catalog.now()
  )
  on conflict (deployment_scope, provider_code, window_started_at)
  do nothing;

  select rate_window.claimed_count
  into v_claimed_count
  from public.platform_alert_delivery_rate_windows rate_window
  where rate_window.deployment_scope = p_deployment_scope
    and rate_window.provider_code = p_provider_code
    and rate_window.window_started_at = v_window_started_at
  for update;

  v_capacity := pg_catalog.least(
    p_batch_size,
    pg_catalog.greatest(0, p_rate_limit_per_minute - v_claimed_count)
  );
  if v_capacity = 0 then
    return;
  end if;

  return query
  with candidates as (
    select job.id
    from public.platform_alert_delivery_jobs job
    join public.platform_observability_alert_events alert
      on alert.id = job.alert_event_id
    where job.deployment_scope = p_deployment_scope
      and job.status = 'queued'
      and job.available_at <= pg_catalog.now()
      and job.attempt_count < job.max_attempts
      and (
        job.provider_code is null
        or job.provider_code = p_provider_code
      )
    order by
      case alert.severity when 'critical' then 0 else 1 end,
      job.available_at,
      job.created_at,
      job.id
    limit v_capacity
    for update of job skip locked
  ), claimed as (
    update public.platform_alert_delivery_jobs job
    set
      status = 'processing',
      provider_code = pg_catalog.coalesce(
        job.provider_code, p_provider_code
      ),
      attempt_count = job.attempt_count + 1,
      lease_owner = p_worker_id,
      lease_expires_at = pg_catalog.now()
        + pg_catalog.make_interval(secs => p_lease_seconds),
      last_error_code = null,
      last_attempt_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
    from candidates
    where job.id = candidates.id
    returning job.*
  )
  select
    claimed.id,
    claimed.alert_event_id,
    claimed.delivery_key,
    claimed.deployment_scope,
    claimed.provider_code,
    claimed.attempt_count,
    claimed.max_attempts,
    alert.release_sha,
    alert.alert_code,
    alert.severity,
    alert.state,
    alert.actual_value,
    alert.target_value,
    alert.unit,
    alert.observed_at
  from claimed
  join public.platform_observability_alert_events alert
    on alert.id = claimed.alert_event_id;

  get diagnostics v_rows = row_count;
  update public.platform_alert_delivery_rate_windows rate_window
  set
    claimed_count = rate_window.claimed_count + v_rows,
    updated_at = pg_catalog.now()
  where rate_window.deployment_scope = p_deployment_scope
    and rate_window.provider_code = p_provider_code
    and rate_window.window_started_at = v_window_started_at;
end;
$$;

create or replace function public.complete_platform_alert_delivery_job_v1(
  p_job_id uuid,
  p_worker_id uuid,
  p_provider_code text,
  p_delivery_reference_sha256 text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_attempt_count smallint;
begin
  if p_delivery_reference_sha256 is null
    or p_delivery_reference_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception using
      errcode = '22023', message = 'ALERT_DELIVERY_REFERENCE_INVALID';
  end if;

  select job.attempt_count
  into v_attempt_count
  from public.platform_alert_delivery_jobs job
  where job.id = p_job_id
    and job.status = 'processing'
    and job.lease_owner = p_worker_id
    and job.provider_code = p_provider_code
    and job.lease_expires_at > pg_catalog.now()
  for update;
  if not found then
    raise exception using
      errcode = 'P0002', message = 'ALERT_DELIVERY_LEASE_NOT_OWNED';
  end if;

  update public.platform_alert_delivery_jobs job
  set
    status = 'delivered',
    lease_owner = null,
    lease_expires_at = null,
    last_error_code = null,
    delivered_at = pg_catalog.now(),
    updated_at = pg_catalog.now()
  where job.id = p_job_id;

  insert into public.platform_alert_delivery_attempts (
    job_id,
    attempt_number,
    provider_code,
    outcome,
    delivery_reference_sha256
  ) values (
    p_job_id,
    v_attempt_count,
    p_provider_code,
    'delivered',
    p_delivery_reference_sha256
  );

  return pg_catalog.jsonb_build_object(
    'jobId', p_job_id,
    'status', 'delivered',
    'attemptCount', v_attempt_count,
    'completedAt', pg_catalog.now()
  );
end;
$$;

create or replace function public.fail_platform_alert_delivery_job_v1(
  p_job_id uuid,
  p_worker_id uuid,
  p_provider_code text,
  p_error_code text,
  p_retryable boolean
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_attempt_count smallint;
  v_max_attempts smallint;
  v_dead_letter boolean;
  v_backoff_seconds integer;
  v_next_attempt_at timestamptz;
begin
  if p_error_code is null
    or p_error_code !~ '^[A-Z][A-Z0-9_]{2,79}$'
    or p_retryable is null then
    raise exception using
      errcode = '22023', message = 'ALERT_DELIVERY_ERROR_RESULT_INVALID';
  end if;

  select job.attempt_count, job.max_attempts
  into v_attempt_count, v_max_attempts
  from public.platform_alert_delivery_jobs job
  where job.id = p_job_id
    and job.status = 'processing'
    and job.lease_owner = p_worker_id
    and job.provider_code = p_provider_code
    and job.lease_expires_at > pg_catalog.now()
  for update;
  if not found then
    raise exception using
      errcode = 'P0002', message = 'ALERT_DELIVERY_LEASE_NOT_OWNED';
  end if;

  v_dead_letter := not p_retryable
    or v_attempt_count >= v_max_attempts;
  if not v_dead_letter then
    v_backoff_seconds := pg_catalog.least(
      3600,
      30 * pg_catalog.power(
        2::numeric,
        pg_catalog.greatest(v_attempt_count - 1, 0)
      )::integer
    );
    v_next_attempt_at := pg_catalog.now()
      + pg_catalog.make_interval(secs => v_backoff_seconds);
  end if;

  update public.platform_alert_delivery_jobs job
  set
    status = case
      when v_dead_letter then 'dead_letter'
      else 'queued'
    end,
    available_at = pg_catalog.coalesce(
      v_next_attempt_at, job.available_at
    ),
    lease_owner = null,
    lease_expires_at = null,
    last_error_code = p_error_code,
    dead_lettered_at = case
      when v_dead_letter then pg_catalog.now()
      else null
    end,
    updated_at = pg_catalog.now()
  where job.id = p_job_id;

  insert into public.platform_alert_delivery_attempts (
    job_id, attempt_number, provider_code, outcome, error_code
  ) values (
    p_job_id,
    v_attempt_count,
    p_provider_code,
    case when v_dead_letter then 'dead_letter' else 'retry' end,
    p_error_code
  );

  return pg_catalog.jsonb_build_object(
    'jobId', p_job_id,
    'status', case when v_dead_letter then 'dead_letter' else 'retry_wait' end,
    'attemptCount', v_attempt_count,
    'nextAttemptAt', v_next_attempt_at,
    'completedAt', pg_catalog.now()
  );
end;
$$;

create or replace function public.cleanup_platform_alert_delivery_v1(
  p_rate_window_retention_days integer default 2,
  p_terminal_retention_days integer default 90,
  p_batch_size integer default 5000
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_rate_days integer := pg_catalog.greatest(
    1,
    pg_catalog.least(
      pg_catalog.coalesce(p_rate_window_retention_days, 2), 30
    )
  );
  v_terminal_days integer := pg_catalog.greatest(
    30,
    pg_catalog.least(
      pg_catalog.coalesce(p_terminal_retention_days, 90), 365
    )
  );
  v_batch_size integer := pg_catalog.greatest(
    1,
    pg_catalog.least(pg_catalog.coalesce(p_batch_size, 5000), 10000)
  );
  v_deleted_windows integer := 0;
  v_deleted_jobs integer := 0;
begin
  with expired_windows as (
    select
      rate_window.deployment_scope,
      rate_window.provider_code,
      rate_window.window_started_at
    from public.platform_alert_delivery_rate_windows rate_window
    where rate_window.window_started_at < pg_catalog.now()
      - pg_catalog.make_interval(days => v_rate_days)
    order by rate_window.window_started_at
    limit v_batch_size
    for update skip locked
  )
  delete from public.platform_alert_delivery_rate_windows rate_window
  using expired_windows
  where rate_window.deployment_scope = expired_windows.deployment_scope
    and rate_window.provider_code = expired_windows.provider_code
    and rate_window.window_started_at = expired_windows.window_started_at;
  get diagnostics v_deleted_windows = row_count;

  with expired_jobs as (
    select job.id
    from public.platform_alert_delivery_jobs job
    where job.status in ('delivered','dead_letter')
      and job.updated_at < pg_catalog.now()
        - pg_catalog.make_interval(days => v_terminal_days)
    order by job.updated_at, job.id
    limit v_batch_size
    for update skip locked
  )
  delete from public.platform_alert_delivery_jobs job
  using expired_jobs
  where job.id = expired_jobs.id;
  get diagnostics v_deleted_jobs = row_count;

  return pg_catalog.jsonb_build_object(
    'deletedRateWindows', v_deleted_windows,
    'deletedTerminalJobs', v_deleted_jobs,
    'completedAt', pg_catalog.now()
  );
end;
$$;

revoke all on function
  public.enqueue_platform_observability_alert_delivery_v1()
  from public, anon, authenticated, service_role;
revoke all on function public.claim_platform_alert_delivery_jobs_v1(
  uuid, text, text, integer, integer, integer
) from public, anon, authenticated, service_role;
revoke all on function public.complete_platform_alert_delivery_job_v1(
  uuid, uuid, text, text
) from public, anon, authenticated, service_role;
revoke all on function public.fail_platform_alert_delivery_job_v1(
  uuid, uuid, text, text, boolean
) from public, anon, authenticated, service_role;
revoke all on function public.cleanup_platform_alert_delivery_v1(
  integer, integer, integer
) from public, anon, authenticated, service_role;

grant execute on function
  public.enqueue_platform_observability_alert_delivery_v1()
  to service_role;
grant execute on function public.claim_platform_alert_delivery_jobs_v1(
  uuid, text, text, integer, integer, integer
) to service_role;
grant execute on function public.complete_platform_alert_delivery_job_v1(
  uuid, uuid, text, text
) to service_role;
grant execute on function public.fail_platform_alert_delivery_job_v1(
  uuid, uuid, text, text, boolean
) to service_role;
grant execute on function public.cleanup_platform_alert_delivery_v1(
  integer, integer, integer
) to service_role;

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

select cron.schedule(
  'ido-cleanup-platform-alert-delivery',
  '41 * * * *',
  $cron$
    select public.cleanup_platform_alert_delivery_v1(2, 90, 5000);
  $cron$
);

comment on table public.platform_alert_delivery_jobs is
  'Server-only durable outbox for privacy-minimized observability alert transitions.';
comment on table public.platform_alert_delivery_attempts is
  'Immutable delivery outcome audit containing only codes and response-reference hashes.';
comment on function public.claim_platform_alert_delivery_jobs_v1(
  uuid, text, text, integer, integer, integer
) is
  'Atomically recovers expired leases, enforces a shared provider rate window, and claims bounded alert delivery jobs.';
