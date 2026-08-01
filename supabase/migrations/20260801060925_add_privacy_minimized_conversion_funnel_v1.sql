-- Privacy-minimized conversion analytics. The application API verifies the
-- authenticated account's analytics consent before accepting browser events.
-- User, product, order, prompt, asset, raw URL and journey identifiers are not
-- stored. Server-confirmed events keep only a one-way hash for idempotency.

create table if not exists public.conversion_funnel_events (
  id bigint generated always as identity primary key,
  deployment_scope text not null
    check (deployment_scope ~ '^[a-z0-9][a-z0-9_-]{0,62}$'),
  release_sha text check (
    release_sha is null or char_length(release_sha) between 1 and 64
  ),
  schema_version smallint not null default 1 check (schema_version = 1),
  event_name text not null check (event_name in (
    'template_impression','creation_started','generation_succeeded',
    'cart_item_added','checkout_started','order_created',
    'payment_confirmed','repeat_purchase_confirmed'
  )),
  route_group text not null check (route_group in (
    'checkout','create','display','home','market','order_detail',
    'product_detail','profile','unknown'
  )),
  source_group text not null check (source_group in (
    'cart','catalog','checkout','creation','discovery','order','payment',
    'product_detail','server','unknown'
  )),
  trust_level text not null check (
    trust_level in ('client_consented','server_verified')
  ),
  quantity smallint not null default 1 check (quantity between 1 and 50),
  source_event_hash text check (
    source_event_hash is null or source_event_hash ~ '^[a-f0-9]{64}$'
  ),
  received_at timestamptz not null default now(),
  constraint conversion_funnel_trust_shape_check check (
    (
      trust_level = 'client_consented'
      and source_event_hash is null
      and event_name in (
        'template_impression','creation_started','cart_item_added',
        'checkout_started'
      )
    )
    or (
      trust_level = 'server_verified'
      and source_event_hash is not null
      and quantity = 1
      and event_name in (
        'generation_succeeded','order_created','payment_confirmed',
        'repeat_purchase_confirmed'
      )
    )
  )
);

create unique index if not exists conversion_funnel_server_event_key_idx
  on public.conversion_funnel_events(
    deployment_scope,
    event_name,
    source_event_hash
  );
create index if not exists conversion_funnel_scope_received_idx
  on public.conversion_funnel_events(deployment_scope, received_at desc);
create index if not exists conversion_funnel_scope_event_received_idx
  on public.conversion_funnel_events(
    deployment_scope,
    event_name,
    received_at desc
  );

alter table public.conversion_funnel_events enable row level security;

revoke all on public.conversion_funnel_events
  from public, anon, authenticated, service_role;
revoke all on sequence public.conversion_funnel_events_id_seq
  from public, anon, authenticated, service_role;

grant select, insert, delete on public.conversion_funnel_events
  to service_role;
grant usage, select on sequence public.conversion_funnel_events_id_seq
  to service_role;

create or replace function public.record_client_conversion_funnel_batch_v1(
  p_user_id uuid,
  p_deployment_scope text,
  p_release_sha text,
  p_events jsonb,
  p_received_at timestamptz default now()
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_consent boolean := false;
  v_event_count integer := 0;
  v_inserted integer := 0;
begin
  if p_user_id is null
    or pg_catalog.jsonb_typeof(p_events) <> 'array'
  then
    raise exception using
      errcode = '22023',
      message = 'CONVERSION_FUNNEL_BATCH_INVALID';
  end if;

  v_event_count := pg_catalog.jsonb_array_length(p_events);
  if v_event_count < 1 or v_event_count > 20 then
    raise exception using
      errcode = '22023',
      message = 'CONVERSION_FUNNEL_BATCH_INVALID';
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_events) item(event)
    where pg_catalog.coalesce(event->>'name','') not in (
        'template_impression','creation_started','cart_item_added',
        'checkout_started'
      )
      or pg_catalog.coalesce(event->>'route_group','') not in (
        'checkout','create','display','home','market','order_detail',
        'product_detail','profile','unknown'
      )
      or pg_catalog.coalesce(event->>'source_group','') not in (
        'cart','catalog','checkout','creation','discovery',
        'product_detail','unknown'
      )
      or pg_catalog.coalesce(event->>'quantity','') !~ '^[0-9]{1,2}$'
      or (event->>'quantity')::integer not between 1 and 50
      or (
        event->>'name' <> 'template_impression'
        and (event->>'quantity')::integer <> 1
      )
  ) then
    raise exception using
      errcode = '22023',
      message = 'CONVERSION_FUNNEL_BATCH_INVALID';
  end if;

  select preference.analytics_consent
  into v_consent
  from public.account_preferences preference
  where preference.user_id = p_user_id
  for share;

  if pg_catalog.coalesce(v_consent, false) is not true then
    return 0;
  end if;

  insert into public.conversion_funnel_events(
    deployment_scope,
    release_sha,
    schema_version,
    event_name,
    route_group,
    source_group,
    trust_level,
    quantity,
    source_event_hash,
    received_at
  )
  select
    p_deployment_scope,
    p_release_sha,
    1,
    event->>'name',
    event->>'route_group',
    event->>'source_group',
    'client_consented',
    (event->>'quantity')::integer,
    null,
    pg_catalog.coalesce(p_received_at, pg_catalog.now())
  from pg_catalog.jsonb_array_elements(p_events) item(event);

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$$;

