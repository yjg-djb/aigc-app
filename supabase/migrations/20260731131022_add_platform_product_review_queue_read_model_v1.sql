-- Versioned, server-only read boundary for the platform product-review queue.
-- The projection intentionally excludes store owners, reviewer identities,
-- policy rule identifiers, request fingerprints and unrelated product fields.

create index if not exists products_platform_review_queue_v1_idx
  on public.products(status,updated_at desc,id desc);

create or replace function public.list_platform_product_reviews_v1(
  p_status text,
  p_product_id uuid,
  p_before_at timestamptz,
  p_before_id uuid,
  p_limit integer
) returns table(
  id uuid,
  store_id uuid,
  sku text,
  name text,
  category text,
  category_id uuid,
  brand_id uuid,
  ip_license_id uuid,
  resource_type text,
  description text,
  cover_url text,
  base_price numeric,
  currency text,
  customizable boolean,
  status text,
  policy_decision text,
  created_at timestamptz,
  updated_at timestamptz,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  review_reason text,
  governance_reason text,
  governed_at timestamptz,
  current_review_version_id uuid,
  approved_review_version_id uuid,
  store_summary jsonb,
  review_version jsonb,
  base_review_version jsonb,
  active_appeal jsonb
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_status is null
    or p_status not in ('pending_review','active','rejected','suspended','all')
    or (p_status='all' and p_product_id is null)
    or p_limit is null or p_limit not between 1 and 51
    or ((p_before_at is null) <> (p_before_id is null))
    or (p_product_id is not null and (p_before_at is not null or p_limit <> 1)) then
    raise exception using errcode='22023',message='PRODUCT_REVIEW_QUEUE_QUERY_INVALID';
  end if;

  return query
  with page as (
    select product.id,product.updated_at
    from public.products product
    join public.stores store on store.id=product.store_id
      and store.status in ('draft','pending','active','rejected','disabled')
    where product.status in ('pending_review','active','rejected','suspended')
      and (p_status='all' or product.status=p_status)
      and (p_product_id is null or product.id=p_product_id)
      and (
        p_before_at is null
        or product.updated_at < p_before_at
        or (product.updated_at=p_before_at and product.id < p_before_id)
      )
    order by product.updated_at desc,product.id desc
    limit p_limit
  )
  select
    product.id,
    product.store_id,
    product.sku,
    product.name,
    product.category,
    product.category_id,
    product.brand_id,
    product.ip_license_id,
    product.resource_type,
    left(product.description,2000),
    product.cover_url,
    product.base_price,
    product.currency,
    product.customizable,
    product.status,
    product.policy_decision,
    product.created_at,
    product.updated_at,
    product.submitted_at,
    product.reviewed_at,
    left(product.review_reason,2000),
    left(product.governance_reason,2000),
    product.governed_at,
    product.current_review_version_id,
    product.approved_review_version_id,
    jsonb_build_object(
      'id',store.id,
      'name',store.name,
      'store_type',store.store_type,
      'status',store.status
    ) as store_summary,
    case when review_version.id is null then null else jsonb_build_object(
      'id',review_version.id,
      'product_id',review_version.product_id,
      'store_id',review_version.store_id,
      'version',review_version.version,
      'base_version_id',review_version.base_version_id,
      'status',review_version.status,
      'snapshot',review_version.snapshot,
      'submitted_at',review_version.submitted_at,
      'reviewed_at',review_version.reviewed_at,
      'review_reason',left(review_version.review_reason,2000)
    ) end as review_version,
    case when base_review_version.id is null then null else jsonb_build_object(
      'id',base_review_version.id,
      'version',base_review_version.version,
      'status',base_review_version.status,
      'snapshot',base_review_version.snapshot
    ) end as base_review_version,
    case when appeal.id is null then null else jsonb_build_object(
      'id',appeal.id,
      'product_id',appeal.product_id,
      'store_id',appeal.store_id,
      'reason',left(appeal.reason,2000),
      'status',appeal.status,
      'created_at',appeal.created_at,
      'updated_at',appeal.updated_at
    ) end as active_appeal
  from page
  join public.products product on product.id=page.id
  join public.stores store on store.id=product.store_id
  left join lateral (
    select version.*
    from public.product_review_versions version
    where version.id=product.current_review_version_id and version.product_id=product.id
    limit 1
  ) review_version on true
  left join public.product_review_versions base_review_version
    on base_review_version.id=review_version.base_version_id
      and base_review_version.product_id=product.id
  left join lateral (
    select pending_appeal.*
    from public.product_governance_appeals pending_appeal
    where pending_appeal.product_id=product.id and pending_appeal.status='pending'
    order by pending_appeal.created_at desc,pending_appeal.id desc
    limit 1
  ) appeal on true
  order by page.updated_at desc,page.id desc;
end;
$$;

revoke all on function public.list_platform_product_reviews_v1(text,uuid,timestamptz,uuid,integer)
from public,anon,authenticated,service_role;
grant execute on function public.list_platform_product_reviews_v1(text,uuid,timestamptz,uuid,integer)
to service_role;

comment on function public.list_platform_product_reviews_v1(text,uuid,timestamptz,uuid,integer) is
  'Server-only, privacy-minimized product-review queue with stable keyset pagination and current evidence.';

-- Keep the review transition and merchant notification atomic. This also
-- covers batch review, which calls the same function for every item.
create or replace function public.review_product_version(
  p_product_id uuid,
  p_review_version_id uuid,
  p_decision text,
  p_reason text,
  p_admin_id uuid
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_version public.product_review_versions%rowtype;
  v_store public.stores%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason,'')),'');
  v_approved boolean := p_decision='approve';
