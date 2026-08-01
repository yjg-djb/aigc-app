-- Store settlement ledger: immutable sales, commission and refund accounting.

alter table public.stores
  add column if not exists commission_rate numeric(7,6) not null default 0,
  add column if not exists settlement_delay_days integer not null default 7;

alter table public.stores
  drop constraint if exists stores_commission_rate_check;
alter table public.stores
  add constraint stores_commission_rate_check
  check (commission_rate >= 0 and commission_rate <= 1);

alter table public.stores
  drop constraint if exists stores_settlement_delay_days_check;
alter table public.stores
  add constraint stores_settlement_delay_days_check
  check (settlement_delay_days between 0 and 90);

create table if not exists public.store_settlement_entries (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  order_id uuid not null references public.orders(id) on delete restrict,
  fulfillment_id uuid not null references public.order_fulfillments(id) on delete restrict,
  after_sale_id uuid references public.after_sale_requests(id) on delete restrict,
  payment_refund_id uuid references public.payment_refunds(id) on delete restrict,
  entry_type text not null check (entry_type in (
    'sale','commission','refund','commission_refund','adjustment'
  )),
  amount numeric(12,2) not null check (amount <> 0),
  currency text not null default 'CNY',
  available_at timestamptz not null,
  source_event_key text not null unique,
  description text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists store_settlement_entries_store_created_idx
  on public.store_settlement_entries(store_id, created_at desc);
create index if not exists store_settlement_entries_store_available_idx
  on public.store_settlement_entries(store_id, available_at, created_at desc);
create index if not exists store_settlement_entries_order_idx
  on public.store_settlement_entries(order_id, fulfillment_id);
create index if not exists store_settlement_entries_refund_idx
  on public.store_settlement_entries(payment_refund_id)
  where payment_refund_id is not null;

alter table public.store_settlement_entries enable row level security;
revoke all on public.store_settlement_entries from public, anon, authenticated;
grant select, insert on public.store_settlement_entries to service_role;

create or replace function public.prevent_store_settlement_entry_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Store settlement entries are immutable';
end;
$$;

revoke all on function public.prevent_store_settlement_entry_mutation()
from public, anon, authenticated;
grant execute on function public.prevent_store_settlement_entry_mutation()
to service_role;

drop trigger if exists store_settlement_entries_immutable_trigger
  on public.store_settlement_entries;
create trigger store_settlement_entries_immutable_trigger
before update or delete on public.store_settlement_entries
for each row execute function public.prevent_store_settlement_entry_mutation();

create or replace function public.record_completed_fulfillment_settlement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_commission_rate numeric(7,6);
  v_commission numeric(12,2);
  v_delay_days integer;
  v_currency text;
  v_completed_at timestamptz;
begin
  if new.status <> 'completed'
    or (tg_op = 'UPDATE' and old.status = 'completed') then
    return new;
  end if;

  select store.commission_rate, store.settlement_delay_days, orders.currency
  into v_commission_rate, v_delay_days, v_currency
  from public.stores store
  join public.orders orders on orders.id = new.order_id
  where store.id = new.store_id;

  if not found or new.subtotal <= 0 then
    return new;
  end if;

  v_completed_at := coalesce(new.completed_at, now());
  v_commission := round(new.subtotal * v_commission_rate, 2);

  insert into public.store_settlement_entries (
    store_id, order_id, fulfillment_id, entry_type, amount, currency,
    available_at, source_event_key, description, metadata, created_at
  ) values (
    new.store_id, new.order_id, new.id, 'sale', new.subtotal, v_currency,
    v_completed_at + pg_catalog.make_interval(days => v_delay_days),
    'fulfillment:' || new.id::text || ':sale',
    '履约完成销售收入',
    jsonb_build_object('commission_rate', v_commission_rate, 'settlement_delay_days', v_delay_days),
    v_completed_at
  ) on conflict (source_event_key) do nothing;

  if v_commission > 0 then
    insert into public.store_settlement_entries (
      store_id, order_id, fulfillment_id, entry_type, amount, currency,
      available_at, source_event_key, description, metadata, created_at
    ) values (
      new.store_id, new.order_id, new.id, 'commission', -v_commission, v_currency,
      v_completed_at + pg_catalog.make_interval(days => v_delay_days),
      'fulfillment:' || new.id::text || ':commission',
      '平台服务佣金',
      jsonb_build_object('commission_rate', v_commission_rate, 'gross_amount', new.subtotal),
      v_completed_at
    ) on conflict (source_event_key) do nothing;
  end if;

  return new;
end;
$$;

revoke all on function public.record_completed_fulfillment_settlement()
from public, anon, authenticated;
grant execute on function public.record_completed_fulfillment_settlement()
to service_role;

drop trigger if exists order_fulfillment_settlement_trigger
  on public.order_fulfillments;
create trigger order_fulfillment_settlement_trigger
after insert or update of status on public.order_fulfillments
for each row execute function public.record_completed_fulfillment_settlement();

create or replace function public.record_succeeded_refund_settlement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_store_id uuid;
  v_fulfillment_id uuid;
  v_commission_rate numeric(7,6);
  v_commission_refund numeric(12,2);
  v_completed_at timestamptz;
begin
  if new.status <> 'succeeded'
    or (tg_op = 'UPDATE' and old.status = 'succeeded') then
    return new;
  end if;

  select request.store_id,
         request.fulfillment_id,
         coalesce(
           (
             select nullif(entry.metadata->>'commission_rate', '')::numeric
             from public.store_settlement_entries entry
             where entry.fulfillment_id = request.fulfillment_id
               and entry.entry_type = 'sale'
             order by entry.created_at asc
             limit 1
           ),
           store.commission_rate
         )
  into v_store_id, v_fulfillment_id, v_commission_rate
  from public.after_sale_requests request
  join public.stores store on store.id = request.store_id
  where request.id = new.after_sale_id;

  if not found or new.amount <= 0 then
    return new;
  end if;

  v_completed_at := coalesce(new.completed_at, now());
  v_commission_refund := round(new.amount * v_commission_rate, 2);

  insert into public.store_settlement_entries (
    store_id, order_id, fulfillment_id, after_sale_id, payment_refund_id,
    entry_type, amount, currency, available_at, source_event_key,
    description, metadata, created_at
  ) values (
    v_store_id, new.order_id, v_fulfillment_id, new.after_sale_id, new.id,
    'refund', -new.amount, new.currency, v_completed_at,
    'refund:' || new.id::text || ':principal',
    '支付退款冲销销售收入',
    jsonb_build_object('provider', new.provider, 'provider_refund_id', new.provider_refund_id),
    v_completed_at
  ) on conflict (source_event_key) do nothing;

  if v_commission_refund > 0 then
    insert into public.store_settlement_entries (
      store_id, order_id, fulfillment_id, after_sale_id, payment_refund_id,
      entry_type, amount, currency, available_at, source_event_key,
      description, metadata, created_at
    ) values (
      v_store_id, new.order_id, v_fulfillment_id, new.after_sale_id, new.id,
      'commission_refund', v_commission_refund, new.currency, v_completed_at,
      'refund:' || new.id::text || ':commission',
      '退款对应佣金返还',
      jsonb_build_object('commission_rate', v_commission_rate, 'refund_amount', new.amount),
      v_completed_at
    ) on conflict (source_event_key) do nothing;
  end if;

  return new;
end;
$$;

revoke all on function public.record_succeeded_refund_settlement()
from public, anon, authenticated;
grant execute on function public.record_succeeded_refund_settlement()
to service_role;

drop trigger if exists payment_refund_settlement_trigger
  on public.payment_refunds;
create trigger payment_refund_settlement_trigger
after insert or update of status on public.payment_refunds
for each row execute function public.record_succeeded_refund_settlement();

-- Backfill completed fulfillments without replaying application actions.
insert into public.store_settlement_entries (
  store_id, order_id, fulfillment_id, entry_type, amount, currency,
  available_at, source_event_key, description, metadata, created_at
)
select fulfillment.store_id,
       fulfillment.order_id,
       fulfillment.id,
       'sale',
       fulfillment.subtotal,
       orders.currency,
       coalesce(fulfillment.completed_at, fulfillment.updated_at)
         + pg_catalog.make_interval(days => store.settlement_delay_days),
       'fulfillment:' || fulfillment.id::text || ':sale',
       '履约完成销售收入',
       jsonb_build_object('commission_rate', store.commission_rate, 'settlement_delay_days', store.settlement_delay_days),
       coalesce(fulfillment.completed_at, fulfillment.updated_at)
from public.order_fulfillments fulfillment
join public.stores store on store.id = fulfillment.store_id
join public.orders orders on orders.id = fulfillment.order_id
where fulfillment.status = 'completed'
  and fulfillment.subtotal > 0
on conflict (source_event_key) do nothing;

insert into public.store_settlement_entries (
  store_id, order_id, fulfillment_id, entry_type, amount, currency,
  available_at, source_event_key, description, metadata, created_at
)
select fulfillment.store_id,
       fulfillment.order_id,
       fulfillment.id,
       'commission',
       -round(fulfillment.subtotal * store.commission_rate, 2),
       orders.currency,
       coalesce(fulfillment.completed_at, fulfillment.updated_at)
         + pg_catalog.make_interval(days => store.settlement_delay_days),
       'fulfillment:' || fulfillment.id::text || ':commission',
       '平台服务佣金',
       jsonb_build_object('commission_rate', store.commission_rate, 'gross_amount', fulfillment.subtotal),
       coalesce(fulfillment.completed_at, fulfillment.updated_at)
from public.order_fulfillments fulfillment
join public.stores store on store.id = fulfillment.store_id
join public.orders orders on orders.id = fulfillment.order_id
where fulfillment.status = 'completed'
  and round(fulfillment.subtotal * store.commission_rate, 2) > 0
on conflict (source_event_key) do nothing;

insert into public.store_settlement_entries (
  store_id, order_id, fulfillment_id, after_sale_id, payment_refund_id,
  entry_type, amount, currency, available_at, source_event_key,
  description, metadata, created_at
)
select request.store_id,
       refund.order_id,
       request.fulfillment_id,
       request.id,
       refund.id,
       'refund',
       -refund.amount,
       refund.currency,
       coalesce(refund.completed_at, refund.updated_at),
       'refund:' || refund.id::text || ':principal',
       '支付退款冲销销售收入',
       jsonb_build_object('provider', refund.provider, 'provider_refund_id', refund.provider_refund_id),
       coalesce(refund.completed_at, refund.updated_at)
from public.payment_refunds refund
join public.after_sale_requests request on request.id = refund.after_sale_id
where refund.status = 'succeeded'
  and refund.amount > 0
on conflict (source_event_key) do nothing;

insert into public.store_settlement_entries (
  store_id, order_id, fulfillment_id, after_sale_id, payment_refund_id,
  entry_type, amount, currency, available_at, source_event_key,
  description, metadata, created_at
)
select request.store_id,
       refund.order_id,
       request.fulfillment_id,
       request.id,
       refund.id,
       'commission_refund',
       round(refund.amount * coalesce(
         (
           select nullif(entry.metadata->>'commission_rate', '')::numeric
           from public.store_settlement_entries entry
           where entry.fulfillment_id = request.fulfillment_id
             and entry.entry_type = 'sale'
           order by entry.created_at asc
           limit 1
         ),
         store.commission_rate
       ), 2),
       refund.currency,
       coalesce(refund.completed_at, refund.updated_at),
       'refund:' || refund.id::text || ':commission',
       '退款对应佣金返还',
       jsonb_build_object('refund_amount', refund.amount),
       coalesce(refund.completed_at, refund.updated_at)
from public.payment_refunds refund
join public.after_sale_requests request on request.id = refund.after_sale_id
join public.stores store on store.id = request.store_id
where refund.status = 'succeeded'
  and round(refund.amount * coalesce(
    (
      select nullif(entry.metadata->>'commission_rate', '')::numeric
      from public.store_settlement_entries entry
      where entry.fulfillment_id = request.fulfillment_id
        and entry.entry_type = 'sale'
      order by entry.created_at asc
      limit 1
    ),
    store.commission_rate
  ), 2) > 0
on conflict (source_event_key) do nothing;

comment on column public.stores.commission_rate is
  'Platform commission ratio. Defaults to zero until an explicit commercial policy is configured.';
comment on column public.stores.settlement_delay_days is
  'Delay between fulfillment completion and funds becoming available.';
comment on table public.store_settlement_entries is
  'Immutable signed merchant ledger. Positive amounts increase merchant balance; negative amounts reduce it.';
