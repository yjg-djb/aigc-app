-- Versioned, server-only read boundary for the platform content-safety queue.
-- The function selects only moderation-safe summaries, performs queue filters
-- and keyset pagination in PostgreSQL, and never reads creation payload JSON.

create index if not exists content_reports_active_resource_created_idx
  on public.content_reports(resource_type,resource_id,created_at desc,id desc)
  where status in ('pending','under_review');

create index if not exists creation_projects_moderation_queue_idx
  on public.creation_projects(moderation_status,created_at desc,id desc)
  where moderation_status in ('reviewing','hidden');

create index if not exists creation_projects_publication_review_queue_idx
  on public.creation_projects(created_at desc,id desc)
  where publication_status = 'pending_review';

create index if not exists content_comments_moderation_queue_idx
  on public.content_comments(moderation_status,created_at desc,id desc)
  where moderation_status in ('reviewing','hidden');

create or replace function public.list_content_safety_cases_v1(
  p_queue text,
  p_resource_type text,
  p_resource_id uuid,
  p_before_at timestamptz,
  p_before_id text,
  p_limit integer
) returns table(
  case_id text,
  resource_type text,
  resource_id uuid,
  owner_id uuid,
  title text,
  body text,
  image_url text,
  publication_status text,
  moderation_status text,
  moderation_reason text,
  created_at timestamptz,
  active_report jsonb,
  active_appeal jsonb,
  active_publication_appeal jsonb
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_queue is null or p_queue not in ('reported','reviewing','hidden','appealed','resolved','all')
    or p_resource_type is null or p_resource_type not in ('all','creation','comment')
    or (p_resource_id is not null and p_resource_type='all')
    or p_limit is null or p_limit not between 1 and 51
    or ((p_before_at is null) <> (p_before_id is null))
    or (p_before_id is not null and p_before_id !~ '^(creation|comment):[0-9a-f-]{36}$')
    or (p_before_id is not null and p_resource_type <> 'all' and split_part(p_before_id,':',1) <> p_resource_type) then
    raise exception using errcode='22023',message='CONTENT_SAFETY_QUEUE_QUERY_INVALID';
  end if;

  return query
  with raw_candidate_keys as (
    select 'creation'::text as resource_type,creation.id as resource_id
    from public.creation_projects creation
    where p_queue in ('reviewing','all')
      and (creation.publication_status='pending_review' or creation.moderation_status='reviewing')

    union all

    select 'comment'::text,comment.id
    from public.content_comments comment
    where p_queue in ('reviewing','all') and comment.moderation_status='reviewing'

    union all

    select 'creation'::text,creation.id
    from public.creation_projects creation
    where p_queue in ('hidden','all') and creation.moderation_status='hidden'

    union all

    select 'comment'::text,comment.id
    from public.content_comments comment
    where p_queue in ('hidden','all') and comment.moderation_status='hidden'

    union all

    select report.resource_type,report.resource_id
    from public.content_reports report
    where (p_queue='reported' and report.status='pending')
      or (p_queue='reviewing' and report.status='under_review')
      or (p_queue='resolved' and report.status in ('resolved','dismissed'))
      or p_queue='all'

    union all

    select appeal.resource_type,appeal.resource_id
    from public.content_moderation_appeals appeal
    where (p_queue='appealed' and appeal.status='pending')
      or (p_queue='resolved' and appeal.status in ('approved','rejected'))
      or p_queue='all'

    union all

    select 'creation'::text,appeal.creation_id
    from public.content_publication_appeals appeal
    where (p_queue='appealed' and appeal.status='pending')
      or (p_queue='resolved' and appeal.status in ('approved','rejected','superseded'))
      or p_queue='all'
  ),
  candidate_keys as (
    select distinct candidate.resource_type,candidate.resource_id
    from raw_candidate_keys candidate
    where (p_resource_type='all' or candidate.resource_type=p_resource_type)
      and (p_resource_id is null or candidate.resource_id=p_resource_id)
      and (
        p_queue <> 'resolved'
        or (
          not exists (
            select 1 from public.content_reports report
            where report.resource_type=candidate.resource_type
              and report.resource_id=candidate.resource_id
              and report.status in ('pending','under_review')
          )
          and not exists (
            select 1 from public.content_moderation_appeals appeal
            where appeal.resource_type=candidate.resource_type
              and appeal.resource_id=candidate.resource_id
              and appeal.status='pending'
          )
          and (
            candidate.resource_type <> 'creation'
            or not exists (
              select 1 from public.content_publication_appeals appeal
              where appeal.creation_id=candidate.resource_id and appeal.status='pending'
            )
          )
        )
      )
  ),
  resources as (
    select
      ('creation:' || creation.id::text) as case_id,
      'creation'::text as resource_type,
      creation.id as resource_id,
      creation.user_id as owner_id,
      coalesce(nullif(creation.public_title,''),'未命名作品') as title,
      left(coalesce(creation.public_body,''),500) as body,
      creation.cover_asset_ref as image_url,
      creation.publication_status,
      creation.moderation_status,
      creation.moderation_reason,
      creation.created_at
    from candidate_keys candidate
    join public.creation_projects creation
      on candidate.resource_type='creation' and creation.id=candidate.resource_id

    union all

    select
      ('comment:' || comment.id::text) as case_id,
      'comment'::text as resource_type,
      comment.id as resource_id,
      comment.user_id as owner_id,
      ('评论 · ' || coalesce(nullif(creation.public_title,''),'关联作品')) as title,
      left(coalesce(comment.body,''),1000) as body,
      null::text as image_url,
      null::text as publication_status,
      comment.moderation_status,
      comment.moderation_reason,
      comment.created_at
    from candidate_keys candidate
    join public.content_comments comment
      on candidate.resource_type='comment' and comment.id=candidate.resource_id
    left join public.creation_projects creation on creation.id=comment.creation_id
  ),
  page as (
    select resource.*
    from resources resource
    where p_before_at is null
      or resource.created_at < p_before_at
      or (resource.created_at=p_before_at and resource.case_id collate "C" < p_before_id collate "C")
    order by resource.created_at desc,resource.case_id collate "C" desc
    limit p_limit
  )
  select
    page.case_id,
    page.resource_type,
    page.resource_id,
    page.owner_id,
    page.title,
    page.body,
    page.image_url,
    page.publication_status,
    page.moderation_status,
    page.moderation_reason,
    page.created_at,
    report.summary as active_report,
    appeal.summary as active_appeal,
    publication_appeal.summary as active_publication_appeal
  from page
  left join lateral (
    select jsonb_build_object(
      'id',report.id,
      'resource_type',report.resource_type,
      'resource_id',report.resource_id,
      'category',report.category,
      'details',report.details,
      'status',report.status,
      'resolution',report.resolution,
      'created_at',report.created_at,
      'updated_at',report.updated_at,
      'resolved_at',report.resolved_at
    ) as summary
    from public.content_reports report
    where report.resource_type=page.resource_type
      and report.resource_id=page.resource_id
      and report.status in ('pending','under_review')
    order by report.created_at desc,report.id desc
    limit 1
  ) report on true
  left join lateral (
    select jsonb_build_object(
      'id',appeal.id,
      'resource_type',appeal.resource_type,
      'resource_id',appeal.resource_id,
      'reason',appeal.reason,
      'status',appeal.status,
      'resolution_note',appeal.resolution_note,
      'reviewed_at',appeal.reviewed_at,
      'created_at',appeal.created_at,
      'updated_at',appeal.updated_at
    ) as summary
    from public.content_moderation_appeals appeal
    where appeal.resource_type=page.resource_type
      and appeal.resource_id=page.resource_id
      and appeal.status='pending'
    order by appeal.created_at desc,appeal.id desc
    limit 1
  ) appeal on true
  left join lateral (
    select jsonb_build_object(
      'id',appeal.id,
      'creation_id',appeal.creation_id,
      'publication_version',appeal.publication_version,
      'reason',appeal.reason,
      'status',appeal.status,
      'resolution_note',appeal.resolution_note,
      'reviewed_at',appeal.reviewed_at,
      'created_at',appeal.created_at,
      'updated_at',appeal.updated_at
    ) as summary
    from public.content_publication_appeals appeal
    where page.resource_type='creation'
      and appeal.creation_id=page.resource_id
      and appeal.status='pending'
    order by appeal.created_at desc,appeal.id desc
    limit 1
  ) publication_appeal on true
  order by page.created_at desc,page.case_id collate "C" desc;
end;
$$;

revoke all on function public.list_content_safety_cases_v1(text,text,uuid,timestamptz,text,integer)
from public,anon,authenticated,service_role;
grant execute on function public.list_content_safety_cases_v1(text,text,uuid,timestamptz,text,integer)
to service_role;

comment on function public.list_content_safety_cases_v1(text,text,uuid,timestamptz,text,integer) is
  'Server-only, privacy-minimized content-safety queue read model with stable keyset pagination.';
