-- Provider statement reconciliation and dual-control ledger adjustments.

create table if not exists public.settlement_reconciliation_imports (
  id uuid primary key default gen_random_uuid(),
  import_no text not null unique,
  provider text not null check (provider ~ '^[a-z][a-z0-9_-]{1,39}$'),
  source_filename text not null,
  file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  currency text not null default 'CNY' check (currency ~ '^[A-Z]{3}$'),
  period_start timestamptz,
  period_end timestamptz,
  row_count integer not null default 0 check (row_count >= 0),
  matched_count integer not null default 0 check (matched_count >= 0),
  difference_count integer not null default 0 check (difference_count >= 0),
  status text not null default 'processing' check (status in ('processing','completed','failed')),
  imported_by uuid references public.profiles(id) on delete set null,
  idempotency_key uuid not null,
  request_fingerprint text not null,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (provider, file_sha256),
  unique (imported_by, idempotency_key),
  check (period_start is null or period_end is null or period_start <= period_end)
);

create table if not exists public.settlement_reconciliation_items (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references public.settlement_reconciliation_imports(id) on delete restrict,
  settlement_batch_id uuid references public.store_settlement_batches(id) on delete restrict,
  source_row integer,
  provider_reference text not null,
  provider_amount numeric(12,2),
  internal_amount numeric(12,2),
  difference_amount numeric(12,2) not null default 0,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  provider_status text,
  internal_status text,
  difference_type text not null check (difference_type in (
    'matched','missing_internal','missing_provider','amount_mismatch','currency_mismatch','status_mismatch'
  )),
  provider_paid_at timestamptz,
  raw_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (import_id, provider_reference)
);

