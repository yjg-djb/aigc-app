-- Establish platform RBAC, immutable administrator audit history, and
-- transactional merchant-governance transitions.

alter table public.stores
  add column if not exists qualification_expires_at timestamptz,
  add column if not exists suspension_reason text,
  add column if not exists suspended_at timestamptz,
  add column if not exists restored_at timestamptz;

create table if not exists public.platform_admin_role_assignments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in (
    'super_admin','merchant_reviewer','catalog_reviewer','catalog_operator',
    'order_operator','finance_operator','content_moderator','ai_operator','auditor'
  )),
  status text not null default 'active' check (status in ('active','revoked')),
  assigned_by uuid references public.profiles(id) on delete set null,
  reason text not null default '',
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (user_id, role)
);

create table if not exists public.platform_admin_audit_events (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  permission text not null,
  action text not null,
  resource_type text not null,
  resource_id text,
  source_event_key text not null unique,
  reason text not null default '',
  before_state jsonb not null default '{}'::jsonb,
  after_state jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.store_governance_events (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete restrict,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null check (action in ('approve','reject','disable','restore')),
  from_status text not null,
  to_status text not null,
  reason text not null default '',
  source_event_key text not null unique,
  created_at timestamptz not null default now()
);

create index if not exists platform_admin_roles_user_active_idx
  on public.platform_admin_role_assignments(user_id, status, expires_at);
create index if not exists platform_admin_audit_actor_created_idx
  on public.platform_admin_audit_events(actor_id, created_at desc);
create index if not exists platform_admin_audit_resource_created_idx
  on public.platform_admin_audit_events(resource_type, resource_id, created_at desc);
create index if not exists store_governance_events_store_created_idx
  on public.store_governance_events(store_id, created_at desc);
create index if not exists stores_qualification_expiry_idx
  on public.stores(qualification_expires_at)
  where qualification_expires_at is not null and status = 'active';

alter table public.platform_admin_role_assignments enable row level security;
alter table public.platform_admin_audit_events enable row level security;
alter table public.store_governance_events enable row level security;

revoke all on public.platform_admin_role_assignments,
  public.platform_admin_audit_events, public.store_governance_events
from public, anon, authenticated, service_role;
grant select, insert, update on public.platform_admin_role_assignments to service_role;
grant select, insert on public.platform_admin_audit_events, public.store_governance_events to service_role;

insert into public.platform_admin_role_assignments(user_id, role, reason)
select profile.id, 'super_admin', 'Backfilled from authenticated administrator metadata'
from public.profiles profile
join auth.users account on account.id = profile.id
where account.raw_app_meta_data ->> 'role' = 'admin'
on conflict (user_id, role) do nothing;

create or replace function public.prevent_platform_audit_mutation()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'PLATFORM_AUDIT_HISTORY_IMMUTABLE';
end;
$$;

drop trigger if exists platform_admin_audit_events_immutable_trigger on public.platform_admin_audit_events;
create trigger platform_admin_audit_events_immutable_trigger
before update or delete on public.platform_admin_audit_events
for each row execute function public.prevent_platform_audit_mutation();
drop trigger if exists store_governance_events_immutable_trigger on public.store_governance_events;
create trigger store_governance_events_immutable_trigger
before update or delete on public.store_governance_events
for each row execute function public.prevent_platform_audit_mutation();

create or replace function public.transition_store_governance_idempotent(
  p_store_id uuid,
  p_actor_id uuid,
  p_action text,
  p_reason text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_store public.stores%rowtype;
  v_existing public.store_governance_events%rowtype;
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
  v_to_status text;
  v_now timestamptz := now();
begin
  if p_actor_id is null or btrim(coalesce(p_source_event_key, '')) = '' then
    raise exception '操作人和幂等键不能为空';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key, 0));
  select * into v_existing from public.store_governance_events
  where source_event_key = p_source_event_key;
  if found then
    if v_existing.store_id is distinct from p_store_id or v_existing.action is distinct from p_action then
      raise exception using errcode='P0001', message='STORE_GOVERNANCE_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.store_id;
  end if;

  select * into v_store from public.stores where id = p_store_id for update;
  if not found then raise exception '店铺不存在'; end if;

  if p_action = 'approve' and v_store.status = 'pending' then
    v_to_status := 'active';
  elsif p_action = 'reject' and v_store.status = 'pending' and char_length(v_reason) >= 4 then
    v_to_status := 'rejected';
  elsif p_action = 'disable' and v_store.status = 'active' and char_length(v_reason) >= 4 then
    v_to_status := 'disabled';
  elsif p_action = 'restore' and v_store.status = 'disabled' and char_length(v_reason) >= 4 then
    v_to_status := 'active';
  else
    raise exception using errcode='P0001', message='STORE_GOVERNANCE_STATE_CONFLICT';
  end if;

  update public.stores set
    status = v_to_status,
    rejection_reason = case when p_action = 'reject' then v_reason else null end,
    suspension_reason = case when p_action = 'disable' then v_reason when p_action = 'restore' then null else suspension_reason end,
    suspended_at = case when p_action = 'disable' then v_now when p_action = 'restore' then null else suspended_at end,
    restored_at = case when p_action = 'restore' then v_now else restored_at end,
    reviewed_at = case when p_action in ('approve','reject') then v_now else reviewed_at end,
    reviewed_by = p_actor_id,
    updated_at = v_now
  where id = p_store_id;

  insert into public.store_governance_events(
    store_id, actor_id, action, from_status, to_status, reason, source_event_key
  ) values (
    p_store_id, p_actor_id, p_action, v_store.status, v_to_status, v_reason, p_source_event_key
  );
  insert into public.platform_admin_audit_events(
    actor_id, permission, action, resource_type, resource_id, source_event_key,
    reason, before_state, after_state
  ) values (
    p_actor_id,
    case when p_action in ('approve','reject') then 'platform.merchant.review' else 'platform.merchant.govern' end,
    'store.' || p_action, 'store', p_store_id::text, p_source_event_key || ':audit', v_reason,
    jsonb_build_object('status',v_store.status,'suspension_reason',v_store.suspension_reason),
    jsonb_build_object('status',v_to_status,'suspension_reason',case when p_action='disable' then v_reason else null end)
  );
  if v_store.owner_id is not null then
    insert into public.notifications(user_id,type,title,body,data)
    values(
      v_store.owner_id,
      'store_governance',
      case p_action
        when 'approve' then '店铺申请已通过'
        when 'reject' then '店铺申请需要修改'
        when 'disable' then '店铺已被平台停用'
        else '店铺已恢复营业'
      end,
      case when p_action = 'approve' then v_store.name || ' 已开通，可以开始管理商品。' else v_reason end,
      jsonb_build_object('store_id',p_store_id,'decision',p_action,'status',v_to_status)
    );
  end if;
  return p_store_id;
end;
$$;

revoke all on function public.prevent_platform_audit_mutation(),
  public.transition_store_governance_idempotent(uuid,uuid,text,text,text)
from public, anon, authenticated, service_role;
grant execute on function public.prevent_platform_audit_mutation() to service_role;
grant execute on function public.transition_store_governance_idempotent(uuid,uuid,text,text,text) to service_role;

comment on table public.platform_admin_role_assignments is 'Server-owned platform administrator role assignments.';
comment on table public.platform_admin_audit_events is 'Append-only audit history for platform administrator actions.';
comment on table public.store_governance_events is 'Append-only merchant review, suspension, and restoration history.';
