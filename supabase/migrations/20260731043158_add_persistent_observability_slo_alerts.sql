-- Privacy-minimized, server-only experience telemetry. The browser posts a
-- fixed enum contract to the application API; account identifiers, raw URLs,
-- error messages, prompts, payment payloads and asset paths are never stored.

create table if not exists public.experience_metric_events (
  id bigint generated always as identity primary key,
  deployment_scope text not null
    check (deployment_scope ~ '^[a-z0-9][a-z0-9_-]{0,62}$'),
  release_sha text check (
    release_sha is null or char_length(release_sha) between 1 and 64
  ),
  request_id text check (
    request_id is null or request_id ~ '^[A-Za-z0-9._:-]{8,128}$'
  ),
  schema_version smallint not null default 1 check (schema_version = 1),
  metric_name text not null check (metric_name in (
    'api_latency','cls','fcp','frontend_error','interaction_latency','lcp',
    'resource_error','ttfb','unhandled_rejection'
  )),
  route_group text not null check (route_group in (
    'auth','checkout','create','display','home','market','merchant',
    'order_detail','platform','product_detail','profile','unknown'
  )),
  api_surface text check (api_surface is null or api_surface in (
    'account','after_sales','ai','catalog','checkout','content','discovery',
    'library','market','merchant','notifications','orders','platform',
    'settlements','unknown'
  )),
  outcome text check (
    outcome is null or outcome in (
      'client_error','network_error','server_error','success'
    )
  ),
  metric_value double precision not null check (
    metric_value >= 0 and metric_value <= 120000
  ),
  rating text not null check (
    rating in ('good','needs_improvement','poor')
  ),
  received_at timestamptz not null default now(),
  constraint experience_metric_api_shape_check check (
    (
      metric_name = 'api_latency'
      and api_surface is not null
      and outcome is not null
    )
    or (
      metric_name <> 'api_latency'
      and api_surface is null
      and outcome is null
    )
  ),
  constraint experience_metric_cls_range_check check (
    metric_name <> 'cls' or metric_value <= 5
  ),
  constraint experience_metric_error_range_check check (
    metric_name not in (
      'frontend_error','resource_error','unhandled_rejection'
    )
    or metric_value <= 1
  )
);

create index if not exists experience_metric_scope_received_idx
  on public.experience_metric_events(deployment_scope, received_at desc);
create index if not exists experience_metric_scope_name_received_idx
  on public.experience_metric_events(
    deployment_scope, metric_name, received_at desc
  );
create index if not exists experience_metric_scope_route_received_idx
  on public.experience_metric_events(
    deployment_scope, route_group, received_at desc
  );

create table if not exists public.platform_observability_alert_events (
  id uuid primary key default gen_random_uuid(),
  deployment_scope text not null
    check (deployment_scope ~ '^[a-z0-9][a-z0-9_-]{0,62}$'),
  release_sha text check (
    release_sha is null or char_length(release_sha) between 1 and 64
  ),
  alert_code text not null check (
    alert_code ~ '^[a-z0-9][a-z0-9_]{2,79}$'
  ),
  severity text not null check (severity in ('warning','critical')),
  state text not null check (state in ('open','recovered')),
  actual_value double precision not null check (actual_value >= 0),
  target_value double precision not null check (target_value >= 0),
  unit text not null check (
    unit in ('count','milliseconds','percent','ratio','seconds')
  ),
  source_event_key text not null unique check (
    char_length(source_event_key) between 12 and 180
  ),
  observed_at timestamptz not null default now()
);

create index if not exists platform_observability_alert_scope_time_idx
  on public.platform_observability_alert_events(
    deployment_scope, observed_at desc
  );
create index if not exists platform_observability_alert_code_time_idx
  on public.platform_observability_alert_events(
    deployment_scope, alert_code, observed_at desc
  );

alter table public.experience_metric_events enable row level security;
alter table public.platform_observability_alert_events enable row level security;

revoke all on public.experience_metric_events
  from public, anon, authenticated;
