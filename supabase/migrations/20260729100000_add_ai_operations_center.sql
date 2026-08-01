-- Unified, server-only AI operations workspace. Raw prompts, image bytes and
-- provider secrets are deliberately excluded from all operational records.

alter table public.ai_generation_admissions
  add column if not exists deployment_scope text;
alter table public.generation_cost_events
  add column if not exists deployment_scope text;
alter table public.ai_content_safety_events
  add column if not exists deployment_scope text;

update public.ai_generation_admissions admission
set deployment_scope = coalesce(job.deployment_scope, 'preview')
from public.generation_jobs job
where job.id = admission.generation_id
  and admission.deployment_scope is null;

update public.generation_cost_events cost
set deployment_scope = coalesce(job.deployment_scope, 'preview')
from public.generation_jobs job
where job.id = cost.generation_id
  and cost.deployment_scope is null;

update public.ai_content_safety_events
set deployment_scope = 'preview'
where deployment_scope is null;

alter table public.ai_generation_admissions
  alter column deployment_scope set default 'preview',
  alter column deployment_scope set not null,
  add constraint ai_generation_admissions_deployment_scope_check
    check (deployment_scope ~ '^[a-z0-9][a-z0-9_-]{0,62}$');
alter table public.generation_cost_events
  alter column deployment_scope set default 'preview',
  alter column deployment_scope set not null,
  add constraint generation_cost_events_deployment_scope_check
    check (deployment_scope ~ '^[a-z0-9][a-z0-9_-]{0,62}$');
alter table public.ai_content_safety_events
  alter column deployment_scope set default 'preview',
  alter column deployment_scope set not null,
  add constraint ai_content_safety_events_deployment_scope_check
    check (deployment_scope ~ '^[a-z0-9][a-z0-9_-]{0,62}$');

create index if not exists ai_generation_admissions_scope_created_idx
  on public.ai_generation_admissions(deployment_scope, created_at desc);
create index if not exists generation_cost_events_scope_started_idx
  on public.generation_cost_events(deployment_scope, started_at desc);
create index if not exists ai_content_safety_events_scope_created_idx
  on public.ai_content_safety_events(deployment_scope, created_at desc);

create or replace function public.derive_ai_job_event_deployment_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scope text;
begin
  select job.deployment_scope into v_scope
  from public.generation_jobs job
  where job.id = new.generation_id;
  new.deployment_scope := coalesce(v_scope, new.deployment_scope, 'preview');
  return new;
end;
$$;

drop trigger if exists ai_generation_admissions_scope_trigger
  on public.ai_generation_admissions;
create trigger ai_generation_admissions_scope_trigger
before insert or update of generation_id, deployment_scope
on public.ai_generation_admissions
for each row execute function public.derive_ai_job_event_deployment_scope();

drop trigger if exists generation_cost_events_scope_trigger
  on public.generation_cost_events;
create trigger generation_cost_events_scope_trigger
before insert or update of generation_id, deployment_scope
on public.generation_cost_events
for each row execute function public.derive_ai_job_event_deployment_scope();

create table if not exists public.ai_manual_tasks (
  id uuid primary key default gen_random_uuid(),
  deployment_scope text not null default 'preview'
    check (deployment_scope ~ '^[a-z0-9][a-z0-9_-]{0,62}$'),
  task_type text not null
    check (task_type in ('generation_failure','safety_review','cost_anomaly','worker_incident','quota_review')),
  source_type text not null
    check (source_type in ('generation_job','safety_event','cost_event','worker','quota')),
  source_id uuid not null,
  generation_id uuid references public.generation_jobs(id) on delete set null,
  safety_event_id uuid references public.ai_content_safety_events(id) on delete set null,
  user_id uuid references public.profiles(id) on delete set null,
  title text not null check (char_length(title) between 1 and 160),
  priority text not null default 'medium'
    check (priority in ('low','medium','high','critical')),
  status text not null default 'open'
    check (status in ('open','in_progress','resolved','dismissed')),
  assigned_to uuid references public.profiles(id) on delete set null,
  reason text not null default '',
  resolution text,
  source_event_key text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);

create unique index if not exists ai_manual_tasks_active_source_idx
  on public.ai_manual_tasks(source_type, source_id)
  where status in ('open','in_progress');
create index if not exists ai_manual_tasks_scope_queue_idx
  on public.ai_manual_tasks(deployment_scope, status, priority, created_at);
create index if not exists ai_manual_tasks_assignee_idx
  on public.ai_manual_tasks(assigned_to, status, updated_at desc);

