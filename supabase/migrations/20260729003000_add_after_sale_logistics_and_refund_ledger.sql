alter table public.after_sale_requests
  drop constraint if exists after_sale_requests_status_check;
alter table public.after_sale_requests
  add constraint after_sale_requests_status_check check (status in (
    'pending_merchant','awaiting_consumer','merchant_approved','merchant_rejected',
    'pending_platform','approved','approved_pending_refund','awaiting_consumer_return',
    'return_in_transit','inspecting_return','replacement_pending','replacement_shipped',
    'refund_processing','refund_failed','refund_confirmed','resolved','rejected','withdrawn'
  ));

alter table public.after_sale_requests
  add column if not exists return_address jsonb not null default '{}'::jsonb,
  add column if not exists return_tracking_carrier text,
  add column if not exists return_tracking_no text,
  add column if not exists return_shipped_at timestamptz,
  add column if not exists return_received_at timestamptz,
  add column if not exists inspection_note text not null default '',
  add column if not exists inspected_at timestamptz,
  add column if not exists replacement_tracking_carrier text,
  add column if not exists replacement_tracking_no text,
  add column if not exists replacement_shipped_at timestamptz,
  add column if not exists response_due_at timestamptz,
  add column if not exists return_due_at timestamptz,
  add column if not exists refund_due_at timestamptz,
  add column if not exists refund_requested_at timestamptz,
  add column if not exists refund_reference text,
  add column if not exists refund_confirmed_at timestamptz;

alter table public.after_sale_requests
  alter column response_due_at set default (now() + interval '48 hours');

update public.after_sale_requests
set response_due_at = created_at + interval '48 hours'
where response_due_at is null
  and status = 'pending_merchant';

create index if not exists after_sale_response_due_idx
  on public.after_sale_requests(response_due_at)
  where response_due_at is not null
    and status not in ('refund_confirmed','resolved','rejected','withdrawn');
create index if not exists after_sale_return_tracking_idx
  on public.after_sale_requests(return_tracking_no)
  where return_tracking_no is not null;
create index if not exists after_sale_replacement_tracking_idx
  on public.after_sale_requests(replacement_tracking_no)
  where replacement_tracking_no is not null;

