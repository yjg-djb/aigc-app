-- Complete the second platform-governance slice: administrator lifecycle,
-- idempotent batch product review, forced-offline actions, and merchant appeals.

alter table public.products
  add column if not exists governance_reason text,
  add column if not exists governed_at timestamptz,
  add column if not exists governed_by uuid references public.profiles(id) on delete set null;

alter table public.products drop constraint if exists products_status_check;
alter table public.products add constraint products_status_check
  check (status in ('draft','pending_review','active','rejected','archived','suspended'));

create table if not exists public.product_governance_appeals (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete restrict,
  store_id uuid not null references public.stores(id) on delete restrict,
  submitted_by uuid references public.profiles(id) on delete set null,
  reason text not null check (char_length(btrim(reason)) >= 4),
  status text not null default 'pending' check (status in ('pending','approved','rejected','withdrawn')),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  resolution_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists product_governance_appeals_one_pending_idx
  on public.product_governance_appeals(product_id) where status = 'pending';
create index if not exists product_governance_appeals_store_created_idx
  on public.product_governance_appeals(store_id, created_at desc);

create table if not exists public.product_governance_events (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete restrict,
  store_id uuid not null references public.stores(id) on delete restrict,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_role text not null check (actor_role in ('platform','merchant')),
  action text not null check (action in ('force_offline','restore','appeal_submit','appeal_reject')),
  from_status text not null,
  to_status text not null,
  reason text not null,
  source_event_key text not null unique,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists product_governance_events_product_created_idx
  on public.product_governance_events(product_id, created_at desc);

create table if not exists public.platform_admin_batch_actions (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null check (action in ('product_review_approve','product_review_reject')),
  idempotency_key uuid not null,
  request_fingerprint text not null,
  status text not null default 'running' check (status in ('running','completed','partial','failed')),
  total_count integer not null default 0 check (total_count between 0 and 50),
  succeeded_count integer not null default 0 check (succeeded_count >= 0),
  failed_count integer not null default 0 check (failed_count >= 0),
  input jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique(actor_id, idempotency_key)
);

create table if not exists public.platform_admin_batch_action_items (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.platform_admin_batch_actions(id) on delete restrict,
  resource_type text not null default 'product',
  resource_id uuid not null references public.products(id) on delete restrict,
  status text not null check (status in ('succeeded','failed')),
  error_message text,
  created_at timestamptz not null default now(),
  unique(batch_id, resource_id)
);

alter table public.product_governance_appeals enable row level security;
alter table public.product_governance_events enable row level security;
alter table public.platform_admin_batch_actions enable row level security;
alter table public.platform_admin_batch_action_items enable row level security;

revoke all on public.product_governance_appeals, public.product_governance_events,
  public.platform_admin_batch_actions, public.platform_admin_batch_action_items
from public, anon, authenticated, service_role;
grant select, insert, update on public.product_governance_appeals to service_role;
grant select, insert on public.product_governance_events to service_role;
grant select, insert, update on public.platform_admin_batch_actions to service_role;
grant select, insert on public.platform_admin_batch_action_items to service_role;

drop trigger if exists product_governance_events_immutable_trigger on public.product_governance_events;
create trigger product_governance_events_immutable_trigger
before update or delete on public.product_governance_events
for each row execute function public.prevent_platform_audit_mutation();

create or replace function public.change_platform_admin_role_idempotent(
  p_actor_id uuid,
  p_target_user_id uuid,
  p_role text,
  p_action text,
  p_reason text,
  p_expires_at timestamptz,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_assignment public.platform_admin_role_assignments%rowtype;
  v_existing public.platform_admin_audit_events%rowtype;
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
  v_assignment_id uuid;
begin
  if p_action not in ('assign','revoke') then raise exception '管理员角色操作不正确'; end if;
  if p_role not in ('super_admin','merchant_reviewer','catalog_reviewer','catalog_operator','order_operator','finance_operator','content_moderator','ai_operator','auditor') then raise exception '管理员角色不正确'; end if;
  if char_length(v_reason) < 4 then raise exception '请填写至少 4 个字符的操作原因'; end if;
  if p_action = 'assign' and p_expires_at is not null and p_expires_at <= now() then raise exception '角色到期时间必须晚于当前时间'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key, 0));
  select * into v_existing from public.platform_admin_audit_events where source_event_key = p_source_event_key;
  if found then
    if v_existing.action is distinct from ('admin_role.' || p_action)
      or v_existing.resource_id is distinct from p_target_user_id::text
      or v_existing.metadata ->> 'role' is distinct from p_role then
      raise exception using errcode='P0001', message='PLATFORM_ROLE_IDEMPOTENCY_CONFLICT';
    end if;
    return (v_existing.after_state ->> 'assignment_id')::uuid;
  end if;

  select * into v_assignment from public.platform_admin_role_assignments
  where user_id = p_target_user_id and role = p_role for update;

  if p_action = 'assign' then
    insert into public.platform_admin_role_assignments(user_id,role,status,assigned_by,reason,expires_at,revoked_at)
    values(p_target_user_id,p_role,'active',p_actor_id,v_reason,p_expires_at,null)
    on conflict(user_id,role) do update set
      status='active', assigned_by=excluded.assigned_by, reason=excluded.reason,
      expires_at=excluded.expires_at, revoked_at=null
    returning id into v_assignment_id;
  else
    if not found or v_assignment.status <> 'active' then raise exception using errcode='P0001', message='PLATFORM_ROLE_STATE_CONFLICT'; end if;
    if p_role = 'super_admin' and (
      select count(*) from public.platform_admin_role_assignments
      where role='super_admin' and status='active' and (expires_at is null or expires_at > now())
    ) <= 1 then raise exception '不能撤销最后一名有效超级管理员'; end if;
    update public.platform_admin_role_assignments set
      status='revoked', revoked_at=now(), reason=v_reason
    where id=v_assignment.id returning id into v_assignment_id;
  end if;

  insert into public.platform_admin_audit_events(
    actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata
  ) values(
    p_actor_id,'platform.roles.manage','admin_role.' || p_action,'platform_admin',p_target_user_id::text,p_source_event_key,v_reason,
    case when v_assignment.id is null then '{}'::jsonb else jsonb_build_object('assignment_id',v_assignment.id,'status',v_assignment.status,'expires_at',v_assignment.expires_at) end,
    jsonb_build_object('assignment_id',v_assignment_id,'status',case when p_action='assign' then 'active' else 'revoked' end,'expires_at',case when p_action='assign' then p_expires_at else v_assignment.expires_at end),
    jsonb_build_object('role',p_role)
  );
  return v_assignment_id;
end;
$$;

create or replace function public.review_product_versions_batch_idempotent(
  p_actor_id uuid,
  p_decision text,
  p_reason text,
  p_items jsonb,
  p_idempotency_key uuid,
  p_request_fingerprint text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_batch public.platform_admin_batch_actions%rowtype;
  v_item jsonb;
  v_total integer := jsonb_array_length(coalesce(p_items,'[]'::jsonb));
  v_succeeded integer := 0;
  v_failed integer := 0;
begin
  if p_decision not in ('approve','reject') then raise exception '审核决定不正确'; end if;
  if v_total < 1 or v_total > 50 then raise exception '单次批量审核数量必须为 1 至 50'; end if;
  if p_decision='reject' and char_length(btrim(coalesce(p_reason,''))) < 4 then raise exception '批量驳回时请填写明确原因'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_actor_id::text || p_idempotency_key::text, 0));
  select * into v_batch from public.platform_admin_batch_actions where actor_id=p_actor_id and idempotency_key=p_idempotency_key;
  if found then
    if v_batch.request_fingerprint <> p_request_fingerprint then raise exception using errcode='P0001', message='PRODUCT_BATCH_IDEMPOTENCY_CONFLICT'; end if;
    return v_batch.id;
  end if;

  insert into public.platform_admin_batch_actions(actor_id,action,idempotency_key,request_fingerprint,total_count,input)
  values(p_actor_id,'product_review_' || p_decision,p_idempotency_key,p_request_fingerprint,v_total,p_items)
  returning * into v_batch;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    begin
      perform public.review_product_version(
        (v_item->>'product_id')::uuid,(v_item->>'review_version_id')::uuid,p_decision,nullif(btrim(coalesce(p_reason,'')),''),p_actor_id
      );
      insert into public.platform_admin_batch_action_items(batch_id,resource_id,status)
      values(v_batch.id,(v_item->>'product_id')::uuid,'succeeded');
      v_succeeded := v_succeeded + 1;
    exception when others then
      insert into public.platform_admin_batch_action_items(batch_id,resource_id,status,error_message)
      values(v_batch.id,(v_item->>'product_id')::uuid,'failed',left(sqlerrm,500));
      v_failed := v_failed + 1;
    end;
  end loop;

  update public.platform_admin_batch_actions set
    status=case when v_failed=0 then 'completed' when v_succeeded=0 then 'failed' else 'partial' end,
    succeeded_count=v_succeeded, failed_count=v_failed, completed_at=now()
  where id=v_batch.id;
  insert into public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,after_state)
  values(p_actor_id,'platform.catalog.review','product_review.batch_' || p_decision,'product_batch',v_batch.id::text,p_idempotency_key::text,btrim(coalesce(p_reason,'')),jsonb_build_object('total',v_total,'succeeded',v_succeeded,'failed',v_failed));
  return v_batch.id;