create table if not exists public.ai_operations_events (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.ai_manual_tasks(id) on delete restrict,
  deployment_scope text not null
    check (deployment_scope ~ '^[a-z0-9][a-z0-9_-]{0,62}$'),
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null
    check (action in ('task_open','claim','resolve','dismiss','retry_generation')),
  from_status text,
  to_status text not null,
  reason text not null default '',
  source_event_key text not null unique,
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

create index if not exists ai_operations_events_task_created_idx
  on public.ai_operations_events(task_id, created_at desc);
create index if not exists ai_operations_events_scope_created_idx
  on public.ai_operations_events(deployment_scope, created_at desc);

alter table public.ai_manual_tasks enable row level security;
alter table public.ai_operations_events enable row level security;
revoke all on public.ai_manual_tasks from public, anon, authenticated;
revoke all on public.ai_operations_events from public, anon, authenticated;
grant all privileges on public.ai_manual_tasks to service_role;
grant all privileges on public.ai_operations_events to service_role;

create or replace function public.prevent_ai_operations_event_mutation()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise exception using errcode = '55000', message = 'AI_OPERATIONS_EVENTS_IMMUTABLE';
end;
$$;

drop trigger if exists ai_operations_events_immutable_trigger
  on public.ai_operations_events;
create trigger ai_operations_events_immutable_trigger
before update or delete on public.ai_operations_events
for each row execute function public.prevent_ai_operations_event_mutation();

create or replace function public.open_ai_manual_task_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.ai_operations_events (
    task_id, deployment_scope, actor_id, action, from_status, to_status,
    reason, source_event_key, metadata
  ) values (
    new.id, new.deployment_scope, null, 'task_open', null, 'open', new.reason,
    'ai-task-open:' || new.id::text,
    pg_catalog.jsonb_build_object('taskType', new.task_type, 'sourceType', new.source_type)
  ) on conflict (source_event_key) do nothing;
  return new;
end;
$$;

drop trigger if exists ai_manual_task_open_event_trigger on public.ai_manual_tasks;
create trigger ai_manual_task_open_event_trigger
after insert on public.ai_manual_tasks
for each row execute function public.open_ai_manual_task_event();

create or replace function public.open_failed_generation_manual_task()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'failed' and old.status is distinct from 'failed' then
    insert into public.ai_manual_tasks (
      deployment_scope, task_type, source_type, source_id, generation_id,
      user_id, title, priority, reason, source_event_key
    ) values (
      new.deployment_scope, 'generation_failure', 'generation_job', new.id,
      new.id, new.user_id, '生成任务需要人工处理',
      case when new.attempt_count >= 3 then 'high' else 'medium' end,
      '生成任务失败，请核对供应商状态、重试次数与成本事件。',
      'generation-failure:' || new.id::text || ':' || new.attempt_count::text
    ) on conflict (source_event_key) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists generation_jobs_manual_task_trigger on public.generation_jobs;
create trigger generation_jobs_manual_task_trigger
after update of status on public.generation_jobs
for each row execute function public.open_failed_generation_manual_task();

create or replace function public.open_safety_review_manual_task()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.decision = 'review' then
    insert into public.ai_manual_tasks (
      deployment_scope, task_type, source_type, source_id, safety_event_id,
      user_id, title, priority, reason, source_event_key
    ) values (
      new.deployment_scope, 'safety_review', 'safety_event', new.id, new.id,
      new.user_id, 'AI 安全事件需要人工复核', 'high',
      '自动规则要求人工核验授权、真人或敏感内容边界。',
      'safety-review:' || new.id::text
    ) on conflict (source_event_key) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists ai_content_safety_manual_task_trigger
  on public.ai_content_safety_events;
create trigger ai_content_safety_manual_task_trigger
after insert on public.ai_content_safety_events
for each row execute function public.open_safety_review_manual_task();

insert into public.ai_manual_tasks (
  deployment_scope, task_type, source_type, source_id, generation_id, user_id,
  title, priority, reason, source_event_key, created_at, updated_at
)
select
  job.deployment_scope, 'generation_failure', 'generation_job', job.id, job.id,
  job.user_id, '生成任务需要人工处理',
  case when job.attempt_count >= 3 then 'high' else 'medium' end,
  '历史失败任务待运营复核。', 'generation-failure-backfill:' || job.id::text,
  coalesce(job.completed_at, job.created_at), coalesce(job.updated_at, job.created_at)
from public.generation_jobs job
where job.status = 'failed'
on conflict (source_event_key) do nothing;

insert into public.ai_manual_tasks (
  deployment_scope, task_type, source_type, source_id, safety_event_id, user_id,
  title, priority, reason, source_event_key, created_at, updated_at
)
select
  safety.deployment_scope, 'safety_review', 'safety_event', safety.id, safety.id,
  safety.user_id, 'AI 安全事件需要人工复核', 'high',
  '历史安全事件待运营复核。', 'safety-review-backfill:' || safety.id::text,
  safety.created_at, safety.created_at
from public.ai_content_safety_events safety
where safety.decision = 'review'
on conflict (source_event_key) do nothing;

create or replace function public.transition_ai_manual_task_idempotent(
  p_task_id uuid,
  p_actor_id uuid,
  p_action text,
  p_reason text,
  p_source_event_key text
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_task public.ai_manual_tasks%rowtype;
  v_existing public.ai_operations_events%rowtype;
  v_next_status text;
begin
  if p_actor_id is null or p_action not in ('claim','resolve','dismiss')
    or char_length(pg_catalog.btrim(coalesce(p_reason, ''))) < 4
    or char_length(pg_catalog.btrim(coalesce(p_source_event_key, ''))) < 8 then
    raise exception using errcode = '22023', message = 'AI_MANUAL_TASK_INVALID_ARGUMENT';
  end if;

  select * into v_existing from public.ai_operations_events
  where source_event_key = p_source_event_key;
  if found then
    if v_existing.task_id <> p_task_id or v_existing.action <> p_action then
      raise exception using errcode = '23505', message = 'AI_MANUAL_TASK_IDEMPOTENCY_CONFLICT';
    end if;
    return p_task_id;
  end if;

  select * into v_task from public.ai_manual_tasks where id = p_task_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'AI_MANUAL_TASK_NOT_FOUND'; end if;
  if v_task.status not in ('open','in_progress') then
    raise exception using errcode = '40001', message = 'AI_MANUAL_TASK_STATE_CHANGED';
  end if;
  if p_action = 'claim' and v_task.status <> 'open' then
    raise exception using errcode = '40001', message = 'AI_MANUAL_TASK_ALREADY_CLAIMED';
  end if;

  v_next_status := case p_action when 'claim' then 'in_progress' when 'resolve' then 'resolved' else 'dismissed' end;
  update public.ai_manual_tasks set
    status = v_next_status,
    assigned_to = case when p_action = 'claim' then p_actor_id else coalesce(assigned_to, p_actor_id) end,
    resolution = case when p_action in ('resolve','dismiss') then pg_catalog.btrim(p_reason) else resolution end,
    resolved_at = case when p_action in ('resolve','dismiss') then pg_catalog.now() else null end,
    updated_at = pg_catalog.now()
  where id = p_task_id;

  insert into public.ai_operations_events (
    task_id, deployment_scope, actor_id, action, from_status, to_status,
    reason, source_event_key, metadata
  ) values (
    p_task_id, v_task.deployment_scope, p_actor_id, p_action, v_task.status,
    v_next_status, pg_catalog.btrim(p_reason), p_source_event_key, '{}'::jsonb
  );
  insert into public.platform_admin_audit_events (
    actor_id, permission, action, resource_type, resource_id, source_event_key,
    reason, before_state, after_state, metadata
  ) values (
    p_actor_id, 'platform.ai.manage', 'ai.task.' || p_action,
    'ai_manual_task', p_task_id::text, p_source_event_key || ':audit',
    pg_catalog.btrim(p_reason),
    pg_catalog.jsonb_build_object('status', v_task.status, 'assignedTo', v_task.assigned_to),
    pg_catalog.jsonb_build_object('status', v_next_status, 'assignedTo', coalesce(v_task.assigned_to, p_actor_id)),
    pg_catalog.jsonb_build_object('taskType', v_task.task_type, 'deploymentScope', v_task.deployment_scope)
  );
  return p_task_id;
end;
$$;

create or replace function public.retry_ai_generation_from_task_idempotent(
  p_task_id uuid,
  p_actor_id uuid,
  p_reason text,
  p_source_event_key text,
  p_daily_limit integer,
  p_active_limit integer,
  p_min_interval_ms integer
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_task public.ai_manual_tasks%rowtype;
  v_existing public.ai_operations_events%rowtype;
  v_job public.generation_jobs%rowtype;
begin
  if p_actor_id is null or char_length(pg_catalog.btrim(coalesce(p_reason, ''))) < 4
    or char_length(pg_catalog.btrim(coalesce(p_source_event_key, ''))) < 8 then
    raise exception using errcode = '22023', message = 'AI_MANUAL_TASK_INVALID_ARGUMENT';
  end if;
  select * into v_existing from public.ai_operations_events where source_event_key = p_source_event_key;
  if found then
    if v_existing.task_id <> p_task_id or v_existing.action <> 'retry_generation' then
      raise exception using errcode = '23505', message = 'AI_MANUAL_TASK_IDEMPOTENCY_CONFLICT';
    end if;
    return p_task_id;
  end if;

  select * into v_task from public.ai_manual_tasks where id = p_task_id for update;
  if not found or v_task.task_type <> 'generation_failure' or v_task.generation_id is null then
    raise exception using errcode = 'P0002', message = 'AI_RETRY_TASK_NOT_FOUND';
  end if;
  if v_task.status not in ('open','in_progress') then
    raise exception using errcode = '40001', message = 'AI_MANUAL_TASK_STATE_CHANGED';
  end if;
  select * into v_job from public.generation_jobs where id = v_task.generation_id for update;
  if not found or v_job.status <> 'failed' or v_job.user_id is null then
    raise exception using errcode = '40001', message = 'AI_GENERATION_RETRY_STATE_CHANGED';
  end if;

  perform 1 from public.admit_retry_ai_generation_job(
    v_job.id, v_job.user_id, p_daily_limit, p_active_limit, p_min_interval_ms
  );
  update public.ai_manual_tasks set
    status = 'resolved', assigned_to = coalesce(assigned_to, p_actor_id),
    resolution = pg_catalog.btrim(p_reason), resolved_at = pg_catalog.now(),
    updated_at = pg_catalog.now()
  where id = p_task_id;
  insert into public.ai_operations_events (
    task_id, deployment_scope, actor_id, action, from_status, to_status,
    reason, source_event_key, metadata
  ) values (
    p_task_id, v_task.deployment_scope, p_actor_id, 'retry_generation',
    v_task.status, 'resolved', pg_catalog.btrim(p_reason), p_source_event_key,
    pg_catalog.jsonb_build_object('generationId', v_job.id, 'attemptCount', v_job.attempt_count)
  );
  insert into public.platform_admin_audit_events (
    actor_id, permission, action, resource_type, resource_id, source_event_key,
    reason, before_state, after_state, metadata
  ) values (
    p_actor_id, 'platform.ai.manage', 'ai.task.retry_generation',
    'generation_job', v_job.id::text, p_source_event_key || ':audit',
    pg_catalog.btrim(p_reason),
    pg_catalog.jsonb_build_object('status', v_job.status, 'attemptCount', v_job.attempt_count),
    pg_catalog.jsonb_build_object('status', 'queued', 'attemptCount', v_job.attempt_count),
    pg_catalog.jsonb_build_object('taskId', p_task_id, 'deploymentScope', v_task.deployment_scope)
  );
  return p_task_id;
end;
$$;

create or replace function public.get_ai_operations_metrics_for_scope(
  p_deployment_scope text
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with reliability as (
    select
      pg_catalog.count(*) filter (where job.status = 'completed') as completed_24h,
      pg_catalog.count(*) filter (where job.status = 'failed') as failed_24h,
      pg_catalog.count(*) filter (where job.status = 'cancelled') as cancelled_24h
    from public.generation_jobs job
    where job.deployment_scope = p_deployment_scope
      and coalesce(job.completed_at, job.updated_at) >= pg_catalog.now() - interval '24 hours'
      and job.status in ('completed','failed','cancelled')
  ),
  quota as (
    select
      pg_catalog.count(*) as admissions_today,
      pg_catalog.count(distinct admission.user_id) as active_users
    from public.ai_generation_admissions admission
    where admission.deployment_scope = p_deployment_scope
      and admission.created_at >= pg_catalog.now() - interval '24 hours'
  ),
  quota_consumer_counts as (
    select admission.user_id, pg_catalog.count(*) as admission_count
    from public.ai_generation_admissions admission
    where admission.deployment_scope = p_deployment_scope
      and admission.created_at >= pg_catalog.now() - interval '24 hours'
    group by admission.user_id
    order by admission_count desc
    limit 5
  ),
  quota_consumers as (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', consumer.user_id, 'count', consumer.admission_count
    ) order by consumer.admission_count desc), '[]'::jsonb) as items
    from quota_consumer_counts consumer
  ),
  cost as (
    select
      coalesce(pg_catalog.sum(event.estimated_cost_micros) filter (
        where event.provider_invoked and event.started_at >= pg_catalog.now() - interval '24 hours'
      ), 0) as today_estimated_micros,
      coalesce(pg_catalog.sum(event.estimated_cost_micros) filter (
        where event.provider_invoked and event.started_at >= pg_catalog.date_trunc('month', pg_catalog.now())
      ), 0) as month_estimated_micros,
      pg_catalog.count(*) filter (
        where event.provider_invoked and event.started_at >= pg_catalog.date_trunc('month', pg_catalog.now())
      ) as invoked_attempts,
      coalesce(pg_catalog.max(event.currency), 'USD') as currency
    from public.generation_cost_events event
    where event.deployment_scope = p_deployment_scope
  ),
  provider_cost_counts as (
    select event.provider, event.model, pg_catalog.count(*) as attempts,
      coalesce(pg_catalog.sum(event.estimated_cost_micros), 0) as estimated_cost_micros
    from public.generation_cost_events event
    where event.deployment_scope = p_deployment_scope
      and event.provider_invoked
      and event.started_at >= pg_catalog.date_trunc('month', pg_catalog.now())
    group by event.provider, event.model
  ),
  provider_costs as (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'provider', provider.provider, 'model', provider.model,
      'attempts', provider.attempts, 'estimatedCostMicros', provider.estimated_cost_micros
    ) order by provider.estimated_cost_micros desc), '[]'::jsonb) as items
    from provider_cost_counts provider
  ),
  safety as (
    select pg_catalog.count(*) as total_24h,
      pg_catalog.count(*) filter (where event.decision = 'review') as review_24h,
      pg_catalog.count(*) filter (where event.decision = 'block') as blocked_24h
    from public.ai_content_safety_events event
    where event.deployment_scope = p_deployment_scope
      and event.created_at >= pg_catalog.now() - interval '24 hours'
  ),
  safety_category_counts as (
    select category, pg_catalog.count(*) as category_count
    from public.ai_content_safety_events event
    cross join lateral pg_catalog.unnest(event.categories) category
    where event.deployment_scope = p_deployment_scope
      and event.created_at >= pg_catalog.now() - interval '24 hours'
    group by category
  ),
  safety_categories as (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'category', item.category, 'count', item.category_count
    ) order by item.category_count desc), '[]'::jsonb) as items
    from safety_category_counts item
  )
  select pg_catalog.jsonb_build_object(
    'reliability', pg_catalog.jsonb_build_object(
      'completed24h', reliability.completed_24h,
      'failed24h', reliability.failed_24h,
      'cancelled24h', reliability.cancelled_24h,
      'failureRate', case when reliability.completed_24h + reliability.failed_24h = 0 then 0
        else pg_catalog.round(100.0 * reliability.failed_24h / (reliability.completed_24h + reliability.failed_24h), 1) end
    ),
    'quota', pg_catalog.jsonb_build_object(
      'admissionsToday', quota.admissions_today,
      'activeUsers', quota.active_users,
      'topConsumers', quota_consumers.items
    ),
    'cost', pg_catalog.jsonb_build_object(
      'currency', cost.currency,
      'todayEstimatedMicros', cost.today_estimated_micros,
      'monthEstimatedMicros', cost.month_estimated_micros,
      'invokedAttempts', cost.invoked_attempts,
      'providerBreakdown', provider_costs.items
    ),
    'safety', pg_catalog.jsonb_build_object(
      'total24h', safety.total_24h,
      'review24h', safety.review_24h,
      'blocked24h', safety.blocked_24h,
      'categories', safety_categories.items
    )
  )
  from reliability cross join quota cross join quota_consumers cross join cost
  cross join provider_costs cross join safety cross join safety_categories;