create table if not exists public.payment_refunds (
  id uuid primary key default gen_random_uuid(),
  refund_no text not null unique,
  after_sale_id uuid not null unique references public.after_sale_requests(id) on delete restrict,
  order_id uuid not null references public.orders(id) on delete restrict,
  payment_id uuid references public.payments(id) on delete set null,
  provider text not null default 'manual',
  provider_refund_id text,
  amount numeric(12,2) not null check (amount >= 0),
  currency text not null default 'CNY',
  status text not null default 'processing' check (status in ('processing','succeeded','failed')),
  attempt_count integer not null default 1 check (attempt_count > 0),
  failure_code text,
  failure_message text,
  requested_by uuid references public.profiles(id) on delete set null,
  requested_at timestamptz not null default now(),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.payment_refund_events (
  id uuid primary key default gen_random_uuid(),
  refund_id uuid not null references public.payment_refunds(id) on delete cascade,
  after_sale_id uuid not null references public.after_sale_requests(id) on delete restrict,
  source_event_key text not null unique,
  event_type text not null check (event_type in ('prepared','retry_requested','failed','succeeded','provider_webhook')),
  provider text not null default 'manual',
  provider_event_id text,
  signature_verified boolean not null default false,
  payload_hash text,
  metadata jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  received_at timestamptz not null default now()
);

create unique index if not exists payment_refund_provider_event_unique_idx
  on public.payment_refund_events(provider, provider_event_id)
  where provider_event_id is not null;
create index if not exists payment_refunds_status_updated_idx
  on public.payment_refunds(status, updated_at desc);
create index if not exists payment_refund_events_refund_created_idx
  on public.payment_refund_events(refund_id, received_at asc);

alter table public.payment_refunds enable row level security;
alter table public.payment_refund_events enable row level security;
revoke all on public.payment_refunds, public.payment_refund_events from public, anon, authenticated;
grant select, insert, update on public.payment_refunds to service_role;
grant select, insert on public.payment_refund_events to service_role;

create or replace function public.prevent_payment_refund_event_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Payment refund event history is immutable';
end;
$$;

revoke all on function public.prevent_payment_refund_event_mutation()
from public, anon, authenticated;
grant execute on function public.prevent_payment_refund_event_mutation()
to service_role;

drop trigger if exists payment_refund_events_immutable_trigger on public.payment_refund_events;
create trigger payment_refund_events_immutable_trigger
before update or delete on public.payment_refund_events
for each row execute function public.prevent_payment_refund_event_mutation();

create or replace function public.transition_after_sale_operation_idempotent(
  p_request_id uuid,
  p_actor_id uuid,
  p_actor_role text,
  p_store_id uuid,
  p_action text,
  p_note text,
  p_payload jsonb,
  p_idempotency_key uuid,
  p_request_fingerprint text
) returns uuid
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_existing private.after_sale_idempotency%rowtype;
  v_request public.after_sale_requests%rowtype;
  v_next_status text;
  v_now timestamptz := clock_timestamp();
  v_note text := btrim(coalesce(p_note, ''));
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_tracking_carrier text := btrim(coalesce(p_payload->'logistics'->>'trackingCarrier', ''));
  v_tracking_no text := btrim(coalesce(p_payload->'logistics'->>'trackingNo', ''));
  v_return_address text := btrim(coalesce(p_payload->'logistics'->>'returnAddress', ''));
  v_refund_reference text := btrim(coalesce(p_payload->>'refundReference', ''));
  v_approved_amount numeric;
  v_due_at timestamptz;
  v_refund_id uuid;
  v_refund_status text;
  v_refund_event_type text;
  v_item record;
  v_all_refunded boolean;
begin
  if p_actor_id is null or p_actor_role not in ('consumer','merchant','platform') then
    raise exception 'AFTER_SALE_NOT_FOUND';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_actor_id::text || ':' || p_idempotency_key::text, 0)
  );

  select * into v_existing
  from private.after_sale_idempotency
  where actor_id = p_actor_id and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.request_fingerprint is distinct from p_request_fingerprint
      or v_existing.request_id is distinct from p_request_id then
      raise exception 'AFTER_SALE_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.request_id;
  end if;

  select * into v_request
  from public.after_sale_requests
  where id = p_request_id
  for update;
  if not found then raise exception 'AFTER_SALE_NOT_FOUND'; end if;
  if p_actor_role = 'consumer' and v_request.user_id is distinct from p_actor_id then
    raise exception 'AFTER_SALE_NOT_FOUND';
  end if;
  if p_actor_role = 'merchant' and (p_store_id is null or v_request.store_id is distinct from p_store_id) then
    raise exception 'AFTER_SALE_NOT_FOUND';
  end if;

  if nullif(v_payload->>'approvedAmount', '') is not null then
    v_approved_amount := (v_payload->>'approvedAmount')::numeric;
  else
    v_approved_amount := v_request.approved_amount;
  end if;

  if p_actor_role = 'consumer' then
    if p_action = 'withdraw' and v_request.status in ('pending_merchant','awaiting_consumer','merchant_rejected','pending_platform') then
      v_next_status := 'withdrawn';
    elsif p_action = 'supplement' and v_request.status = 'awaiting_consumer' then
      v_next_status := 'pending_merchant';
    elsif p_action = 'escalate' and v_request.status = 'merchant_rejected' then
      v_next_status := 'pending_platform';
    elsif p_action = 'submit_return' and v_request.status = 'awaiting_consumer_return' then
      v_next_status := 'return_in_transit';
    elsif p_action = 'confirm_resolution' and v_request.status = 'replacement_shipped' then
      v_next_status := 'resolved';
    end if;
  elsif p_actor_role = 'merchant' then
    if p_action = 'request_evidence' and v_request.status = 'pending_merchant' then
      v_next_status := 'awaiting_consumer';
    elsif p_action = 'reject' and v_request.status = 'pending_merchant' then
      v_next_status := 'merchant_rejected';
    elsif p_action = 'accept' and v_request.status = 'pending_merchant' then
      v_next_status := case when v_request.request_type in ('cancel_refund','refund_only','return_refund') then 'pending_platform' else 'replacement_pending' end;
    elsif p_action = 'complete' and v_request.status in ('merchant_approved','approved') then
      v_next_status := 'resolved';
    elsif p_action = 'receive_return' and v_request.status = 'return_in_transit' then
      v_next_status := 'inspecting_return';
    elsif p_action = 'approve_inspection' and v_request.status = 'inspecting_return' then
      v_next_status := 'approved_pending_refund';
    elsif p_action = 'reject_inspection' and v_request.status = 'inspecting_return' then
      v_next_status := 'pending_platform';
    elsif p_action = 'ship_replacement' and v_request.status = 'replacement_pending' then
      v_next_status := 'replacement_shipped';
    end if;
  elsif p_actor_role = 'platform' then
    if p_action = 'approve' and v_request.status = 'pending_platform' then
      if v_request.request_type = 'return_refund' then
        v_next_status := case when v_request.return_tracking_no is null then 'awaiting_consumer_return' else 'approved_pending_refund' end;
      elsif v_request.request_type in ('cancel_refund','refund_only') then
        v_next_status := 'approved_pending_refund';
      else
        v_next_status := 'replacement_pending';
      end if;
    elsif p_action = 'reject' and v_request.status = 'pending_platform' then
      v_next_status := 'rejected';
    elsif p_action = 'prepare_refund' and v_request.status = 'approved_pending_refund' then
      v_next_status := 'refund_processing';
    elsif p_action = 'fail_refund' and v_request.status = 'refund_processing' then
      v_next_status := 'refund_failed';
    elsif p_action = 'retry_refund' and v_request.status = 'refund_failed' then
      v_next_status := 'refund_processing';
    elsif p_action = 'confirm_refund' and v_request.status = 'refund_processing' then
      v_next_status := 'refund_confirmed';
    end if;
  end if;

  if v_next_status is null then raise exception 'AFTER_SALE_TRANSITION_CONFLICT'; end if;
  if p_action not in ('withdraw','accept','submit_return','receive_return','ship_replacement','prepare_refund','confirm_resolution')
    and char_length(v_note) < 4 then
    raise exception 'AFTER_SALE_NOTE_INVALID';
  end if;
  if char_length(v_note) > 1000 then raise exception 'AFTER_SALE_NOTE_INVALID'; end if;
  if p_actor_role = 'platform' and p_action = 'approve'
    and (v_approved_amount is null or v_approved_amount < 0 or v_approved_amount > v_request.requested_amount) then
    raise exception 'AFTER_SALE_AMOUNT_INVALID';
  end if;
  if p_actor_role = 'merchant' and p_action = 'accept' and v_request.request_type = 'return_refund'
    and char_length(v_return_address) < 8 then
    raise exception 'AFTER_SALE_LOGISTICS_INVALID';
  end if;
  if p_action in ('submit_return','ship_replacement')
    and (char_length(v_tracking_carrier) < 2 or char_length(v_tracking_no) < 5) then
    raise exception 'AFTER_SALE_LOGISTICS_INVALID';
  end if;
  if p_actor_role = 'platform' and p_action = 'confirm_refund' and char_length(v_refund_reference) < 6 then
    raise exception 'AFTER_SALE_REFUND_REFERENCE_REQUIRED';
  end if;

  v_due_at := case v_next_status
    when 'pending_merchant' then v_now + interval '48 hours'
    when 'awaiting_consumer' then v_now + interval '72 hours'
    when 'pending_platform' then v_now + interval '48 hours'
    when 'awaiting_consumer_return' then v_now + interval '7 days'
    when 'return_in_transit' then v_now + interval '7 days'
    when 'inspecting_return' then v_now + interval '48 hours'
    when 'replacement_pending' then v_now + interval '72 hours'
    when 'approved_pending_refund' then v_now + interval '72 hours'
    when 'refund_processing' then v_now + interval '72 hours'
    when 'refund_failed' then v_now + interval '24 hours'
    else null
  end;

  update public.after_sale_requests
  set status = v_next_status,
      version = version + 1,
      consumer_evidence = case when p_actor_role = 'consumer' and p_action = 'supplement'
        then consumer_evidence || coalesce(v_payload->'evidence', '{}'::jsonb) else consumer_evidence end,
      merchant_response = case when p_actor_role = 'merchant' then coalesce(nullif(v_note, ''), merchant_response) else merchant_response end,
      merchant_responded_at = case when p_actor_role = 'merchant' then v_now else merchant_responded_at end,
      platform_decision = case when p_actor_role = 'platform' then coalesce(nullif(v_note, ''), platform_decision) else platform_decision end,
      platform_decided_at = case when p_actor_role = 'platform' then v_now else platform_decided_at end,
      approved_amount = case when p_actor_role = 'platform' and p_action = 'approve' then v_approved_amount else approved_amount end,
      return_address = case when p_actor_role = 'merchant' and p_action = 'accept' and v_return_address <> ''
        then jsonb_build_object('detail', v_return_address) else return_address end,
      return_tracking_carrier = case when p_action = 'submit_return' then v_tracking_carrier else return_tracking_carrier end,
      return_tracking_no = case when p_action = 'submit_return' then v_tracking_no else return_tracking_no end,
      return_shipped_at = case when p_action = 'submit_return' then v_now else return_shipped_at end,
      return_received_at = case when p_action = 'receive_return' then v_now else return_received_at end,
      inspection_note = case when p_action in ('approve_inspection','reject_inspection') then v_note else inspection_note end,
      inspected_at = case when p_action in ('approve_inspection','reject_inspection') then v_now else inspected_at end,
      replacement_tracking_carrier = case when p_action = 'ship_replacement' then v_tracking_carrier else replacement_tracking_carrier end,
      replacement_tracking_no = case when p_action = 'ship_replacement' then v_tracking_no else replacement_tracking_no end,
      replacement_shipped_at = case when p_action = 'ship_replacement' then v_now else replacement_shipped_at end,
      response_due_at = v_due_at,
      return_due_at = case when v_next_status = 'awaiting_consumer_return' then v_due_at else return_due_at end,
      refund_due_at = case when v_next_status in ('approved_pending_refund','refund_processing','refund_failed') then v_due_at else refund_due_at end,
      refund_requested_at = case when p_action = 'prepare_refund' then v_now else refund_requested_at end,
      refund_reference = case when p_action = 'confirm_refund' then v_refund_reference else refund_reference end,
      refund_confirmed_at = case when p_action = 'confirm_refund' then v_now else refund_confirmed_at end,
      resolved_at = case when v_next_status in ('refund_confirmed','resolved','rejected','withdrawn') then v_now else resolved_at end,
      updated_at = v_now
  where id = p_request_id;

  insert into public.after_sale_events (
    request_id, actor_id, actor_role, action, from_status, to_status, note, evidence, created_at
  ) values (
    p_request_id, p_actor_id, p_actor_role, p_action, v_request.status, v_next_status,
    v_note, v_payload, v_now
  );

  if p_action in ('prepare_refund','retry_refund','fail_refund','confirm_refund') then
    v_refund_status := case when p_action = 'confirm_refund' then 'succeeded' when p_action = 'fail_refund' then 'failed' else 'processing' end;
    v_refund_event_type := case when p_action = 'prepare_refund' then 'prepared' when p_action = 'retry_refund' then 'retry_requested' when p_action = 'fail_refund' then 'failed' else 'succeeded' end;

    insert into public.payment_refunds (
      refund_no, after_sale_id, order_id, payment_id, provider, provider_refund_id,
      amount, currency, status, requested_by, requested_at, completed_at, updated_at
    ) values (
      'RF' || to_char(v_now, 'YYYYMMDDHH24MISSMS') || upper(substr(replace(p_request_id::text, '-', ''), 1, 4)),
      p_request_id,
      v_request.order_id,
      (select payment.id from public.payments payment where payment.order_id = v_request.order_id and payment.status = 'succeeded' order by payment.created_at desc limit 1),
      'manual',
      nullif(v_refund_reference, ''),
      coalesce(v_approved_amount, v_request.approved_amount, v_request.requested_amount),
      (select orders.currency from public.orders where orders.id = v_request.order_id),
      v_refund_status,
      p_actor_id,
      v_now,
      case when v_refund_status = 'succeeded' then v_now else null end,
      v_now
    )
    on conflict (after_sale_id) do update
    set status = excluded.status,
        provider_refund_id = coalesce(excluded.provider_refund_id, public.payment_refunds.provider_refund_id),
        amount = excluded.amount,
        attempt_count = case when p_action = 'retry_refund' then public.payment_refunds.attempt_count + 1 else public.payment_refunds.attempt_count end,
        failure_message = case when p_action = 'fail_refund' then v_note else null end,
        completed_at = excluded.completed_at,
        updated_at = v_now
    returning id into v_refund_id;

    insert into public.payment_refund_events (
      refund_id, after_sale_id, source_event_key, event_type, provider,
      provider_event_id, signature_verified, payload_hash, metadata, occurred_at, received_at
    ) values (
      v_refund_id,
      p_request_id,
      p_actor_id::text || ':' || p_idempotency_key::text,
      v_refund_event_type,
      'manual',
      nullif(v_refund_reference, ''),
      false,
      encode(extensions.digest(v_payload::text, 'sha256'), 'hex'),
      jsonb_build_object('note', v_note, 'actor_role', p_actor_role),
      v_now,
      v_now
    );
  end if;

  if p_action = 'confirm_refund' then
    update public.orders
    set metadata = jsonb_set(
      coalesce(metadata, '{}'::jsonb),
      '{confirmed_refund_total}',
      to_jsonb(coalesce((metadata->>'confirmed_refund_total')::numeric, 0) + coalesce(v_approved_amount, v_request.approved_amount, v_request.requested_amount)),
      true
    ), updated_at = v_now
    where id = v_request.order_id;

    if coalesce(v_approved_amount, v_request.approved_amount, 0) >= v_request.requested_amount then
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
          status_updated_by = p_actor_id, updated_at = v_now
      where id = v_request.fulfillment_id;

      select not exists (
        select 1 from public.order_fulfillments fulfillment
        where fulfillment.order_id = v_request.order_id and fulfillment.status <> 'refunded'
      ) into v_all_refunded;
      if v_all_refunded then
        update public.orders
        set status = 'refunded', payment_status = 'refunded', refunded_at = coalesce(refunded_at, v_now),
            status_updated_by = p_actor_id, updated_at = v_now
        where id = v_request.order_id;
        update public.payments
        set status = 'refunded', updated_at = v_now
        where order_id = v_request.order_id and status = 'succeeded';
      end if;
    end if;
  end if;

  insert into private.after_sale_idempotency (
    actor_id, idempotency_key, request_fingerprint, request_id, created_at
  ) values (
    p_actor_id, p_idempotency_key, p_request_fingerprint, p_request_id, v_now
  );

  if p_actor_role = 'consumer' then
    insert into public.notifications (user_id, type, title, body, data, created_at)
    select store.owner_id, 'after_sale', '售后申请已更新',
      '售后单 ' || v_request.request_no || ' 状态已变为 ' || v_next_status,
      jsonb_build_object('after_sale_id', p_request_id, 'status', v_next_status), v_now
    from public.stores store where store.id = v_request.store_id;
  else
    insert into public.notifications (user_id, type, title, body, data, created_at)
    values (
      v_request.user_id, 'after_sale', '售后进度已更新',
      '售后单 ' || v_request.request_no || ' 状态已变为 ' || v_next_status,
      jsonb_build_object('after_sale_id', p_request_id, 'status', v_next_status), v_now
    );
  end if;

  return p_request_id;
end;
$$;

revoke all on function public.transition_after_sale_operation_idempotent(
  uuid, uuid, text, uuid, text, text, jsonb, uuid, text
) from public, anon, authenticated, service_role;
grant execute on function public.transition_after_sale_operation_idempotent(
  uuid, uuid, text, uuid, text, text, jsonb, uuid, text
) to service_role;

-- The earlier RPC can complete a refund without a refund ledger entry. Retire its
-- service-role execute grant so every production transition uses this operation RPC.
revoke execute on function public.transition_after_sale_request_idempotent(
  uuid, uuid, text, uuid, text, text, jsonb, numeric, uuid, text
) from service_role;

comment on table public.payment_refunds is 'One durable logical refund per after-sale request; provider success is distinct from approval.';
comment on table public.payment_refund_events is 'Append-only, deduplicated refund provider/manual result evidence.';
