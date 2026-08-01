-- Add store production nodes, separated note audiences, immutable workflow history,
-- and server-owned batch execution ledgers.

alter table public.order_fulfillments
  add column if not exists production_stage text not null default 'awaiting_materials',
  add column if not exists consumer_note text not null default '',
  add column if not exists materials_ready_at timestamptz,
  add column if not exists production_started_at timestamptz,
  add column if not exists quality_check_started_at timestamptz,
  add column if not exists ready_to_ship_at timestamptz;

alter table public.order_fulfillments
  drop constraint if exists order_fulfillments_production_stage_check;
alter table public.order_fulfillments
  add constraint order_fulfillments_production_stage_check check (
    production_stage in (
      'awaiting_materials','materials_ready','in_production','quality_check',
      'ready_to_ship','shipped','completed','cancelled','refunded'
    )
  );

update public.order_fulfillments
set production_stage = case status
  when 'paid' then 'awaiting_materials'
  when 'processing' then 'in_production'
  when 'shipped' then 'shipped'
  when 'completed' then 'completed'
  when 'cancelled' then 'cancelled'
  when 'refunded' then 'refunded'
  else production_stage
end,
production_started_at = case when status = 'processing' then coalesce(production_started_at, processing_at, updated_at) else production_started_at end,
ready_to_ship_at = case when status = 'shipped' then coalesce(ready_to_ship_at, shipped_at, updated_at) else ready_to_ship_at end;

