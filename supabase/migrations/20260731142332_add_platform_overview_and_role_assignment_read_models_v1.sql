-- Versioned, server-only read boundaries for the platform overview and
-- administrator-role lifecycle. The overview returns aggregate counts only;
-- role reads use a fixed projection and stable keyset pagination.

create index if not exists platform_admin_roles_keyset_v1_idx
  on public.platform_admin_role_assignments(created_at desc,id desc);

create index if not exists platform_admin_roles_status_keyset_v1_idx
  on public.platform_admin_role_assignments(status,created_at desc,id desc);

create or replace function public.get_platform_overview_metrics_v1()
returns table(
  generated_at timestamptz,
  merchants_pending bigint,
  merchants_active bigint,
  merchants_disabled bigint,
  merchants_qualification_expiring bigint,
  catalog_pending_review bigint,
  orders_operating bigint,
  after_sales_open bigint,
  finance_exceptions bigint,
  content_pending_reports bigint,
  ai_failed_jobs bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with merchant_metrics as (
    select
      count(*) filter (where store.status='pending') as pending,
      count(*) filter (where store.status='active') as active,
      count(*) filter (where store.status='disabled') as disabled,
      count(*) filter (
        where store.status='active'
          and store.qualification_expires_at is not null
          and store.qualification_expires_at >= now()
          and store.qualification_expires_at <= now() + interval '30 days'
      ) as qualification_expiring
    from public.stores store
  ),
  catalog_metrics as (
    select count(*) filter (where product.status='pending_review') as pending_review
    from public.products product
  ),
  order_metrics as (
    select count(*) filter (where customer_order.status in ('paid','processing','shipped')) as operating
    from public.orders customer_order
  ),
  after_sale_metrics as (
    select count(*) filter (
      where request.status in (
        'pending_merchant','awaiting_consumer','merchant_approved','pending_platform',
        'approved','approved_pending_refund'
      )
    ) as open
    from public.after_sale_requests request
  ),
  finance_metrics as (
    select count(*) filter (where adjustment.status in ('draft','pending_review')) as exceptions
    from public.settlement_adjustments adjustment
  ),
  content_metrics as (
    select count(*) filter (where report.status in ('pending','under_review')) as pending_reports
    from public.content_reports report
  ),
  ai_metrics as (
    select count(*) filter (where job.status='failed') as failed_jobs
    from public.generation_jobs job
  )
  select
    now(),
    merchant_metrics.pending,
    merchant_metrics.active,
    merchant_metrics.disabled,
    merchant_metrics.qualification_expiring,
    catalog_metrics.pending_review,
    order_metrics.operating,
    after_sale_metrics.open,
    finance_metrics.exceptions,
    content_metrics.pending_reports,
    ai_metrics.failed_jobs
  from merchant_metrics,catalog_metrics,order_metrics,after_sale_metrics,
    finance_metrics,content_metrics,ai_metrics;
$$;

create or replace function public.list_platform_admin_role_assignments_v1(
  p_scope text,
  p_checked_at timestamptz,
  p_before_at timestamptz,
  p_before_id uuid,
  p_limit integer
) returns table(
  id uuid,
  user_id uuid,
  role text,
  status text,
  reason text,
  expires_at timestamptz,
  created_at timestamptz,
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
    or p_scope not in ('all','effective','expired','revoked')
    or p_checked_at is null
    or p_limit is null or p_limit not between 1 and 51
    or ((p_before_at is null) <> (p_before_id is null)) then
    raise exception using errcode='22023',message='PLATFORM_ROLE_ASSIGNMENT_LIST_QUERY_INVALID';
  end if;

  return query
  select
    assignment.id,
    assignment.user_id,
    assignment.role,
    assignment.status,
    left(assignment.reason,500),
    assignment.expires_at,
    assignment.created_at,
    assignment.revoked_at,
    case when profile.id is null then null else jsonb_strip_nulls(jsonb_build_object(
      'display_name',nullif(left(btrim(profile.display_name),80),''),
      'avatar_url',nullif(left(btrim(profile.avatar_url),2048),'')
    )) end
  from public.platform_admin_role_assignments assignment
  left join public.profiles profile on profile.id=assignment.user_id
  where (
      p_scope='all'
      or (p_scope='effective' and assignment.status='active'
        and (assignment.expires_at is null or assignment.expires_at > p_checked_at))
      or (p_scope='expired' and assignment.status='active'
        and assignment.expires_at is not null and assignment.expires_at <= p_checked_at)
      or (p_scope='revoked' and assignment.status='revoked')
    )
    and (
      p_before_at is null
      or assignment.created_at < p_before_at
      or (assignment.created_at=p_before_at and assignment.id < p_before_id)
    )
  order by assignment.created_at desc,assignment.id desc
  limit p_limit;
end;
$$;

create or replace function public.get_platform_admin_role_assignment_v1(
  p_assignment_id uuid
) returns table(
  id uuid,
  user_id uuid,
  role text,
  status text,
  reason text,
  expires_at timestamptz,
  created_at timestamptz,
  revoked_at timestamptz,
  profile_summary jsonb
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_assignment_id is null then
    raise exception using errcode='22023',message='PLATFORM_ROLE_ASSIGNMENT_DETAIL_QUERY_INVALID';
  end if;

  return query
  select
    assignment.id,
    assignment.user_id,
    assignment.role,
    assignment.status,
    left(assignment.reason,500),
    assignment.expires_at,
    assignment.created_at,
    assignment.revoked_at,
    case when profile.id is null then null else jsonb_strip_nulls(jsonb_build_object(
      'display_name',nullif(left(btrim(profile.display_name),80),''),
      'avatar_url',nullif(left(btrim(profile.avatar_url),2048),'')
    )) end
  from public.platform_admin_role_assignments assignment
  left join public.profiles profile on profile.id=assignment.user_id
  where assignment.id=p_assignment_id
  limit 1;
end;
$$;

revoke all on function public.get_platform_overview_metrics_v1(),
  public.list_platform_admin_role_assignments_v1(text,timestamptz,timestamptz,uuid,integer),
  public.get_platform_admin_role_assignment_v1(uuid)
from public,anon,authenticated,service_role;

grant execute on function public.get_platform_overview_metrics_v1(),
  public.list_platform_admin_role_assignments_v1(text,timestamptz,timestamptz,uuid,integer),
  public.get_platform_admin_role_assignment_v1(uuid)
to service_role;

comment on function public.get_platform_overview_metrics_v1() is
  'Server-only exact platform task counts; returns no business rows or user identifiers.';
comment on function public.list_platform_admin_role_assignments_v1(text,timestamptz,timestamptz,uuid,integer) is
  'Server-only, privacy-minimized administrator role list with stable keyset pagination.';
comment on function public.get_platform_admin_role_assignment_v1(uuid) is
  'Server-only, privacy-minimized single administrator role assignment read model.';
