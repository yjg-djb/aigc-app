-- Settlement batches freeze eligible immutable ledger entries into one payable
-- amount. Creation and payout actions are idempotent and auditable.

create table if not exists public.store_settlement_batches (
  id uuid primary key default gen_random_uuid(),
  batch_no text not null unique,
  store_id uuid not null references public.stores(id) on delete restrict,
  currency text not null default 'CNY' check (currency ~ '^[A-Z]{3}$'),
  period_start timestamptz not null,
  period_end timestamptz not null,
  cutoff_at timestamptz not null,
  entry_count integer not null check (entry_count > 0),
  payable_amount numeric(12,2) not null check (payable_amount > 0),
  status text not null default 'pending_approval' check (status in (
    'pending_approval','approved','processing','paid','failed'
  )),
  payout_provider text,
  payout_reference text,
  failure_message text,
  created_by uuid references public.profiles(id) on delete set null,
  approved_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz,
  paid_at timestamptz,
  idempotency_key uuid not null,
  request_fingerprint text not null,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (created_by, idempotency_key),
  check (period_start <= period_end),
  check (period_end <= cutoff_at)
);

create table if not exists public.store_settlement_batch_entries (
  batch_id uuid not null references public.store_settlement_batches(id) on delete restrict,
  settlement_entry_id uuid not null unique references public.store_settlement_entries(id) on delete restrict,
  amount numeric(12,2) not null,
  created_at timestamptz not null default now(),
  primary key (batch_id, settlement_entry_id)
);

