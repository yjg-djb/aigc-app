-- Account-scoped recent templates and transparent AI credit accounting.
-- Browser roles never access these ledgers directly; the API uses service_role
-- and the admission/settlement functions keep balance changes transactional.

create table if not exists public.creative_template_usage (
  user_id uuid not null references public.profiles(id) on delete cascade,
  template_key text not null,
  template_title text not null,
  product_type text not null,
  source_type text not null,
  preview_url text,
  use_count bigint not null default 1 check (use_count > 0),
  first_used_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  primary key (user_id, template_key),
  constraint creative_template_usage_key_check
    check (length(template_key) between 1 and 160),
  constraint creative_template_usage_title_check
    check (length(template_title) between 1 and 120),
  constraint creative_template_usage_product_type_check
    check (length(product_type) between 1 and 80),
  constraint creative_template_usage_source_type_check
    check (length(source_type) between 1 and 60),
  constraint creative_template_usage_preview_check
    check (
      preview_url is null
      or (
        length(preview_url) <= 500
        and (
          preview_url like '/%'
          or preview_url ~ '^https://'
        )
      )
    )
);

create index if not exists creative_template_usage_recent_idx
  on public.creative_template_usage(user_id, last_used_at desc, template_key);

create table if not exists public.ai_generation_price_versions (
  id uuid primary key default gen_random_uuid(),
  version_key text not null unique,
  provider text not null,
  model text not null,
  generation_kind text not null
    check (generation_kind in ('product', 'scene')),
  credits_per_attempt bigint not null
    check (credits_per_attempt between 1 and 1000000),
  provider_cost_micros bigint not null default 0
    check (provider_cost_micros >= 0),
  currency text not null default 'USD'
    check (currency ~ '^[A-Z]{3}$'),
  failure_policy text not null default 'provider_invoked'
    check (failure_policy in ('never', 'provider_invoked')),
  active boolean not null default true,
  effective_from timestamptz not null default now(),
  effective_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ai_generation_price_versions_provider_check
    check (provider = '*' or provider ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
  constraint ai_generation_price_versions_model_check
    check (model = '*' or length(model) between 1 and 160),
  constraint ai_generation_price_versions_window_check
    check (effective_until is null or effective_until > effective_from)
);

create unique index if not exists ai_generation_price_versions_active_scope_idx
  on public.ai_generation_price_versions(provider, model, generation_kind)
  where active;

create index if not exists ai_generation_price_versions_lookup_idx
  on public.ai_generation_price_versions(
    generation_kind,
    provider,
    model,
    effective_from desc
  )
  where active;

insert into public.ai_generation_price_versions (
  version_key,
  provider,
  model,
  generation_kind,
  credits_per_attempt,
  failure_policy
)
values
  ('credits-v1-product', '*', '*', 'product', 8, 'provider_invoked'),
  ('credits-v1-scene', '*', '*', 'scene', 6, 'provider_invoked')
on conflict (version_key) do nothing;

create table if not exists public.ai_credit_accounts (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  available_credits bigint not null default 120 check (available_credits >= 0),
  reserved_credits bigint not null default 0 check (reserved_credits >= 0),
  lifetime_charged_credits bigint not null default 0
    check (lifetime_charged_credits >= 0),
  plan_key text not null default 'starter'
    check (plan_key ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
  cycle_started_at timestamptz not null default now(),
  cycle_ends_at timestamptz not null default (now() + interval '30 days'),
  version bigint not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ai_credit_accounts_cycle_check
    check (cycle_ends_at > cycle_started_at)
);

create table if not exists public.ai_credit_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  generation_id uuid references public.generation_jobs(id) on delete set null,
  attempt_count integer check (attempt_count is null or attempt_count > 0),
  event_kind text not null
    check (event_kind in ('grant', 'reserve', 'release', 'charge', 'adjustment', 'expiry')),
  available_delta bigint not null default 0,
  reserved_delta bigint not null default 0,
  charged_credits bigint not null default 0 check (charged_credits >= 0),
  idempotency_key text not null unique,
  price_version_key text,
  reason_code text not null,
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now(),
  constraint ai_credit_ledger_reason_check
    check (reason_code ~ '^[A-Z0-9_]{2,80}$'),
  constraint ai_credit_ledger_idempotency_check
    check (length(idempotency_key) between 8 and 240)
);

create index if not exists ai_credit_ledger_user_created_idx
  on public.ai_credit_ledger(user_id, created_at desc)
  where user_id is not null;

create index if not exists ai_credit_ledger_generation_idx
  on public.ai_credit_ledger(generation_id, attempt_count)
  where generation_id is not null;

create table if not exists public.ai_generation_credit_reservations (
  id uuid primary key default gen_random_uuid(),
  generation_id uuid not null references public.generation_jobs(id) on delete cascade,
  attempt_count integer not null check (attempt_count > 0),
  user_id uuid references public.profiles(id) on delete set null,
  price_version_id uuid not null references public.ai_generation_price_versions(id),
  price_version_key text not null,
  reserved_credits bigint not null check (reserved_credits > 0),
  failure_policy text not null
    check (failure_policy in ('never', 'provider_invoked')),
  status text not null default 'reserved'
    check (status in ('reserved', 'charged', 'released')),
  provider_invoked boolean not null default false,
  final_status text
    check (final_status is null or final_status in ('completed', 'failed', 'cancelled', 'timeout')),
  settled_reason text,
  reserved_at timestamptz not null default now(),
  settled_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (generation_id, attempt_count)
);

create index if not exists ai_generation_credit_reservations_user_open_idx
  on public.ai_generation_credit_reservations(user_id, reserved_at)
  where status = 'reserved' and user_id is not null;

create index if not exists ai_generation_credit_reservations_generation_idx
  on public.ai_generation_credit_reservations(generation_id, attempt_count desc);

alter table public.creative_template_usage enable row level security;
alter table public.ai_generation_price_versions enable row level security;
alter table public.ai_credit_accounts enable row level security;
alter table public.ai_credit_ledger enable row level security;
alter table public.ai_generation_credit_reservations enable row level security;

revoke all on public.creative_template_usage from public, anon, authenticated;
revoke all on public.ai_generation_price_versions from public, anon, authenticated;
revoke all on public.ai_credit_accounts from public, anon, authenticated;
revoke all on public.ai_credit_ledger from public, anon, authenticated;
revoke all on public.ai_generation_credit_reservations from public, anon, authenticated;

grant all privileges on public.creative_template_usage to service_role;
grant all privileges on public.ai_generation_price_versions to service_role;
grant all privileges on public.ai_credit_accounts to service_role;
grant all privileges on public.ai_credit_ledger to service_role;
grant all privileges on public.ai_generation_credit_reservations to service_role;

insert into public.ai_credit_accounts(user_id)
select profile.id
from public.profiles profile
where profile.account_status <> 'deleted'
on conflict (user_id) do nothing;

insert into public.ai_credit_ledger (
  user_id,
  event_kind,
  available_delta,
  idempotency_key,
  reason_code
)
select
  account.user_id,
  'grant',
  account.available_credits,
  'starter-credit:' || account.user_id::text,
  'STARTER_CREDIT'
from public.ai_credit_accounts account
on conflict (idempotency_key) do nothing;

create or replace function public.initialize_ai_credit_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.account_status <> 'deleted' then
    insert into public.ai_credit_accounts(user_id)
    values (new.id)
    on conflict (user_id) do nothing;

    insert into public.ai_credit_ledger(
      user_id,
      event_kind,
      available_delta,
      idempotency_key,
      reason_code
    )
    values (
      new.id,
      'grant',
      120,
      'starter-credit:' || new.id::text,
      'STARTER_CREDIT'
    )
    on conflict (idempotency_key) do nothing;
  end if;
  return new;
end
$$;

drop trigger if exists profiles_initialize_ai_credit_account on public.profiles;
create trigger profiles_initialize_ai_credit_account
after insert on public.profiles
for each row execute function public.initialize_ai_credit_account();

create or replace function public.cleanup_ai_data_after_profile_deletion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.account_status = 'deleted' and old.account_status is distinct from 'deleted' then
    delete from public.creative_template_usage where user_id = new.id;
    update public.ai_generation_credit_reservations
    set user_id = null, updated_at = pg_catalog.now()
    where user_id = new.id;
    update public.ai_credit_ledger
    set user_id = null
    where user_id = new.id;
    delete from public.ai_credit_accounts where user_id = new.id;
  end if;
  return new;
end
$$;

drop trigger if exists profiles_cleanup_ai_data_after_deletion on public.profiles;
create trigger profiles_cleanup_ai_data_after_deletion
after update of account_status on public.profiles
for each row execute function public.cleanup_ai_data_after_profile_deletion();

create or replace function public.record_creative_template_usage(
  p_user_id uuid,
  p_template_key text,
  p_template_title text,
  p_product_type text,
  p_source_type text,
  p_preview_url text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_row public.creative_template_usage%rowtype;
begin
  if p_user_id is null
    or length(pg_catalog.btrim(coalesce(p_template_key, ''))) not between 1 and 160
    or length(pg_catalog.btrim(coalesce(p_template_title, ''))) not between 1 and 120
    or length(pg_catalog.btrim(coalesce(p_product_type, ''))) not between 1 and 80
    or length(pg_catalog.btrim(coalesce(p_source_type, ''))) not between 1 and 60
    or (
      nullif(pg_catalog.btrim(coalesce(p_preview_url, '')), '') is not null
      and (
        length(pg_catalog.btrim(p_preview_url)) > 500
        or not (
          pg_catalog.btrim(p_preview_url) like '/%'
          or pg_catalog.btrim(p_preview_url) ~ '^https://'
        )
      )
    )
  then
    raise exception using
      errcode = '22023',
      message = 'TEMPLATE_USAGE_INVALID_ARGUMENT';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      p_user_id::text || ':' || pg_catalog.btrim(p_template_key),
      0
    )
  );

  insert into public.creative_template_usage(
    user_id,
    template_key,
    template_title,
    product_type,
    source_type,
    preview_url
  )
  values (
    p_user_id,
    pg_catalog.btrim(p_template_key),
    pg_catalog.btrim(p_template_title),
    pg_catalog.btrim(p_product_type),
    pg_catalog.btrim(p_source_type),
    nullif(pg_catalog.btrim(coalesce(p_preview_url, '')), '')
  )
  on conflict (user_id, template_key) do update
  set
    template_title = excluded.template_title,
    product_type = excluded.product_type,
    source_type = excluded.source_type,
    preview_url = excluded.preview_url,
    use_count = public.creative_template_usage.use_count + 1,
    last_used_at = pg_catalog.now()
  returning * into v_row;

  return pg_catalog.jsonb_build_object(
    'templateKey', v_row.template_key,
    'templateTitle', v_row.template_title,
    'productType', v_row.product_type,
    'sourceType', v_row.source_type,
    'previewUrl', v_row.preview_url,
    'useCount', v_row.use_count,
    'lastUsedAt', v_row.last_used_at
  );
