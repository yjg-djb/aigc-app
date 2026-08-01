-- Appeals for publication-review rejections are separate from appeals for
-- already-published content that was later hidden by moderation. Both flows
-- share the append-only publication event and platform audit infrastructure.

alter table public.content_publication_events
  drop constraint if exists content_publication_events_action_check;
alter table public.content_publication_events
  add constraint content_publication_events_action_check check (
    action in (
      'submit','edit','delete','review_approve','review_reject',
      'appeal_submit','appeal_approve','appeal_reject'
    )
  );

create table if not exists public.content_publication_appeals (
  id uuid primary key default gen_random_uuid(),
  creation_id uuid not null references public.creation_projects(id) on delete restrict,
  publication_version integer not null check (publication_version > 0),
  submitted_by uuid references public.profiles(id) on delete set null,
  reason text not null check (char_length(btrim(reason)) between 4 and 1000),
  status text not null default 'pending' check (status in ('pending','approved','rejected','superseded')),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  resolution_note text,
  request_fingerprint text not null check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  source_event_key text not null unique check (char_length(source_event_key) between 8 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (status = 'pending' and reviewed_by is null and reviewed_at is null and resolution_note is null)
    or (status = 'superseded' and reviewed_at is null)
    or (status in ('approved','rejected') and reviewed_by is not null and reviewed_at is not null and char_length(btrim(coalesce(resolution_note,''))) between 4 and 1000)
  )
);

create unique index if not exists content_publication_appeals_one_pending_idx
  on public.content_publication_appeals(creation_id)
  where status = 'pending';
create unique index if not exists content_publication_appeals_one_decision_per_version_idx
  on public.content_publication_appeals(creation_id,publication_version)
  where status <> 'superseded';
create index if not exists content_publication_appeals_queue_idx
  on public.content_publication_appeals(status,created_at desc,id desc);
create index if not exists content_publication_appeals_owner_idx
  on public.content_publication_appeals(submitted_by,created_at desc);

alter table public.content_publication_appeals enable row level security;
revoke all on public.content_publication_appeals from public, anon, authenticated, service_role;
grant select, insert, update on public.content_publication_appeals to service_role;

create or replace function public.supersede_content_publication_appeals()
returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if old.publication_status = 'rejected'
    and (
      new.publication_status is distinct from old.publication_status
      or new.publication_version is distinct from old.publication_version
    ) then
    update public.content_publication_appeals
    set status='superseded',updated_at=pg_catalog.now()
    where creation_id=new.id and status='pending';
  end if;
  return new;
end;
$$;

drop trigger if exists creation_projects_supersede_publication_appeals_trigger on public.creation_projects;
create trigger creation_projects_supersede_publication_appeals_trigger
after update of publication_status,publication_version on public.creation_projects
for each row execute function public.supersede_content_publication_appeals();

