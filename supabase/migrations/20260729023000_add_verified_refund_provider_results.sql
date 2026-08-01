-- Verified/live refund result ingestion. Provider calls happen server-side; only
-- this transaction is allowed to turn an authenticated provider result into
-- refunded inventory, fulfillment and settlement state.

alter table public.payment_refund_events
  drop constraint if exists payment_refund_events_event_type_check;
alter table public.payment_refund_events
  add constraint payment_refund_events_event_type_check check (event_type in (
    'prepared','retry_requested','failed','succeeded',
    'provider_result','provider_webhook'
  ));

alter table public.payment_refunds
  add column if not exists deployment_scope text not null default 'preview',
  add column if not exists max_attempts integer not null default 5,
  add column if not exists next_retry_at timestamptz,
  add column if not exists last_attempt_at timestamptz,
  add column if not exists lease_owner uuid,
  add column if not exists lease_expires_at timestamptz;
alter table public.payment_refunds
  drop constraint if exists payment_refunds_max_attempts_check;
alter table public.payment_refunds
  add constraint payment_refunds_max_attempts_check check (max_attempts between 1 and 20);
create index if not exists payment_refunds_retry_queue_idx
  on public.payment_refunds(deployment_scope, provider, next_retry_at)
  where status = 'failed' and next_retry_at is not null;

create unique index if not exists payment_refunds_provider_refund_unique_idx
  on public.payment_refunds(provider, provider_refund_id)
  where provider_refund_id is not null;

