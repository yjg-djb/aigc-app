alter table public.orders
  add column if not exists processing_at timestamptz,
  add column if not exists shipped_at timestamptz,
  add column if not exists completed_at timestamptz,
  add column if not exists cancelled_at timestamptz,
  add column if not exists refunded_at timestamptz,
  add column if not exists tracking_carrier text,
  add column if not exists tracking_no text,
  add column if not exists admin_note text not null default '',
  add column if not exists status_updated_by uuid;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.orders'::regclass
      and conname = 'orders_status_updated_by_fkey'
  ) then
    alter table public.orders
      add constraint orders_status_updated_by_fkey
      foreign key (status_updated_by) references public.profiles(id) on delete set null;
  end if;
end
$$;

alter table public.orders
  drop constraint if exists orders_status_payment_consistency_check,
  drop constraint if exists orders_tracking_required_check;

alter table public.orders
  add constraint orders_status_payment_consistency_check
  check (
    (status = 'pending_payment' and payment_status in ('unpaid', 'failed'))
    or (status in ('paid', 'processing', 'shipped', 'completed') and payment_status = 'paid')
    or (status = 'cancelled' and payment_status in ('unpaid', 'refunded'))
    or (status = 'refunded' and payment_status = 'refunded')
  ) not valid,
  add constraint orders_tracking_required_check
  check (
    status not in ('shipped', 'completed')
    or (
      char_length(btrim(coalesce(tracking_carrier, ''))) between 2 and 50
      and char_length(btrim(coalesce(tracking_no, ''))) between 5 and 100
    )
  ) not valid;

alter table public.orders
  validate constraint orders_status_payment_consistency_check;

alter table public.orders
  validate constraint orders_tracking_required_check;

create index if not exists orders_fulfillment_queue_idx
  on public.orders (created_at asc)
  where status in ('paid', 'processing', 'shipped');

create index if not exists orders_status_updated_by_idx
  on public.orders (status_updated_by)
  where status_updated_by is not null;

comment on column public.orders.processing_at is 'Time platform fulfillment started.';
comment on column public.orders.shipped_at is 'Time the order was handed to the carrier.';
comment on column public.orders.completed_at is 'Time fulfillment completed.';
comment on column public.orders.cancelled_at is 'Time an unpaid order was cancelled.';
comment on column public.orders.refunded_at is 'Time a paid order was recorded as refunded.';
comment on column public.orders.status_updated_by is 'Platform administrator profile that performed the latest fulfillment transition.';
