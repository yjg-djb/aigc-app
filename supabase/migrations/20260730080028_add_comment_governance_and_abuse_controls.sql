-- Comment governance completes the public interaction lifecycle: replies keep
-- their context after moderation, authors can redact their own comments, and
-- reports are deduplicated and rate limited inside the database transaction.

alter table public.content_interaction_events
  drop constraint if exists content_interaction_events_action_check;
alter table public.content_interaction_events
  add constraint content_interaction_events_action_check
  check (action in ('follow','unfollow','like','unlike','save','unsave','comment','comment_delete','share'));

alter table public.content_reports
  add column if not exists request_fingerprint text;
update public.content_reports
set request_fingerprint = encode(extensions.digest(source_event_key,'sha256'),'hex')
where request_fingerprint is null;
alter table public.content_reports
  alter column request_fingerprint set not null;
alter table public.content_reports
  drop constraint if exists content_reports_request_fingerprint_check;
alter table public.content_reports
  add constraint content_reports_request_fingerprint_check
  check (request_fingerprint ~ '^[0-9a-f]{64}$');
alter table public.content_reports
  drop constraint if exists content_reports_details_length_check;
alter table public.content_reports
  add constraint content_reports_details_length_check
  check (char_length(details) <= 1000);

create index if not exists content_comments_parent_created_idx
  on public.content_comments(parent_id,created_at,id)
  where parent_id is not null;
create index if not exists content_reports_reporter_recent_idx
  on public.content_reports(reporter_id,created_at desc)
  where reporter_id is not null;

create or replace function public.create_content_comment_idempotent(
  p_creation_id uuid,
  p_user_id uuid,
  p_parent_id uuid,
  p_body text,
  p_moderation_status text,
  p_request_fingerprint text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_existing public.content_interaction_events%rowtype;
  v_creation public.creation_projects%rowtype;
  v_comment_id uuid := gen_random_uuid();
  v_body text := left(btrim(coalesce(p_body,'')),1000);
begin
  if p_creation_id is null or p_user_id is null or char_length(v_body) not between 1 and 1000
    or p_moderation_status not in ('active','reviewing')
    or p_request_fingerprint !~ '^[0-9a-f]{64}$'
    or char_length(btrim(coalesce(p_source_event_key,''))) not between 8 and 200 then
    raise exception using errcode='22023',message='CONTENT_COMMENT_INVALID';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.content_interaction_events where source_event_key=p_source_event_key;
  if found then
    if v_existing.user_id is distinct from p_user_id
      or v_existing.creation_id is distinct from p_creation_id
      or v_existing.action <> 'comment'
      or v_existing.request_fingerprint is distinct from p_request_fingerprint then
      raise exception using errcode='P0001',message='CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT';
    end if;
    return (v_existing.metadata->>'comment_id')::uuid;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('content-comment-rate:' || p_user_id::text,0));
  if (
    select count(*) >= 12 from public.content_interaction_events event
    where event.user_id=p_user_id and event.action='comment'
      and event.created_at >= pg_catalog.now() - interval '1 minute'
  ) then
    raise exception using errcode='P0001',message='CONTENT_COMMENT_RATE_LIMITED';
  end if;
  select * into v_creation from public.creation_projects where id=p_creation_id for key share;
  if not found or v_creation.publication_status <> 'published' or v_creation.moderation_status <> 'active' then
    raise exception using errcode='P0001',message='CONTENT_INTERACTION_NOT_AVAILABLE';
  end if;
  if p_parent_id is not null and not exists(
    select 1 from public.content_comments
    where id=p_parent_id and creation_id=p_creation_id and status='published' and moderation_status='active'
  ) then
    raise exception using errcode='P0001',message='CONTENT_COMMENT_PARENT_NOT_FOUND';
  end if;
  insert into public.content_comments(id,creation_id,user_id,parent_id,body,moderation_status,source_event_key)
  values(v_comment_id,p_creation_id,p_user_id,p_parent_id,v_body,p_moderation_status,p_source_event_key);
  insert into public.content_interaction_events(
    user_id,creation_id,action,request_fingerprint,source_event_key,metadata
  ) values(
    p_user_id,p_creation_id,'comment',p_request_fingerprint,p_source_event_key,
    jsonb_build_object('comment_id',v_comment_id,'parent_id',p_parent_id,'moderation_status',p_moderation_status)
  );
  return v_comment_id;
end;
$$;