create table if not exists public.fulfillment_production_events (
  id uuid primary key default gen_random_uuid(),
  fulfillment_id uuid not null references public.order_fulfillments(id) on delete restrict,
  order_id uuid not null references public.orders(id) on delete restrict,
  store_id uuid not null references public.stores(id) on delete restrict,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  from_status text not null,
  to_status text not null,
  from_stage text not null,
  to_stage text not null,
  source_event_key text not null unique,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.fulfillment_notes (
  id uuid primary key default gen_random_uuid(),
  fulfillment_id uuid not null references public.order_fulfillments(id) on delete restrict,
  order_id uuid not null references public.orders(id) on delete restrict,
  store_id uuid not null references public.stores(id) on delete restrict,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_role text not null check (actor_role in ('merchant','platform')),
  audience text not null check (audience in ('consumer','merchant_internal','platform_internal')),
  body text not null check (char_length(body) between 1 and 500),
  source_event_key text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.merchant_fulfillment_tasks (
  id uuid primary key default gen_random_uuid(),
  task_no text not null unique,
  store_id uuid not null references public.stores(id) on delete restrict,
  created_by uuid references public.profiles(id) on delete set null,
  action text not null check (action in ('mark_materials_ready','start_processing','start_quality_check','mark_ready_to_ship','ship','complete')),
  status text not null default 'running' check (status in ('running','completed','partial','failed')),
  input jsonb not null default '{}'::jsonb,
  total_items integer not null default 0 check (total_items between 1 and 100),
  succeeded_items integer not null default 0 check (succeeded_items >= 0),
  failed_items integer not null default 0 check (failed_items >= 0),
  idempotency_key uuid not null,
  request_fingerprint text not null check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (store_id, idempotency_key)
);

create table if not exists public.merchant_fulfillment_task_items (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.merchant_fulfillment_tasks(id) on delete restrict,
  fulfillment_id uuid not null references public.order_fulfillments(id) on delete restrict,
  order_no text not null,
  status text not null default 'pending' check (status in ('pending','succeeded','failed','skipped')),
  from_stage text,
  to_stage text,
  error_code text,
  error_message text,
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (task_id, fulfillment_id)
);

create index if not exists fulfillment_production_events_fulfillment_idx
  on public.fulfillment_production_events(fulfillment_id, created_at desc);
create index if not exists fulfillment_notes_fulfillment_audience_idx
  on public.fulfillment_notes(fulfillment_id, audience, created_at desc);
create index if not exists merchant_fulfillment_tasks_store_created_idx
  on public.merchant_fulfillment_tasks(store_id, created_at desc);
create index if not exists merchant_fulfillment_task_items_task_idx
  on public.merchant_fulfillment_task_items(task_id, created_at);

alter table public.fulfillment_production_events enable row level security;
alter table public.fulfillment_notes enable row level security;
alter table public.merchant_fulfillment_tasks enable row level security;
alter table public.merchant_fulfillment_task_items enable row level security;

revoke all on public.fulfillment_production_events, public.fulfillment_notes,
  public.merchant_fulfillment_tasks, public.merchant_fulfillment_task_items
from public, anon, authenticated, service_role;
grant select, insert on public.fulfillment_production_events, public.fulfillment_notes to service_role;
grant select, insert, update on public.merchant_fulfillment_tasks, public.merchant_fulfillment_task_items to service_role;

create or replace function public.prevent_fulfillment_history_mutation()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'FULFILLMENT_HISTORY_IMMUTABLE';
end;
$$;

drop trigger if exists fulfillment_production_events_immutable_trigger on public.fulfillment_production_events;
create trigger fulfillment_production_events_immutable_trigger
before update or delete on public.fulfillment_production_events
for each row execute function public.prevent_fulfillment_history_mutation();
drop trigger if exists fulfillment_notes_immutable_trigger on public.fulfillment_notes;
create trigger fulfillment_notes_immutable_trigger
before update or delete on public.fulfillment_notes
for each row execute function public.prevent_fulfillment_history_mutation();

create or replace function public.sync_fulfillment_production_stage()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.production_stage := case new.status
      when 'processing' then 'in_production'
      when 'shipped' then 'shipped'
      when 'completed' then 'completed'
      when 'cancelled' then 'cancelled'
      when 'refunded' then 'refunded'
      else coalesce(new.production_stage, 'awaiting_materials')
    end;
  elsif new.status is distinct from old.status then
    if new.status = 'paid' then new.production_stage := 'awaiting_materials'; end if;
    if new.status = 'processing' and old.status <> 'processing' then
      new.production_stage := case when new.production_stage = 'materials_ready' then 'materials_ready' else 'in_production' end;
      new.production_started_at := coalesce(new.production_started_at, new.processing_at, now());
    end if;
    if new.status = 'shipped' then
      new.production_stage := 'shipped';
      new.ready_to_ship_at := coalesce(new.ready_to_ship_at, new.shipped_at, now());
    end if;
    if new.status = 'completed' then new.production_stage := 'completed'; end if;
    if new.status = 'cancelled' then new.production_stage := 'cancelled'; end if;
    if new.status = 'refunded' then new.production_stage := 'refunded'; end if;
  end if;
  return new;
end;
$$;

drop trigger if exists order_fulfillments_sync_production_stage on public.order_fulfillments;
create trigger order_fulfillments_sync_production_stage
before insert or update of status on public.order_fulfillments
for each row execute function public.sync_fulfillment_production_stage();

create or replace function public.transition_store_fulfillment_stage_idempotent(
  p_fulfillment_id uuid,
  p_store_id uuid,
  p_actor_id uuid,
  p_action text,
  p_idempotency_key uuid,
  p_request_fingerprint text,
  p_internal_note text default '',
  p_consumer_note text default '',
  p_tracking_carrier text default null,
  p_tracking_no text default null
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_existing private.order_action_idempotency%rowtype;
  v_fulfillment public.order_fulfillments%rowtype;
  v_order public.orders%rowtype;
  v_now timestamptz := now();
  v_internal_note text := left(btrim(coalesce(p_internal_note, '')), 500);
  v_consumer_note text := left(btrim(coalesce(p_consumer_note, '')), 500);
  v_carrier text := btrim(coalesce(p_tracking_carrier, ''));
  v_tracking_no text := btrim(coalesce(p_tracking_no, ''));
  v_from_stage text;
  v_to_stage text;
  v_to_status text;
  v_parent_status text;
begin
  if p_actor_id is null or p_idempotency_key is null then raise exception '操作人和幂等键不能为空'; end if;
  if p_request_fingerprint is null or p_request_fingerprint !~ '^[0-9a-f]{64}$' then raise exception '店铺履约请求指纹不正确'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_actor_id::text || ':' || p_idempotency_key::text, 0));
  select record.* into v_existing from private.order_action_idempotency record
  where record.actor_id = p_actor_id and record.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.request_fingerprint is distinct from p_request_fingerprint
      or v_existing.fulfillment_id is distinct from p_fulfillment_id
      or v_existing.order_id is not null
    then raise exception using errcode='P0001', message='ORDER_ACTION_IDEMPOTENCY_CONFLICT'; end if;
    return v_existing.fulfillment_id;
  end if;

  select orders.* into v_order from public.orders orders
  join public.order_fulfillments fulfillment on fulfillment.order_id = orders.id
  where fulfillment.id = p_fulfillment_id for update of orders;
  select * into v_fulfillment from public.order_fulfillments where id = p_fulfillment_id for update;
  if not found or v_fulfillment.store_id is distinct from p_store_id then raise exception '店铺履约单不存在'; end if;
  if v_order.payment_status <> 'paid' then raise exception '订单尚未付款，不能履约'; end if;
  v_from_stage := coalesce(v_fulfillment.production_stage,
    case v_fulfillment.status when 'processing' then 'in_production' else v_fulfillment.status end);

  if p_action = 'mark_materials_ready' and v_fulfillment.status = 'paid' and v_from_stage = 'awaiting_materials' then
    v_to_status := 'processing'; v_to_stage := 'materials_ready';
  elsif p_action = 'start_processing' and (
    (v_fulfillment.status = 'paid' and v_from_stage = 'awaiting_materials')
    or (v_fulfillment.status = 'processing' and v_from_stage = 'materials_ready')
  ) then
    v_to_status := 'processing'; v_to_stage := 'in_production';
  elsif p_action = 'start_quality_check' and v_fulfillment.status = 'processing' and v_from_stage = 'in_production' then
    v_to_status := 'processing'; v_to_stage := 'quality_check';
  elsif p_action = 'mark_ready_to_ship' and v_fulfillment.status = 'processing' and v_from_stage = 'quality_check' then
    v_to_status := 'processing'; v_to_stage := 'ready_to_ship';
  elsif p_action = 'ship' and v_fulfillment.status = 'processing' and v_from_stage = 'ready_to_ship' then
    if char_length(v_carrier) < 2 or char_length(v_tracking_no) < 5 then raise exception '请填写有效物流公司和运单号'; end if;
    v_to_status := 'shipped'; v_to_stage := 'shipped';
  elsif p_action = 'complete' and v_fulfillment.status = 'shipped' and v_from_stage = 'shipped' then
    v_to_status := 'completed'; v_to_stage := 'completed';
  else
    raise exception using errcode='P0001', message='FULFILLMENT_STAGE_CONFLICT';
  end if;

  update public.order_fulfillments set
    status=v_to_status,
    production_stage=v_to_stage,
    merchant_note=v_internal_note,
    consumer_note=v_consumer_note,
    processing_at=case when v_to_status = 'processing' then coalesce(processing_at, v_now) else processing_at end,
    materials_ready_at=case when v_to_stage = 'materials_ready' then coalesce(materials_ready_at, v_now) else materials_ready_at end,
    production_started_at=case when v_to_stage = 'in_production' then coalesce(production_started_at, v_now) else production_started_at end,
    quality_check_started_at=case when v_to_stage = 'quality_check' then coalesce(quality_check_started_at, v_now) else quality_check_started_at end,
    ready_to_ship_at=case when v_to_stage = 'ready_to_ship' then coalesce(ready_to_ship_at, v_now) else ready_to_ship_at end,
    shipped_at=case when v_to_status = 'shipped' then coalesce(shipped_at, v_now) else shipped_at end,
    completed_at=case when v_to_status = 'completed' then coalesce(completed_at, v_now) else completed_at end,
    tracking_carrier=case when p_action = 'ship' then v_carrier else tracking_carrier end,
    tracking_no=case when p_action = 'ship' then v_tracking_no else tracking_no end,
    status_updated_by=p_actor_id,
    updated_at=v_now
  where id=p_fulfillment_id;

  insert into public.fulfillment_production_events(
    fulfillment_id,order_id,store_id,actor_id,action,from_status,to_status,from_stage,to_stage,source_event_key,metadata
  ) values (
    p_fulfillment_id,v_order.id,p_store_id,p_actor_id,p_action,v_fulfillment.status,v_to_status,v_from_stage,v_to_stage,
    p_actor_id::text || ':' || p_idempotency_key::text || ':stage',
    jsonb_build_object('tracking_carrier',nullif(v_carrier,''),'tracking_no',nullif(v_tracking_no,''))
  );
  if v_consumer_note <> '' and v_consumer_note is distinct from v_fulfillment.consumer_note then
    insert into public.fulfillment_notes(fulfillment_id,order_id,store_id,actor_id,actor_role,audience,body,source_event_key)
    values(p_fulfillment_id,v_order.id,p_store_id,p_actor_id,'merchant','consumer',v_consumer_note,p_actor_id::text || ':' || p_idempotency_key::text || ':consumer');
  end if;
  if v_internal_note <> '' and v_internal_note is distinct from v_fulfillment.merchant_note then
    insert into public.fulfillment_notes(fulfillment_id,order_id,store_id,actor_id,actor_role,audience,body,source_event_key)
    values(p_fulfillment_id,v_order.id,p_store_id,p_actor_id,'merchant','merchant_internal',v_internal_note,p_actor_id::text || ':' || p_idempotency_key::text || ':merchant');
  end if;

  select case
    when bool_and(status = 'completed') then 'completed'
    when bool_and(status in ('shipped','completed')) then 'shipped'
    when bool_or(status in ('processing','shipped','completed')) then 'processing'
    when bool_and(status = 'paid') then 'paid'
    else v_order.status end into v_parent_status
  from public.order_fulfillments where order_id=v_order.id;
  update public.orders set
    status=v_parent_status,
    processing_at=case when v_parent_status in ('processing','shipped','completed') then coalesce(processing_at,v_now) else processing_at end,
    shipped_at=case when v_parent_status in ('shipped','completed') then coalesce(shipped_at,v_now) else shipped_at end,
    completed_at=case when v_parent_status='completed' then coalesce(completed_at,v_now) else completed_at end,
    tracking_carrier=case when p_action='ship' and (select count(*) from public.order_fulfillments where order_id=v_order.id)=1 then v_carrier else tracking_carrier end,
    tracking_no=case when p_action='ship' and (select count(*) from public.order_fulfillments where order_id=v_order.id)=1 then v_tracking_no else tracking_no end,
    status_updated_by=p_actor_id,updated_at=v_now
  where id=v_order.id;

  insert into public.notifications(user_id,type,title,body,data)
  values(v_order.user_id,'order_status',
    case p_action when 'ship' then '店铺订单已发货' when 'complete' then '店铺订单已完成' else '制作进度已更新' end,
    coalesce(nullif(v_consumer_note,''),v_fulfillment.store_name || '：' || v_to_stage),
    jsonb_build_object('order_id',v_order.id,'fulfillment_id',p_fulfillment_id,'production_stage',v_to_stage,'status',v_to_status));

  insert into private.order_action_idempotency(actor_id,idempotency_key,request_fingerprint,fulfillment_id)
  values(p_actor_id,p_idempotency_key,p_request_fingerprint,p_fulfillment_id);
  return p_fulfillment_id;
end;
$$;

revoke all on function public.prevent_fulfillment_history_mutation(),
  public.sync_fulfillment_production_stage(),
  public.transition_store_fulfillment_stage_idempotent(uuid,uuid,uuid,text,uuid,text,text,text,text,text)
from public, anon, authenticated, service_role;
grant execute on function public.prevent_fulfillment_history_mutation(),
  public.sync_fulfillment_production_stage() to service_role;
grant execute on function public.transition_store_fulfillment_stage_idempotent(uuid,uuid,uuid,text,uuid,text,text,text,text,text)
to service_role;

comment on column public.order_fulfillments.merchant_note is 'Merchant-internal note; never expose in consumer projections.';
comment on column public.order_fulfillments.consumer_note is 'Latest merchant progress note safe for the owning consumer.';
comment on table public.fulfillment_notes is 'Immutable audience-separated fulfillment note history.';
comment on table public.merchant_fulfillment_tasks is 'Server-owned idempotent batch fulfillment execution ledger.';