create table if not exists public.store_settlement_batch_events (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.store_settlement_batches(id) on delete restrict,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_role text not null default 'platform' check (actor_role = 'platform'),
  action text not null check (action in ('create','approve','start_payout','mark_paid','fail','retry')),
  from_status text,
  to_status text not null,
  note text not null default '',
  source_event_key text not null unique,
  request_fingerprint text not null,
  evidence jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists store_settlement_batches_store_created_idx
  on public.store_settlement_batches(store_id, created_at desc);
create index if not exists store_settlement_batches_status_created_idx
  on public.store_settlement_batches(status, created_at desc);
create unique index if not exists store_settlement_batches_payout_reference_unique_idx
  on public.store_settlement_batches(payout_provider, payout_reference)
  where payout_reference is not null;
create index if not exists store_settlement_batch_entries_batch_idx
  on public.store_settlement_batch_entries(batch_id, created_at);
create index if not exists store_settlement_batch_events_batch_idx
  on public.store_settlement_batch_events(batch_id, created_at);

alter table public.store_settlement_batches enable row level security;
alter table public.store_settlement_batch_entries enable row level security;
alter table public.store_settlement_batch_events enable row level security;
revoke all on public.store_settlement_batches,
  public.store_settlement_batch_entries,
  public.store_settlement_batch_events
from public, anon, authenticated;
grant select, insert, update on public.store_settlement_batches to service_role;
grant select, insert on public.store_settlement_batch_entries,
  public.store_settlement_batch_events to service_role;

create or replace function public.prevent_store_settlement_batch_history_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Settlement batch history is immutable';
end;
$$;

revoke all on function public.prevent_store_settlement_batch_history_mutation()
from public, anon, authenticated;
grant execute on function public.prevent_store_settlement_batch_history_mutation()
to service_role;

drop trigger if exists store_settlement_batch_entries_immutable_trigger
  on public.store_settlement_batch_entries;
create trigger store_settlement_batch_entries_immutable_trigger
before update or delete on public.store_settlement_batch_entries
for each row execute function public.prevent_store_settlement_batch_history_mutation();

drop trigger if exists store_settlement_batch_events_immutable_trigger
  on public.store_settlement_batch_events;
create trigger store_settlement_batch_events_immutable_trigger
before update or delete on public.store_settlement_batch_events
for each row execute function public.prevent_store_settlement_batch_history_mutation();

create or replace function public.create_store_settlement_batch(
  p_store_id uuid,
  p_actor_id uuid,
  p_cutoff_at timestamptz,
  p_currency text,
  p_idempotency_key uuid,
  p_request_fingerprint text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_currency text := upper(coalesce(nullif(trim(p_currency), ''), 'CNY'));
  v_existing public.store_settlement_batches%rowtype;
  v_batch_id uuid;
  v_period_start timestamptz;
  v_period_end timestamptz;
  v_entry_count integer;
  v_payable_amount numeric(12,2);
begin
  if p_store_id is null or p_actor_id is null or p_idempotency_key is null
     or coalesce(trim(p_request_fingerprint), '') = '' then
    raise exception 'SETTLEMENT_BATCH_INPUT_INVALID';
  end if;
  if p_cutoff_at is null or p_cutoff_at > v_now then
    raise exception 'SETTLEMENT_BATCH_CUTOFF_INVALID';
  end if;

  select batch.* into v_existing
  from public.store_settlement_batches batch
  where batch.created_by = p_actor_id and batch.idempotency_key = p_idempotency_key;
  if v_existing.id is not null then
    if v_existing.request_fingerprint <> p_request_fingerprint then
      raise exception 'SETTLEMENT_BATCH_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.id;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_store_id::text || ':' || v_currency, 0)
  );
  select min(entry.created_at), max(entry.created_at), count(*)::integer, sum(entry.amount)::numeric(12,2)
  into v_period_start, v_period_end, v_entry_count, v_payable_amount
  from public.store_settlement_entries entry
  left join public.store_settlement_batch_entries assigned
    on assigned.settlement_entry_id = entry.id
  where entry.store_id = p_store_id
    and entry.currency = v_currency
    and entry.available_at <= p_cutoff_at
    and assigned.settlement_entry_id is null;
  if coalesce(v_entry_count, 0) = 0 or coalesce(v_payable_amount, 0) <= 0 then
    raise exception 'SETTLEMENT_BATCH_NO_PAYABLE_ENTRIES';
  end if;

  insert into public.store_settlement_batches (
    batch_no, store_id, currency, period_start, period_end, cutoff_at,
    entry_count, payable_amount, status, created_by,
    idempotency_key, request_fingerprint, created_at, updated_at
  ) values (
    'ST' || to_char(v_now, 'YYYYMMDDHH24MISSMS') || upper(substr(replace(p_store_id::text, '-', ''), 1, 4)),
    p_store_id, v_currency, v_period_start, v_period_end, p_cutoff_at,
    v_entry_count, v_payable_amount, 'pending_approval', p_actor_id,
    p_idempotency_key, p_request_fingerprint, v_now, v_now
  ) returning id into v_batch_id;

  insert into public.store_settlement_batch_entries (
    batch_id, settlement_entry_id, amount, created_at
  )
  select v_batch_id, entry.id, entry.amount, v_now
  from public.store_settlement_entries entry
  left join public.store_settlement_batch_entries assigned
    on assigned.settlement_entry_id = entry.id
  where entry.store_id = p_store_id
    and entry.currency = v_currency
    and entry.available_at <= p_cutoff_at
    and assigned.settlement_entry_id is null;

  insert into public.store_settlement_batch_events (
    batch_id, actor_id, action, from_status, to_status, note,
    source_event_key, request_fingerprint, evidence, created_at
  ) values (
    v_batch_id, p_actor_id, 'create', null, 'pending_approval', '生成待审批结算批次',
    p_actor_id::text || ':' || p_idempotency_key::text,
    p_request_fingerprint,
    jsonb_build_object('cutoff_at', p_cutoff_at, 'entry_count', v_entry_count),
    v_now
  );
  return v_batch_id;
end;
$$;

create or replace function public.transition_store_settlement_batch(
  p_batch_id uuid,
  p_actor_id uuid,
  p_action text,
  p_note text,
  p_payout_provider text,
  p_payout_reference text,
  p_idempotency_key uuid,
  p_request_fingerprint text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_batch public.store_settlement_batches%rowtype;
  v_existing public.store_settlement_batch_events%rowtype;
  v_next_status text;
  v_note text := trim(coalesce(p_note, ''));
  v_payout_provider text := trim(coalesce(p_payout_provider, ''));
  v_payout_reference text := trim(coalesce(p_payout_reference, ''));
begin
  if p_batch_id is null or p_actor_id is null or p_idempotency_key is null
     or coalesce(trim(p_request_fingerprint), '') = '' then
    raise exception 'SETTLEMENT_BATCH_INPUT_INVALID';
  end if;
  select event.* into v_existing
  from public.store_settlement_batch_events event
  where event.source_event_key = p_actor_id::text || ':' || p_idempotency_key::text;
  if v_existing.id is not null then
    if v_existing.request_fingerprint <> p_request_fingerprint then
      raise exception 'SETTLEMENT_BATCH_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.batch_id;
  end if;

  select batch.* into v_batch
  from public.store_settlement_batches batch
  where batch.id = p_batch_id
  for update;
  if v_batch.id is null then raise exception 'SETTLEMENT_BATCH_NOT_FOUND'; end if;

  if p_action = 'approve' and v_batch.status = 'pending_approval' then
    if v_batch.created_by = p_actor_id then raise exception 'SETTLEMENT_BATCH_SELF_APPROVAL_FORBIDDEN'; end if;
    v_next_status := 'approved';
  elsif p_action = 'start_payout' and v_batch.status = 'approved' then v_next_status := 'processing';
  elsif p_action = 'mark_paid' and v_batch.status = 'processing' then
    if length(v_payout_provider) < 2 or length(v_payout_reference) < 6 then
      raise exception 'SETTLEMENT_BATCH_PAYOUT_REFERENCE_REQUIRED';
    end if;
    v_next_status := 'paid';
  elsif p_action = 'fail' and v_batch.status = 'processing' then
    if length(v_note) < 4 then raise exception 'SETTLEMENT_BATCH_NOTE_REQUIRED'; end if;
    v_next_status := 'failed';
  elsif p_action = 'retry' and v_batch.status = 'failed' then v_next_status := 'processing';
  else raise exception 'SETTLEMENT_BATCH_TRANSITION_CONFLICT';
  end if;

  update public.store_settlement_batches
  set status = v_next_status,
      approved_by = case when p_action = 'approve' then p_actor_id else approved_by end,
      approved_at = case when p_action = 'approve' then v_now else approved_at end,
      payout_provider = case when p_action = 'mark_paid' then v_payout_provider else payout_provider end,
      payout_reference = case when p_action = 'mark_paid' then v_payout_reference else payout_reference end,
      paid_at = case when p_action = 'mark_paid' then v_now else paid_at end,
      failure_message = case when p_action = 'fail' then v_note when p_action = 'retry' then null else failure_message end,
      version = version + 1,
      updated_at = v_now
  where id = p_batch_id;

  insert into public.store_settlement_batch_events (
    batch_id, actor_id, action, from_status, to_status, note,
    source_event_key, request_fingerprint, evidence, created_at
  ) values (
    p_batch_id, p_actor_id, p_action, v_batch.status, v_next_status, v_note,
    p_actor_id::text || ':' || p_idempotency_key::text,
    p_request_fingerprint,
    jsonb_build_object('payout_provider', nullif(v_payout_provider, ''), 'payout_reference', nullif(v_payout_reference, '')),
    v_now
  );

  insert into public.notifications (user_id, type, title, body, data, created_at)
  select store.owner_id, 'settlement', '结算批次状态已更新',
    '结算批次 ' || v_batch.batch_no || ' 状态已变为 ' || v_next_status,
    jsonb_build_object('settlement_batch_id', p_batch_id, 'status', v_next_status), v_now
  from public.stores store where store.id = v_batch.store_id;
  return p_batch_id;
end;
$$;

revoke all on function public.create_store_settlement_batch(uuid, uuid, timestamptz, text, uuid, text)
from public, anon, authenticated;
grant execute on function public.create_store_settlement_batch(uuid, uuid, timestamptz, text, uuid, text)
to service_role;
revoke all on function public.transition_store_settlement_batch(uuid, uuid, text, text, text, text, uuid, text)
from public, anon, authenticated;
grant execute on function public.transition_store_settlement_batch(uuid, uuid, text, text, text, text, uuid, text)
to service_role;

comment on table public.store_settlement_batches is
  'Store-scoped payout batches that freeze eligible immutable settlement entries.';
comment on table public.store_settlement_batch_events is
  'Append-only platform approval and payout evidence for settlement batches.';