create or replace function public.submit_content_publication_appeal_idempotent(
  p_creation_id uuid,
  p_submitter_id uuid,
  p_expected_version integer,
  p_reason text,
  p_request_fingerprint text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_existing public.content_publication_appeals%rowtype;
  v_creation public.creation_projects%rowtype;
  v_appeal_id uuid := gen_random_uuid();
  v_reason text := left(btrim(coalesce(p_reason,'')),1000);
begin
  if p_creation_id is null or p_submitter_id is null or coalesce(p_expected_version,0) < 1
    or char_length(v_reason) < 4
    or p_request_fingerprint !~ '^[0-9a-f]{64}$'
    or char_length(btrim(coalesce(p_source_event_key,''))) not between 8 and 200 then
    raise exception using errcode='22023',message='CONTENT_PUBLICATION_APPEAL_INVALID';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.content_publication_appeals where source_event_key=p_source_event_key;
  if found then
    if v_existing.creation_id is distinct from p_creation_id
      or v_existing.submitted_by is distinct from p_submitter_id
      or v_existing.publication_version is distinct from p_expected_version
      or v_existing.request_fingerprint is distinct from p_request_fingerprint then
      raise exception using errcode='P0001',message='CONTENT_PUBLICATION_APPEAL_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.id;
  end if;

  select * into v_creation from public.creation_projects where id=p_creation_id for update;
  if not found or v_creation.user_id is distinct from p_submitter_id then
    raise exception using errcode='P0001',message='CONTENT_PUBLICATION_NOT_FOUND';
  end if;
  if v_creation.publication_status <> 'rejected'
    or v_creation.publication_version is distinct from p_expected_version then
    raise exception using errcode='P0001',message='CONTENT_PUBLICATION_APPEAL_STATE_CONFLICT';
  end if;
  if exists(
    select 1 from public.content_publication_appeals
    where creation_id=p_creation_id and status='pending'
  ) then
    raise exception using errcode='P0001',message='CONTENT_PUBLICATION_APPEAL_ALREADY_PENDING';
  end if;
  if exists(
    select 1 from public.content_publication_appeals
    where creation_id=p_creation_id
      and publication_version=p_expected_version
      and status <> 'superseded'
  ) then
    raise exception using errcode='P0001',message='CONTENT_PUBLICATION_APPEAL_ALREADY_DECIDED';
  end if;

  insert into public.content_publication_appeals(
    id,creation_id,publication_version,submitted_by,reason,request_fingerprint,source_event_key
  ) values (
    v_appeal_id,p_creation_id,p_expected_version,p_submitter_id,v_reason,p_request_fingerprint,p_source_event_key
  );
  insert into public.content_publication_events(
    creation_id,actor_id,actor_role,action,from_status,to_status,from_version,to_version,
    reason,policy_decision,policy_rule_ids,source_event_key,metadata
  ) values (
    p_creation_id,p_submitter_id,'consumer','appeal_submit','rejected','rejected',
    p_expected_version,p_expected_version,v_reason,v_creation.publication_policy_decision,
    v_creation.publication_policy_rule_ids,p_source_event_key,
    jsonb_build_object('appeal_id',v_appeal_id,'request_fingerprint',p_request_fingerprint)
  );
  return v_appeal_id;
end;
$$;

create or replace function public.review_content_publication_appeal_idempotent(
  p_appeal_id uuid,
  p_actor_id uuid,
  p_action text,
  p_reason text,
  p_request_fingerprint text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_existing public.content_publication_events%rowtype;
  v_appeal public.content_publication_appeals%rowtype;
  v_creation public.creation_projects%rowtype;
  v_reason text := left(btrim(coalesce(p_reason,'')),1000);
  v_to_status text;
  v_now timestamptz := pg_catalog.now();
begin
  if p_appeal_id is null or p_actor_id is null or p_action not in ('approve','reject')
    or char_length(v_reason) < 4
    or p_request_fingerprint !~ '^[0-9a-f]{64}$'
    or char_length(btrim(coalesce(p_source_event_key,''))) not between 8 and 200 then
    raise exception using errcode='22023',message='CONTENT_PUBLICATION_APPEAL_REVIEW_INVALID';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.content_publication_events where source_event_key=p_source_event_key;
  if found then
    if v_existing.action is distinct from ('appeal_' || p_action)
      or v_existing.metadata->>'appeal_id' is distinct from p_appeal_id::text
      or v_existing.metadata->>'request_fingerprint' is distinct from p_request_fingerprint then
      raise exception using errcode='P0001',message='CONTENT_PUBLICATION_APPEAL_IDEMPOTENCY_CONFLICT';
    end if;
    return p_appeal_id;
  end if;

  select * into v_appeal from public.content_publication_appeals where id=p_appeal_id;
  if not found then
    raise exception using errcode='P0001',message='CONTENT_PUBLICATION_APPEAL_NOT_FOUND';
  end if;
  select * into v_creation from public.creation_projects where id=v_appeal.creation_id for update;
  select * into v_appeal from public.content_publication_appeals where id=p_appeal_id for update;
  if v_appeal.status <> 'pending'
    or v_creation.publication_status <> 'rejected'
    or v_creation.publication_version is distinct from v_appeal.publication_version then
    raise exception using errcode='P0001',message='CONTENT_PUBLICATION_APPEAL_REVIEW_CONFLICT';
  end if;

  v_to_status := case when p_action='approve' then 'published' else 'rejected' end;
  update public.content_publication_appeals set
    status=case when p_action='approve' then 'approved' else 'rejected' end,
    reviewed_by=p_actor_id,reviewed_at=v_now,resolution_note=v_reason,updated_at=v_now
  where id=p_appeal_id;
  if p_action='approve' then
    update public.creation_projects set
      publication_status='published',publication_review_note=v_reason,
      publication_reviewed_by=p_actor_id,publication_reviewed_at=v_now,
      published_at=v_now,status='published',updated_at=v_now
    where id=v_creation.id;
  end if;

  insert into public.content_publication_events(
    creation_id,actor_id,actor_role,action,from_status,to_status,from_version,to_version,
    reason,policy_decision,policy_rule_ids,source_event_key,metadata
  ) values (
    v_creation.id,p_actor_id,'platform','appeal_' || p_action,'rejected',v_to_status,
    v_creation.publication_version,v_creation.publication_version,v_reason,
    v_creation.publication_policy_decision,v_creation.publication_policy_rule_ids,p_source_event_key,
    jsonb_build_object('appeal_id',p_appeal_id,'request_fingerprint',p_request_fingerprint)
  );
  insert into public.platform_admin_audit_events(
    actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata
  ) values (
    p_actor_id,'platform.content.moderate','content.publication_appeal_' || p_action,
    'creation',v_creation.id::text,p_source_event_key || ':audit',v_reason,
    jsonb_build_object('publication_status','rejected','appeal_status','pending'),
    jsonb_build_object('publication_status',v_to_status,'appeal_status',case when p_action='approve' then 'approved' else 'rejected' end),
    jsonb_build_object('appealId',p_appeal_id,'publicationVersion',v_creation.publication_version)
  );
  if v_creation.user_id is not null then
    insert into public.notifications(user_id,type,title,body,data)
    values(
      v_creation.user_id,'content_publication',
      case when p_action='approve' then '你的发布申诉已通过' else '你的发布申诉未通过' end,
      v_reason,jsonb_build_object('creation_id',v_creation.id,'appeal_id',p_appeal_id,'action',p_action)
    );
  end if;
  return p_appeal_id;
end;
$$;

revoke all on function public.supersede_content_publication_appeals(),
  public.submit_content_publication_appeal_idempotent(uuid,uuid,integer,text,text,text),
  public.review_content_publication_appeal_idempotent(uuid,uuid,text,text,text,text)
from public, anon, authenticated, service_role;
grant execute on function public.supersede_content_publication_appeals(),
  public.submit_content_publication_appeal_idempotent(uuid,uuid,integer,text,text,text),
  public.review_content_publication_appeal_idempotent(uuid,uuid,text,text,text,text)
to service_role;

comment on table public.content_publication_appeals is
  'Server-owned appeals for rejected publication reviews. Private creation payloads and raw asset references are intentionally excluded.';
