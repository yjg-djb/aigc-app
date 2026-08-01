-- Consumer publication lifecycle for existing private creation projects.
-- Private creation payloads remain owner-only; public feed responses are built
-- by the application server from the explicit public_* columns below.

alter table public.creation_projects
  add column if not exists content_kind text,
  add column if not exists publication_status text not null default 'private',
  add column if not exists public_title text,
  add column if not exists public_body text,
  add column if not exists cover_asset_ref text,
  add column if not exists video_asset_ref text,
  add column if not exists related_product_ids uuid[] not null default '{}',
  add column if not exists visibility text not null default 'public',
  add column if not exists publication_version integer not null default 0,
  add column if not exists publication_policy_decision text not null default 'allow',
  add column if not exists publication_policy_rule_ids uuid[] not null default '{}',
  add column if not exists publication_review_note text,
  add column if not exists publication_reviewed_by uuid references public.profiles(id) on delete set null,
  add column if not exists publication_reviewed_at timestamptz,
  add column if not exists published_at timestamptz,
  add column if not exists deleted_at timestamptz;

alter table public.creation_projects
  drop constraint if exists creation_projects_content_kind_check,
  drop constraint if exists creation_projects_publication_status_check,
  drop constraint if exists creation_projects_visibility_check,
  drop constraint if exists creation_projects_publication_policy_decision_check,
  drop constraint if exists creation_projects_public_fields_check;

alter table public.creation_projects
  add constraint creation_projects_content_kind_check
    check (content_kind is null or content_kind in ('product','scene','video')),
  add constraint creation_projects_publication_status_check
    check (publication_status in ('private','pending_review','published','rejected','deleted')),
  add constraint creation_projects_visibility_check
    check (visibility in ('public')),
  add constraint creation_projects_publication_policy_decision_check
    check (publication_policy_decision in ('allow','monitor','review')),
  add constraint creation_projects_public_fields_check check (
    (publication_status = 'private')
    or (publication_status = 'deleted' and public_title is null and public_body is null and cover_asset_ref is null and video_asset_ref is null)
    or (
      content_kind is not null
      and char_length(btrim(coalesce(public_title,''))) between 1 and 120
      and char_length(btrim(coalesce(public_body,''))) between 1 and 2000
      and cover_asset_ref is not null
      and publication_version > 0
    )
  );

