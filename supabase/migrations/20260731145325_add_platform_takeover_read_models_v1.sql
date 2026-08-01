-- Versioned, server-only read boundaries for backup administrator takeover.
-- All projections deliberately exclude credential hashes, idempotency keys and
-- internal actor identifiers. List reads use a fixed checked time and stable
-- (created_at,id) keyset pagination.

create index if not exists platform_admin_takeover_keyset_v1_idx
  on public.platform_admin_takeover_plans(created_at desc,id desc);

create index if not exists platform_admin_takeover_status_keyset_v1_idx
  on public.platform_admin_takeover_plans(status,created_at desc,id desc)
  include (candidate_user_id,token_last4,expires_at);

create or replace function public.list_platform_admin_takeover_plans_v1(
  p_scope text,
  p_checked_at timestamptz,
  p_before_at timestamptz,
  p_before_id uuid,
  p_limit integer
) returns table(
  id uuid,
  candidate_user_id uuid,
  status text,
  token_last4 text,
  reason text,
  expires_at timestamptz,
  created_at timestamptz,
  activated_at timestamptz,
  revoked_at timestamptz,
  profile_summary jsonb
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_scope is null
    or p_scope not in ('all','available','expired','activated','revoked')
    or p_checked_at is null
    or p_limit is null or p_limit not between 1 and 51
    or ((p_before_at is null) <> (p_before_id is null)) then
    raise exception using errcode='22023',message='PLATFORM_TAKEOVER_LIST_QUERY_INVALID';
  end if;

  return query
  select
    plan.id,
    plan.candidate_user_id,
    plan.status,
    plan.token_last4,
    left(plan.reason,500),
    plan.expires_at,
    plan.created_at,
    plan.activated_at,
    plan.revoked_at,
    case when profile.id is null then null else jsonb_strip_nulls(jsonb_build_object(
      'display_name',nullif(left(btrim(profile.display_name),80),''),
      'avatar_url',nullif(left(btrim(profile.avatar_url),2048),'')
    )) end
  from public.platform_admin_takeover_plans plan
  left join public.profiles profile on profile.id=plan.candidate_user_id
  where (
      p_scope='all'
      or (p_scope='available' and plan.status='armed' and plan.expires_at > p_checked_at)
      or (p_scope='expired' and plan.status='armed' and plan.expires_at <= p_checked_at)
      or (p_scope='activated' and plan.status='activated')
      or (p_scope='revoked' and plan.status='revoked')
    )
    and (
      p_before_at is null
      or plan.created_at < p_before_at
      or (plan.created_at=p_before_at and plan.id < p_before_id)
    )
  order by plan.created_at desc,plan.id desc
  limit p_limit;
end;
$$;

create or replace function public.get_platform_admin_takeover_plan_v1(
  p_plan_id uuid
) returns table(
  id uuid,
  candidate_user_id uuid,
  status text,
  token_last4 text,
  reason text,
  expires_at timestamptz,
  created_at timestamptz,
  activated_at timestamptz,
  revoked_at timestamptz,
  profile_summary jsonb
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_plan_id is null then
    raise exception using errcode='22023',message='PLATFORM_TAKEOVER_DETAIL_QUERY_INVALID';
  end if;

  return query
  select
    plan.id,
    plan.candidate_user_id,
    plan.status,
    plan.token_last4,
    left(plan.reason,500),
    plan.expires_at,
    plan.created_at,
    plan.activated_at,
    plan.revoked_at,
    case when profile.id is null then null else jsonb_strip_nulls(jsonb_build_object(
      'display_name',nullif(left(btrim(profile.display_name),80),''),
      'avatar_url',nullif(left(btrim(profile.avatar_url),2048),'')
    )) end
  from public.platform_admin_takeover_plans plan
  left join public.profiles profile on profile.id=plan.candidate_user_id
  where plan.id=p_plan_id
  limit 1;
end;
$$;

create or replace function public.list_platform_admin_takeover_eligibility_v1(
  p_candidate_user_id uuid,
  p_checked_at timestamptz,
  p_limit integer
) returns table(
  id uuid,
  status text,
  token_last4 text,
  reason text,
  expires_at timestamptz,
  created_at timestamptz
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_candidate_user_id is null
    or p_checked_at is null
    or p_limit is null or p_limit not between 1 and 3 then
    raise exception using errcode='22023',message='PLATFORM_TAKEOVER_ELIGIBILITY_QUERY_INVALID';
  end if;

  return query
  select
    plan.id,
    plan.status,
    plan.token_last4,
    left(plan.reason,500),
    plan.expires_at,
    plan.created_at
  from public.platform_admin_takeover_plans plan
  where plan.candidate_user_id=p_candidate_user_id
    and plan.status='armed'
    and plan.expires_at > p_checked_at
  order by plan.created_at desc,plan.id desc
  limit p_limit;
end;
$$;

create or replace function public.activate_platform_admin_takeover_idempotent_v2(
  p_candidate_user_id uuid,
  p_token_hash text,
  p_source_event_key text
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_plan public.platform_admin_takeover_plans%rowtype;
  v_assignment_id uuid;
  v_existing public.platform_admin_audit_events%rowtype;
begin
  if p_candidate_user_id is null
    or p_token_hash !~ '^[0-9a-f]{64}$'
    or p_source_event_key is null then
    raise exception using errcode='22023',message='PLATFORM_TAKEOVER_ACTIVATION_QUERY_INVALID';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing
  from public.platform_admin_audit_events
  where source_event_key=p_source_event_key;
  if found then
    if v_existing.action <> 'backup_takeover.activate'
      or v_existing.actor_id is distinct from p_candidate_user_id
      or v_existing.resource_type is distinct from 'backup_takeover'
      or v_existing.resource_id is null
      or v_existing.resource_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
      raise exception using errcode='P0001',message='BACKUP_TAKEOVER_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.resource_id::uuid;
  end if;

  select * into v_plan
  from public.platform_admin_takeover_plans
  where candidate_user_id=p_candidate_user_id and token_hash=p_token_hash
  for update;
  if not found then
    raise exception using errcode='P0001',message='BACKUP_TAKEOVER_CREDENTIAL_INVALID';
  end if;
  if v_plan.status <> 'armed' or v_plan.expires_at <= now() then
    raise exception using errcode='P0001',message='BACKUP_TAKEOVER_NOT_AVAILABLE';
  end if;

  insert into public.platform_admin_role_assignments(
    user_id,role,status,assigned_by,reason,expires_at,revoked_at
  ) values(
    p_candidate_user_id,'super_admin','active',p_candidate_user_id,
    '备用管理员一次性接管',null,null
  )
  on conflict(user_id,role) do update set
    status='active',assigned_by=excluded.assigned_by,reason=excluded.reason,
    expires_at=null,revoked_at=null
  returning id into v_assignment_id;

  update public.platform_admin_takeover_plans
  set status='activated',activated_at=now(),activated_by=p_candidate_user_id,
    activation_event_key=p_source_event_key
  where id=v_plan.id;

  insert into public.platform_admin_audit_events(
    actor_id,permission,action,resource_type,resource_id,source_event_key,
    reason,before_state,after_state,metadata
  ) values(
    p_candidate_user_id,'platform.roles.takeover','backup_takeover.activate',
    'backup_takeover',v_plan.id::text,p_source_event_key,v_plan.reason,
    jsonb_build_object('status','armed','expires_at',v_plan.expires_at),
    jsonb_build_object('status','activated','assignment_id',v_assignment_id),
    jsonb_build_object('token_last4',v_plan.token_last4)
  );
  return v_plan.id;
end;
$$;

revoke all on function public.list_platform_admin_takeover_plans_v1(text,timestamptz,timestamptz,uuid,integer),
  public.get_platform_admin_takeover_plan_v1(uuid),
  public.list_platform_admin_takeover_eligibility_v1(uuid,timestamptz,integer),
  public.activate_platform_admin_takeover_idempotent_v2(uuid,text,text)
from public,anon,authenticated,service_role;

grant execute on function public.list_platform_admin_takeover_plans_v1(text,timestamptz,timestamptz,uuid,integer),
  public.get_platform_admin_takeover_plan_v1(uuid),
  public.list_platform_admin_takeover_eligibility_v1(uuid,timestamptz,integer),
  public.activate_platform_admin_takeover_idempotent_v2(uuid,text,text)
to service_role;

comment on function public.list_platform_admin_takeover_plans_v1(text,timestamptz,timestamptz,uuid,integer) is
  'Server-only, privacy-minimized takeover lifecycle list with stable keyset pagination.';
comment on function public.get_platform_admin_takeover_plan_v1(uuid) is
  'Server-only, privacy-minimized single takeover plan read model.';
comment on function public.list_platform_admin_takeover_eligibility_v1(uuid,timestamptz,integer) is
  'Server-only current-candidate eligibility list; returns active plans only and no credential hashes.';
comment on function public.activate_platform_admin_takeover_idempotent_v2(uuid,text,text) is
  'One-time backup takeover activation returning the changed plan id for controlled post-write refresh.';
