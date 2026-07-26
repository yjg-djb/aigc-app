-- Make platform order and store fulfillment actions replay-safe after an HTTP
-- response is lost. The existing transition/notification functions remain the
-- state-machine implementation; these wrappers only add a private result ledger.

create schema if not exists private;

create table if not exists private.order_action_idempotency (
  actor_id uuid not null references public.profiles(id) on delete cascade,
  idempotency_key uuid not null,
  request_fingerprint text not null
    check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  order_id uuid references public.orders(id) on delete cascade,
  fulfillment_id uuid references public.order_fulfillments(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (actor_id, idempotency_key),
  check (num_nonnulls(order_id, fulfillment_id) = 1)
);

create index if not exists order_action_idempotency_order_idx
on private.order_action_idempotency (order_id)
where order_id is not null;

create index if not exists order_action_idempotency_fulfillment_idx
on private.order_action_idempotency (fulfillment_id)
where fulfillment_id is not null;

alter table private.order_action_idempotency enable row level security;
revoke all on table private.order_action_idempotency
from public, anon, authenticated, service_role;
grant usage on schema private to service_role;
grant select, insert on table private.order_action_idempotency to service_role;

create or replace function public.transition_order_idempotent(
  p_order_id uuid,
  p_action text,
  p_actor_id uuid,
  p_idempotency_key uuid,
  p_request_fingerprint text,
  p_note text default '',
  p_tracking_carrier text default null,
  p_tracking_no text default null
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_result uuid;
  v_existing private.order_action_idempotency%rowtype;
begin
  if p_idempotency_key is null then
    raise exception '订单操作幂等键不能为空';
  end if;
  if p_request_fingerprint is null
    or p_request_fingerprint !~ '^[0-9a-f]{64}$'
  then
    raise exception '订单操作请求指纹不正确';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      p_actor_id::text || ':' || p_idempotency_key::text,
      0
    )
  );

  select record.* into v_existing
  from private.order_action_idempotency as record
  where record.actor_id = p_actor_id
    and record.idempotency_key = p_idempotency_key;

  if found then
    if v_existing.request_fingerprint is distinct from p_request_fingerprint
      or v_existing.order_id is distinct from p_order_id
      or v_existing.fulfillment_id is not null
    then
      raise exception using
        errcode = 'P0001',
        message = 'ORDER_ACTION_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.order_id;
  end if;

  v_result := public.transition_order_with_notification(
    p_order_id,
    p_action,
    p_actor_id,
    p_note,
    p_tracking_carrier,
    p_tracking_no
  );

  insert into private.order_action_idempotency (
    actor_id,
    idempotency_key,
    request_fingerprint,
    order_id
  ) values (
    p_actor_id,
    p_idempotency_key,
    p_request_fingerprint,
    v_result
  );

  return v_result;
end;
$$;

create or replace function public.transition_store_fulfillment_idempotent(
  p_fulfillment_id uuid,
  p_store_id uuid,
  p_actor_id uuid,
  p_action text,
  p_idempotency_key uuid,
  p_request_fingerprint text,
  p_note text default '',
  p_tracking_carrier text default null,
  p_tracking_no text default null
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_result uuid;
  v_existing private.order_action_idempotency%rowtype;
begin
  if p_idempotency_key is null then
    raise exception '店铺履约操作幂等键不能为空';
  end if;
  if p_request_fingerprint is null
    or p_request_fingerprint !~ '^[0-9a-f]{64}$'
  then
    raise exception '店铺履约操作请求指纹不正确';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      p_actor_id::text || ':' || p_idempotency_key::text,
      0
    )
  );

  select record.* into v_existing
  from private.order_action_idempotency as record
  where record.actor_id = p_actor_id
    and record.idempotency_key = p_idempotency_key;

  if found then
    if v_existing.request_fingerprint is distinct from p_request_fingerprint
      or v_existing.fulfillment_id is distinct from p_fulfillment_id
      or v_existing.order_id is not null
    then
      raise exception using
        errcode = 'P0001',
        message = 'ORDER_ACTION_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.fulfillment_id;
  end if;

  v_result := public.transition_store_fulfillment_with_notification(
    p_fulfillment_id,
    p_store_id,
    p_actor_id,
    p_action,
    p_note,
    p_tracking_carrier,
    p_tracking_no
  );

  insert into private.order_action_idempotency (
    actor_id,
    idempotency_key,
    request_fingerprint,
    fulfillment_id
  ) values (
    p_actor_id,
    p_idempotency_key,
    p_request_fingerprint,
    v_result
  );

  return v_result;
end;
$$;

revoke all on function public.transition_order_idempotent(
  uuid, text, uuid, uuid, text, text, text, text
) from public, anon, authenticated, service_role;
grant execute on function public.transition_order_idempotent(
  uuid, text, uuid, uuid, text, text, text, text
) to service_role;

revoke all on function public.transition_store_fulfillment_idempotent(
  uuid, uuid, uuid, text, uuid, text, text, text, text
) from public, anon, authenticated, service_role;
grant execute on function public.transition_store_fulfillment_idempotent(
  uuid, uuid, uuid, text, uuid, text, text, text, text
) to service_role;

comment on table private.order_action_idempotency is
  'Server-only replay ledger for platform order and store fulfillment actions.';
comment on function public.transition_order_idempotent(
  uuid, text, uuid, uuid, text, text, text, text
) is 'Atomically executes or replays one platform order action per actor key.';
comment on function public.transition_store_fulfillment_idempotent(
  uuid, uuid, uuid, text, uuid, text, text, text, text
) is 'Atomically executes or replays one store fulfillment action per actor key.';