revoke all on public.platform_observability_alert_events
  from public, anon, authenticated;
revoke all on sequence public.experience_metric_events_id_seq
  from public, anon, authenticated;

grant select, insert, delete on public.experience_metric_events
  to service_role;
grant select, insert, delete on public.platform_observability_alert_events
  to service_role;
grant usage, select on sequence public.experience_metric_events_id_seq
  to service_role;

create or replace function public.get_experience_observability_rollup_for_scope(
  p_deployment_scope text,
  p_window_minutes integer default 15,
  p_worker_stale_seconds integer default 90
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with parameters as (
    select
      pg_catalog.greatest(
        1,
        pg_catalog.least(pg_catalog.coalesce(p_window_minutes, 15), 1440)
      ) as window_minutes,
      pg_catalog.greatest(
        30,
        pg_catalog.least(
          pg_catalog.coalesce(p_worker_stale_seconds, 90),
          3600
        )
      ) as worker_stale_seconds
  ),
  events as (
    select event.*
    from public.experience_metric_events event
    cross join parameters
    where event.deployment_scope = p_deployment_scope
      and event.received_at >= pg_catalog.now()
        - pg_catalog.make_interval(mins => parameters.window_minutes)
  ),
  metric_rows as (
    select
      event.metric_name,
      pg_catalog.count(*)::integer as sample_count,
      pg_catalog.percentile_disc(0.75) within group (
        order by event.metric_value
      )::double precision as p75,
      pg_catalog.percentile_disc(0.95) within group (
        order by event.metric_value
      )::double precision as p95,
      pg_catalog.count(*) filter (
        where event.rating = 'good'
      )::integer as good_count,
      pg_catalog.count(*) filter (
        where event.rating = 'needs_improvement'
      )::integer as needs_improvement_count,
      pg_catalog.count(*) filter (
        where event.rating = 'poor'
      )::integer as poor_count
    from events event
    group by event.metric_name
  ),
  metric_summary as (
    select pg_catalog.coalesce(
      pg_catalog.jsonb_object_agg(
        metric.metric_name,
        pg_catalog.jsonb_build_object(
          'sampleCount', metric.sample_count,
          'p75', metric.p75,
          'p95', metric.p95,
          'good', metric.good_count,
          'needsImprovement', metric.needs_improvement_count,
          'poor', metric.poor_count
        )
      ),
      '{}'::jsonb
    ) as items
    from metric_rows metric
  ),
  route_rows as (
    select
      event.route_group,
      pg_catalog.count(*)::integer as sample_count,
      pg_catalog.count(*) filter (
        where event.rating = 'poor'
      )::integer as poor_count
    from events event
    group by event.route_group
  ),
  route_summary as (
    select pg_catalog.coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'routeGroup', route.route_group,
          'count', route.sample_count,
          'poorCount', route.poor_count
        )
        order by route.sample_count desc, route.route_group
      ),
      '[]'::jsonb
    ) as items
    from route_rows route
  ),
  api_summary as (
    select
      pg_catalog.count(*)::integer as request_count,
      pg_catalog.count(*) filter (
        where event.outcome <> 'success'
      )::integer as error_count,
      pg_catalog.count(*) filter (
        where event.outcome = 'network_error'
      )::integer as network_error_count,
      pg_catalog.count(*) filter (
        where event.outcome = 'server_error'
      )::integer as server_error_count
    from events event
    where event.metric_name = 'api_latency'
  ),
  frontend_summary as (
    select
      pg_catalog.count(*) filter (
        where event.metric_name = 'frontend_error'
      )::integer as error_count,
      pg_catalog.count(*) filter (
        where event.metric_name = 'unhandled_rejection'
      )::integer as rejection_count,
      pg_catalog.count(*) filter (
        where event.metric_name = 'resource_error'
      )::integer as resource_error_count
    from events event
  ),
  worker_summary as (
    select
      pg_catalog.count(*) filter (
        where worker.heartbeat_at >= pg_catalog.now()
          - pg_catalog.make_interval(
            secs => parameters.worker_stale_seconds
          )
      )::integer as fresh_count,
      pg_catalog.count(*) filter (
        where worker.heartbeat_at < pg_catalog.now()
          - pg_catalog.make_interval(
            secs => parameters.worker_stale_seconds
          )
      )::integer as stale_count
    from public.ai_worker_heartbeats worker
    cross join parameters
    where worker.deployment_scope = p_deployment_scope
      and worker.status in ('online','degraded')
  ),
  queue_summary as (
    select
      pg_catalog.count(*) filter (
        where job.status = 'queued'
      )::integer as queued_count,
      pg_catalog.coalesce(
        pg_catalog.extract(epoch from (
          pg_catalog.now() - pg_catalog.min(job.created_at) filter (
            where job.status = 'queued'
          )
        )),
        0
      )::double precision as oldest_queued_seconds
    from public.generation_jobs job
    where job.deployment_scope = p_deployment_scope
  ),
  credit_summary as (
    select
      pg_catalog.count(*) filter (
        where reservation.status = 'reserved'
      )::integer as reserved_count,
      pg_catalog.count(*) filter (
        where reservation.status = 'reserved'
          and reservation.reserved_at < pg_catalog.now() - interval '15 minutes'
      )::integer as stale_count
    from public.ai_generation_credit_reservations reservation
    join public.generation_jobs job
      on job.id = reservation.generation_id
    where job.deployment_scope = p_deployment_scope
  ),
  after_sale_summary as (
    select
      pg_catalog.count(*) filter (
        where request.status not in (
          'merchant_rejected','refund_confirmed','resolved','rejected','withdrawn'
        )
      )::integer as backlog_count,
      pg_catalog.coalesce(
        pg_catalog.extract(epoch from (
          pg_catalog.now() - pg_catalog.min(request.created_at) filter (
            where request.status not in (
              'merchant_rejected','refund_confirmed','resolved','rejected','withdrawn'
            )
          )
        )),
        0
      )::double precision as oldest_seconds
    from public.after_sale_requests request
  ),
  refund_summary as (
    select
      pg_catalog.count(*) filter (
        where refund.status = 'processing'
      )::integer as processing_count,
      pg_catalog.count(*) filter (
        where refund.status = 'processing'
          and refund.requested_at < pg_catalog.now() - interval '30 minutes'
      )::integer as stale_count,
      pg_catalog.count(*) filter (
        where refund.status = 'failed'
          and refund.updated_at >= pg_catalog.now() - interval '24 hours'
      )::integer as failed_24h
    from public.payment_refunds refund
    where refund.deployment_scope = p_deployment_scope
  ),
  catalog_task_summary as (
    select
      pg_catalog.count(*) filter (
        where task.status in ('queued','running')
      )::integer as active_count,
      pg_catalog.count(*) filter (
        where task.status = 'failed'
          and task.updated_at >= pg_catalog.now() - interval '24 hours'
      )::integer as failed_24h
    from public.merchant_catalog_tasks task
    where task.deployment_scope = p_deployment_scope
  ),
  sample_total as (
    select pg_catalog.count(*)::integer as sample_count from events
  )
  select pg_catalog.jsonb_build_object(
    'checkedAt', pg_catalog.now(),
    'windowMinutes', parameters.window_minutes,
    'deploymentScope', p_deployment_scope,
    'sampleCount', sample_total.sample_count,
    'metrics', metric_summary.items,
    'api', pg_catalog.jsonb_build_object(
      'requests', api_summary.request_count,
      'errors', api_summary.error_count,
      'errorRate',
        case
          when api_summary.request_count = 0 then 0
          else pg_catalog.round(
            api_summary.error_count::numeric
            / api_summary.request_count::numeric
            * 100,
            1
          )
        end,
      'networkErrors', api_summary.network_error_count,
      'serverErrors', api_summary.server_error_count
    ),
    'frontend', pg_catalog.jsonb_build_object(
      'errors', frontend_summary.error_count,
      'unhandledRejections', frontend_summary.rejection_count,
      'resourceErrors', frontend_summary.resource_error_count
    ),
    'routes', route_summary.items,
    'operational', pg_catalog.jsonb_build_object(
      'workers', pg_catalog.jsonb_build_object(
        'freshCount', worker_summary.fresh_count,
        'staleCount', worker_summary.stale_count
      ),
      'aiQueue', pg_catalog.jsonb_build_object(
        'queuedCount', queue_summary.queued_count,
        'oldestQueuedSeconds', queue_summary.oldest_queued_seconds
      ),
      'creditReservations', pg_catalog.jsonb_build_object(
        'reservedCount', credit_summary.reserved_count,
        'staleCount', credit_summary.stale_count
      ),
      'afterSales', pg_catalog.jsonb_build_object(
        'backlogCount', after_sale_summary.backlog_count,
        'oldestSeconds', after_sale_summary.oldest_seconds
      ),
      'refunds', pg_catalog.jsonb_build_object(
        'processingCount', refund_summary.processing_count,
        'staleCount', refund_summary.stale_count,
        'failed24h', refund_summary.failed_24h
      ),
      'catalogTasks', pg_catalog.jsonb_build_object(
        'activeCount', catalog_task_summary.active_count,
        'failed24h', catalog_task_summary.failed_24h
      )
    )
  )
  from parameters
  cross join metric_summary
  cross join route_summary
  cross join api_summary
  cross join frontend_summary
  cross join worker_summary
  cross join queue_summary
  cross join credit_summary
  cross join after_sale_summary
  cross join refund_summary
  cross join catalog_task_summary
  cross join sample_total;
