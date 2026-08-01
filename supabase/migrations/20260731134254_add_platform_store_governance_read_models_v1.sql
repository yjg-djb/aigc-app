-- Versioned, server-only read boundaries for platform merchant governance.
-- Queue rows deliberately exclude owner/reviewer identifiers, raw application
-- JSON and governance event metadata. Sensitive application fields are only
-- exposed through the single-store detail function after server authorization.

create index if not exists stores_platform_governance_queue_v1_idx
  on public.stores(status,updated_at desc,id desc);

create index if not exists stores_platform_qualification_expiry_v1_idx
  on public.stores(qualification_expires_at,updated_at desc,id desc)
  where status='active' and qualification_expires_at is not null;

create index if not exists stores_platform_qualification_missing_v1_idx
  on public.stores(updated_at desc,id desc)
  where status='active' and qualification_expires_at is null;

create index if not exists store_governance_events_store_keyset_v1_idx
  on public.store_governance_events(store_id,created_at desc,id desc);

create or replace function public.list_platform_store_governance_v1(
  p_status text,
  p_qualification text,
  p_before_at timestamptz,
  p_before_id uuid,
  p_limit integer
) returns table(
  id uuid,
  name text,
  slug text,
  store_type text,
  logo_url text,
  description text,
  status text,
  submitted_at timestamptz,
  qualification_expires_at timestamptz,
  qualification_state text,
  updated_at timestamptz
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_status is null
    or p_status not in ('pending','active','rejected','disabled')
    or (p_qualification is not null and p_qualification not in ('current','expiring','expired','missing'))
    or (p_qualification is not null and p_status <> 'active')
    or p_limit is null or p_limit not between 1 and 51
    or ((p_before_at is null) <> (p_before_id is null)) then
    raise exception using errcode='22023',message='STORE_GOVERNANCE_QUEUE_QUERY_INVALID';
  end if;

  return query
  with page as (
    select candidate.id,candidate.updated_at,candidate.qualification_state
    from (
      select
        store.id,
        store.updated_at,
        case
          when store.qualification_expires_at is null then 'missing'
          when store.qualification_expires_at <= now() then 'expired'
          when store.qualification_expires_at <= now() + interval '30 days' then 'expiring'
          else 'current'
        end as qualification_state
      from public.stores store
      where store.status=p_status
        and (
          p_before_at is null
          or store.updated_at < p_before_at
          or (store.updated_at=p_before_at and store.id < p_before_id)
        )
    ) candidate
    where p_qualification is null or candidate.qualification_state=p_qualification
    order by candidate.updated_at desc,candidate.id desc
    limit p_limit
  )
  select
    store.id,
    left(store.name,160),
    left(store.slug,160),
    store.store_type,
    left(store.logo_url,2048),
    left(store.description,2000),
    store.status,
    store.submitted_at,
    store.qualification_expires_at,
    page.qualification_state,
    store.updated_at
  from page
  join public.stores store on store.id=page.id
  order by page.updated_at desc,page.id desc;
end;
$$;

create or replace function public.get_platform_store_governance_detail_v1(
  p_store_id uuid
) returns table(
  id uuid,
  name text,
  slug text,
  store_type text,
  logo_url text,
  description text,
  status text,
  application_summary jsonb,
  rejection_reason text,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  qualification_type text,
  qualification_number text,
  qualification_expires_at timestamptz,
  qualification_verified_at timestamptz,
  suspension_reason text,
  suspended_at timestamptz,
  restored_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_store_id is null then
    raise exception using errcode='22023',message='STORE_GOVERNANCE_DETAIL_QUERY_INVALID';
  end if;

  return query
  select
    store.id,
    left(store.name,160),
    left(store.slug,160),
    store.store_type,
    left(store.logo_url,2048),
    left(store.description,2000),
    store.status,
    jsonb_strip_nulls(jsonb_build_object(
      'entity_type',case
        when store.application->>'entity_type' in ('individual','company')
          then store.application->>'entity_type'
        else null
      end,
      'entity_name',nullif(left(btrim(store.application->>'entity_name'),160),''),
      'contact_name',nullif(left(btrim(store.application->>'contact_name'),80),''),
      'contact_phone',nullif(left(btrim(store.application->>'contact_phone'),64),''),
      'product_categories',coalesce((
        select jsonb_agg(to_jsonb(left(category.value,80)) order by category.ordinality)
        from jsonb_array_elements_text(
          case
            when jsonb_typeof(store.application->'product_categories')='array'
              then store.application->'product_categories'
            else '[]'::jsonb
          end
        ) with ordinality as category(value,ordinality)
        where category.ordinality <= 20
      ),'[]'::jsonb)
    )),
    left(store.rejection_reason,500),
    store.submitted_at,
    store.reviewed_at,
    left(store.qualification_type,80),
    left(store.qualification_number,120),
    store.qualification_expires_at,
    store.qualification_verified_at,
    left(store.suspension_reason,500),
    store.suspended_at,
    store.restored_at,
    store.created_at,
    store.updated_at
  from public.stores store
  where store.id=p_store_id
    and store.status in ('draft','pending','active','rejected','disabled')
  limit 1;
end;
$$;

create or replace function public.list_platform_store_governance_events_v1(
  p_store_id uuid,
  p_before_at timestamptz,
  p_before_id uuid,
  p_limit integer
) returns table(
  id uuid,
  store_id uuid,
  action text,
  from_status text,
  to_status text,
  reason text,
  created_at timestamptz
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_store_id is null
    or p_limit is null or p_limit not between 1 and 51
    or ((p_before_at is null) <> (p_before_id is null)) then
    raise exception using errcode='22023',message='STORE_GOVERNANCE_HISTORY_QUERY_INVALID';
  end if;

  return query
  select
    event.id,
    event.store_id,
    event.action,
    event.from_status,
    event.to_status,
    left(event.reason,500),
    event.created_at
  from public.store_governance_events event
  where event.store_id=p_store_id
    and (
      p_before_at is null
      or event.created_at < p_before_at
      or (event.created_at=p_before_at and event.id < p_before_id)
    )
  order by event.created_at desc,event.id desc
  limit p_limit;
end;
$$;

revoke all on function public.list_platform_store_governance_v1(text,text,timestamptz,uuid,integer),
  public.get_platform_store_governance_detail_v1(uuid),
  public.list_platform_store_governance_events_v1(uuid,timestamptz,uuid,integer)
from public,anon,authenticated,service_role;

grant execute on function public.list_platform_store_governance_v1(text,text,timestamptz,uuid,integer),
  public.get_platform_store_governance_detail_v1(uuid),
  public.list_platform_store_governance_events_v1(uuid,timestamptz,uuid,integer)
to service_role;

comment on function public.list_platform_store_governance_v1(text,text,timestamptz,uuid,integer) is
  'Server-only, privacy-minimized merchant-governance queue with stable keyset pagination.';
comment on function public.get_platform_store_governance_detail_v1(uuid) is
  'Server-only merchant review detail with an explicit application and qualification projection.';
comment on function public.list_platform_store_governance_events_v1(uuid,timestamptz,uuid,integer) is
  'Server-only, single-store governance history without actor identifiers, source keys or metadata.';
