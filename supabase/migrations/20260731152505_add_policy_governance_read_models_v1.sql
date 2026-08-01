-- Versioned, server-only read boundaries for brand, IP-license and sensitive
-- term governance. Projections exclude actor ids, normalized matching fields,
-- private evidence paths and idempotency metadata.

create index if not exists brand_registry_keyset_v1_idx
  on public.brand_registry(updated_at desc,id desc);
create index if not exists brand_registry_status_keyset_v1_idx
  on public.brand_registry(status,updated_at desc,id desc);

create index if not exists ip_license_expiry_keyset_v1_idx
  on public.ip_license_grants(expires_at asc,id asc);
create index if not exists ip_license_status_expiry_keyset_v1_idx
  on public.ip_license_grants(status,expires_at asc,id asc)
  include (starts_at);

create index if not exists sensitive_term_rule_keyset_v1_idx
  on public.sensitive_term_rules(updated_at desc,id desc);
create index if not exists sensitive_term_rule_status_keyset_v1_idx
  on public.sensitive_term_rules(status,updated_at desc,id desc);

create or replace function public.get_policy_governance_summary_v1(
  p_checked_at timestamptz
) returns table(
  checked_at timestamptz,
  active_brands bigint,
  pending_brands bigint,
  active_licenses bigint,
  expiring_licenses bigint,
  active_rules bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_checked_at is null then
    raise exception using errcode='22023',message='POLICY_GOVERNANCE_SUMMARY_QUERY_INVALID';
  end if;

  return query
  select
    p_checked_at,
    (select count(*) from public.brand_registry brand where brand.status='active'),
    (select count(*) from public.brand_registry brand where brand.status='pending'),
    (select count(*) from public.ip_license_grants license
      where license.status='active' and license.starts_at<=p_checked_at and license.expires_at>p_checked_at),
    (select count(*) from public.ip_license_grants license
      where license.status='active' and license.expires_at>p_checked_at
        and license.expires_at<=p_checked_at + interval '30 days'),
    (select count(*) from public.sensitive_term_rules rule where rule.status='active');
end;
$$;

create or replace function public.list_brand_registry_v1(
  p_scope text,
  p_before_at timestamptz,
  p_before_id uuid,
  p_limit integer
) returns table(
  id uuid,
  name text,
  aliases text[],
  logo_url text,
  owner_entity_name text,
  owner_store_id uuid,
  status text,
  verification_note text,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_scope is null or p_scope not in ('all','pending','active','suspended','rejected')
    or p_limit is null or p_limit not between 1 and 51
    or ((p_before_at is null) <> (p_before_id is null)) then
    raise exception using errcode='22023',message='BRAND_REGISTRY_LIST_QUERY_INVALID';
  end if;

  return query
  select
    brand.id,left(brand.name,120),brand.aliases[1:20],left(brand.logo_url,2048),
    left(brand.owner_entity_name,200),brand.owner_store_id,brand.status,
    left(brand.verification_note,500),brand.created_at,brand.updated_at
  from public.brand_registry brand
  where (p_scope='all' or brand.status=p_scope)
    and (
      p_before_at is null
      or brand.updated_at<p_before_at
      or (brand.updated_at=p_before_at and brand.id<p_before_id)
    )
  order by brand.updated_at desc,brand.id desc
  limit p_limit;
end;
$$;

create or replace function public.get_brand_registry_v1(
  p_resource_id uuid
) returns table(
  id uuid,
  name text,
  aliases text[],
  logo_url text,
  owner_entity_name text,
  owner_store_id uuid,
  status text,
  verification_note text,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_resource_id is null then
    raise exception using errcode='22023',message='BRAND_REGISTRY_DETAIL_QUERY_INVALID';
  end if;

  return query
  select
    brand.id,left(brand.name,120),brand.aliases[1:20],left(brand.logo_url,2048),
    left(brand.owner_entity_name,200),brand.owner_store_id,brand.status,
    left(brand.verification_note,500),brand.created_at,brand.updated_at
  from public.brand_registry brand
  where brand.id=p_resource_id
  limit 1;
end;
$$;

create or replace function public.list_ip_license_grants_v1(
  p_scope text,
  p_checked_at timestamptz,
  p_after_at timestamptz,
  p_after_id uuid,
  p_limit integer
) returns table(
  id uuid,
  brand_id uuid,
  ip_name text,
  licensor_name text,
  licensee_store_id uuid,
  territories text[],
  channels text[],
  category_ids uuid[],
  starts_at timestamptz,
  expires_at timestamptz,
  status text,
  evidence_attached boolean,
  license_reference text,
  review_note text,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_scope is null
    or p_scope not in ('all','effective','expiring','expired','draft','pending','revoked','rejected')
    or p_checked_at is null
    or p_limit is null or p_limit not between 1 and 51
    or ((p_after_at is null) <> (p_after_id is null)) then
    raise exception using errcode='22023',message='IP_LICENSE_LIST_QUERY_INVALID';
  end if;

  return query
  select
    license.id,license.brand_id,left(license.ip_name,160),left(license.licensor_name,200),
    license.licensee_store_id,license.territories[1:30],license.channels[1:20],
    license.category_ids[1:100],license.starts_at,license.expires_at,license.status,
    license.evidence_object_path is not null,left(license.license_reference,120),
    left(license.review_note,500),license.created_at,license.updated_at
  from public.ip_license_grants license
  where (
      p_scope='all'
      or (p_scope='effective' and license.status='active'
        and license.starts_at<=p_checked_at and license.expires_at>p_checked_at)
      or (p_scope='expiring' and license.status='active'
        and license.expires_at>p_checked_at and license.expires_at<=p_checked_at + interval '30 days')
      or (p_scope='expired' and (license.status='expired'
        or (license.status='active' and license.expires_at<=p_checked_at)))
      or (p_scope in ('draft','pending','revoked','rejected') and license.status=p_scope)
    )
    and (
      p_after_at is null
      or license.expires_at>p_after_at
      or (license.expires_at=p_after_at and license.id>p_after_id)
    )
  order by license.expires_at asc,license.id asc
  limit p_limit;
end;
$$;

create or replace function public.get_ip_license_grant_v1(
  p_resource_id uuid
) returns table(
  id uuid,
  brand_id uuid,
  ip_name text,
  licensor_name text,
  licensee_store_id uuid,
  territories text[],
  channels text[],
  category_ids uuid[],
  starts_at timestamptz,
  expires_at timestamptz,
  status text,
  evidence_attached boolean,
  license_reference text,
  review_note text,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_resource_id is null then
    raise exception using errcode='22023',message='IP_LICENSE_DETAIL_QUERY_INVALID';
  end if;

  return query
  select
    license.id,license.brand_id,left(license.ip_name,160),left(license.licensor_name,200),
    license.licensee_store_id,license.territories[1:30],license.channels[1:20],
    license.category_ids[1:100],license.starts_at,license.expires_at,license.status,
    license.evidence_object_path is not null,left(license.license_reference,120),
    left(license.review_note,500),license.created_at,license.updated_at
  from public.ip_license_grants license
  where license.id=p_resource_id
  limit 1;
end;
$$;

create or replace function public.list_sensitive_term_rules_v1(
  p_scope text,
  p_before_at timestamptz,
  p_before_id uuid,
  p_limit integer
) returns table(
  id uuid,
  term text,
  match_mode text,
  scopes text[],
  decision text,
  status text,
  note text,
  version integer,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_scope is null or p_scope not in ('all','active','disabled')
    or p_limit is null or p_limit not between 1 and 51
    or ((p_before_at is null) <> (p_before_id is null)) then
    raise exception using errcode='22023',message='SENSITIVE_TERM_RULE_LIST_QUERY_INVALID';
  end if;

  return query
  select
    rule.id,left(rule.term,120),rule.match_mode,rule.scopes[1:3],rule.decision,
    rule.status,left(rule.note,500),rule.version,rule.created_at,rule.updated_at
  from public.sensitive_term_rules rule
  where (p_scope='all' or rule.status=p_scope)
    and (
      p_before_at is null
      or rule.updated_at<p_before_at
      or (rule.updated_at=p_before_at and rule.id<p_before_id)
    )
  order by rule.updated_at desc,rule.id desc
  limit p_limit;
end;
$$;

create or replace function public.get_sensitive_term_rule_v1(
  p_resource_id uuid
) returns table(
  id uuid,
  term text,
  match_mode text,
  scopes text[],
  decision text,
  status text,
  note text,
  version integer,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_resource_id is null then
    raise exception using errcode='22023',message='SENSITIVE_TERM_RULE_DETAIL_QUERY_INVALID';
  end if;

  return query
  select
    rule.id,left(rule.term,120),rule.match_mode,rule.scopes[1:3],rule.decision,
    rule.status,left(rule.note,500),rule.version,rule.created_at,rule.updated_at
  from public.sensitive_term_rules rule
  where rule.id=p_resource_id
  limit 1;
end;
$$;

create or replace function public.get_merchant_policy_options_v1(
  p_store_id uuid,
  p_checked_at timestamptz
) returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  result jsonb;
begin
  if p_store_id is null or p_checked_at is null then
    raise exception using errcode='22023',message='MERCHANT_POLICY_OPTIONS_QUERY_INVALID';
  end if;

  select jsonb_build_object(
    'brands',coalesce((
      select jsonb_agg(to_jsonb(brand_option) order by brand_option.name,brand_option.id)
      from (
        select
          brand.id,left(brand.name,120) as name,brand.aliases[1:20] as aliases,
          left(brand.logo_url,2048) as logo_url,left(brand.owner_entity_name,200) as owner_entity_name,
          brand.owner_store_id,brand.status,left(brand.verification_note,500) as verification_note,
          brand.created_at,brand.updated_at
        from public.brand_registry brand
        where brand.status='active'
          and (
            brand.owner_store_id=p_store_id
            or exists (
              select 1 from public.ip_license_grants license
              where license.brand_id=brand.id and license.licensee_store_id=p_store_id
                and license.status='active' and license.evidence_object_path is not null
                and license.starts_at<=p_checked_at and license.expires_at>p_checked_at
            )
          )
        order by brand.name,brand.id
        limit 500
      ) brand_option
    ),'[]'::jsonb),
    'licenses',coalesce((
      select jsonb_agg(to_jsonb(license_option) order by license_option.expires_at,license_option.id)
      from (
        select
          license.id,license.brand_id,left(license.ip_name,160) as ip_name,
          left(license.licensor_name,200) as licensor_name,license.licensee_store_id,
          license.territories[1:30] as territories,license.channels[1:20] as channels,
          license.category_ids[1:100] as category_ids,license.starts_at,license.expires_at,
          license.status,true as evidence_attached,left(license.license_reference,120) as license_reference,
          left(license.review_note,500) as review_note,license.created_at,license.updated_at
        from public.ip_license_grants license
        where license.licensee_store_id=p_store_id and license.status='active'
          and license.evidence_object_path is not null
          and license.starts_at<=p_checked_at and license.expires_at>p_checked_at
        order by license.expires_at,license.id
        limit 500
      ) license_option
    ),'[]'::jsonb)
  ) into result;
  return result;
end;
$$;

revoke all on function public.get_policy_governance_summary_v1(timestamptz),
  public.list_brand_registry_v1(text,timestamptz,uuid,integer),
  public.get_brand_registry_v1(uuid),
  public.list_ip_license_grants_v1(text,timestamptz,timestamptz,uuid,integer),
  public.get_ip_license_grant_v1(uuid),
  public.list_sensitive_term_rules_v1(text,timestamptz,uuid,integer),
  public.get_sensitive_term_rule_v1(uuid),
  public.get_merchant_policy_options_v1(uuid,timestamptz)
from public,anon,authenticated,service_role;

grant execute on function public.get_policy_governance_summary_v1(timestamptz),
  public.list_brand_registry_v1(text,timestamptz,uuid,integer),
  public.get_brand_registry_v1(uuid),
  public.list_ip_license_grants_v1(text,timestamptz,timestamptz,uuid,integer),
  public.get_ip_license_grant_v1(uuid),
  public.list_sensitive_term_rules_v1(text,timestamptz,uuid,integer),
  public.get_sensitive_term_rule_v1(uuid),
  public.get_merchant_policy_options_v1(uuid,timestamptz)
to service_role;

comment on function public.get_policy_governance_summary_v1(timestamptz) is
  'Server-only exact policy governance counts at one fixed checked time.';
comment on function public.list_brand_registry_v1(text,timestamptz,uuid,integer) is
  'Server-only privacy-minimized brand registry list with stable keyset pagination.';
comment on function public.get_brand_registry_v1(uuid) is
  'Server-only privacy-minimized single brand governance read model.';
comment on function public.list_ip_license_grants_v1(text,timestamptz,timestamptz,uuid,integer) is
  'Server-only IP-license lifecycle list; returns evidence presence, never the private object path.';
comment on function public.get_ip_license_grant_v1(uuid) is
  'Server-only privacy-minimized single IP-license governance read model.';
comment on function public.list_sensitive_term_rules_v1(text,timestamptz,uuid,integer) is
  'Server-only sensitive-term governance list; normalized matching fields and actor ids are excluded.';
comment on function public.get_sensitive_term_rule_v1(uuid) is
  'Server-only privacy-minimized single sensitive-term governance read model.';
comment on function public.get_merchant_policy_options_v1(uuid,timestamptz) is
  'Server-only merchant policy options scoped to owned or currently licensed active brands; private evidence paths are excluded.';
