create table if not exists public.after_sale_requests (
  id uuid primary key default gen_random_uuid(),
  request_no text not null unique,
  order_id uuid not null references public.orders(id) on delete restrict,
  fulfillment_id uuid not null references public.order_fulfillments(id) on delete restrict,
  order_item_id uuid references public.order_items(id) on delete set null,
  user_id uuid not null references public.profiles(id) on delete restrict,
  store_id uuid not null references public.stores(id) on delete restrict,
  request_type text not null check (request_type in ('cancel_refund','refund_only','return_refund','exchange','reship')),
  status text not null default 'pending_merchant' check (status in (
    'pending_merchant','awaiting_consumer','merchant_approved','merchant_rejected',
    'pending_platform','approved','approved_pending_refund','refund_confirmed',
    'resolved','rejected','withdrawn'
  )),
  reason_code text not null default 'other',
  reason text not null,
  requested_amount numeric(12,2) not null check (requested_amount >= 0),
  approved_amount numeric(12,2) check (approved_amount >= 0 and approved_amount <= requested_amount),
  consumer_evidence jsonb not null default '{}'::jsonb,
  merchant_response text not null default '',
  platform_decision text not null default '',
  version integer not null default 1 check (version > 0),
  merchant_responded_at timestamptz,
  platform_decided_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.after_sale_events (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.after_sale_requests(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_role text not null check (actor_role in ('consumer','merchant','platform','system')),
  action text not null,
  from_status text,
  to_status text not null,
  note text not null default '',
  evidence jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists private.after_sale_idempotency (
  actor_id uuid not null,
  idempotency_key uuid not null,
  request_fingerprint text not null,
  request_id uuid not null references public.after_sale_requests(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (actor_id, idempotency_key)
);

create index if not exists after_sale_consumer_queue_idx
  on public.after_sale_requests (user_id, updated_at desc);
create index if not exists after_sale_store_queue_idx
  on public.after_sale_requests (store_id, status, updated_at desc);
create index if not exists after_sale_platform_queue_idx
  on public.after_sale_requests (status, updated_at desc)
  where status in ('pending_platform','approved_pending_refund');
create index if not exists after_sale_fulfillment_idx
  on public.after_sale_requests (fulfillment_id, created_at desc);
create unique index if not exists after_sale_fulfillment_active_unique_idx
  on public.after_sale_requests (fulfillment_id)
  where status not in ('refund_confirmed','resolved','rejected','withdrawn');
create index if not exists after_sale_events_request_idx
  on public.after_sale_events (request_id, created_at asc);

alter table public.after_sale_requests enable row level security;
alter table public.after_sale_events enable row level security;

drop policy if exists "users read own after sale requests" on public.after_sale_requests;
create policy "users read own after sale requests" on public.after_sale_requests for select
  to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "store owners read own after sale requests" on public.after_sale_requests;
create policy "store owners read own after sale requests" on public.after_sale_requests for select
  to authenticated using (
    exists (
      select 1 from public.stores
      where stores.id = after_sale_requests.store_id
        and stores.owner_id = (select auth.uid())
    )
  );

drop policy if exists "participants read after sale events" on public.after_sale_events;
create policy "participants read after sale events" on public.after_sale_events for select
  to authenticated using (
    exists (
      select 1
      from public.after_sale_requests request
      where request.id = after_sale_events.request_id
        and (
          request.user_id = (select auth.uid())
          or exists (
            select 1 from public.stores
            where stores.id = request.store_id
              and stores.owner_id = (select auth.uid())
          )
        )
    )
  );

revoke all on public.after_sale_requests, public.after_sale_events from anon, authenticated;
grant select on public.after_sale_requests, public.after_sale_events to authenticated;
grant all privileges on public.after_sale_requests to service_role;
grant select, insert on public.after_sale_events to service_role;
revoke all on private.after_sale_idempotency from public, anon, authenticated;
grant all privileges on private.after_sale_idempotency to service_role;

create or replace function public.prevent_after_sale_event_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'After-sale event history is immutable';
end;
$$;

revoke all on function public.prevent_after_sale_event_mutation()
from public, anon, authenticated;
grant execute on function public.prevent_after_sale_event_mutation()
to service_role;

drop trigger if exists after_sale_events_immutable_trigger on public.after_sale_events;
create trigger after_sale_events_immutable_trigger
before update or delete on public.after_sale_events
for each row execute function public.prevent_after_sale_event_mutation();

create or replace function public.create_after_sale_request_idempotent(
  p_user_id uuid,
  p_fulfillment_id uuid,
  p_request_type text,
  p_reason_code text,
  p_reason text,
  p_evidence jsonb,
  p_idempotency_key uuid,
  p_request_fingerprint text
) returns uuid
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_existing private.after_sale_idempotency%rowtype;
  v_fulfillment public.order_fulfillments%rowtype;
  v_order public.orders%rowtype;
  v_request_id uuid := gen_random_uuid();
  v_now timestamptz := clock_timestamp();
begin
  if p_user_id is null then raise exception 'AFTER_SALE_NOT_FOUND'; end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::text || ':' || p_idempotency_key::text, 0)
  );

  select * into v_existing
  from private.after_sale_idempotency
  where actor_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.request_fingerprint is distinct from p_request_fingerprint then
      raise exception 'AFTER_SALE_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.request_id;
  end if;

  select * into v_fulfillment
  from public.order_fulfillments
  where id = p_fulfillment_id
  for update;
  if not found then raise exception 'AFTER_SALE_NOT_FOUND'; end if;

  select * into v_order
  from public.orders
  where id = v_fulfillment.order_id
  for update;
  if not found or v_order.user_id is distinct from p_user_id then
    raise exception 'AFTER_SALE_NOT_FOUND';
  end if;

  if p_request_type not in ('cancel_refund','refund_only','return_refund','exchange','reship') then
    raise exception 'AFTER_SALE_NOT_ELIGIBLE';
  end if;
  if p_request_type in ('cancel_refund','refund_only') and v_fulfillment.status not in ('paid','processing') then
    raise exception 'AFTER_SALE_NOT_ELIGIBLE';
  end if;
  if p_request_type in ('return_refund','exchange','reship') and v_fulfillment.status not in ('shipped','completed') then
    raise exception 'AFTER_SALE_NOT_ELIGIBLE';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 4 or char_length(p_reason) > 1000 then
    raise exception 'AFTER_SALE_REASON_INVALID';
  end if;
  if exists (
    select 1 from public.after_sale_requests
    where fulfillment_id = v_fulfillment.id
      and status not in ('refund_confirmed','resolved','rejected','withdrawn')
  ) then
    raise exception 'AFTER_SALE_ACTIVE_EXISTS';
  end if;

  insert into public.after_sale_requests (
    id, request_no, order_id, fulfillment_id, user_id, store_id,
    request_type, reason_code, reason, requested_amount, consumer_evidence,
    created_at, updated_at
  ) values (
    v_request_id,
    'AS' || to_char(v_now, 'YYYYMMDDHH24MISSMS') || upper(substr(replace(v_request_id::text, '-', ''), 1, 4)),
    v_order.id,
    v_fulfillment.id,
    p_user_id,
    v_fulfillment.store_id,
    p_request_type,
    left(coalesce(nullif(btrim(p_reason_code), ''), 'other'), 80),
    btrim(p_reason),
    v_fulfillment.subtotal,
    coalesce(p_evidence, '{}'::jsonb),
    v_now,
    v_now
  );

  insert into public.after_sale_events (
    request_id, actor_id, actor_role, action, from_status, to_status, note, evidence, created_at
  ) values (
    v_request_id, p_user_id, 'consumer', 'create', null, 'pending_merchant', btrim(p_reason),
    coalesce(p_evidence, '{}'::jsonb), v_now
  );

  insert into private.after_sale_idempotency (
    actor_id, idempotency_key, request_fingerprint, request_id, created_at
  ) values (
    p_user_id, p_idempotency_key, p_request_fingerprint, v_request_id, v_now
  );

  insert into public.notifications (user_id, type, title, body, data, created_at)
  select store.owner_id, 'after_sale', '收到新的售后申请',
    '售后单 ' || request.request_no || ' 等待店铺处理',
    jsonb_build_object('after_sale_id', v_request_id, 'status', 'pending_merchant'), v_now
  from public.stores store
  join public.after_sale_requests request on request.id = v_request_id
  where store.id = v_fulfillment.store_id;

  return v_request_id;
exception
  when unique_violation then
    select * into v_existing
    from private.after_sale_idempotency
    where actor_id = p_user_id and idempotency_key = p_idempotency_key;
    if found and v_existing.request_fingerprint = p_request_fingerprint then
      return v_existing.request_id;
    end if;
    raise exception 'AFTER_SALE_ACTIVE_EXISTS';
end;
$$;

create or replace function public.transition_after_sale_request_idempotent(
  p_request_id uuid,
  p_actor_id uuid,
  p_actor_role text,
  p_store_id uuid,
  p_action text,
  p_note text,
  p_evidence jsonb,
  p_approved_amount numeric,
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

  if p_actor_role = 'consumer' then
    if p_action = 'withdraw' and v_request.status in ('pending_merchant','awaiting_consumer','merchant_rejected','pending_platform') then
      v_next_status := 'withdrawn';
    elsif p_action = 'supplement' and v_request.status = 'awaiting_consumer' then
      v_next_status := 'pending_merchant';
    elsif p_action = 'escalate' and v_request.status = 'merchant_rejected' then
      v_next_status := 'pending_platform';
    end if;
  elsif p_actor_role = 'merchant' then
    if p_action = 'request_evidence' and v_request.status = 'pending_merchant' then
      v_next_status := 'awaiting_consumer';
    elsif p_action = 'reject' and v_request.status = 'pending_merchant' then
      v_next_status := 'merchant_rejected';
    elsif p_action = 'accept' and v_request.status = 'pending_merchant' then
      v_next_status := case when v_request.request_type in ('cancel_refund','refund_only','return_refund') then 'pending_platform' else 'merchant_approved' end;
    elsif p_action = 'complete' and v_request.status in ('merchant_approved','approved') then
      v_next_status := 'resolved';
    end if;
  elsif p_actor_role = 'platform' then
    if p_action = 'approve' and v_request.status = 'pending_platform' then
      v_next_status := case when v_request.request_type in ('cancel_refund','refund_only','return_refund') then 'approved_pending_refund' else 'approved' end;
    elsif p_action = 'reject' and v_request.status = 'pending_platform' then
      v_next_status := 'rejected';
    elsif p_action = 'confirm_refund' and v_request.status = 'approved_pending_refund' then
      v_next_status := 'refund_confirmed';
    end if;
  end if;

  if v_next_status is null then raise exception 'AFTER_SALE_TRANSITION_CONFLICT'; end if;
  if p_action not in ('withdraw','accept') and char_length(v_note) < 4 then
    raise exception 'AFTER_SALE_NOTE_INVALID';
  end if;
  if char_length(v_note) > 1000 then raise exception 'AFTER_SALE_NOTE_INVALID'; end if;
  if p_actor_role = 'platform' and p_action = 'approve'
    and (p_approved_amount is null or p_approved_amount < 0 or p_approved_amount > v_request.requested_amount) then
    raise exception 'AFTER_SALE_AMOUNT_INVALID';
  end if;

  update public.after_sale_requests
  set status = v_next_status,
      version = version + 1,
      consumer_evidence = case when p_actor_role = 'consumer' and p_action = 'supplement'
        then consumer_evidence || coalesce(p_evidence, '{}'::jsonb) else consumer_evidence end,
      merchant_response = case when p_actor_role = 'merchant' then coalesce(nullif(v_note, ''), merchant_response) else merchant_response end,
      merchant_responded_at = case when p_actor_role = 'merchant' then v_now else merchant_responded_at end,
      platform_decision = case when p_actor_role = 'platform' then coalesce(nullif(v_note, ''), platform_decision) else platform_decision end,
      platform_decided_at = case when p_actor_role = 'platform' then v_now else platform_decided_at end,
      approved_amount = case when p_actor_role = 'platform' and p_action = 'approve' then p_approved_amount else approved_amount end,
      resolved_at = case when v_next_status in ('refund_confirmed','resolved','rejected','withdrawn') then v_now else resolved_at end,
      updated_at = v_now
  where id = p_request_id;

  insert into public.after_sale_events (
    request_id, actor_id, actor_role, action, from_status, to_status, note, evidence, created_at
  ) values (
    p_request_id, p_actor_id, p_actor_role, p_action, v_request.status, v_next_status,
    v_note, coalesce(p_evidence, '{}'::jsonb), v_now
  );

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
exception
  when unique_violation then
    select * into v_existing
    from private.after_sale_idempotency
    where actor_id = p_actor_id and idempotency_key = p_idempotency_key;
    if found and v_existing.request_id = p_request_id and v_existing.request_fingerprint = p_request_fingerprint then
      return v_existing.request_id;
    end if;
    raise exception 'AFTER_SALE_IDEMPOTENCY_CONFLICT';
end;
$$;

revoke all on function public.create_after_sale_request_idempotent(
  uuid, uuid, text, text, text, jsonb, uuid, text
) from public, anon, authenticated, service_role;
grant execute on function public.create_after_sale_request_idempotent(
  uuid, uuid, text, text, text, jsonb, uuid, text
) to service_role;

revoke all on function public.transition_after_sale_request_idempotent(
  uuid, uuid, text, uuid, text, text, jsonb, numeric, uuid, text
) from public, anon, authenticated, service_role;
grant execute on function public.transition_after_sale_request_idempotent(
  uuid, uuid, text, uuid, text, text, jsonb, numeric, uuid, text
) to service_role;

comment on table public.after_sale_requests is 'Store-scoped after-sale cases with an explicit merchant/platform money boundary.';
comment on table public.after_sale_events is 'Append-only after-sale operation history.';
comment on table private.after_sale_idempotency is 'Server-only replay ledger for all after-sale writes.';
