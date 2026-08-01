-- Complete the merchant qualification lifecycle. Existing active stores receive
-- a short, explicit migration grace period so operators can replace legacy
-- review records with real qualification details without silently bypassing the
-- new runtime checks.

alter table public.stores
  add column if not exists qualification_type text,
  add column if not exists qualification_number text,
  add column if not exists qualification_verified_at timestamptz,
  add column if not exists qualification_updated_by uuid references public.profiles(id) on delete set null;

alter table public.store_governance_events
  add column if not exists metadata jsonb not null default '{}'::jsonb;

alter table public.store_governance_events
  drop constraint if exists store_governance_events_action_check;
alter table public.store_governance_events
  add constraint store_governance_events_action_check
  check (action in ('approve','reject','disable','restore','qualification_update'));

update public.stores
set qualification_type = 'legacy_review',
    qualification_number = 'LEGACY-' || left(id::text, 8),
    qualification_expires_at = now() + interval '90 days',
    qualification_verified_at = coalesce(reviewed_at, updated_at, created_at),
    updated_at = now()
where status = 'active' and qualification_expires_at is null;

create or replace function public.enforce_store_activation_qualification()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.status = 'active'
    and (tg_op = 'INSERT' or old.status is distinct from 'active')
    and (new.qualification_expires_at is null or new.qualification_expires_at <= now()) then
    raise exception using errcode='P0001', message='STORE_QUALIFICATION_REQUIRED';
  end if;
  return new;
end;
$$;

drop trigger if exists stores_activation_qualification_trigger on public.stores;
create trigger stores_activation_qualification_trigger
before insert or update of status on public.stores
for each row execute function public.enforce_store_activation_qualification();

create or replace function public.update_store_qualification_idempotent(
  p_store_id uuid,
  p_actor_id uuid,
  p_qualification_type text,
  p_qualification_number text,
  p_expires_at timestamptz,
  p_reason text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_store public.stores%rowtype;
  v_existing public.store_governance_events%rowtype;
  v_type text := left(btrim(coalesce(p_qualification_type, '')), 80);
  v_number text := left(btrim(coalesce(p_qualification_number, '')), 120);
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
  v_now timestamptz := now();
begin
  if p_actor_id is null or btrim(coalesce(p_source_event_key, '')) = '' then
    raise exception '操作人和幂等键不能为空';
  end if;
  if char_length(v_type) < 2 or char_length(v_number) < 4
    or char_length(v_reason) < 4 or p_expires_at is null or p_expires_at <= v_now then
    raise exception using errcode='22023', message='STORE_QUALIFICATION_INVALID';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key, 0));
  select * into v_existing from public.store_governance_events
  where source_event_key = p_source_event_key;
  if found then
    if v_existing.store_id is distinct from p_store_id or v_existing.action is distinct from 'qualification_update' then
      raise exception using errcode='P0001', message='STORE_QUALIFICATION_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.store_id;
  end if;

  select * into v_store from public.stores where id = p_store_id for update;
  if not found then raise exception '店铺不存在'; end if;

  update public.stores set
    qualification_type = v_type,
    qualification_number = v_number,
    qualification_expires_at = p_expires_at,
    qualification_verified_at = v_now,
    qualification_updated_by = p_actor_id,
    updated_at = v_now
  where id = p_store_id;

  insert into public.store_governance_events(
    store_id, actor_id, action, from_status, to_status, reason,
    source_event_key, metadata
  ) values (
    p_store_id, p_actor_id, 'qualification_update', v_store.status, v_store.status,
    v_reason, p_source_event_key,
    jsonb_build_object(
      'before', jsonb_build_object(
        'qualification_type',v_store.qualification_type,
        'qualification_number',v_store.qualification_number,
        'qualification_expires_at',v_store.qualification_expires_at
      ),
      'after', jsonb_build_object(
        'qualification_type',v_type,
        'qualification_number',v_number,
        'qualification_expires_at',p_expires_at
      )
    )
  );
  insert into public.platform_admin_audit_events(
    actor_id, permission, action, resource_type, resource_id, source_event_key,
    reason, before_state, after_state
  ) values (
    p_actor_id, 'platform.merchant.govern', 'store.qualification_update',
    'store', p_store_id::text, p_source_event_key || ':audit', v_reason,
    jsonb_build_object(
      'qualification_type',v_store.qualification_type,
      'qualification_number',v_store.qualification_number,
      'qualification_expires_at',v_store.qualification_expires_at
    ),
    jsonb_build_object(
      'qualification_type',v_type,
      'qualification_number',v_number,
      'qualification_expires_at',p_expires_at
    )
  );
  if v_store.owner_id is not null then
    insert into public.notifications(user_id,type,title,body,data)
    values(
      v_store.owner_id,
      'store_governance',
      '店铺资质有效期已更新',
      v_store.name || ' 的资质有效期已更新，请在商家后台留意续期时间。',
      jsonb_build_object(
        'store_id',p_store_id,
        'decision','qualification_update',
        'qualification_expires_at',p_expires_at
      )
    );
  end if;
  return p_store_id;
end;
$$;

create or replace function public.guard_order_item_store_qualification()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.product_id is not null and exists (
    select 1
    from public.products product
    join public.stores store on store.id = product.store_id
    where product.id = new.product_id
      and (
        product.status <> 'active'
        or store.status <> 'active'
        or store.qualification_expires_at is null
        or store.qualification_expires_at <= now()
      )
  ) then
    raise exception using errcode='P0001', message='STORE_QUALIFICATION_EXPIRED';
  end if;
  return new;
end;
$$;

drop trigger if exists order_items_store_qualification_trigger on public.order_items;
create trigger order_items_store_qualification_trigger
before insert or update of product_id, store_id on public.order_items
for each row execute function public.guard_order_item_store_qualification();

revoke all on function public.enforce_store_activation_qualification(),
  public.update_store_qualification_idempotent(uuid,uuid,text,text,timestamptz,text,text),
  public.guard_order_item_store_qualification()
from public, anon, authenticated, service_role;
grant execute on function public.enforce_store_activation_qualification() to service_role;
grant execute on function public.update_store_qualification_idempotent(uuid,uuid,text,text,timestamptz,text,text) to service_role;
grant execute on function public.guard_order_item_store_qualification() to service_role;

comment on column public.stores.qualification_expires_at is 'Server-enforced merchant qualification expiry; expired stores cannot operate or receive new order items.';
comment on function public.update_store_qualification_idempotent(uuid,uuid,text,text,timestamptz,text,text) is 'Atomically updates merchant qualification details and appends governance and platform audit history.';