$$;

revoke all on function public.derive_ai_job_event_deployment_scope() from public, anon, authenticated;
revoke all on function public.open_ai_manual_task_event() from public, anon, authenticated;
revoke all on function public.open_failed_generation_manual_task() from public, anon, authenticated;
revoke all on function public.open_safety_review_manual_task() from public, anon, authenticated;
revoke all on function public.transition_ai_manual_task_idempotent(uuid,uuid,text,text,text) from public, anon, authenticated;
revoke all on function public.retry_ai_generation_from_task_idempotent(uuid,uuid,text,text,integer,integer,integer) from public, anon, authenticated;
revoke all on function public.get_ai_operations_metrics_for_scope(text) from public, anon, authenticated;
grant execute on function public.transition_ai_manual_task_idempotent(uuid,uuid,text,text,text) to service_role;
grant execute on function public.retry_ai_generation_from_task_idempotent(uuid,uuid,text,text,integer,integer,integer) to service_role;
grant execute on function public.get_ai_operations_metrics_for_scope(text) to service_role;

comment on table public.ai_manual_tasks is 'Server-only manual AI operations queue; never stores raw prompts, image bytes, or provider secrets.';
comment on table public.ai_operations_events is 'Append-only AI operations history with actor, reason, state transition, and idempotency key.';