create table if not exists public.content_publication_events (
  id uuid primary key default gen_random_uuid(),
  creation_id uuid not null references public.creation_projects(id) on delete restrict,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_role text not null check (actor_role in ('consumer','platform','system')),
  action text not null check (action in ('submit','edit','delete','review_approve','review_reject')),
  from_status text not null,
  to_status text not null,
  from_version integer not null check (from_version >= 0),
  to_version integer not null check (to_version >= from_version),
  reason text not null default '',
  policy_decision text check (policy_decision is null or policy_decision in ('allow','monitor','review')),
  policy_rule_ids uuid[] not null default '{}',
  source_event_key text not null unique,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists creation_projects_public_feed_idx
  on public.creation_projects(published_at desc,id desc)
  where publication_status = 'published' and moderation_status = 'active';
create index if not exists creation_projects_owner_publication_idx
  on public.creation_projects(user_id,publication_status,updated_at desc);
create index if not exists content_publication_events_creation_idx
  on public.content_publication_events(creation_id,created_at desc);

alter table public.content_publication_events enable row level security;

revoke all on public.content_publication_events from public, anon, authenticated, service_role;
grant select, insert on public.content_publication_events to service_role;

-- Browser clients may still read their own private creation projects through
-- existing RLS, but every mutation now goes through the application server.
revoke insert, update, delete on public.creation_projects from authenticated;
grant select on public.creation_projects to authenticated;
grant select, insert, update, delete on public.creation_projects to service_role;

drop trigger if exists content_publication_events_immutable_trigger on public.content_publication_events;
create trigger content_publication_events_immutable_trigger
before update or delete on public.content_publication_events
for each row execute function public.prevent_platform_audit_mutation();

create or replace function public.upsert_content_publication_idempotent(
  p_creation_id uuid,
  p_owner_id uuid,
  p_expected_version integer,
  p_payload jsonb,
  p_policy_decision text,
  p_policy_rule_ids uuid[],
  p_request_fingerprint text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_existing public.content_publication_events%rowtype;
  v_creation public.creation_projects%rowtype;
  v_title text := left(btrim(coalesce(p_payload->>'title','')),120);
  v_body text := left(btrim(coalesce(p_payload->>'body','')),2000);
  v_kind text := p_payload->>'content_kind';
  v_cover text := nullif(btrim(coalesce(p_payload->>'cover_asset_ref','')),'');
  v_video text := nullif(btrim(coalesce(p_payload->>'video_asset_ref','')),'');
  v_related_ids uuid[] := coalesce(array(
    select item::uuid
    from jsonb_array_elements_text(coalesce(p_payload->'related_product_ids','[]'::jsonb)) as values_list(item)
  ),'{}');
  v_to_status text;
  v_to_version integer;
  v_now timestamptz := now();
  v_action text;
begin
  if p_creation_id is null or p_owner_id is null or coalesce(p_expected_version,-1) < 0
    or char_length(btrim(coalesce(p_source_event_key,''))) not between 8 and 200
    or p_request_fingerprint !~ '^[0-9a-f]{64}$'
    or p_policy_decision not in ('allow','monitor','review')
    or v_kind not in ('product','scene','video')
    or char_length(v_title) < 1 or char_length(v_body) < 1
    or cardinality(v_related_ids) > 10
    or v_cover is null then
    raise exception using errcode='22023', message='CONTENT_PUBLICATION_INPUT_INVALID';
  end if;
  if v_cover !~* '^(storage://ai-assets/[0-9a-f-]{36}/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}(/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}){0,5}|/generated/[0-9a-f-]{36}\.(png|jpg|jpeg|webp))$'
    or (v_video is not null and v_video !~* '^storage://ai-assets/[0-9a-f-]{36}/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}(/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}){0,5}$') then
    raise exception using errcode='22023', message='CONTENT_PUBLICATION_ASSET_INVALID';
  end if;
  if v_kind = 'video' and v_video is null then
    raise exception using errcode='22023', message='CONTENT_PUBLICATION_VIDEO_REQUIRED';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.content_publication_events where source_event_key=p_source_event_key;
  if found then
    if v_existing.creation_id is distinct from p_creation_id
      or v_existing.metadata->>'request_fingerprint' is distinct from p_request_fingerprint then
      raise exception using errcode='P0001', message='CONTENT_PUBLICATION_IDEMPOTENCY_CONFLICT';
    end if;
    return p_creation_id;
  end if;

  select * into v_creation from public.creation_projects where id=p_creation_id for update;
  if not found or v_creation.user_id is distinct from p_owner_id then
    raise exception using errcode='P0001', message='CONTENT_PUBLICATION_NOT_FOUND';
  end if;
  if v_creation.publication_status = 'deleted' or v_creation.moderation_status = 'hidden' then
    raise exception using errcode='P0001', message='CONTENT_PUBLICATION_NOT_EDITABLE';
  end if;
  if v_creation.status not in ('completed','published') then
    raise exception using errcode='P0001', message='CONTENT_PUBLICATION_CREATION_INCOMPLETE';
  end if;
  if v_creation.publication_version is distinct from p_expected_version then
    raise exception using errcode='P0001', message='CONTENT_PUBLICATION_VERSION_CONFLICT';
  end if;

  v_to_status := case when p_policy_decision='review' then 'pending_review' else 'published' end;
  v_to_version := v_creation.publication_version + 1;
  v_action := case when v_creation.publication_version = 0 then 'submit' else 'edit' end;

  update public.creation_projects set
    content_kind=v_kind,
    publication_status=v_to_status,
    public_title=v_title,
    public_body=v_body,
    cover_asset_ref=v_cover,
    video_asset_ref=v_video,
    related_product_ids=v_related_ids,
    visibility='public',
    publication_version=v_to_version,
    publication_policy_decision=p_policy_decision,
    publication_policy_rule_ids=coalesce(p_policy_rule_ids,'{}'),
    publication_review_note=null,
    publication_reviewed_by=null,
    publication_reviewed_at=null,
    published_at=case when v_to_status='published' then coalesce(v_creation.published_at,v_now) else null end,
    deleted_at=null,
    status=case when v_to_status='published' then 'published' else 'completed' end,
    updated_at=v_now
  where id=p_creation_id;

  insert into public.content_publication_events(
    creation_id,actor_id,actor_role,action,from_status,to_status,from_version,to_version,
    reason,policy_decision,policy_rule_ids,source_event_key,metadata
  ) values (
    p_creation_id,p_owner_id,'consumer',v_action,v_creation.publication_status,v_to_status,
    v_creation.publication_version,v_to_version,'内容发布资料已提交',p_policy_decision,
    coalesce(p_policy_rule_ids,'{}'),p_source_event_key,
    jsonb_build_object(
      'content_kind',v_kind,
      'related_product_count',cardinality(v_related_ids),
      'request_fingerprint',p_request_fingerprint
    )
  );
  return p_creation_id;
end;
$$;

create or replace function public.delete_content_publication_idempotent(
  p_creation_id uuid,
  p_owner_id uuid,
  p_expected_version integer,
  p_reason text,
  p_request_fingerprint text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_existing public.content_publication_events%rowtype;
  v_creation public.creation_projects%rowtype;
  v_reason text := left(btrim(coalesce(p_reason,'')),500);
  v_to_version integer;
begin
  if p_creation_id is null or p_owner_id is null or coalesce(p_expected_version,-1) < 0
    or char_length(v_reason) < 4
    or p_request_fingerprint !~ '^[0-9a-f]{64}$'
    or char_length(btrim(coalesce(p_source_event_key,''))) not between 8 and 200 then
    raise exception using errcode='22023', message='CONTENT_PUBLICATION_DELETE_INVALID';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.content_publication_events where source_event_key=p_source_event_key;
  if found then
    if v_existing.creation_id is distinct from p_creation_id or v_existing.action <> 'delete'
      or v_existing.metadata->>'request_fingerprint' is distinct from p_request_fingerprint then
      raise exception using errcode='P0001', message='CONTENT_PUBLICATION_IDEMPOTENCY_CONFLICT';
    end if;
    return p_creation_id;
  end if;
  select * into v_creation from public.creation_projects where id=p_creation_id for update;
  if not found or v_creation.user_id is distinct from p_owner_id then
    raise exception using errcode='P0001', message='CONTENT_PUBLICATION_NOT_FOUND';
  end if;
  if v_creation.publication_status = 'deleted' then return p_creation_id; end if;
  if v_creation.publication_status = 'private' or v_creation.publication_version is distinct from p_expected_version then
    raise exception using errcode='P0001', message='CONTENT_PUBLICATION_VERSION_CONFLICT';
  end if;
  v_to_version := v_creation.publication_version + 1;
  update public.creation_projects set
    publication_status='deleted',
    public_title=null,
    public_body=null,
    cover_asset_ref=null,
    video_asset_ref=null,
    related_product_ids='{}',
    publication_version=v_to_version,
    published_at=null,
    deleted_at=now(),
    status='completed',
    updated_at=now()
  where id=p_creation_id;
  insert into public.content_publication_events(
    creation_id,actor_id,actor_role,action,from_status,to_status,from_version,to_version,
    reason,policy_decision,policy_rule_ids,source_event_key,metadata
  ) values (
    p_creation_id,p_owner_id,'consumer','delete',v_creation.publication_status,'deleted',
    v_creation.publication_version,v_to_version,v_reason,v_creation.publication_policy_decision,
    v_creation.publication_policy_rule_ids,p_source_event_key,
    jsonb_build_object('request_fingerprint',p_request_fingerprint)
  );
  return p_creation_id;
end;
$$;

create or replace function public.review_content_publication_idempotent(
  p_creation_id uuid,
  p_actor_id uuid,
  p_action text,
  p_reason text,
  p_request_fingerprint text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_existing public.content_publication_events%rowtype;
  v_creation public.creation_projects%rowtype;
  v_reason text := left(btrim(coalesce(p_reason,'')),500);
  v_to_status text;
begin
  if p_creation_id is null or p_actor_id is null or p_action not in ('approve','reject')
    or char_length(v_reason) < 4
    or p_request_fingerprint !~ '^[0-9a-f]{64}$'
    or char_length(btrim(coalesce(p_source_event_key,''))) not between 8 and 200 then
    raise exception using errcode='22023', message='CONTENT_PUBLICATION_REVIEW_INVALID';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.content_publication_events where source_event_key=p_source_event_key;
  if found then
    if v_existing.creation_id is distinct from p_creation_id
      or v_existing.action is distinct from ('review_' || p_action)
      or v_existing.metadata->>'request_fingerprint' is distinct from p_request_fingerprint then
      raise exception using errcode='P0001', message='CONTENT_PUBLICATION_IDEMPOTENCY_CONFLICT';
    end if;
    return p_creation_id;
  end if;
  select * into v_creation from public.creation_projects where id=p_creation_id for update;
  if not found or v_creation.publication_status <> 'pending_review' then
    raise exception using errcode='P0001', message='CONTENT_PUBLICATION_REVIEW_CONFLICT';
  end if;
  v_to_status := case when p_action='approve' then 'published' else 'rejected' end;
  update public.creation_projects set
    publication_status=v_to_status,
    publication_review_note=v_reason,
    publication_reviewed_by=p_actor_id,
    publication_reviewed_at=now(),
    published_at=case when p_action='approve' then now() else null end,
    status=case when p_action='approve' then 'published' else 'completed' end,
    updated_at=now()
  where id=p_creation_id;
  insert into public.content_publication_events(
    creation_id,actor_id,actor_role,action,from_status,to_status,from_version,to_version,
    reason,policy_decision,policy_rule_ids,source_event_key,metadata
  ) values (
    p_creation_id,p_actor_id,'platform','review_' || p_action,'pending_review',v_to_status,
    v_creation.publication_version,v_creation.publication_version,v_reason,
    v_creation.publication_policy_decision,v_creation.publication_policy_rule_ids,p_source_event_key,
    jsonb_build_object('request_fingerprint',p_request_fingerprint)
  );
  insert into public.platform_admin_audit_events(
    actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state
  ) values (
    p_actor_id,'platform.content.moderate','content.publication_' || p_action,'creation',
    p_creation_id::text,p_source_event_key || ':audit',v_reason,
    jsonb_build_object('publication_status','pending_review'),
    jsonb_build_object('publication_status',v_to_status)
  );
  if v_creation.user_id is not null then
    insert into public.notifications(user_id,type,title,body,data)
    values(
      v_creation.user_id,'content_publication',
      case when p_action='approve' then '你的作品已通过发布审核' else '你的作品发布审核未通过' end,
      v_reason,jsonb_build_object('creation_id',p_creation_id,'action',p_action)
    );
  end if;
  return p_creation_id;
end;
$$;

create or replace function public.list_public_content_feed(
  p_before_at timestamptz,
  p_before_id uuid,
  p_limit integer
) returns table(
  id uuid,
  author_id uuid,
  author_name text,
  author_avatar_url text,
  content_kind text,
  title text,
  body text,
  cover_asset_ref text,
  video_asset_ref text,
  related_product_ids uuid[],
  publication_version integer,
  published_at timestamptz,
  product jsonb
)
language sql stable security invoker set search_path = '' as $$
  select
    creation.id,
    creation.user_id,
    coalesce(nullif(profile.display_name,''),'IDO 创作者'),
    profile.avatar_url,
    creation.content_kind,
    creation.public_title,
    creation.public_body,
    creation.cover_asset_ref,
    creation.video_asset_ref,
    creation.related_product_ids,
    creation.publication_version,
    creation.published_at,
    case when product.id is null then null else jsonb_build_object(
      'id',product.id,
      'name',product.name,
      'category',product.category,
      'cover_url',product.cover_url,
      'base_price',product.base_price,
      'currency',product.currency,
      'customizable',product.customizable
    ) end
  from public.creation_projects creation
  left join public.profiles profile on profile.id=creation.user_id
  left join public.products product on product.id=creation.product_id and product.status='active'
  where creation.publication_status='published'
    and creation.moderation_status='active'
    and creation.visibility='public'
    and creation.published_at is not null
    and (
      p_before_at is null
      or (creation.published_at,creation.id) < (p_before_at,coalesce(p_before_id,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
    )
  order by creation.published_at desc,creation.id desc
  limit least(greatest(coalesce(p_limit,20),1),50);
$$;

revoke all on function public.upsert_content_publication_idempotent(uuid,uuid,integer,jsonb,text,uuid[],text,text),
  public.delete_content_publication_idempotent(uuid,uuid,integer,text,text,text),
  public.review_content_publication_idempotent(uuid,uuid,text,text,text,text),
  public.list_public_content_feed(timestamptz,uuid,integer)
from public, anon, authenticated, service_role;
grant execute on function public.upsert_content_publication_idempotent(uuid,uuid,integer,jsonb,text,uuid[],text,text),
  public.delete_content_publication_idempotent(uuid,uuid,integer,text,text,text),
  public.review_content_publication_idempotent(uuid,uuid,text,text,text,text),
  public.list_public_content_feed(timestamptz,uuid,integer)
to service_role;

comment on table public.content_publication_events is
  'Append-only publication lifecycle. Private creation payloads and asset paths are intentionally excluded from event metadata.';
comment on column public.creation_projects.public_title is
  'Explicit public feed title. Never derive public feed responses from the private creation payload.';
comment on column public.creation_projects.cover_asset_ref is
  'Stable private storage reference signed by the API server at read time; never return this raw value to clients.';
