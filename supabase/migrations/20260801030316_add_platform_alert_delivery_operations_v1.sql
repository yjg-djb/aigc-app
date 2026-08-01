-- Platform alert-delivery operations read models and guarded recovery.
-- The API surface deliberately excludes delivery targets, credentials,
-- idempotency keys, raw provider responses and raw error messages.

create index if not exists platform_alert_delivery_status_updated_idx
  on public.platform_alert_delivery_jobs(
    deployment_scope, status, updated_at desc, id desc
  );

create index if not exists platform_alert_delivery_attempt_cursor_idx
  on public.platform_alert_delivery_attempts(
    job_id, attempted_at desc, id desc
  );

create or replace function public.get_platform_alert_delivery_overview_v1(
  p_deployment_scope text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_checked_at timestamptz := pg_catalog.statement_timestamp();
  v_oldest_queued_at timestamptz;
  v_last_delivered_at timestamptz;
  v_queued_count bigint;
  v_retry_wait_count bigint;
  v_processing_count bigint;
  v_expired_lease_count bigint;
  v_dead_letter_count bigint;
  v_delivered_24h_count bigint;
begin
  if p_deployment_scope is null
    or p_deployment_scope !~ '^[a-z0-9][a-z0-9_-]{0,62}$' then
    raise exception using
      errcode = '22023', message = 'ALERT_DELIVERY_SCOPE_INVALID';
  end if;

  select
    pg_catalog.count(*) filter (where job.status = 'queued'),
    pg_catalog.count(*) filter (
      where job.status = 'queued'
        and job.attempt_count > 0
        and job.available_at > v_checked_at
    ),
    pg_catalog.count(*) filter (where job.status = 'processing'),
    pg_catalog.count(*) filter (
      where job.status = 'processing'
        and job.lease_expires_at <= v_checked_at
    ),
    pg_catalog.count(*) filter (where job.status = 'dead_letter'),
    pg_catalog.count(*) filter (
      where job.status = 'delivered'
        and job.delivered_at >= v_checked_at - interval '24 hours'
    ),
    pg_catalog.min(job.created_at) filter (where job.status = 'queued'),
    pg_catalog.max(job.delivered_at) filter (where job.status = 'delivered')
  into
    v_queued_count,
    v_retry_wait_count,
    v_processing_count,
    v_expired_lease_count,
    v_dead_letter_count,
    v_delivered_24h_count,
    v_oldest_queued_at,
    v_last_delivered_at
  from public.platform_alert_delivery_jobs job
  where job.deployment_scope = p_deployment_scope;

  return pg_catalog.jsonb_build_object(
    'checkedAt', v_checked_at,
    'queuedCount', v_queued_count,
    'retryWaitCount', v_retry_wait_count,
    'processingCount', v_processing_count,
    'expiredLeaseCount', v_expired_lease_count,
    'deadLetterCount', v_dead_letter_count,
    'delivered24hCount', v_delivered_24h_count,
    'oldestQueuedAt', v_oldest_queued_at,
    'oldestQueuedSeconds', case
      when v_oldest_queued_at is null then 0
      else pg_catalog.greatest(
        0,
        pg_catalog.date_part('epoch',v_checked_at - v_oldest_queued_at)::bigint
      )
    end,
    'lastDeliveredAt', v_last_delivered_at
  );
end;
$$;

create or replace function public.list_platform_alert_delivery_jobs_v1(
  p_deployment_scope text,
  p_status_scope text default 'active',
  p_before_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 21
)
returns table (
  job_id uuid,
  alert_code text,
  severity text,
  alert_state text,
  status text,
  provider_code text,
  attempt_count smallint,
  max_attempts smallint,
  available_at timestamptz,
  lease_expires_at timestamptz,
  last_error_code text,
  actual_value double precision,
  target_value double precision,
  unit text,
  observed_at timestamptz,
  delivered_at timestamptz,
  dead_lettered_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_deployment_scope is null
    or p_deployment_scope !~ '^[a-z0-9][a-z0-9_-]{0,62}$'
    or p_status_scope not in ('active','dead_letter','delivered','all')
    or p_limit not between 1 and 51
    or ((p_before_at is null) <> (p_before_id is null)) then
    raise exception using
      errcode = '22023', message = 'ALERT_DELIVERY_LIST_INPUT_INVALID';
  end if;

  return query
  select
    job.id,
    alert.alert_code,
    alert.severity,
    alert.state,
    job.status,
    job.provider_code,
    job.attempt_count,
    job.max_attempts,
    job.available_at,
    job.lease_expires_at,
    job.last_error_code,
    alert.actual_value,
    alert.target_value,
    alert.unit,
    alert.observed_at,
    job.delivered_at,
    job.dead_lettered_at,
    job.created_at,
    job.updated_at
  from public.platform_alert_delivery_jobs job
  join public.platform_observability_alert_events alert
    on alert.id = job.alert_event_id
  where job.deployment_scope = p_deployment_scope
    and case p_status_scope
      when 'active' then job.status in ('queued','processing')
      when 'dead_letter' then job.status = 'dead_letter'
      when 'delivered' then job.status = 'delivered'
      else true
    end
    and (
      p_before_at is null
      or job.updated_at < p_before_at
      or (job.updated_at = p_before_at and job.id < p_before_id)
    )
  order by job.updated_at desc, job.id desc
  limit p_limit;
end;
$$;

create or replace function public.get_platform_alert_delivery_job_v1(
  p_job_id uuid,
  p_deployment_scope text
)
returns table (
  job_id uuid,
  alert_code text,
  severity text,
  alert_state text,
  status text,
  provider_code text,
  attempt_count smallint,
  max_attempts smallint,
  available_at timestamptz,
  lease_expires_at timestamptz,
  last_error_code text,
  actual_value double precision,
  target_value double precision,
  unit text,
  observed_at timestamptz,
  delivered_at timestamptz,
  dead_lettered_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
security invoker
set search_path = ''
as $$
  select
    job.id,
    alert.alert_code,
    alert.severity,
    alert.state,
    job.status,
    job.provider_code,
    job.attempt_count,
    job.max_attempts,
    job.available_at,
    job.lease_expires_at,
    job.last_error_code,
    alert.actual_value,
    alert.target_value,
    alert.unit,
    alert.observed_at,
    job.delivered_at,
    job.dead_lettered_at,
    job.created_at,
    job.updated_at
  from public.platform_alert_delivery_jobs job
  join public.platform_observability_alert_events alert
    on alert.id = job.alert_event_id
  where job.id = p_job_id
    and job.deployment_scope = p_deployment_scope
  limit 1
$$;

create or replace function public.list_platform_alert_delivery_attempts_v1(
  p_job_id uuid,
  p_deployment_scope text,
  p_before_at timestamptz default null,
  p_before_id bigint default null,
  p_limit integer default 21
)
returns table (
  attempt_id bigint,
  attempt_number smallint,
  provider_code text,
  outcome text,
  error_code text,
  has_delivery_reference boolean,
  attempted_at timestamptz
)
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_job_id is null
    or p_deployment_scope is null
    or p_deployment_scope !~ '^[a-z0-9][a-z0-9_-]{0,62}$'
    or p_limit not between 1 and 51
    or ((p_before_at is null) <> (p_before_id is null)) then
    raise exception using
      errcode = '22023', message = 'ALERT_DELIVERY_ATTEMPT_LIST_INVALID';
  end if;

  return query
  select
    attempt.id,
    attempt.attempt_number,
    attempt.provider_code,
    attempt.outcome,
    attempt.error_code,
    attempt.delivery_reference_sha256 is not null,
    attempt.attempted_at
  from public.platform_alert_delivery_attempts attempt
  join public.platform_alert_delivery_jobs job on job.id = attempt.job_id
  where attempt.job_id = p_job_id
    and job.deployment_scope = p_deployment_scope
    and (
      p_before_at is null
      or attempt.attempted_at < p_before_at
      or (
        attempt.attempted_at = p_before_at
        and attempt.id < p_before_id
      )
    )
  order by attempt.attempted_at desc, attempt.id desc
  limit p_limit;
end;
$$;

create or replace function public.requeue_platform_alert_delivery_job_v1(
  p_job_id uuid,
  p_deployment_scope text,
  p_expected_provider_code text,
  p_expected_updated_at timestamptz,
  p_actor_id uuid,
  p_reason text,
  p_source_event_key text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_existing public.platform_admin_audit_events%rowtype;
  v_current public.platform_alert_delivery_jobs%rowtype;
  v_updated public.platform_alert_delivery_jobs%rowtype;
  v_reason text := pg_catalog.btrim(pg_catalog.coalesce(p_reason,''));
  v_result jsonb;
  v_next_max_attempts smallint;
begin
  if p_job_id is null
    or p_actor_id is null
    or p_deployment_scope is null
    or p_deployment_scope !~ '^[a-z0-9][a-z0-9_-]{0,62}$'
    or p_expected_provider_code is null
    or p_expected_provider_code !~ '^[a-z0-9][a-z0-9_-]{1,62}$'
    or p_expected_updated_at is null
    or pg_catalog.char_length(v_reason) not between 4 and 500
    or pg_catalog.char_length(pg_catalog.btrim(
      pg_catalog.coalesce(p_source_event_key,''))) not between 12 and 180 then
    raise exception using
      errcode = '22023', message = 'ALERT_DELIVERY_REQUEUE_INPUT_INVALID';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_source_event_key,0)
  );
  select audit.* into v_existing
  from public.platform_admin_audit_events audit
  where audit.source_event_key = p_source_event_key;
  if found then
    if v_existing.permission <> 'platform.observability.manage'
      or v_existing.action <> 'observability.alert_delivery.requeue'
      or v_existing.resource_type <> 'alert_delivery_job'
      or v_existing.resource_id is distinct from p_job_id::text
      or v_existing.reason is distinct from v_reason
      or v_existing.metadata ->> 'deploymentScope'
        is distinct from p_deployment_scope
      or v_existing.before_state ->> 'providerCode'
        is distinct from p_expected_provider_code
      or (v_existing.before_state ->> 'updatedAt')::timestamptz
        is distinct from p_expected_updated_at then
      raise exception using
        errcode = 'P0001', message = 'ALERT_DELIVERY_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.after_state;
  end if;

  select job.* into v_current
  from public.platform_alert_delivery_jobs job
  where job.id = p_job_id
    and job.deployment_scope = p_deployment_scope
  for update;
  if not found
    or v_current.status <> 'dead_letter'
    or v_current.updated_at is distinct from p_expected_updated_at then
    raise exception using
      errcode = 'P0001', message = 'ALERT_DELIVERY_STATE_CONFLICT';
  end if;
  if v_current.provider_code is distinct from p_expected_provider_code then
    raise exception using
      errcode = 'P0001', message = 'ALERT_DELIVERY_PROVIDER_CONFLICT';
  end if;
  if v_current.attempt_count >= 12 then
    raise exception using
      errcode = 'P0001', message = 'ALERT_DELIVERY_ATTEMPT_LIMIT_REACHED';
  end if;

  v_next_max_attempts := pg_catalog.least(
    12,
    pg_catalog.greatest(
      v_current.max_attempts + 1,
      v_current.attempt_count + 3
    )
  )::smallint;

  update public.platform_alert_delivery_jobs job
  set
    status = 'queued',
    max_attempts = v_next_max_attempts,
    available_at = pg_catalog.statement_timestamp(),
    lease_owner = null,
    lease_expires_at = null,
    last_error_code = 'ALERT_DELIVERY_MANUAL_REQUEUE',
    dead_lettered_at = null,
    updated_at = pg_catalog.statement_timestamp()
  where job.id = p_job_id
  returning job.* into v_updated;

  v_result := pg_catalog.jsonb_build_object(
    'jobId', v_updated.id,
    'status', v_updated.status,
    'providerCode', v_updated.provider_code,
    'attemptCount', v_updated.attempt_count,
    'maxAttempts', v_updated.max_attempts,
    'availableAt', v_updated.available_at,
    'lastErrorCode', v_updated.last_error_code,
    'updatedAt', v_updated.updated_at
  );

  insert into public.platform_admin_audit_events(
    actor_id,
    permission,
    action,
    resource_type,
    resource_id,
    source_event_key,
    reason,
    before_state,
    after_state,
    metadata
  ) values (
    p_actor_id,
    'platform.observability.manage',
    'observability.alert_delivery.requeue',
    'alert_delivery_job',
    p_job_id::text,
    p_source_event_key,
    v_reason,
    pg_catalog.jsonb_build_object(
      'status', v_current.status,
      'providerCode', v_current.provider_code,
      'attemptCount', v_current.attempt_count,
      'maxAttempts', v_current.max_attempts,
      'lastErrorCode', v_current.last_error_code,
      'updatedAt', v_current.updated_at
    ),
    v_result,
    pg_catalog.jsonb_build_object(
      'deploymentScope', p_deployment_scope,
      'recoveryMode', 'same_provider'
    )
  );

  return v_result;
end;
$$;

revoke all on function public.get_platform_alert_delivery_overview_v1(text)
  from public, anon, authenticated, service_role;
revoke all on function public.list_platform_alert_delivery_jobs_v1(
  text, text, timestamptz, uuid, integer
) from public, anon, authenticated, service_role;
revoke all on function public.get_platform_alert_delivery_job_v1(uuid,text)
  from public, anon, authenticated, service_role;
revoke all on function public.list_platform_alert_delivery_attempts_v1(
  uuid, text, timestamptz, bigint, integer
) from public, anon, authenticated, service_role;
revoke all on function public.requeue_platform_alert_delivery_job_v1(
  uuid, text, text, timestamptz, uuid, text, text
) from public, anon, authenticated, service_role;

grant execute on function public.get_platform_alert_delivery_overview_v1(text)
  to service_role;
grant execute on function public.list_platform_alert_delivery_jobs_v1(
  text, text, timestamptz, uuid, integer
) to service_role;
grant execute on function public.get_platform_alert_delivery_job_v1(uuid,text)
  to service_role;
grant execute on function public.list_platform_alert_delivery_attempts_v1(
  uuid, text, timestamptz, bigint, integer
) to service_role;
grant execute on function public.requeue_platform_alert_delivery_job_v1(
  uuid, text, text, timestamptz, uuid, text, text
) to service_role;

comment on function public.get_platform_alert_delivery_overview_v1(text) is
  'Privacy-minimized queue-health summary for the active deployment scope.';
comment on function public.requeue_platform_alert_delivery_job_v1(
  uuid, text, text, timestamptz, uuid, text, text
) is
  'Idempotently requeues one version-matched dead letter to its original provider and appends an immutable platform audit event.';