create or replace function public.record_trusted_conversion_funnel_event_v1(
  p_user_id uuid,
  p_deployment_scope text,
  p_release_sha text,
  p_event_name text,
  p_source_event_hash text,
  p_received_at timestamptz default now()
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_consent boolean := false;
begin
  if p_user_id is null
    or pg_catalog.coalesce(p_event_name, '') not in (
      'generation_succeeded','order_created','payment_confirmed',
      'repeat_purchase_confirmed'
    )
    or pg_catalog.coalesce(p_source_event_hash, '') !~ '^[a-f0-9]{64}$'
  then
    raise exception using
      errcode = '22023',
      message = 'CONVERSION_FUNNEL_EVENT_INVALID';
  end if;

  select preference.analytics_consent
  into v_consent
  from public.account_preferences preference
  where preference.user_id = p_user_id
  for share;

  if pg_catalog.coalesce(v_consent, false) is not true then
    return false;
  end if;

  insert into public.conversion_funnel_events(
    deployment_scope,
    release_sha,
    schema_version,
    event_name,
    route_group,
    source_group,
    trust_level,
    quantity,
    source_event_hash,
    received_at
  ) values (
    p_deployment_scope,
    p_release_sha,
    1,
    p_event_name,
    case
      when p_event_name = 'generation_succeeded' then 'create'
      when p_event_name = 'order_created' then 'checkout'
      else 'order_detail'
    end,
    case
      when p_event_name = 'generation_succeeded' then 'creation'
      when p_event_name = 'order_created' then 'order'
      else 'payment'
    end,
    'server_verified',
    1,
    p_source_event_hash,
    pg_catalog.coalesce(p_received_at, pg_catalog.now())
  )
  on conflict (deployment_scope, event_name, source_event_hash) do nothing;

  return true;
end;
$$;

create or replace function public.get_conversion_funnel_rollup_for_scope(
  p_deployment_scope text,
  p_window_days integer default 30
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with parameters as (
    select pg_catalog.greatest(
      1,
      pg_catalog.least(pg_catalog.coalesce(p_window_days, 30), 90)
    ) as window_days
  ),
  events as (
    select event.event_name, event.quantity
    from public.conversion_funnel_events event
    cross join parameters
    where event.deployment_scope = p_deployment_scope
      and event.received_at >= pg_catalog.now()
        - pg_catalog.make_interval(days => parameters.window_days)
  ),
  counts as (
    select
      pg_catalog.coalesce(pg_catalog.sum(quantity) filter (
        where event_name = 'template_impression'
      ), 0)::bigint as template_impression,
      pg_catalog.coalesce(pg_catalog.sum(quantity) filter (
        where event_name = 'creation_started'
      ), 0)::bigint as creation_started,
      pg_catalog.coalesce(pg_catalog.sum(quantity) filter (
        where event_name = 'generation_succeeded'
      ), 0)::bigint as generation_succeeded,
      pg_catalog.coalesce(pg_catalog.sum(quantity) filter (
        where event_name = 'cart_item_added'
      ), 0)::bigint as cart_item_added,
      pg_catalog.coalesce(pg_catalog.sum(quantity) filter (
        where event_name = 'checkout_started'
      ), 0)::bigint as checkout_started,
      pg_catalog.coalesce(pg_catalog.sum(quantity) filter (
        where event_name = 'order_created'
      ), 0)::bigint as order_created,
      pg_catalog.coalesce(pg_catalog.sum(quantity) filter (
        where event_name = 'payment_confirmed'
      ), 0)::bigint as payment_confirmed,
      pg_catalog.coalesce(pg_catalog.sum(quantity) filter (
        where event_name = 'repeat_purchase_confirmed'
      ), 0)::bigint as repeat_purchase_confirmed
    from events
  )
  select pg_catalog.jsonb_build_object(
    'schemaVersion', 1,
    'checkedAt', pg_catalog.now(),
    'deploymentScope', p_deployment_scope,
    'windowDays', parameters.window_days,
    'privacy', pg_catalog.jsonb_build_object(
      'consentRequired', true,
      'identifiersStored', false,
      'serverEventsVerified', true
    ),
    'creation', pg_catalog.jsonb_build_object(
      'templateImpressions', counts.template_impression,
      'creationStarted', counts.creation_started,
      'generationSucceeded', counts.generation_succeeded,
      'startRatePercent', case
        when counts.template_impression = 0 then 0
        else pg_catalog.round(
          counts.creation_started::numeric
          / counts.template_impression::numeric * 100,
          1
        )
      end,
      'generationSuccessRatePercent', case
        when counts.creation_started = 0 then 0
        else pg_catalog.round(
          counts.generation_succeeded::numeric
          / counts.creation_started::numeric * 100,
          1
        )
      end
    ),
    'commerce', pg_catalog.jsonb_build_object(
      'cartItemsAdded', counts.cart_item_added,
      'checkoutStarted', counts.checkout_started,
      'ordersCreated', counts.order_created,
      'paymentsConfirmed', counts.payment_confirmed,
      'repeatPurchasesConfirmed', counts.repeat_purchase_confirmed,
      'orderRatePercent', case
        when counts.checkout_started = 0 then 0
        else pg_catalog.round(
          counts.order_created::numeric
          / counts.checkout_started::numeric * 100,
          1
        )
      end,
      'paymentRatePercent', case
        when counts.order_created = 0 then 0
        else pg_catalog.round(
          counts.payment_confirmed::numeric
          / counts.order_created::numeric * 100,
          1
        )
      end
    )
  )
  from parameters
  cross join counts;
$$;

create or replace function public.cleanup_conversion_funnel_events_v1(
  p_retention_days integer default 30,
  p_batch_size integer default 5000
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_retention_days integer := pg_catalog.greatest(
    7,
    pg_catalog.least(pg_catalog.coalesce(p_retention_days, 30), 90)
  );
  v_batch_size integer := pg_catalog.greatest(
    1,
    pg_catalog.least(pg_catalog.coalesce(p_batch_size, 5000), 10000)
  );
  v_deleted integer := 0;
begin
  with expired as (
    select event.id
    from public.conversion_funnel_events event
    where event.received_at < pg_catalog.now()
      - pg_catalog.make_interval(days => v_retention_days)
    order by event.received_at asc
    limit v_batch_size
    for update skip locked
  )
  delete from public.conversion_funnel_events event
  using expired
  where event.id = expired.id;

  get diagnostics v_deleted = row_count;

  return pg_catalog.jsonb_build_object(
    'deletedEvents', v_deleted,
    'completedAt', pg_catalog.now()
  );
end;
$$;

revoke all on function public.get_conversion_funnel_rollup_for_scope(
  text, integer
) from public, anon, authenticated, service_role;
revoke all on function public.record_client_conversion_funnel_batch_v1(
  uuid, text, text, jsonb, timestamptz
) from public, anon, authenticated, service_role;
revoke all on function public.record_trusted_conversion_funnel_event_v1(
  uuid, text, text, text, text, timestamptz
) from public, anon, authenticated, service_role;
revoke all on function public.cleanup_conversion_funnel_events_v1(
  integer, integer
) from public, anon, authenticated, service_role;

grant execute on function public.get_conversion_funnel_rollup_for_scope(
  text, integer
) to service_role;
grant execute on function public.record_client_conversion_funnel_batch_v1(
  uuid, text, text, jsonb, timestamptz
) to service_role;
grant execute on function public.record_trusted_conversion_funnel_event_v1(
  uuid, text, text, text, text, timestamptz
) to service_role;
grant execute on function public.cleanup_conversion_funnel_events_v1(
  integer, integer
) to service_role;

select cron.schedule(
  'ido-cleanup-conversion-funnel-events-v1',
  '41 * * * *',
  $cron$
    select public.cleanup_conversion_funnel_events_v1(30, 5000);
  $cron$
);

comment on table public.conversion_funnel_events is
  'Consent-gated, identifier-free aggregate conversion events. Server events use one-way hashes only for idempotency.';
comment on function public.get_conversion_funnel_rollup_for_scope(text,integer) is
  'Returns privacy-minimized creation and commerce funnel totals for one deployment scope.';