end;
$$;

create or replace function public.transition_product_governance_idempotent(
  p_product_id uuid,
  p_actor_id uuid,
  p_action text,
  p_reason text,
  p_source_event_key text,
  p_appeal_id uuid default null
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_product public.products%rowtype;
  v_store public.stores%rowtype;
  v_existing public.product_governance_events%rowtype;
  v_appeal public.product_governance_appeals%rowtype;
  v_reason text := left(btrim(coalesce(p_reason,'')),500);
  v_to_status text;
begin
  if p_action not in ('force_offline','restore','appeal_reject') or char_length(v_reason) < 4 then raise exception '治理操作或原因不正确'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.product_governance_events where source_event_key=p_source_event_key;
  if found then
    if v_existing.product_id<>p_product_id or v_existing.action<>p_action then raise exception using errcode='P0001', message='PRODUCT_GOVERNANCE_IDEMPOTENCY_CONFLICT'; end if;
    return v_existing.product_id;
  end if;
  select * into v_product from public.products where id=p_product_id for update;
  if not found then raise exception '商品不存在'; end if;
  select * into v_store from public.stores where id=v_product.store_id;

  if p_action='force_offline' and v_product.status='active' then v_to_status := 'suspended';
  elsif p_action in ('restore','appeal_reject') and v_product.status='suspended' then
    v_to_status := case when p_action='restore' then 'active' else 'suspended' end;
    if p_appeal_id is not null then
      select * into v_appeal from public.product_governance_appeals where id=p_appeal_id and product_id=p_product_id for update;
      if not found or v_appeal.status<>'pending' then raise exception '申诉状态已变化，请刷新后重试'; end if;
      update public.product_governance_appeals set
        status=case when p_action='restore' then 'approved' else 'rejected' end,
        reviewed_by=p_actor_id,reviewed_at=now(),resolution_note=v_reason,updated_at=now()
      where id=p_appeal_id;
    end if;
  else raise exception using errcode='P0001', message='PRODUCT_GOVERNANCE_STATE_CONFLICT';
  end if;

  update public.products set status=v_to_status,governance_reason=case when p_action='force_offline' then v_reason when p_action='restore' then null else governance_reason end,governed_at=now(),governed_by=p_actor_id,updated_at=now() where id=p_product_id;
  insert into public.product_governance_events(product_id,store_id,actor_id,actor_role,action,from_status,to_status,reason,source_event_key,metadata)
  values(p_product_id,v_product.store_id,p_actor_id,'platform',p_action,v_product.status,v_to_status,v_reason,p_source_event_key,jsonb_build_object('appeal_id',p_appeal_id));
  insert into public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
  values(p_actor_id,'platform.catalog.manage','product.' || p_action,'product',p_product_id::text,p_source_event_key || ':audit',v_reason,jsonb_build_object('status',v_product.status),jsonb_build_object('status',v_to_status),jsonb_build_object('appeal_id',p_appeal_id));
  if v_store.owner_id is not null then insert into public.notifications(user_id,type,title,body,data) values(v_store.owner_id,'product_governance',case when p_action='force_offline' then '商品已被平台下架' when p_action='restore' then '商品已恢复上架' else '商品申诉未通过' end,v_reason,jsonb_build_object('product_id',p_product_id,'action',p_action,'status',v_to_status)); end if;
  return p_product_id;
end;
$$;

create or replace function public.submit_product_governance_appeal_idempotent(
  p_product_id uuid,
  p_store_id uuid,
  p_actor_id uuid,
  p_reason text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_product public.products%rowtype;
  v_store public.stores%rowtype;
  v_existing public.product_governance_events%rowtype;
  v_appeal_id uuid;
  v_reason text := left(btrim(coalesce(p_reason,'')),500);
begin
  if char_length(v_reason)<4 then raise exception '请填写至少 4 个字符的申诉说明'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.product_governance_events where source_event_key=p_source_event_key;
  if found then return (v_existing.metadata->>'appeal_id')::uuid; end if;
  select * into v_product from public.products where id=p_product_id and store_id=p_store_id for update;
  select * into v_store from public.stores where id=p_store_id;
  if v_product.id is null or v_product.status<>'suspended' or v_store.owner_id is distinct from p_actor_id then raise exception '当前商品不能提交申诉'; end if;
  insert into public.product_governance_appeals(product_id,store_id,submitted_by,reason)
  values(p_product_id,p_store_id,p_actor_id,v_reason) returning id into v_appeal_id;
  insert into public.product_governance_events(product_id,store_id,actor_id,actor_role,action,from_status,to_status,reason,source_event_key,metadata)
  values(p_product_id,p_store_id,p_actor_id,'merchant','appeal_submit','suspended','suspended',v_reason,p_source_event_key,jsonb_build_object('appeal_id',v_appeal_id));
  return v_appeal_id;
end;
$$;

revoke all on function public.change_platform_admin_role_idempotent(uuid,uuid,text,text,text,timestamptz,text),
  public.review_product_versions_batch_idempotent(uuid,text,text,jsonb,uuid,text),
  public.transition_product_governance_idempotent(uuid,uuid,text,text,text,uuid),
  public.submit_product_governance_appeal_idempotent(uuid,uuid,uuid,text,text)
from public, anon, authenticated, service_role;
grant execute on function public.change_platform_admin_role_idempotent(uuid,uuid,text,text,text,timestamptz,text),
  public.review_product_versions_batch_idempotent(uuid,text,text,jsonb,uuid,text),
  public.transition_product_governance_idempotent(uuid,uuid,text,text,text,uuid),
  public.submit_product_governance_appeal_idempotent(uuid,uuid,uuid,text,text)
to service_role;

comment on table public.product_governance_appeals is 'Merchant appeals for products forcibly removed by platform governance.';
comment on table public.product_governance_events is 'Append-only product governance and appeal history.';
comment on table public.platform_admin_batch_actions is 'Idempotent audit ledger for platform administrator batch actions.';
