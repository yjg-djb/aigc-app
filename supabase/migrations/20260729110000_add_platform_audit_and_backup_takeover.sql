-- Close the platform-governance loop with searchable audit indexes and a
-- pre-authorized, one-time backup administrator takeover workflow.

create index if not exists platform_admin_audit_permission_created_idx
  on public.platform_admin_audit_events(permission, created_at desc, id desc);
create index if not exists platform_admin_audit_action_created_idx
  on public.platform_admin_audit_events(action, created_at desc, id desc);
create index if not exists platform_admin_audit_cursor_idx
  on public.platform_admin_audit_events(created_at desc, id desc);

create table if not exists public.platform_admin_takeover_plans (
  id uuid primary key default gen_random_uuid(),
  candidate_user_id uuid not null references public.profiles(id) on delete restrict,
  status text not null default 'armed' check (status in ('armed','activated','revoked')),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  token_last4 text not null check (token_last4 ~ '^[A-Za-z0-9_-]{4}$'),
  created_by uuid not null references public.profiles(id) on delete restrict,
  reason text not null check (char_length(btrim(reason)) between 4 and 500),
  expires_at timestamptz not null,
  source_event_key text not null unique,
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  activated_by uuid references public.profiles(id) on delete restrict,
  activation_event_key text unique,
  revoked_at timestamptz,
  revoked_by uuid references public.profiles(id) on delete restrict
);

create unique index if not exists platform_admin_takeover_one_armed_candidate_idx
  on public.platform_admin_takeover_plans(candidate_user_id) where status = 'armed';
create index if not exists platform_admin_takeover_candidate_status_idx
  on public.platform_admin_takeover_plans(candidate_user_id, status, expires_at desc);
create index if not exists platform_admin_takeover_status_expiry_idx
  on public.platform_admin_takeover_plans(status, expires_at);

alter table public.platform_admin_takeover_plans enable row level security;
revoke all on public.platform_admin_takeover_plans from public, anon, authenticated, service_role;
grant select, insert, update on public.platform_admin_takeover_plans to service_role;