create or replace function public.delete_content_comment_idempotent(
  p_comment_id uuid,
  p_user_id uuid,
  p_request_fingerprint text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_existing public.content_interaction_events%rowtype;
  v_comment public.content_comments%rowtype;
begin
  if p_comment_id is null or p_user_id is null
    or p_request_fingerprint !~ '^[0-9a-f]{64}$'
    or char_length(btrim(coalesce(p_source_event_key,''))) not between 8 and 200 then
    raise exception using errcode='22023',message='CONTENT_COMMENT_DELETE_INVALID';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.content_interaction_events where source_event_key=p_source_event_key;
  if found then
    if v_existing.user_id is distinct from p_user_id
      or v_existing.action <> 'comment_delete'
      or v_existing.request_fingerprint is distinct from p_request_fingerprint
      or (v_existing.metadata->>'comment_id')::uuid is distinct from p_comment_id then
      raise exception using errcode='P0001',message='CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.creation_id;
  end if;
  select * into v_comment from public.content_comments where id=p_comment_id for update;
  if not found then
    raise exception using errcode='P0001',message='CONTENT_COMMENT_NOT_FOUND';
  end if;
  if v_comment.user_id is distinct from p_user_id then
    raise exception using errcode='42501',message='CONTENT_COMMENT_DELETE_FORBIDDEN';
  end if;
  if v_comment.status <> 'published' then
    raise exception using errcode='P0001',message='CONTENT_COMMENT_DELETE_STATE_CONFLICT';
  end if;
  update public.content_comments
  set status='deleted',body='[已删除]',deleted_at=pg_catalog.now(),updated_at=pg_catalog.now()
  where id=p_comment_id and status='published';
  insert into public.content_interaction_events(
    user_id,creation_id,action,request_fingerprint,source_event_key,metadata
  ) values(
    p_user_id,v_comment.creation_id,'comment_delete',p_request_fingerprint,p_source_event_key,
    jsonb_build_object('comment_id',p_comment_id,'parent_id',v_comment.parent_id)
  );
  return v_comment.creation_id;
end;
$$;

create or replace function public.submit_content_report_v2_idempotent(
  p_resource_type text,
  p_resource_id uuid,
  p_reporter_id uuid,
  p_category text,
  p_details text,
  p_request_fingerprint text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_existing public.content_reports%rowtype;
  v_report_id uuid := gen_random_uuid();
  v_current_status text;
  v_owner_id uuid;
  v_details text := left(btrim(coalesce(p_details,'')),1000);
begin
  if p_resource_type not in ('creation','comment')
    or p_category not in ('illegal','abuse','infringement','spam','privacy','misleading','other')
    or p_resource_id is null or p_reporter_id is null
    or (p_category='other' and char_length(v_details) < 4)
    or p_request_fingerprint !~ '^[0-9a-f]{64}$'
    or char_length(btrim(coalesce(p_source_event_key,''))) not between 8 and 180 then
    raise exception using errcode='22023',message='CONTENT_REPORT_INVALID';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.content_reports where source_event_key=p_source_event_key;
  if found then
    if v_existing.reporter_id is distinct from p_reporter_id
      or v_existing.resource_type is distinct from p_resource_type
      or v_existing.resource_id is distinct from p_resource_id
      or v_existing.request_fingerprint is distinct from p_request_fingerprint then
      raise exception using errcode='P0001',message='CONTENT_REPORT_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.id;
  end if;
  if p_resource_type='creation' then
    select user_id,moderation_status into v_owner_id,v_current_status
    from public.creation_projects
    where id=p_resource_id and publication_status='published' and moderation_status='active';
  else
    select user_id,moderation_status into v_owner_id,v_current_status
    from public.content_comments
    where id=p_resource_id and status='published' and moderation_status='active';
  end if;
  if v_current_status is null then
    raise exception using errcode='P0001',message='CONTENT_RESOURCE_NOT_REPORTABLE';
  end if;
  if v_owner_id is not null and v_owner_id=p_reporter_id then
    raise exception using errcode='P0001',message='CONTENT_REPORT_SELF_INVALID';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('content-report-rate:' || p_reporter_id::text,0));
  if exists(
    select 1 from public.content_reports report
    where report.reporter_id=p_reporter_id and report.resource_type=p_resource_type
      and report.resource_id=p_resource_id and report.status in ('pending','under_review')
  ) then
    raise exception using errcode='P0001',message='CONTENT_REPORT_ALREADY_PENDING';
  end if;
  if (
    select count(*) >= 20 from public.content_reports report
    where report.reporter_id=p_reporter_id
      and report.created_at >= pg_catalog.now() - interval '1 hour'
  ) then
    raise exception using errcode='P0001',message='CONTENT_REPORT_RATE_LIMITED';
  end if;
  insert into public.content_reports(
    id,reporter_id,resource_type,resource_id,category,details,request_fingerprint,source_event_key
  ) values(
    v_report_id,p_reporter_id,p_resource_type,p_resource_id,p_category,v_details,p_request_fingerprint,p_source_event_key
  );
  insert into public.content_moderation_events(
    resource_type,resource_id,actor_id,actor_role,action,from_status,to_status,
    reason,report_id,source_event_key,metadata
  ) values(
    p_resource_type,p_resource_id,p_reporter_id,'consumer','report_submit',v_current_status,v_current_status,
    p_category,v_report_id,p_source_event_key || ':event',jsonb_build_object('category',p_category)
  );
  return v_report_id;
end;
$$;

create or replace function public.list_public_content_comments_v2(
  p_creation_id uuid,
  p_viewer_id uuid,
  p_before_at timestamptz,
  p_before_id uuid,
  p_limit integer
) returns table(
  id uuid,
  creation_id uuid,
  parent_id uuid,
  parent_author_id uuid,
  parent_author_name text,
  author_id uuid,
  author_name text,
  author_avatar_url text,
  body text,
  presentation_state text,
  moderation_status text,
  viewer_can_delete boolean,
  created_at timestamptz
)
language sql stable security invoker set search_path = '' as $$
  select
    comment.id,
    comment.creation_id,
    comment.parent_id,
    case when parent.status='published' and parent.moderation_status in ('active','reviewing') then parent.user_id else null end,
    case
      when parent.id is null then null
      when parent.status<>'published' or parent.moderation_status='hidden' then '已隐藏评论'
      else coalesce(nullif(parent_profile.display_name,''),'IDO 用户')
    end,
    case when comment.status='published' and comment.moderation_status in ('active','reviewing') then comment.user_id else null end,
    case
      when comment.status<>'published' or comment.moderation_status='hidden' then '评论作者'
      else coalesce(nullif(profile.display_name,''),'IDO 用户')
    end,
    case when comment.status='published' and comment.moderation_status in ('active','reviewing') then profile.avatar_url else null end,
    case
      when comment.status<>'published' then '该评论已删除'
      when comment.moderation_status='hidden' then '该评论因违反社区规则已隐藏'
      else comment.body
    end,
    case
      when comment.status<>'published' then 'deleted'
      when comment.moderation_status='hidden' then 'hidden'
      when comment.moderation_status='reviewing' then 'reviewing'
      else 'active'
    end,
    comment.moderation_status,
    (comment.user_id=p_viewer_id and comment.status='published'),
    comment.created_at
  from public.content_comments comment
  join public.creation_projects creation on creation.id=comment.creation_id
  left join public.profiles profile on profile.id=comment.user_id
  left join public.content_comments parent on parent.id=comment.parent_id
  left join public.profiles parent_profile on parent_profile.id=parent.user_id
  where comment.creation_id=p_creation_id
    and creation.publication_status='published' and creation.moderation_status='active'
    and (
      (comment.status='published' and comment.moderation_status='active')
      or (comment.status='published' and comment.moderation_status='reviewing' and comment.user_id=p_viewer_id)
      or (
        (comment.status<>'published' or comment.moderation_status='hidden')
        and exists(
          select 1 from public.content_comments reply
          where reply.parent_id=comment.id and reply.status='published' and reply.moderation_status='active'
        )
      )
    )
    and (
      p_before_at is null
      or (comment.created_at,comment.id) < (p_before_at,coalesce(p_before_id,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
    )
  order by comment.created_at desc,comment.id desc
  limit least(greatest(coalesce(p_limit,20),1),50);
$$;

revoke all on function public.delete_content_comment_idempotent(uuid,uuid,text,text),
  public.submit_content_report_v2_idempotent(text,uuid,uuid,text,text,text,text),
  public.list_public_content_comments_v2(uuid,uuid,timestamptz,uuid,integer)
from public,anon,authenticated,service_role;
revoke execute on function public.submit_content_report_idempotent(text,uuid,uuid,text,text,text)
from service_role;
grant execute on function public.delete_content_comment_idempotent(uuid,uuid,text,text),
  public.submit_content_report_v2_idempotent(text,uuid,uuid,text,text,text,text),
  public.list_public_content_comments_v2(uuid,uuid,timestamptz,uuid,integer)
to service_role;

comment on function public.delete_content_comment_idempotent(uuid,uuid,text,text) is
  'Author-only soft deletion with body redaction and an immutable idempotency event.';
comment on function public.submit_content_report_v2_idempotent(text,uuid,uuid,text,text,text,text) is
  'Server-owned report submission with self-report prevention, deduplication, rate limiting and privacy-minimized events.';
