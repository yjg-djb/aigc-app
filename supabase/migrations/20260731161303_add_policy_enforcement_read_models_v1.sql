-- Runtime policy enforcement boundaries. Both functions are server-only,
-- evaluate against one database statement snapshot, and return only the
-- minimum identifiers and decisions required by application enforcement.

create or replace function public.evaluate_sensitive_policy_v1(
  p_scope text,
  p_normalized_text text
) returns table(
  decision text,
  rule_ids uuid[],
  matched_count bigint,
  rule_ids_truncated boolean,
  policy_version text
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_scope is null or p_scope not in ('product','content','ai')
    or p_normalized_text is null
    or char_length(p_normalized_text) > 32768 then
    raise exception using errcode='22023',message='SENSITIVE_POLICY_EVALUATION_INPUT_INVALID';
  end if;

  return query
  with applicable as materialized (
    select
      rule.id,
      rule.normalized_term,
      rule.match_mode,
      rule.decision,
      rule.version,
      case rule.decision
        when 'block' then 3
        when 'review' then 2
        when 'monitor' then 1
        else 0
      end as decision_weight
    from public.sensitive_term_rules rule
    where rule.status='active'
      and rule.scopes @> array[p_scope]::text[]
  ),
  policy_snapshot as (
    select md5(coalesce(string_agg(
      rule.id::text || ':' || rule.version::text || ':'
        || md5(rule.normalized_term) || ':' || rule.match_mode || ':' || rule.decision,
      ',' order by rule.id
    ),'')) as version
    from applicable rule
  ),
  matched as materialized (
    select rule.id,rule.decision_weight
    from applicable rule
    where (
      rule.match_mode='exact' and p_normalized_text=rule.normalized_term
    ) or (
      rule.match_mode='contains' and strpos(p_normalized_text,rule.normalized_term)>0
    )
  ),
  matched_summary as (
    select count(*)::bigint as total,max(hit.decision_weight) as strongest
    from matched hit
  ),
  bounded_ids as (
    select coalesce(array_agg(hit.id order by hit.decision_weight desc,hit.id),'{}'::uuid[]) as ids
    from (
      select matched.id,matched.decision_weight
      from matched
      order by matched.decision_weight desc,matched.id
      limit 100
    ) hit
  )
  select
    case summary.strongest
      when 3 then 'block'
      when 2 then 'review'
      when 1 then 'monitor'
      else 'allow'
    end,
    bounded.ids,
    summary.total,
    summary.total>cardinality(bounded.ids),
    snapshot.version
  from matched_summary summary
  cross join bounded_ids bounded
  cross join policy_snapshot snapshot;
end;
$$;

create or replace function public.evaluate_product_rights_v1(
  p_store_id uuid,
  p_brand_id uuid,
  p_license_id uuid,
  p_category_id uuid,
  p_checked_at timestamptz
) returns table(
  eligible boolean,
  reason text,
  checked_at timestamptz
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_store_id is null or p_checked_at is null then
    raise exception using errcode='22023',message='PRODUCT_RIGHTS_EVALUATION_INPUT_INVALID';
  end if;

  return query
  with resolved as (
    select
      p_store_id as store_id,
      p_brand_id as brand_id,
      p_license_id as license_id,
      p_category_id as category_id,
      p_checked_at as checked_at,
      brand.id as resolved_brand_id,
      brand.status as brand_status,
      brand.owner_store_id,
      license.id as resolved_license_id,
      license.brand_id as license_brand_id,
      license.licensee_store_id,
      license.status as license_status,
      license.starts_at,
      license.expires_at,
      license.category_ids,
      license.evidence_object_path is not null as evidence_attached
    from (select 1) input
    left join public.brand_registry brand on brand.id=p_brand_id
    left join public.ip_license_grants license on license.id=p_license_id
  ),
  assessment as (
    select
      resolved.checked_at,
      case
        when resolved.brand_id is null and resolved.license_id is null
          then 'unbranded'
        when resolved.brand_id is not null
          and (resolved.resolved_brand_id is null or resolved.brand_status<>'active')
          then 'brand_not_active'
        when resolved.brand_id is not null
          and resolved.owner_store_id<>resolved.store_id
          and resolved.license_id is null
          then 'brand_license_required'
        when resolved.license_id is null
          then 'verified_brand'
        when resolved.resolved_license_id is null or resolved.license_status<>'active'
          then 'ip_license_not_active'
        when not resolved.evidence_attached
          then 'ip_license_evidence_missing'
        when resolved.licensee_store_id<>resolved.store_id
          or resolved.starts_at>resolved.checked_at
          or resolved.expires_at<=resolved.checked_at
          then 'ip_license_not_effective'
        when resolved.brand_id is not null
          and resolved.license_brand_id is not null
          and resolved.license_brand_id<>resolved.brand_id
          then 'ip_license_brand_mismatch'
        when cardinality(resolved.category_ids)>0
          and (resolved.category_id is null or not resolved.category_id=any(resolved.category_ids))
          then 'ip_license_category_mismatch'
        else 'active_license'
      end as result_reason
    from resolved
  )
  select
    assessment.result_reason in ('unbranded','verified_brand','active_license'),
    assessment.result_reason,
    assessment.checked_at
  from assessment;
end;
$$;

revoke all on function public.evaluate_sensitive_policy_v1(text,text),
  public.evaluate_product_rights_v1(uuid,uuid,uuid,uuid,timestamptz)
from public,anon,authenticated,service_role;

grant execute on function public.evaluate_sensitive_policy_v1(text,text),
  public.evaluate_product_rights_v1(uuid,uuid,uuid,uuid,timestamptz)
to service_role;

comment on function public.evaluate_sensitive_policy_v1(text,text) is
  'Server-only complete sensitive-rule evaluation. Decision covers every applicable active rule; returned rule ids are deterministically capped at 100 and terms are never returned.';
comment on function public.evaluate_product_rights_v1(uuid,uuid,uuid,uuid,timestamptz) is
  'Server-only point-in-time brand and IP-license eligibility evaluation; returns a reason code without exposing private evidence paths.';