end
$$;

create or replace function public.get_recent_creative_templates(
  p_user_id uuid,
  p_limit integer default 8
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'templateKey', recent.template_key,
        'templateTitle', recent.template_title,
        'productType', recent.product_type,
        'sourceType', recent.source_type,
        'previewUrl', recent.preview_url,
        'useCount', recent.use_count,
        'lastUsedAt', recent.last_used_at
      )
      order by recent.last_used_at desc, recent.template_key
    ),
    '[]'::jsonb
  )
  from (
    select usage.*
    from public.creative_template_usage usage
    where usage.user_id = p_user_id
    order by usage.last_used_at desc, usage.template_key
    limit pg_catalog.least(12, pg_catalog.greatest(1, coalesce(p_limit, 8)))
  ) recent
$$;

create or replace function public.get_ai_generation_budget(
  p_user_id uuid,
  p_provider text,
  p_model text,
  p_generation_kind text,
  p_deployment_scope text,
  p_daily_limit integer,
  p_active_limit integer
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_account public.ai_credit_accounts%rowtype;
  v_price public.ai_generation_price_versions%rowtype;
  v_daily_used integer;
  v_active_count integer;
  v_queue_depth integer;
  v_reason text;
begin
  if p_user_id is null
    or p_generation_kind not in ('product', 'scene')
    or p_daily_limit < 1
    or p_active_limit < 1
  then
    raise exception using
      errcode = '22023',
      message = 'AI_BUDGET_INVALID_ARGUMENT';
  end if;

  select *
  into v_account
  from public.ai_credit_accounts account
  where account.user_id = p_user_id;

  select *
  into v_price
  from public.ai_generation_price_versions price
  where price.active
    and price.generation_kind = p_generation_kind
    and price.provider in (p_provider, '*')
    and price.model in (p_model, '*')
    and price.effective_from <= pg_catalog.now()
    and (price.effective_until is null or price.effective_until > pg_catalog.now())
  order by
    (price.provider = p_provider) desc,
    (price.model = p_model) desc,
    price.effective_from desc
  limit 1;

  if v_account.user_id is null then
    raise exception using message = 'AI_CREDIT_ACCOUNT_MISSING';
  end if;
  if v_price.id is null then
    raise exception using message = 'AI_PRICE_NOT_CONFIGURED';
  end if;

  select count(*)::integer
  into v_daily_used
  from public.ai_generation_admissions admission
  where admission.user_id = p_user_id
    and admission.created_at >= pg_catalog.date_trunc('day', pg_catalog.now(), 'UTC');

  select count(*)::integer
  into v_active_count
  from public.generation_jobs job
  where job.user_id = p_user_id
    and job.status in ('queued', 'processing', 'cancel_requested');

  select count(*)::integer
  into v_queue_depth
  from public.generation_jobs job
  where job.deployment_scope = p_deployment_scope
    and job.status = 'queued';

  v_reason := case
    when v_account.available_credits < v_price.credits_per_attempt
      then 'AI_CREDITS_INSUFFICIENT'
    when v_daily_used >= p_daily_limit
      then 'AI_DAILY_QUOTA_EXCEEDED'
    when v_active_count >= p_active_limit
      then 'AI_ACTIVE_LIMIT_EXCEEDED'
    else null
  end;

  return pg_catalog.jsonb_build_object(
    'availableCredits', v_account.available_credits,
    'reservedCredits', v_account.reserved_credits,
    'lifetimeChargedCredits', v_account.lifetime_charged_credits,
    'planKey', v_account.plan_key,
    'cycleEndsAt', v_account.cycle_ends_at,
    'dailyUsed', v_daily_used,
    'dailyLimit', p_daily_limit,
    'activeCount', v_active_count,
    'activeLimit', p_active_limit,
    'queueDepth', v_queue_depth,
    'generationKind', v_price.generation_kind,
    'estimatedCredits', v_price.credits_per_attempt,
    'priceVersion', v_price.version_key,
    'failurePolicy', v_price.failure_policy,
    'provider', p_provider,
    'model', p_model,
    'canGenerate', v_reason is null,
    'blockedReason', v_reason,
    'refreshedAt', pg_catalog.now()
  );
end
$$;

create or replace function public.admit_new_ai_generation_job_v2(
  p_job jsonb,
  p_daily_limit integer,
  p_active_limit integer,
  p_min_interval_ms integer,
  p_expected_price_version text
)
returns setof public.generation_jobs
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_deployment_scope text;
  v_provider text;
  v_model text;
  v_generation_kind text;
  v_price public.ai_generation_price_versions%rowtype;
  v_account public.ai_credit_accounts%rowtype;
  v_latest_admission timestamptz;
  v_retry_after_seconds integer;
  v_generation_id uuid;
begin
  v_user_id := (p_job ->> 'user_id')::uuid;
  v_generation_id := (p_job ->> 'id')::uuid;
  v_provider := pg_catalog.lower(pg_catalog.btrim(coalesce(p_job ->> 'provider', '')));
  v_model := pg_catalog.btrim(coalesce(p_job ->> 'model', ''));
  v_generation_kind := p_job -> 'input' ->> 'generationKind';
  v_deployment_scope := pg_catalog.lower(
    pg_catalog.btrim(coalesce(nullif(p_job ->> 'deployment_scope', ''), 'preview'))
  );

  if v_user_id is null
    or v_generation_id is null
    or v_provider !~ '^[a-z0-9][a-z0-9_-]{0,39}$'
    or length(v_model) not between 1 and 160
    or v_generation_kind not in ('product', 'scene')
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

  select *
  into v_price
  from public.ai_generation_price_versions price
  where price.active
    and price.generation_kind = v_generation_kind
    and price.provider in (v_provider, '*')
    and price.model in (v_model, '*')
    and price.effective_from <= pg_catalog.now()
    and (price.effective_until is null or price.effective_until > pg_catalog.now())
  order by
    (price.provider = v_provider) desc,
    (price.model = v_model) desc,
    price.effective_from desc
  limit 1;

  if v_price.id is null then
    raise exception using message = 'AI_PRICE_NOT_CONFIGURED';
  end if;
  if nullif(pg_catalog.btrim(coalesce(p_expected_price_version, '')), '') is null
    or p_expected_price_version <> v_price.version_key
  then
    raise exception using
      errcode = 'P0001',
      message = 'AI_PRICE_CHANGED',
      detail = v_price.version_key;
  end if;

  select *
  into v_account
  from public.ai_credit_accounts account
  where account.user_id = v_user_id
  for update;
  if v_account.user_id is null then
    raise exception using message = 'AI_CREDIT_ACCOUNT_MISSING';
  end if;
  if v_account.available_credits < v_price.credits_per_attempt then
    raise exception using
      errcode = 'P0001',
      message = 'AI_CREDITS_INSUFFICIENT';
  end if;

  if (
    select count(*)
    from public.ai_generation_admissions admission
    where admission.user_id = v_user_id
      and admission.created_at >= pg_catalog.date_trunc('day', pg_catalog.now(), 'UTC')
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
    v_retry_after_seconds := pg_catalog.greatest(
      1,
      pg_catalog.ceil(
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
      v_generation_id,
      nullif(p_job ->> 'project_id', '')::uuid,
      v_user_id,
      v_deployment_scope,
      'queued',
      coalesce(nullif(p_job ->> 'mode', ''), 'live'),
      v_model,
      p_job ->> 'prompt',
      coalesce(p_job -> 'input', '{}'::jsonb)
        || pg_catalog.jsonb_build_object(
          'billingProvider', v_provider,
          'billingPriceVersion', v_price.version_key,
          'billingCredits', v_price.credits_per_attempt,
          'billingFailurePolicy', v_price.failure_policy
        ),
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
    insert into public.ai_generation_admissions(
      generation_id,
      user_id,
      request_kind
    )
    select inserted_job.id, inserted_job.user_id, 'new'
    from inserted_job
    returning generation_id
  ),
  reserved_credit as (
    insert into public.ai_generation_credit_reservations(
      generation_id,
      attempt_count,
      user_id,
      price_version_id,
      price_version_key,
      reserved_credits,
      failure_policy
    )
    select
      inserted_job.id,
      1,
      inserted_job.user_id,
      v_price.id,
      v_price.version_key,
      v_price.credits_per_attempt,
      v_price.failure_policy
    from inserted_job
    returning generation_id
  ),
  updated_account as (
    update public.ai_credit_accounts account
    set
      available_credits = account.available_credits - v_price.credits_per_attempt,
      reserved_credits = account.reserved_credits + v_price.credits_per_attempt,
      version = account.version + 1,
      updated_at = pg_catalog.now()
    where account.user_id = v_user_id
    returning account.user_id
  ),
  inserted_ledger as (
    insert into public.ai_credit_ledger(
      user_id,
      generation_id,
      attempt_count,
      event_kind,
      available_delta,
      reserved_delta,
      idempotency_key,
      price_version_key,
      reason_code
    )
    select
      v_user_id,
      inserted_job.id,
      1,
      'reserve',
      -v_price.credits_per_attempt,
      v_price.credits_per_attempt,
      'generation:' || inserted_job.id::text || ':1:reserve',
      v_price.version_key,
      'GENERATION_RESERVED'
    from inserted_job
    returning generation_id
  )
  select inserted_job.*
  from inserted_job
  join inserted_admission
    on inserted_admission.generation_id = inserted_job.id
  join reserved_credit
    on reserved_credit.generation_id = inserted_job.id
  cross join updated_account
  join inserted_ledger
    on inserted_ledger.generation_id = inserted_job.id;
end
$$;

create or replace function public.admit_retry_ai_generation_job_v2(
  p_generation_id uuid,
  p_user_id uuid,
  p_daily_limit integer,
  p_active_limit integer,
  p_min_interval_ms integer,
  p_expected_price_version text
)
returns setof public.generation_jobs
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_job public.generation_jobs%rowtype;
  v_price public.ai_generation_price_versions%rowtype;
  v_account public.ai_credit_accounts%rowtype;
  v_latest_admission timestamptz;
  v_retry_after_seconds integer;
  v_provider text;
  v_generation_kind text;
  v_next_attempt integer;
begin
  if p_generation_id is null
    or p_user_id is null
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

  select *
  into v_job
  from public.generation_jobs job
  where job.id = p_generation_id
    and job.user_id = p_user_id
    and job.status = 'failed'
    and coalesce((job.input ->> 'retryable')::boolean, true)
    and job.input ->> 'generationKind' = 'product'
  for update;
  if v_job.id is null then
    raise exception using
      errcode = 'P0001',
      message = 'AI_RETRY_NOT_ALLOWED';
  end if;

  v_provider := pg_catalog.lower(
    pg_catalog.btrim(coalesce(v_job.input ->> 'billingProvider', ''))
  );
  v_generation_kind := v_job.input ->> 'generationKind';
  v_next_attempt := v_job.attempt_count + 1;

  select *
  into v_price
  from public.ai_generation_price_versions price
  where price.active
    and price.generation_kind = v_generation_kind
    and price.provider in (v_provider, '*')
    and price.model in (v_job.model, '*')
    and price.effective_from <= pg_catalog.now()
    and (price.effective_until is null or price.effective_until > pg_catalog.now())
  order by
    (price.provider = v_provider) desc,
    (price.model = v_job.model) desc,
    price.effective_from desc
  limit 1;

  if v_price.id is null then
    raise exception using message = 'AI_PRICE_NOT_CONFIGURED';
  end if;
  if nullif(pg_catalog.btrim(coalesce(p_expected_price_version, '')), '') is null
    or p_expected_price_version <> v_price.version_key
  then
    raise exception using
      errcode = 'P0001',
      message = 'AI_PRICE_CHANGED',
      detail = v_price.version_key;
  end if;

  select *
  into v_account
  from public.ai_credit_accounts account
  where account.user_id = p_user_id
  for update;
  if v_account.user_id is null then
    raise exception using message = 'AI_CREDIT_ACCOUNT_MISSING';
  end if;
  if v_account.available_credits < v_price.credits_per_attempt then
    raise exception using
      errcode = 'P0001',
      message = 'AI_CREDITS_INSUFFICIENT';
  end if;

  if (
    select count(*)
    from public.ai_generation_admissions admission
    where admission.user_id = p_user_id
      and admission.created_at >= pg_catalog.date_trunc('day', pg_catalog.now(), 'UTC')
  ) >= p_daily_limit then
    raise exception using message = 'AI_DAILY_QUOTA_EXCEEDED';
  end if;

  if (
    select count(*)
    from public.generation_jobs job
    where job.user_id = p_user_id
      and job.status in ('queued', 'processing', 'cancel_requested')
  ) >= p_active_limit then
    raise exception using message = 'AI_ACTIVE_LIMIT_EXCEEDED';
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
    v_retry_after_seconds := pg_catalog.greatest(
      1,
      pg_catalog.ceil(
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

  update public.generation_jobs job
  set
    status = 'queued',
    error_message = null,
    started_at = null,
    cancel_requested_at = null,
    input = job.input
      || pg_catalog.jsonb_build_object(
        'retryable', false,
        'billingProvider', v_provider,
        'billingPriceVersion', v_price.version_key,
        'billingCredits', v_price.credits_per_attempt,
        'billingFailurePolicy', v_price.failure_policy
      ),
    updated_at = pg_catalog.now(),
    completed_at = null
  where job.id = v_job.id
  returning * into v_job;

  insert into public.ai_generation_admissions(
    generation_id,
    user_id,
    request_kind
  )
  values (v_job.id, p_user_id, 'retry');

  insert into public.ai_generation_credit_reservations(
    generation_id,
    attempt_count,
    user_id,
    price_version_id,
    price_version_key,
    reserved_credits,
    failure_policy
  )
  values (
    v_job.id,
    v_next_attempt,
    p_user_id,
    v_price.id,
    v_price.version_key,
    v_price.credits_per_attempt,
    v_price.failure_policy
  );

  update public.ai_credit_accounts account
  set
    available_credits = account.available_credits - v_price.credits_per_attempt,
    reserved_credits = account.reserved_credits + v_price.credits_per_attempt,
    version = account.version + 1,
    updated_at = pg_catalog.now()
  where account.user_id = p_user_id;

  insert into public.ai_credit_ledger(
    user_id,
    generation_id,
    attempt_count,
    event_kind,
    available_delta,
    reserved_delta,
    idempotency_key,
    price_version_key,
    reason_code
  )
  values (
    p_user_id,
    v_job.id,
    v_next_attempt,
    'reserve',
    -v_price.credits_per_attempt,
    v_price.credits_per_attempt,
    'generation:' || v_job.id::text || ':' || v_next_attempt::text || ':reserve',
    v_price.version_key,
    'GENERATION_RETRY_RESERVED'
  );

  return next v_job;
end
$$;

create or replace function public.settle_ai_generation_credits(
  p_generation_id uuid,
  p_attempt_count integer,
  p_provider_invoked boolean,
  p_final_status text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_reservation public.ai_generation_credit_reservations%rowtype;
  v_charge boolean;
  v_reason text;
begin
  if p_generation_id is null
    or p_final_status not in ('completed', 'failed', 'cancelled', 'timeout')
  then
    raise exception using
      errcode = '22023',
      message = 'AI_SETTLEMENT_INVALID_ARGUMENT';
  end if;

  select *
  into v_reservation
  from public.ai_generation_credit_reservations reservation
  where reservation.generation_id = p_generation_id
    and (
      p_attempt_count is null
      or reservation.attempt_count = p_attempt_count
    )
  order by reservation.attempt_count desc
  limit 1
  for update;

  if v_reservation.id is null then
    return pg_catalog.jsonb_build_object(
      'status', 'untracked',
      'generationId', p_generation_id
    );
  end if;
  if v_reservation.status <> 'reserved' then
    return pg_catalog.jsonb_build_object(
      'status', v_reservation.status,
      'generationId', p_generation_id,
      'attemptCount', v_reservation.attempt_count,
      'credits', v_reservation.reserved_credits
    );
  end if;

  if v_reservation.user_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_reservation.user_id::text, 0)
    );
  end if;

  v_charge := p_final_status = 'completed'
    or (
      coalesce(p_provider_invoked, false)
      and v_reservation.failure_policy = 'provider_invoked'
    );
  v_reason := case
    when p_final_status = 'completed' then 'GENERATION_COMPLETED'
    when v_charge and p_final_status = 'cancelled' then 'CANCELLED_AFTER_PROVIDER_CALL'
    when v_charge then 'FAILED_AFTER_PROVIDER_CALL'
    when p_final_status = 'cancelled' then 'CANCELLED_BEFORE_PROVIDER_CALL'
    else 'FAILED_BEFORE_PROVIDER_CALL'
  end;

  if v_reservation.user_id is not null then
    update public.ai_credit_accounts account
    set
      available_credits = account.available_credits
        + case when v_charge then 0 else v_reservation.reserved_credits end,
      reserved_credits = pg_catalog.greatest(
        0,
        account.reserved_credits - v_reservation.reserved_credits
      ),
      lifetime_charged_credits = account.lifetime_charged_credits
        + case when v_charge then v_reservation.reserved_credits else 0 end,
      version = account.version + 1,
      updated_at = pg_catalog.now()
    where account.user_id = v_reservation.user_id;

    insert into public.ai_credit_ledger(
      user_id,
      generation_id,
      attempt_count,
      event_kind,
      available_delta,
      reserved_delta,
      charged_credits,
      idempotency_key,
      price_version_key,
      reason_code
    )
    values (
      v_reservation.user_id,
      p_generation_id,
      v_reservation.attempt_count,
      case when v_charge then 'charge' else 'release' end,
      case when v_charge then 0 else v_reservation.reserved_credits end,
      -v_reservation.reserved_credits,
      case when v_charge then v_reservation.reserved_credits else 0 end,
      'generation:' || p_generation_id::text || ':'
        || v_reservation.attempt_count::text || ':'
        || case when v_charge then 'charge' else 'release' end,
      v_reservation.price_version_key,
      v_reason
    )
    on conflict (idempotency_key) do nothing;
  end if;

  update public.ai_generation_credit_reservations
  set
    status = case when v_charge then 'charged' else 'released' end,
    provider_invoked = coalesce(p_provider_invoked, false),
    final_status = p_final_status,
    settled_reason = v_reason,
    settled_at = pg_catalog.now(),
    updated_at = pg_catalog.now()
  where id = v_reservation.id
  returning * into v_reservation;

  return pg_catalog.jsonb_build_object(
    'status', v_reservation.status,
    'generationId', p_generation_id,
    'attemptCount', v_reservation.attempt_count,
    'credits', v_reservation.reserved_credits,
    'reason', v_reservation.settled_reason
  );
end
$$;

revoke all on function public.initialize_ai_credit_account()
from public, anon, authenticated, service_role;
revoke all on function public.cleanup_ai_data_after_profile_deletion()
from public, anon, authenticated, service_role;
revoke all on function public.record_creative_template_usage(uuid, text, text, text, text, text)
from public, anon, authenticated, service_role;
revoke all on function public.get_recent_creative_templates(uuid, integer)
from public, anon, authenticated, service_role;
revoke all on function public.get_ai_generation_budget(uuid, text, text, text, text, integer, integer)
from public, anon, authenticated, service_role;
revoke all on function public.admit_new_ai_generation_job_v2(jsonb, integer, integer, integer, text)
from public, anon, authenticated, service_role;
revoke all on function public.admit_retry_ai_generation_job_v2(uuid, uuid, integer, integer, integer, text)
from public, anon, authenticated, service_role;
revoke all on function public.settle_ai_generation_credits(uuid, integer, boolean, text)
from public, anon, authenticated, service_role;

-- Prevent older runtimes from admitting work without a credit reservation once
-- this migration is live. The coordinated API release calls the v2 functions.
revoke execute on function public.admit_new_ai_generation_job(jsonb, integer, integer, integer)
from service_role;
revoke execute on function public.admit_retry_ai_generation_job(uuid, uuid, integer, integer, integer)
from service_role;

grant execute on function public.record_creative_template_usage(uuid, text, text, text, text, text)
to service_role;
grant execute on function public.get_recent_creative_templates(uuid, integer)
to service_role;
grant execute on function public.get_ai_generation_budget(uuid, text, text, text, text, integer, integer)
to service_role;
grant execute on function public.admit_new_ai_generation_job_v2(jsonb, integer, integer, integer, text)
to service_role;
grant execute on function public.admit_retry_ai_generation_job_v2(uuid, uuid, integer, integer, integer, text)
to service_role;
grant execute on function public.settle_ai_generation_credits(uuid, integer, boolean, text)
to service_role;

comment on table public.creative_template_usage is
  'Server-managed account-scoped recent creative template history.';
comment on table public.ai_generation_price_versions is
  'Versioned server-side credit price catalog; client-provided prices are never trusted.';
comment on table public.ai_credit_accounts is
  'Current spendable and reserved AI credit balance for one account.';
comment on table public.ai_credit_ledger is
  'Append-only credit movement evidence with idempotent event keys.';
comment on table public.ai_generation_credit_reservations is
  'One reservation per generation provider attempt, settled by provider invocation outcome.';