create or replace function public.create_platform_admin_takeover_plan_idempotent(
  p_actor_id uuid,
  p_candidate_user_id uuid,
  p_token_hash text,
  p_token_last4 text,
  p_reason text,
  p_expires_at timestamptz,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_plan public.platform_admin_takeover_plans%rowtype;
  v_existing public.platform_admin_audit_events%rowtype;
  v_reason text := left(btrim(coalesce(p_reason,'')),500);
begin
  if p_actor_id = p_candidate_user_id then raise exception '备用接管人不能是当前操作者本人'; end if;
  if char_length(v_reason) < 4 then raise exception '请填写至少 4 个字符的接管授权原因'; end if;
  if p_token_hash !~ '^[0-9a-f]{64}$' or p_token_last4 !~ '^[A-Za-z0-9_-]{4}$' then raise exception '接管凭证摘要不正确'; end if;
  if p_expires_at <= now() + interval '15 minutes' or p_expires_at > now() + interval '30 days' then raise exception '接管计划有效期必须在 15 分钟至 30 天之间'; end if;
  if not exists(
    select 1 from public.platform_admin_role_assignments
    where user_id=p_actor_id and role='super_admin' and status='active'
      and (expires_at is null or expires_at > now())
  ) then raise exception '只有有效超级管理员可以创建备用接管计划'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.platform_admin_audit_events where source_event_key=p_source_event_key;
  if found then
    if v_existing.action <> 'backup_takeover.arm'
      or v_existing.resource_id is distinct from p_candidate_user_id::text
      or v_existing.metadata ->> 'token_last4' is distinct from p_token_last4 then
      raise exception using errcode='P0001', message='BACKUP_TAKEOVER_IDEMPOTENCY_CONFLICT';
    end if;
    select * into v_plan from public.platform_admin_takeover_plans
    where id=(v_existing.after_state ->> 'plan_id')::uuid;
    if not found or v_plan.token_hash is distinct from p_token_hash then
      raise exception using errcode='P0001', message='BACKUP_TAKEOVER_IDEMPOTENCY_CONFLICT';
    end if;
    return v_plan.id;
  end if;

  if exists(
    select 1 from public.platform_admin_takeover_plans
    where candidate_user_id=p_candidate_user_id and status='armed'
  ) then raise exception using errcode='P0001', message='BACKUP_TAKEOVER_ALREADY_ARMED'; end if;

  insert into public.platform_admin_takeover_plans(
    candidate_user_id,token_hash,token_last4,created_by,reason,expires_at,source_event_key
  ) values(
    p_candidate_user_id,p_token_hash,p_token_last4,p_actor_id,v_reason,p_expires_at,p_source_event_key
  ) returning * into v_plan;

  insert into public.platform_admin_audit_events(
    actor_id,permission,action,resource_type,resource_id,source_event_key,reason,after_state,metadata
  ) values(
    p_actor_id,'platform.roles.manage','backup_takeover.arm','backup_takeover',p_candidate_user_id::text,
    p_source_event_key,v_reason,jsonb_build_object('plan_id',v_plan.id,'status',v_plan.status,'expires_at',v_plan.expires_at),
    jsonb_build_object('token_last4',p_token_last4)
  );
  return v_plan.id;
end;
$$;

create or replace function public.revoke_platform_admin_takeover_plan_idempotent(
  p_actor_id uuid,
  p_plan_id uuid,
  p_reason text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_plan public.platform_admin_takeover_plans%rowtype;
  v_existing public.platform_admin_audit_events%rowtype;
  v_reason text := left(btrim(coalesce(p_reason,'')),500);
begin
  if char_length(v_reason) < 4 then raise exception '请填写至少 4 个字符的撤销原因'; end if;
  if not exists(
    select 1 from public.platform_admin_role_assignments
    where user_id=p_actor_id and role='super_admin' and status='active'
      and (expires_at is null or expires_at > now())
  ) then raise exception '只有有效超级管理员可以撤销备用接管计划'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.platform_admin_audit_events where source_event_key=p_source_event_key;
  if found then
    if v_existing.action <> 'backup_takeover.revoke' or v_existing.resource_id is distinct from p_plan_id::text then
      raise exception using errcode='P0001', message='BACKUP_TAKEOVER_IDEMPOTENCY_CONFLICT';
    end if;
    return p_plan_id;
  end if;

  select * into v_plan from public.platform_admin_takeover_plans where id=p_plan_id for update;
  if not found or v_plan.status <> 'armed' then raise exception using errcode='P0001', message='BACKUP_TAKEOVER_STATE_CONFLICT'; end if;
  update public.platform_admin_takeover_plans set status='revoked',revoked_at=now(),revoked_by=p_actor_id where id=p_plan_id;
  insert into public.platform_admin_audit_events(
    actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state
  ) values(
    p_actor_id,'platform.roles.manage','backup_takeover.revoke','backup_takeover',p_plan_id::text,p_source_event_key,v_reason,
    jsonb_build_object('status',v_plan.status,'candidate_user_id',v_plan.candidate_user_id,'expires_at',v_plan.expires_at),
    jsonb_build_object('status','revoked')
  );
  return p_plan_id;
end;
$$;

create or replace function public.activate_platform_admin_takeover_idempotent(
  p_candidate_user_id uuid,
  p_token_hash text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_plan public.platform_admin_takeover_plans%rowtype;
  v_assignment_id uuid;
  v_existing public.platform_admin_audit_events%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.platform_admin_audit_events where source_event_key=p_source_event_key;
  if found then
    if v_existing.action <> 'backup_takeover.activate' or v_existing.actor_id is distinct from p_candidate_user_id then
      raise exception using errcode='P0001', message='BACKUP_TAKEOVER_IDEMPOTENCY_CONFLICT';
    end if;
    return (v_existing.after_state ->> 'assignment_id')::uuid;
  end if;

  select * into v_plan from public.platform_admin_takeover_plans
  where candidate_user_id=p_candidate_user_id and token_hash=p_token_hash for update;
  if not found then raise exception using errcode='P0001', message='BACKUP_TAKEOVER_CREDENTIAL_INVALID'; end if;
  if v_plan.status <> 'armed' or v_plan.expires_at <= now() then raise exception using errcode='P0001', message='BACKUP_TAKEOVER_NOT_AVAILABLE'; end if;

  insert into public.platform_admin_role_assignments(user_id,role,status,assigned_by,reason,expires_at,revoked_at)
  values(p_candidate_user_id,'super_admin','active',p_candidate_user_id,'备用管理员一次性接管',null,null)
  on conflict(user_id,role) do update set
    status='active',assigned_by=excluded.assigned_by,reason=excluded.reason,expires_at=null,revoked_at=null
  returning id into v_assignment_id;

  update public.platform_admin_takeover_plans set
    status='activated',activated_at=now(),activated_by=p_candidate_user_id,activation_event_key=p_source_event_key
  where id=v_plan.id;
  insert into public.platform_admin_audit_events(
    actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata
  ) values(
    p_candidate_user_id,'platform.roles.takeover','backup_takeover.activate','backup_takeover',v_plan.id::text,
    p_source_event_key,v_plan.reason,jsonb_build_object('status','armed','expires_at',v_plan.expires_at),
    jsonb_build_object('status','activated','assignment_id',v_assignment_id),jsonb_build_object('token_last4',v_plan.token_last4)
  );
  return v_assignment_id;
end;
$$;

revoke all on function public.create_platform_admin_takeover_plan_idempotent(uuid,uuid,text,text,text,timestamptz,text),
  public.revoke_platform_admin_takeover_plan_idempotent(uuid,uuid,text,text),
  public.activate_platform_admin_takeover_idempotent(uuid,text,text)
from public, anon, authenticated;
grant execute on function public.create_platform_admin_takeover_plan_idempotent(uuid,uuid,text,text,text,timestamptz,text),
  public.revoke_platform_admin_takeover_plan_idempotent(uuid,uuid,text,text),
  public.activate_platform_admin_takeover_idempotent(uuid,text,text)
to service_role;

comment on table public.platform_admin_takeover_plans is 'Server-only, one-time backup administrator takeover plans; token plaintext is never stored.';