begin
  if p_decision not in ('approve','reject') then
    raise exception using errcode='22023',message='Invalid product review decision';
  end if;
  if not v_approved and char_length(coalesce(v_reason,'')) < 4 then
    raise exception using errcode='22023',message='A rejection reason is required';
  end if;

  select product.* into v_product
  from public.products product where product.id=p_product_id for update;
  if not found then raise exception 'Product not found'; end if;

  select version.* into v_version
  from public.product_review_versions version
  where version.id=p_review_version_id and version.product_id=p_product_id
  for update;
  if not found then raise exception 'Review version not found'; end if;

  if v_product.status <> 'pending_review'
    or v_product.current_review_version_id is distinct from v_version.id
    or v_version.status <> 'pending' then
    raise exception 'Product review version has changed';
  end if;

  select store.* into v_store
  from public.stores store where store.id=v_product.store_id for share;
  if not found or v_store.status <> 'active' then raise exception 'Store is not active'; end if;

  update public.product_review_versions as version set
    status=case when v_approved then 'approved' else 'rejected' end,
    reviewed_by=p_admin_id,
    reviewed_at=now(),
    review_reason=v_reason
  where version.id=v_version.id;

  update public.products as product set
    status=case when v_approved then 'active' else 'rejected' end,
    approved_review_version_id=case when v_approved then v_version.id else approved_review_version_id end,
    reviewed_by=p_admin_id,
    reviewed_at=now(),
    review_reason=v_reason,
    updated_at=now()
  where product.id=v_product.id;

  if v_store.owner_id is not null then
    insert into public.notifications(
      user_id,type,category,title,body,data,source_event_key
    ) values (
      v_store.owner_id,
      'product_review',
      'system',
      case when v_approved then '商品审核已通过' else '商品审核需要修改' end,
      case when v_approved then '《' || v_product.name || '》已上架到市场。' else v_reason end,
      jsonb_build_object('product_id',v_product.id,'decision',p_decision),
      'product-review:' || v_version.id::text
    ) on conflict do nothing;
  end if;
end;
$$;

revoke all on function public.review_product_version(uuid,uuid,text,text,uuid)
from public,anon,authenticated,service_role;
grant execute on function public.review_product_version(uuid,uuid,text,text,uuid)
to service_role;
