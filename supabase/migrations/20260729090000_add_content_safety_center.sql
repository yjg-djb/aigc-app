-- Add a server-owned content safety lifecycle for published creations and
-- comments: reports, manual review, hiding/restoration, appeals, and immutable
-- moderation/audit history.

alter table public.creation_projects
  add column if not exists moderation_status text not null default 'active',
  add column if not exists moderation_reason text,
  add column if not exists moderated_by uuid references public.profiles(id) on delete set null,
  add column if not exists moderated_at timestamptz;

alter table public.creation_projects
  drop constraint if exists creation_projects_moderation_status_check;
alter table public.creation_projects
  add constraint creation_projects_moderation_status_check
  check (moderation_status in ('active','reviewing','hidden'));

create table if not exists public.content_comments (
  id uuid primary key default gen_random_uuid(),
  creation_id uuid not null references public.creation_projects(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  status text not null default 'published' check (status in ('published','deleted')),
  moderation_status text not null default 'active' check (moderation_status in ('active','reviewing','hidden')),
  moderation_reason text,
  moderated_by uuid references public.profiles(id) on delete set null,
  moderated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.content_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references public.profiles(id) on delete set null,
  resource_type text not null check (resource_type in ('creation','comment')),
  resource_id uuid not null,
  category text not null check (category in ('illegal','abuse','infringement','spam','privacy','misleading','other')),
  details text not null default '',
  status text not null default 'pending' check (status in ('pending','under_review','resolved','dismissed')),
  assigned_to uuid references public.profiles(id) on delete set null,
  resolution text,
  source_event_key text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);

create table if not exists public.content_moderation_appeals (
  id uuid primary key default gen_random_uuid(),
  resource_type text not null check (resource_type in ('creation','comment')),
  resource_id uuid not null,
  submitted_by uuid references public.profiles(id) on delete set null,
  reason text not null check (char_length(btrim(reason)) >= 4),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  resolution_note text,
  source_event_key text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.content_moderation_events (
  id uuid primary key default gen_random_uuid(),
  resource_type text not null check (resource_type in ('creation','comment')),
  resource_id uuid not null,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_role text not null check (actor_role in ('consumer','platform','system')),
  action text not null check (action in ('report_submit','start_review','hide','dismiss','restore','appeal_submit','appeal_approve','appeal_reject')),
  from_status text not null,
  to_status text not null,
  reason text not null default '',
  report_id uuid references public.content_reports(id) on delete set null,
  appeal_id uuid references public.content_moderation_appeals(id) on delete set null,
  source_event_key text not null unique,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists content_comments_creation_created_idx on public.content_comments(creation_id, created_at desc);
create index if not exists content_reports_queue_idx on public.content_reports(status, created_at desc);
create index if not exists content_reports_resource_idx on public.content_reports(resource_type, resource_id, created_at desc);
create index if not exists content_appeals_queue_idx on public.content_moderation_appeals(status, created_at desc);
create index if not exists content_events_resource_idx on public.content_moderation_events(resource_type, resource_id, created_at desc);
create unique index if not exists content_appeals_one_pending_idx
  on public.content_moderation_appeals(resource_type, resource_id)
  where status = 'pending';

alter table public.content_comments enable row level security;
alter table public.content_reports enable row level security;
alter table public.content_moderation_appeals enable row level security;
alter table public.content_moderation_events enable row level security;

revoke all on public.content_comments, public.content_reports,
  public.content_moderation_appeals, public.content_moderation_events
from public, anon, authenticated, service_role;
grant select, insert, update on public.content_comments, public.content_reports,
  public.content_moderation_appeals to service_role;
grant select, insert on public.content_moderation_events to service_role;

drop trigger if exists content_moderation_events_immutable_trigger on public.content_moderation_events;
create trigger content_moderation_events_immutable_trigger
before update or delete on public.content_moderation_events
for each row execute function public.prevent_platform_audit_mutation();

create or replace function public.submit_content_report_idempotent(
  p_resource_type text,
  p_resource_id uuid,
  p_reporter_id uuid,
  p_category text,
  p_details text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_existing public.content_reports%rowtype;
  v_report_id uuid := gen_random_uuid();
  v_current_status text;
begin
  if p_resource_type not in ('creation','comment') or p_category not in ('illegal','abuse','infringement','spam','privacy','misleading','other')
    or p_reporter_id is null or btrim(coalesce(p_source_event_key,'')) = '' then
    raise exception using errcode='22023', message='CONTENT_REPORT_INVALID';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key, 0));
  select * into v_existing from public.content_reports where source_event_key = p_source_event_key;
  if found then
    if v_existing.resource_type is distinct from p_resource_type or v_existing.resource_id is distinct from p_resource_id then
      raise exception using errcode='P0001', message='CONTENT_REPORT_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.id;
  end if;
  if p_resource_type = 'creation' then
    select moderation_status into v_current_status from public.creation_projects where id = p_resource_id and status = 'published';
  else
    select moderation_status into v_current_status from public.content_comments where id = p_resource_id and status = 'published';
  end if;
  if v_current_status is null then raise exception using errcode='P0001', message='CONTENT_RESOURCE_NOT_REPORTABLE'; end if;
  insert into public.content_reports(id,reporter_id,resource_type,resource_id,category,details,source_event_key)
  values(v_report_id,p_reporter_id,p_resource_type,p_resource_id,p_category,left(btrim(coalesce(p_details,'')),1000),p_source_event_key);
  insert into public.content_moderation_events(resource_type,resource_id,actor_id,actor_role,action,from_status,to_status,reason,report_id,source_event_key)
  values(p_resource_type,p_resource_id,p_reporter_id,'consumer','report_submit',v_current_status,v_current_status,left(btrim(coalesce(p_details,'')),500),v_report_id,p_source_event_key || ':event');
  return v_report_id;
end;
$$;

create or replace function public.submit_content_appeal_idempotent(
  p_resource_type text,
  p_resource_id uuid,
  p_submitter_id uuid,
  p_reason text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_existing public.content_moderation_appeals%rowtype;
  v_owner_id uuid;
  v_status text;
  v_appeal_id uuid := gen_random_uuid();
  v_reason text := left(btrim(coalesce(p_reason,'')),1000);
begin
  if p_resource_type not in ('creation','comment') or p_submitter_id is null
    or char_length(v_reason) < 4 or btrim(coalesce(p_source_event_key,'')) = '' then
    raise exception using errcode='22023', message='CONTENT_APPEAL_INVALID';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key, 0));
  select * into v_existing from public.content_moderation_appeals where source_event_key = p_source_event_key;
  if found then
    if v_existing.resource_type is distinct from p_resource_type or v_existing.resource_id is distinct from p_resource_id then
      raise exception using errcode='P0001', message='CONTENT_APPEAL_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.id;
  end if;
  if p_resource_type = 'creation' then
    select user_id,moderation_status into v_owner_id,v_status from public.creation_projects where id = p_resource_id;
  else
    select user_id,moderation_status into v_owner_id,v_status from public.content_comments where id = p_resource_id;
  end if;
  if v_owner_id is distinct from p_submitter_id or v_status is distinct from 'hidden' then
    raise exception using errcode='P0001', message='CONTENT_APPEAL_NOT_ALLOWED';
  end if;
  if exists(select 1 from public.content_moderation_appeals where resource_type=p_resource_type and resource_id=p_resource_id and status='pending') then
    raise exception using errcode='P0001', message='CONTENT_APPEAL_ALREADY_PENDING';
  end if;
  insert into public.content_moderation_appeals(id,resource_type,resource_id,submitted_by,reason,source_event_key)
  values(v_appeal_id,p_resource_type,p_resource_id,p_submitter_id,v_reason,p_source_event_key);
  insert into public.content_moderation_events(resource_type,resource_id,actor_id,actor_role,action,from_status,to_status,reason,appeal_id,source_event_key)
  values(p_resource_type,p_resource_id,p_submitter_id,'consumer','appeal_submit','hidden','hidden',v_reason,v_appeal_id,p_source_event_key || ':event');
  return v_appeal_id;
end;
$$;

create or replace function public.transition_content_moderation_idempotent(
  p_resource_type text,
  p_resource_id uuid,
  p_actor_id uuid,
  p_action text,
  p_reason text,
  p_report_id uuid,
  p_appeal_id uuid,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_existing public.content_moderation_events%rowtype;
  v_status text;
  v_owner_id uuid;
  v_to_status text;
  v_report_status text;
  v_appeal_status text;
  v_reason text := left(btrim(coalesce(p_reason,'')),1000);
  v_now timestamptz := now();
  v_event_id uuid := gen_random_uuid();
begin
  if p_resource_type not in ('creation','comment') or p_action not in ('start_review','hide','dismiss','restore','appeal_reject')
    or p_actor_id is null or char_length(v_reason) < 4 or btrim(coalesce(p_source_event_key,'')) = '' then
    raise exception using errcode='22023', message='CONTENT_MODERATION_INVALID';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key, 0));
  select * into v_existing from public.content_moderation_events where source_event_key = p_source_event_key;
  if found then
    if v_existing.resource_type is distinct from p_resource_type or v_existing.resource_id is distinct from p_resource_id or v_existing.action is distinct from p_action then
      raise exception using errcode='P0001', message='CONTENT_MODERATION_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.id;
  end if;
  if p_resource_type = 'creation' then
    select moderation_status,user_id into v_status,v_owner_id from public.creation_projects where id=p_resource_id for update;
  else
    select moderation_status,user_id into v_status,v_owner_id from public.content_comments where id=p_resource_id for update;
  end if;
  if v_status is null then raise exception '内容资源不存在'; end if;
  if p_report_id is not null then
    select status into v_report_status from public.content_reports where id=p_report_id and resource_type=p_resource_type and resource_id=p_resource_id for update;
    if v_report_status is null then raise exception using errcode='P0001', message='CONTENT_REPORT_STATE_CONFLICT'; end if;
  end if;
  if p_appeal_id is not null then
    select status into v_appeal_status from public.content_moderation_appeals where id=p_appeal_id and resource_type=p_resource_type and resource_id=p_resource_id for update;
    if v_appeal_status is distinct from 'pending' then raise exception using errcode='P0001', message='CONTENT_APPEAL_STATE_CONFLICT'; end if;
  end if;
  if p_action = 'start_review' and p_report_id is not null and v_report_status = 'pending' and v_status in ('active','reviewing') then
    v_to_status := 'reviewing';
    update public.content_reports set status='under_review',assigned_to=p_actor_id,updated_at=v_now where id=p_report_id and status='pending';
  elsif p_action = 'hide' and v_status in ('active','reviewing') and (p_report_id is null or v_report_status in ('pending','under_review')) then
    v_to_status := 'hidden';
    if p_report_id is not null then update public.content_reports set status='resolved',assigned_to=p_actor_id,resolution=v_reason,resolved_at=v_now,updated_at=v_now where id=p_report_id and status in ('pending','under_review'); end if;
  elsif p_action = 'dismiss' and p_report_id is not null and v_report_status in ('pending','under_review') and v_status in ('active','reviewing') then
    v_to_status := 'active';
    update public.content_reports set status='dismissed',assigned_to=p_actor_id,resolution=v_reason,resolved_at=v_now,updated_at=v_now where id=p_report_id and status in ('pending','under_review');
  elsif p_action = 'restore' and v_status = 'hidden' then
    v_to_status := 'active';
    if p_appeal_id is not null then update public.content_moderation_appeals set status='approved',reviewed_by=p_actor_id,reviewed_at=v_now,resolution_note=v_reason,updated_at=v_now where id=p_appeal_id and status='pending'; end if;
  elsif p_action = 'appeal_reject' and v_status = 'hidden' and p_appeal_id is not null then
    v_to_status := 'hidden';
    update public.content_moderation_appeals set status='rejected',reviewed_by=p_actor_id,reviewed_at=v_now,resolution_note=v_reason,updated_at=v_now where id=p_appeal_id and status='pending';
  else
    raise exception using errcode='P0001', message='CONTENT_MODERATION_STATE_CONFLICT';
  end if;
  if p_resource_type = 'creation' then
    update public.creation_projects set moderation_status=v_to_status,moderation_reason=case when v_to_status='active' then null else v_reason end,moderated_by=p_actor_id,moderated_at=v_now,updated_at=v_now where id=p_resource_id;
  else
    update public.content_comments set moderation_status=v_to_status,moderation_reason=case when v_to_status='active' then null else v_reason end,moderated_by=p_actor_id,moderated_at=v_now,updated_at=v_now where id=p_resource_id;
  end if;
  insert into public.content_moderation_events(id,resource_type,resource_id,actor_id,actor_role,action,from_status,to_status,reason,report_id,appeal_id,source_event_key)
  values(v_event_id,p_resource_type,p_resource_id,p_actor_id,'platform',case when p_action='restore' and p_appeal_id is not null then 'appeal_approve' else p_action end,v_status,v_to_status,v_reason,p_report_id,p_appeal_id,p_source_event_key);
  insert into public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
  values(p_actor_id,'platform.content.moderate','content.' || p_action,p_resource_type,p_resource_id::text,p_source_event_key || ':audit',v_reason,jsonb_build_object('moderation_status',v_status),jsonb_build_object('moderation_status',v_to_status),jsonb_build_object('report_id',p_report_id,'appeal_id',p_appeal_id));
  if v_owner_id is not null and p_action in ('hide','restore','appeal_reject') then
    insert into public.notifications(user_id,type,title,body,data)
    values(v_owner_id,'content_moderation',case when p_action='hide' then '你的内容已被平台屏蔽' when p_action='restore' then '你的内容已恢复展示' else '内容申诉未通过' end,v_reason,jsonb_build_object('resource_type',p_resource_type,'resource_id',p_resource_id,'action',p_action));
  end if;
  return v_event_id;
end;
$$;

revoke all on function public.submit_content_report_idempotent(text,uuid,uuid,text,text,text),
  public.submit_content_appeal_idempotent(text,uuid,uuid,text,text),
  public.transition_content_moderation_idempotent(text,uuid,uuid,text,text,uuid,uuid,text)
from public, anon, authenticated, service_role;
grant execute on function public.submit_content_report_idempotent(text,uuid,uuid,text,text,text),
  public.submit_content_appeal_idempotent(text,uuid,uuid,text,text),
  public.transition_content_moderation_idempotent(text,uuid,uuid,text,text,uuid,uuid,text)
to service_role;

comment on table public.content_reports is 'User reports for published creations and comments; server-owned and RLS isolated.';
comment on table public.content_moderation_events is 'Append-only content safety history covering reports, review, hiding, restoration, and appeals.';