$$;

create or replace function public.cleanup_observability_events(
  p_metric_retention_days integer default 7,
  p_alert_retention_days integer default 90,
  p_batch_size integer default 5000
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_metric_days integer := pg_catalog.greatest(
    1,
    pg_catalog.least(pg_catalog.coalesce(p_metric_retention_days, 7), 90)
  );
  v_alert_days integer := pg_catalog.greatest(
    7,
    pg_catalog.least(pg_catalog.coalesce(p_alert_retention_days, 90), 365)
  );
  v_batch_size integer := pg_catalog.greatest(
    1,
    pg_catalog.least(pg_catalog.coalesce(p_batch_size, 5000), 10000)
  );
  v_deleted_metrics integer := 0;
  v_deleted_alerts integer := 0;
begin
  with expired_metrics as (
    select event.id
    from public.experience_metric_events event
    where event.received_at < pg_catalog.now()
      - pg_catalog.make_interval(days => v_metric_days)
    order by event.received_at asc
    limit v_batch_size
    for update skip locked
  )
  delete from public.experience_metric_events event
  using expired_metrics
  where event.id = expired_metrics.id;

  get diagnostics v_deleted_metrics = row_count;

  with expired_alerts as (
    select event.id
    from public.platform_observability_alert_events event
    where event.observed_at < pg_catalog.now()
      - pg_catalog.make_interval(days => v_alert_days)
    order by event.observed_at asc
    limit v_batch_size
    for update skip locked
  )
  delete from public.platform_observability_alert_events event
  using expired_alerts
  where event.id = expired_alerts.id;

  get diagnostics v_deleted_alerts = row_count;

  return pg_catalog.jsonb_build_object(
    'deletedMetricEvents', v_deleted_metrics,
    'deletedAlertEvents', v_deleted_alerts,
    'completedAt', pg_catalog.now()
  );
end;
$$;

revoke all on function public.get_experience_observability_rollup_for_scope(
  text, integer, integer
) from public, anon, authenticated;
revoke all on function public.cleanup_observability_events(
  integer, integer, integer
) from public, anon, authenticated;

grant execute on function public.get_experience_observability_rollup_for_scope(
  text, integer, integer
) to service_role;
grant execute on function public.cleanup_observability_events(
  integer, integer, integer
) to service_role;

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

select cron.schedule(
  'ido-cleanup-observability-events',
  '27 * * * *',
  $cron$
    select public.cleanup_observability_events(7, 90, 5000);
  $cron$
);