create or replace function public.apply_payment_refund_provider_result(
  p_provider text,
  p_provider_event_id text,
  p_provider_refund_id text,
  p_refund_id uuid,
  p_status text,
  p_failure_code text,
  p_failure_message text,
  p_signature_verified boolean,
  p_payload_hash text,
  p_occurred_at timestamptz,
  p_metadata jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_refund public.payment_refunds%rowtype;
  v_request public.after_sale_requests%rowtype;
  v_event_id uuid;
  v_item record;
  v_all_refunded boolean;
begin
  if coalesce(trim(p_provider), '') = ''
     or coalesce(trim(p_provider_event_id), '') = ''
     or (p_refund_id is null and coalesce(trim(p_provider_refund_id), '') = '') then
    raise exception 'REFUND_PROVIDER_RESULT_INVALID';
  end if;
  if p_status not in ('processing','succeeded','failed') then
    raise exception 'REFUND_PROVIDER_STATUS_INVALID';
  end if;

  select refund.* into v_refund
  from public.payment_refunds refund
  where refund.provider = p_provider
    and (
      (p_refund_id is not null and refund.id = p_refund_id)
      or (
        coalesce(trim(p_provider_refund_id), '') <> ''
        and refund.provider_refund_id = p_provider_refund_id
      )
    )
  order by case when refund.id = p_refund_id then 0 else 1 end
  limit 1
  for update;
  if v_refund.id is null then
    raise exception 'REFUND_PROVIDER_RESULT_NOT_FOUND';
  end if;

  insert into public.payment_refund_events (
    refund_id, after_sale_id, source_event_key, event_type, provider,
    provider_event_id, signature_verified, payload_hash, metadata,
    occurred_at, received_at
  ) values (
    v_refund.id,
    v_refund.after_sale_id,
    p_provider || ':' || p_provider_event_id,
    case when p_signature_verified then 'provider_webhook' else 'provider_result' end,
    p_provider,
    p_provider_event_id,
    p_signature_verified,
    nullif(trim(coalesce(p_payload_hash, '')), ''),
    coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object('provider_status', p_status),
    coalesce(p_occurred_at, v_now),
    v_now
  )
  on conflict (source_event_key) do nothing
  returning id into v_event_id;
  if v_event_id is null then
    return v_refund.id;
  end if;

  update public.payment_refunds
  set provider_refund_id = coalesce(provider_refund_id, nullif(trim(coalesce(p_provider_refund_id, '')), '')),
      failure_code = case when p_status = 'failed' then nullif(trim(coalesce(p_failure_code, '')), '') else null end,
      failure_message = case when p_status = 'failed' then nullif(trim(coalesce(p_failure_message, '')), '') else null end,
      status = case when status = 'succeeded' then status else p_status end,
      completed_at = case when p_status = 'succeeded' then coalesce(completed_at, v_now) else completed_at end,
      next_retry_at = case
        when p_status = 'failed'
          and coalesce(p_metadata->>'retryable', 'false') = 'true'
          and attempt_count < max_attempts
        then v_now + pg_catalog.make_interval(
          secs => least(21600, (300 * power(2::numeric, greatest(0, attempt_count - 1)))::integer)
        )
        else null
      end,
      lease_owner = null,
      lease_expires_at = null,
      updated_at = v_now
  where id = v_refund.id;

  if p_status = 'processing' or v_refund.status = 'succeeded' then
    return v_refund.id;
  end if;

  select request.* into v_request
  from public.after_sale_requests request
  where request.id = v_refund.after_sale_id
  for update;
  if v_request.id is null then
    raise exception 'REFUND_PROVIDER_RESULT_NOT_FOUND';
  end if;

  if p_status = 'failed' then
    if v_request.status in ('refund_processing','refund_failed') then
      if v_request.status <> 'refund_failed' then
        insert into public.after_sale_events (
          request_id, actor_id, actor_role, action, from_status, to_status,
          note, evidence, created_at
        ) values (
          v_request.id, null, 'platform', 'provider_refund_failed',
          v_request.status, 'refund_failed',
          coalesce(nullif(trim(coalesce(p_failure_message, '')), ''), '支付渠道退款失败'),
          jsonb_build_object('provider', p_provider, 'provider_event_id', p_provider_event_id),
          v_now
        );
      end if;
      update public.after_sale_requests
      set status = 'refund_failed',
          platform_decision = coalesce(nullif(trim(coalesce(p_failure_message, '')), ''), platform_decision),
          refund_due_at = v_now + interval '24 hours',
          version = version + 1,
          updated_at = v_now
      where id = v_request.id and status <> 'refund_failed';
      insert into public.notifications (user_id, type, title, body, data, created_at)
      values (
        v_request.user_id, 'after_sale', '退款处理遇到问题',
        '售后单 ' || v_request.request_no || ' 的渠道退款失败，平台将继续处理。',
        jsonb_build_object('after_sale_id', v_request.id, 'status', 'refund_failed'), v_now
      );
    end if;
    return v_refund.id;
  end if;

  if v_request.status not in ('refund_processing','refund_failed','refund_confirmed') then
    raise exception 'REFUND_PROVIDER_STATE_CONFLICT';
  end if;
  if v_request.status = 'refund_confirmed' then
    return v_refund.id;
  end if;

  insert into public.after_sale_events (
    request_id, actor_id, actor_role, action, from_status, to_status,
    note, evidence, created_at
  ) values (
    v_request.id, null, 'platform', 'provider_refund_succeeded',
    v_request.status, 'refund_confirmed', '支付渠道已确认退款成功',
    jsonb_build_object(
      'provider', p_provider,
      'provider_event_id', p_provider_event_id,
      'provider_refund_id', p_provider_refund_id,
      'signature_verified', p_signature_verified
    ),
    v_now
  );

  update public.after_sale_requests
  set status = 'refund_confirmed',
      refund_reference = p_provider_refund_id,
      refund_confirmed_at = coalesce(refund_confirmed_at, v_now),
      resolved_at = coalesce(resolved_at, v_now),
      response_due_at = null,
      refund_due_at = null,
      version = version + 1,
      updated_at = v_now
  where id = v_request.id;

  update public.orders
  set metadata = jsonb_set(
    coalesce(metadata, '{}'::jsonb),
    '{confirmed_refund_total}',
    to_jsonb(coalesce((metadata->>'confirmed_refund_total')::numeric, 0) + v_refund.amount),
    true
  ), updated_at = v_now
  where id = v_refund.order_id;

  if v_refund.amount >= v_request.requested_amount then
    perform pg_catalog.set_config('app.inventory_source', 'after_sale_refund', true);
    perform pg_catalog.set_config('app.inventory_reason', '售后单 ' || v_request.request_no || ' 全额退款恢复库存', true);
    for v_item in
      select item.id, item.variant_id, item.quantity
      from public.order_items item
      where item.fulfillment_id = v_request.fulfillment_id
        and item.variant_id is not null
        and item.inventory_restored_at is null
      for update
    loop
      update public.product_variants
      set stock = stock + v_item.quantity, updated_at = v_now
      where id = v_item.variant_id;
      update public.order_items
      set inventory_restored_at = v_now,
          inventory_restore_reason = '售后单 ' || v_request.request_no || ' 全额退款'
      where id = v_item.id;
    end loop;

    update public.order_fulfillments
    set status = 'refunded', refunded_at = coalesce(refunded_at, v_now),
        updated_at = v_now
    where id = v_request.fulfillment_id;

    select not exists (
      select 1 from public.order_fulfillments fulfillment
      where fulfillment.order_id = v_refund.order_id
        and fulfillment.status <> 'refunded'
    ) into v_all_refunded;
    if v_all_refunded then
      update public.orders
      set status = 'refunded', payment_status = 'refunded',
          refunded_at = coalesce(refunded_at, v_now), updated_at = v_now
      where id = v_refund.order_id;
      update public.payments
      set status = 'refunded', updated_at = v_now
      where order_id = v_refund.order_id and status = 'succeeded';
    end if;
  end if;

  insert into public.notifications (user_id, type, title, body, data, created_at)
  values (
    v_request.user_id, 'after_sale', '退款已完成',
    '售后单 ' || v_request.request_no || ' 的退款已由支付渠道确认。',
    jsonb_build_object('after_sale_id', v_request.id, 'status', 'refund_confirmed'), v_now
  );

  return v_refund.id;
end;
$$;

create or replace function public.claim_payment_refund_retry(
  p_worker_id uuid,
  p_deployment_scope text,
  p_provider text,
  p_lease_seconds integer default 180
)
returns setof public.payment_refunds
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refund_id uuid;
begin
  if p_worker_id is null
     or coalesce(trim(p_deployment_scope), '') = ''
     or coalesce(trim(p_provider), '') = '' then
    raise exception 'REFUND_RETRY_CLAIM_INVALID';
  end if;
  select refund.id into v_refund_id
  from public.payment_refunds refund
  where refund.deployment_scope = p_deployment_scope
    and refund.provider = p_provider
    and refund.status = 'failed'
    and refund.next_retry_at is not null
    and refund.next_retry_at <= now()
    and refund.attempt_count < refund.max_attempts
    and (refund.lease_expires_at is null or refund.lease_expires_at <= now())
  order by refund.next_retry_at asc, refund.created_at asc
  limit 1
  for update skip locked;
  if v_refund_id is null then return; end if;

  return query
  update public.payment_refunds refund
  set lease_owner = p_worker_id,
      lease_expires_at = now() + pg_catalog.make_interval(secs => greatest(30, least(900, p_lease_seconds))),
      attempt_count = attempt_count + 1,
      last_attempt_at = now(),
      updated_at = now()
  where refund.id = v_refund_id
  returning refund.*;
end;
$$;

revoke all on function public.apply_payment_refund_provider_result(
  text, text, text, uuid, text, text, text, boolean, text, timestamptz, jsonb
) from public, anon, authenticated;
grant execute on function public.apply_payment_refund_provider_result(
  text, text, text, uuid, text, text, text, boolean, text, timestamptz, jsonb
) to service_role;

revoke all on function public.claim_payment_refund_retry(uuid, text, text, integer)
from public, anon, authenticated;
grant execute on function public.claim_payment_refund_retry(uuid, text, text, integer)
to service_role;

comment on function public.apply_payment_refund_provider_result(
  text, text, text, uuid, text, text, text, boolean, text, timestamptz, jsonb
) is 'Idempotently applies authenticated provider API/Webhook refund evidence and its inventory/order side effects.';