create table if not exists public.settlement_adjustments (
  id uuid primary key default gen_random_uuid(),
  adjustment_no text not null unique,
  reconciliation_item_id uuid not null references public.settlement_reconciliation_items(id) on delete restrict,
  store_id uuid not null references public.stores(id) on delete restrict,
  amount numeric(12,2) not null check (amount <> 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  reason text not null,
  status text not null default 'pending_approval' check (status in ('pending_approval','applied','rejected')),
  requested_by uuid not null references public.profiles(id) on delete restrict,
  reviewed_by uuid references public.profiles(id) on delete set null,
  review_note text,
  idempotency_key uuid not null,
  request_fingerprint text not null,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  applied_at timestamptz,
  unique (requested_by, idempotency_key)
);

create table if not exists public.settlement_adjustment_events (
  id uuid primary key default gen_random_uuid(),
  adjustment_id uuid not null references public.settlement_adjustments(id) on delete restrict,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null check (action in ('request','approve','reject')),
  from_status text,
  to_status text not null,
  note text not null default '',
  source_event_key text not null unique,
  request_fingerprint text not null,
  evidence jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.store_settlement_entries
  add column if not exists adjustment_id uuid references public.settlement_adjustments(id) on delete restrict;
alter table public.store_settlement_entries alter column order_id drop not null;
alter table public.store_settlement_entries alter column fulfillment_id drop not null;
alter table public.store_settlement_entries drop constraint if exists store_settlement_entries_source_shape_check;
alter table public.store_settlement_entries add constraint store_settlement_entries_source_shape_check check (
  (entry_type = 'adjustment' and adjustment_id is not null and order_id is null and fulfillment_id is null)
  or (entry_type <> 'adjustment' and adjustment_id is null and order_id is not null and fulfillment_id is not null)
);

create index if not exists reconciliation_imports_created_idx on public.settlement_reconciliation_imports(created_at desc);
create index if not exists reconciliation_items_import_difference_idx on public.settlement_reconciliation_items(import_id, difference_type);
create index if not exists settlement_adjustments_status_created_idx on public.settlement_adjustments(status, created_at desc);
create index if not exists settlement_adjustment_events_adjustment_idx on public.settlement_adjustment_events(adjustment_id, created_at);

alter table public.settlement_reconciliation_imports enable row level security;
alter table public.settlement_reconciliation_items enable row level security;
alter table public.settlement_adjustments enable row level security;
alter table public.settlement_adjustment_events enable row level security;
revoke all on public.settlement_reconciliation_imports, public.settlement_reconciliation_items,
  public.settlement_adjustments, public.settlement_adjustment_events from public, anon, authenticated;
grant select on public.settlement_reconciliation_imports, public.settlement_reconciliation_items,
  public.settlement_adjustments, public.settlement_adjustment_events to service_role;

create or replace function public.prevent_settlement_reconciliation_history_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Settlement reconciliation history is immutable';
end;
$$;

create or replace function public.prevent_completed_reconciliation_import_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' or old.status <> 'processing' then
    raise exception 'Completed reconciliation imports are immutable';
  end if;
  return new;
end;
$$;

create trigger settlement_reconciliation_items_immutable_trigger before update or delete on public.settlement_reconciliation_items
for each row execute function public.prevent_settlement_reconciliation_history_mutation();
create trigger settlement_adjustment_events_immutable_trigger before update or delete on public.settlement_adjustment_events
for each row execute function public.prevent_settlement_reconciliation_history_mutation();
create trigger settlement_reconciliation_imports_immutable_trigger before update or delete on public.settlement_reconciliation_imports
for each row execute function public.prevent_completed_reconciliation_import_mutation();

create or replace function public.import_settlement_reconciliation(
  p_actor_id uuid, p_provider text, p_filename text, p_file_sha256 text,
  p_rows jsonb, p_idempotency_key uuid, p_request_fingerprint text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := now();
  v_import_id uuid;
  v_existing public.settlement_reconciliation_imports%rowtype;
  v_row jsonb;
  v_batch public.store_settlement_batches%rowtype;
  v_difference text;
  v_provider_amount numeric(12,2);
  v_currency text;
  v_status text;
  v_period_start timestamptz;
  v_period_end timestamptz;
begin
  if p_actor_id is null or p_idempotency_key is null or jsonb_typeof(p_rows) <> 'array'
    or jsonb_array_length(p_rows) < 1 or jsonb_array_length(p_rows) > 2000
    or p_provider !~ '^[a-z][a-z0-9_-]{1,39}$' or p_file_sha256 !~ '^[0-9a-f]{64}$'
    or coalesce(trim(p_request_fingerprint), '') = '' then raise exception 'RECONCILIATION_INPUT_INVALID'; end if;

  select * into v_existing from public.settlement_reconciliation_imports
  where imported_by = p_actor_id and idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    if v_existing.request_fingerprint <> p_request_fingerprint then raise exception 'RECONCILIATION_IDEMPOTENCY_CONFLICT'; end if;
    return v_existing.id;
  end if;
  select * into v_existing from public.settlement_reconciliation_imports
  where provider = p_provider and file_sha256 = p_file_sha256;
  if v_existing.id is not null then return v_existing.id; end if;

  select min(nullif(row_item.value->>'provider_paid_at','')::timestamptz), max(nullif(row_item.value->>'provider_paid_at','')::timestamptz)
  into v_period_start, v_period_end from jsonb_array_elements(p_rows) as row_item(value);
  insert into public.settlement_reconciliation_imports (
    import_no, provider, source_filename, file_sha256, currency, period_start, period_end,
    row_count, status, imported_by, idempotency_key, request_fingerprint, created_at
  ) values (
    'RC' || to_char(v_now, 'YYYYMMDDHH24MISSMS'), p_provider, left(p_filename, 240), p_file_sha256,
    coalesce(p_rows->0->>'currency','CNY'), v_period_start, v_period_end,
    jsonb_array_length(p_rows), 'processing', p_actor_id, p_idempotency_key, p_request_fingerprint, v_now
  ) returning id into v_import_id;

  for v_row in select value from jsonb_array_elements(p_rows) loop
    v_provider_amount := (v_row->>'provider_amount')::numeric(12,2);
    v_currency := v_row->>'currency';
    v_status := v_row->>'provider_status';
    select batch.* into v_batch from public.store_settlement_batches batch
    where (batch.payout_provider = p_provider and batch.payout_reference = v_row->>'provider_reference')
       or (nullif(v_row->>'batch_no','') is not null and batch.batch_no = v_row->>'batch_no')
    order by case when batch.payout_reference = v_row->>'provider_reference' then 0 else 1 end limit 1;
    v_difference := case
      when v_batch.id is null then 'missing_internal'
      when v_batch.currency <> v_currency then 'currency_mismatch'
      when v_batch.payable_amount <> v_provider_amount then 'amount_mismatch'
      when (v_status = 'paid' and v_batch.status <> 'paid') or (v_status = 'failed' and v_batch.status = 'paid') then 'status_mismatch'
      else 'matched' end;
    insert into public.settlement_reconciliation_items (
      import_id, settlement_batch_id, source_row, provider_reference, provider_amount, internal_amount,
      difference_amount, currency, provider_status, internal_status, difference_type, provider_paid_at, raw_payload, created_at
    ) values (
      v_import_id, v_batch.id, (v_row->>'source_row')::integer, v_row->>'provider_reference', v_provider_amount,
      v_batch.payable_amount, coalesce(v_batch.payable_amount, 0) - v_provider_amount, v_currency, v_status,
      v_batch.status, v_difference, nullif(v_row->>'provider_paid_at','')::timestamptz, coalesce(v_row->'raw_payload','{}'::jsonb), v_now
    );
  end loop;

  if v_period_start is not null and v_period_end is not null then
    insert into public.settlement_reconciliation_items (
      import_id, settlement_batch_id, provider_reference, provider_amount, internal_amount,
      difference_amount, currency, provider_status, internal_status, difference_type, provider_paid_at, raw_payload, created_at
    ) select v_import_id, batch.id, batch.payout_reference, null, batch.payable_amount, batch.payable_amount,
      batch.currency, null, batch.status, 'missing_provider', batch.paid_at, jsonb_build_object('synthetic', true), v_now
    from public.store_settlement_batches batch
    where batch.payout_provider = p_provider and batch.status = 'paid'
      and batch.paid_at between v_period_start and v_period_end
      and not exists (select 1 from public.settlement_reconciliation_items item
        where item.import_id = v_import_id and item.settlement_batch_id = batch.id);
  end if;

  update public.settlement_reconciliation_imports set
    matched_count = (select count(*) from public.settlement_reconciliation_items where import_id = v_import_id and difference_type = 'matched'),
    difference_count = (select count(*) from public.settlement_reconciliation_items where import_id = v_import_id and difference_type <> 'matched'),
    status = 'completed', completed_at = v_now where id = v_import_id;
  return v_import_id;
end;
$$;

create or replace function public.request_settlement_adjustment(
  p_item_id uuid, p_actor_id uuid, p_amount numeric, p_reason text,
  p_idempotency_key uuid, p_request_fingerprint text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := now(); v_id uuid; v_existing public.settlement_adjustments%rowtype;
  v_item public.settlement_reconciliation_items%rowtype; v_batch public.store_settlement_batches%rowtype;
begin
  select * into v_existing from public.settlement_adjustments where requested_by = p_actor_id and idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    if v_existing.request_fingerprint <> p_request_fingerprint then raise exception 'SETTLEMENT_ADJUSTMENT_IDEMPOTENCY_CONFLICT'; end if;
    return v_existing.id;
  end if;
  select * into v_item from public.settlement_reconciliation_items where id = p_item_id;
  if v_item.id is null or v_item.settlement_batch_id is null or v_item.difference_amount = 0 then raise exception 'SETTLEMENT_ADJUSTMENT_ITEM_INVALID'; end if;
  if round(p_amount, 2) <> v_item.difference_amount then raise exception 'SETTLEMENT_ADJUSTMENT_AMOUNT_INVALID'; end if;
  if length(trim(coalesce(p_reason,''))) < 4 then raise exception 'SETTLEMENT_ADJUSTMENT_REASON_REQUIRED'; end if;
  select * into v_batch from public.store_settlement_batches where id = v_item.settlement_batch_id;
  insert into public.settlement_adjustments (
    adjustment_no, reconciliation_item_id, store_id, amount, currency, reason, status,
    requested_by, idempotency_key, request_fingerprint, created_at
  ) values (
    'AD' || to_char(v_now, 'YYYYMMDDHH24MISSMS'), v_item.id, v_batch.store_id, v_item.difference_amount,
    v_item.currency, trim(p_reason), 'pending_approval', p_actor_id, p_idempotency_key, p_request_fingerprint, v_now
  ) returning id into v_id;
  insert into public.settlement_adjustment_events (
    adjustment_id, actor_id, action, from_status, to_status, note, source_event_key, request_fingerprint, evidence, created_at
  ) values (v_id, p_actor_id, 'request', null, 'pending_approval', trim(p_reason),
    p_actor_id::text || ':' || p_idempotency_key::text, p_request_fingerprint,
    jsonb_build_object('reconciliation_item_id', p_item_id, 'amount', p_amount), v_now);
  return v_id;
end;
$$;

create or replace function public.transition_settlement_adjustment(
  p_adjustment_id uuid, p_actor_id uuid, p_action text, p_note text,
  p_idempotency_key uuid, p_request_fingerprint text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := now(); v_adjustment public.settlement_adjustments%rowtype;
  v_existing public.settlement_adjustment_events%rowtype; v_next text;
begin
  select * into v_existing from public.settlement_adjustment_events
  where source_event_key = p_actor_id::text || ':' || p_idempotency_key::text;
  if v_existing.id is not null then
    if v_existing.request_fingerprint <> p_request_fingerprint then raise exception 'SETTLEMENT_ADJUSTMENT_IDEMPOTENCY_CONFLICT'; end if;
    return v_existing.adjustment_id;
  end if;
  select * into v_adjustment from public.settlement_adjustments where id = p_adjustment_id for update;
  if v_adjustment.id is null then raise exception 'SETTLEMENT_ADJUSTMENT_NOT_FOUND'; end if;
  if v_adjustment.status <> 'pending_approval' then raise exception 'SETTLEMENT_ADJUSTMENT_TRANSITION_CONFLICT'; end if;
  if v_adjustment.requested_by = p_actor_id then raise exception 'SETTLEMENT_ADJUSTMENT_SELF_APPROVAL_FORBIDDEN'; end if;
  if length(trim(coalesce(p_note,''))) < 4 then raise exception 'SETTLEMENT_ADJUSTMENT_NOTE_REQUIRED'; end if;
  if p_action = 'approve' then v_next := 'applied';
  elsif p_action = 'reject' then v_next := 'rejected';
  else raise exception 'SETTLEMENT_ADJUSTMENT_TRANSITION_CONFLICT'; end if;
  update public.settlement_adjustments set status = v_next, reviewed_by = p_actor_id,
    review_note = trim(p_note), reviewed_at = v_now,
    applied_at = case when v_next = 'applied' then v_now else null end where id = p_adjustment_id;
  if v_next = 'applied' then
    insert into public.store_settlement_entries (
      store_id, order_id, fulfillment_id, adjustment_id, entry_type, amount, currency,
      available_at, source_event_key, description, metadata, created_at
    ) values (
      v_adjustment.store_id, null, null, v_adjustment.id, 'adjustment', v_adjustment.amount, v_adjustment.currency,
      v_now, 'reconciliation-adjustment:' || v_adjustment.id::text, '渠道对账差异调账',
      jsonb_build_object('reconciliation_item_id', v_adjustment.reconciliation_item_id, 'review_note', trim(p_note)), v_now
    );
  end if;
  insert into public.settlement_adjustment_events (
    adjustment_id, actor_id, action, from_status, to_status, note, source_event_key, request_fingerprint, evidence, created_at
  ) values (p_adjustment_id, p_actor_id, p_action, 'pending_approval', v_next, trim(p_note),
    p_actor_id::text || ':' || p_idempotency_key::text, p_request_fingerprint, '{}'::jsonb, v_now);
  return p_adjustment_id;
end;
$$;

revoke all on function public.prevent_settlement_reconciliation_history_mutation(),
  public.prevent_completed_reconciliation_import_mutation() from public, anon, authenticated;
grant execute on function public.prevent_settlement_reconciliation_history_mutation(),
  public.prevent_completed_reconciliation_import_mutation() to service_role;
revoke all on function public.import_settlement_reconciliation(uuid,text,text,text,jsonb,uuid,text),
  public.request_settlement_adjustment(uuid,uuid,numeric,text,uuid,text),
  public.transition_settlement_adjustment(uuid,uuid,text,text,uuid,text) from public, anon, authenticated;
grant execute on function public.import_settlement_reconciliation(uuid,text,text,text,jsonb,uuid,text),
  public.request_settlement_adjustment(uuid,uuid,numeric,text,uuid,text),
  public.transition_settlement_adjustment(uuid,uuid,text,text,uuid,text) to service_role;

comment on table public.settlement_reconciliation_items is 'Immutable comparison between provider statements and internal payout batches.';
comment on table public.settlement_adjustments is 'Dual-control corrections that become immutable settlement ledger entries only after approval.';
