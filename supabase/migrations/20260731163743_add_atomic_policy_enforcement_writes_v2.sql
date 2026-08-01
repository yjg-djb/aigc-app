-- Atomic policy enforcement for product submission/review and content
-- publication. Business writers take a shared transaction advisory lock;
-- every governance-table mutation takes the matching exclusive lock.

alter table public.products
  add column if not exists policy_version text,
  add column if not exists policy_matched_count integer not null default 0,
  add column if not exists policy_rule_ids_truncated boolean not null default false;

alter table public.creation_projects
  add column if not exists publication_policy_version text,
  add column if not exists publication_policy_matched_count integer not null default 0,
  add column if not exists publication_policy_rule_ids_truncated boolean not null default false;

alter table public.content_publication_events
  add column if not exists policy_version text,
  add column if not exists policy_matched_count integer not null default 0,
  add column if not exists policy_rule_ids_truncated boolean not null default false;

update public.products
set policy_matched_count=cardinality(policy_rule_ids)
where policy_version is null and policy_matched_count=0 and cardinality(policy_rule_ids)>0;

update public.creation_projects
set publication_policy_matched_count=cardinality(publication_policy_rule_ids)
where publication_policy_version is null
  and publication_policy_matched_count=0
  and cardinality(publication_policy_rule_ids)>0;

update public.content_publication_events
set policy_matched_count=cardinality(policy_rule_ids)
where policy_version is null and policy_matched_count=0 and cardinality(policy_rule_ids)>0;

alter table public.products
  drop constraint if exists products_policy_summary_v2_check,
  add constraint products_policy_summary_v2_check check (
    policy_version is null or (
      policy_version ~ '^[0-9a-f]{32}$'
      and policy_matched_count>=0
      and (
        (not policy_rule_ids_truncated and policy_matched_count=cardinality(policy_rule_ids))
        or (policy_rule_ids_truncated and cardinality(policy_rule_ids)=100
          and policy_matched_count>cardinality(policy_rule_ids))
      )
    )
  ) not valid;

alter table public.products
  validate constraint products_policy_summary_v2_check;

alter table public.creation_projects
  drop constraint if exists creation_publication_policy_summary_v2_check,
  add constraint creation_publication_policy_summary_v2_check check (
    publication_policy_version is null or (
      publication_policy_version ~ '^[0-9a-f]{32}$'
      and publication_policy_matched_count>=0
      and (
        (not publication_policy_rule_ids_truncated
          and publication_policy_matched_count=cardinality(publication_policy_rule_ids))
        or (publication_policy_rule_ids_truncated
          and cardinality(publication_policy_rule_ids)=100
          and publication_policy_matched_count>cardinality(publication_policy_rule_ids))
      )
    )
  ) not valid;

alter table public.creation_projects
  validate constraint creation_publication_policy_summary_v2_check;

alter table public.content_publication_events
  drop constraint if exists content_event_policy_summary_v2_check,
  add constraint content_event_policy_summary_v2_check check (
    policy_version is null or (
      policy_version ~ '^[0-9a-f]{32}$'
      and policy_matched_count>=0
      and (
        (not policy_rule_ids_truncated and policy_matched_count=cardinality(policy_rule_ids))
        or (policy_rule_ids_truncated and cardinality(policy_rule_ids)=100
          and policy_matched_count>cardinality(policy_rule_ids))
      )
    )
  ) not valid;

alter table public.content_publication_events
  validate constraint content_event_policy_summary_v2_check;

create or replace function public.lock_policy_governance_mutation_v2()
returns trigger
language plpgsql
volatile
security invoker
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('policy-enforcement-v2',0)
  );
  return null;
end;
$$;

drop trigger if exists brand_registry_policy_write_lock_v2 on public.brand_registry;
create trigger brand_registry_policy_write_lock_v2
before insert or update or delete on public.brand_registry
for each statement execute function public.lock_policy_governance_mutation_v2();

drop trigger if exists ip_license_policy_write_lock_v2 on public.ip_license_grants;
create trigger ip_license_policy_write_lock_v2
before insert or update or delete on public.ip_license_grants
for each statement execute function public.lock_policy_governance_mutation_v2();

drop trigger if exists sensitive_rule_policy_write_lock_v2 on public.sensitive_term_rules;
create trigger sensitive_rule_policy_write_lock_v2
before insert or update or delete on public.sensitive_term_rules
for each statement execute function public.lock_policy_governance_mutation_v2();

create or replace function public.assert_sensitive_policy_snapshot_v2(
  p_scope text,
  p_normalized_text text,
  p_expected_decision text,
  p_expected_rule_ids uuid[],
  p_expected_matched_count integer,
  p_expected_rule_ids_truncated boolean,
  p_expected_policy_version text
) returns table(
  decision text,
  rule_ids uuid[],
  matched_count bigint,
  rule_ids_truncated boolean,
  policy_version text
)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_assessment record;
begin
  perform pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended('policy-enforcement-v2',0)
  );

  select evaluation.* into v_assessment
  from public.evaluate_sensitive_policy_v1(p_scope,p_normalized_text) evaluation;

  if v_assessment.policy_version is distinct from p_expected_policy_version
    or v_assessment.decision is distinct from p_expected_decision
    or v_assessment.rule_ids is distinct from coalesce(p_expected_rule_ids,'{}'::uuid[])
    or v_assessment.matched_count is distinct from p_expected_matched_count::bigint
    or v_assessment.rule_ids_truncated is distinct from p_expected_rule_ids_truncated then
    raise exception using errcode='40001',message='POLICY_SNAPSHOT_CHANGED';
  end if;
  if v_assessment.decision='block' then
    raise exception using errcode='23514',message='SENSITIVE_POLICY_BLOCKED';
  end if;

  return query select
    v_assessment.decision::text,
    v_assessment.rule_ids::uuid[],
    v_assessment.matched_count::bigint,
    v_assessment.rule_ids_truncated::boolean,
    v_assessment.policy_version::text;
end;
$$;

create or replace function public.assert_product_rights_v2(
  p_store_id uuid,
  p_brand_id uuid,
  p_license_id uuid,
  p_category_id uuid,
  p_checked_at timestamptz
) returns text
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_assessment record;
begin
  perform pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended('policy-enforcement-v2',0)
  );
  select evaluation.* into v_assessment
  from public.evaluate_product_rights_v1(
    p_store_id,p_brand_id,p_license_id,p_category_id,p_checked_at
  ) evaluation;
  if not coalesce(v_assessment.eligible,false) then
    raise exception using errcode='23514',message=upper(v_assessment.reason);
  end if;
  return v_assessment.reason::text;
end;
$$;

create or replace function public.evaluate_sensitive_policy_batch_v1(
  p_scope text,
  p_items jsonb
) returns table(
  item_key text,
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
declare
  v_count integer;
begin
  if jsonb_typeof(coalesce(p_items,'null'::jsonb))<>'array' then
    raise exception using errcode='22023',message='SENSITIVE_POLICY_BATCH_INPUT_INVALID';
  end if;
  v_count:=jsonb_array_length(p_items);
  if p_scope is null or p_scope not in ('product','content','ai')
    or v_count not between 1 and 50
    or exists (
      select 1 from jsonb_array_elements(p_items) as items(value)
      where jsonb_typeof(items.value)<>'object'
        or char_length(btrim(coalesce(items.value->>'item_key',''))) not between 1 and 120
        or items.value->>'normalized_text' is null
        or char_length(items.value->>'normalized_text')>32768
    )
    or (
      select count(distinct items.value->>'item_key')
      from jsonb_array_elements(p_items) as items(value)
    )<>v_count then
    raise exception using errcode='22023',message='SENSITIVE_POLICY_BATCH_INPUT_INVALID';
  end if;

  return query
  with inputs as materialized (
    select items.value->>'item_key' as key,items.value->>'normalized_text' as normalized_text
    from jsonb_array_elements(p_items) as items(value)
  ),
  applicable as materialized (
    select
      rule.id,rule.normalized_term,rule.match_mode,rule.decision,rule.version,
      case rule.decision when 'block' then 3 when 'review' then 2 when 'monitor' then 1 else 0 end as weight
    from public.sensitive_term_rules rule
    where rule.status='active' and rule.scopes @> array[p_scope]::text[]
  ),
  policy_snapshot as (
    select md5(coalesce(string_agg(
      rule.id::text || ':' || rule.version::text || ':' || md5(rule.normalized_term)
        || ':' || rule.match_mode || ':' || rule.decision,
      ',' order by rule.id
    ),'')) as version
    from applicable rule
  ),
  matched as materialized (
    select input.key,rule.id,rule.weight
    from inputs input
    join applicable rule on (
      rule.match_mode='exact' and input.normalized_text=rule.normalized_term
    ) or (
      rule.match_mode='contains' and strpos(input.normalized_text,rule.normalized_term)>0
    )
  ),
  ranked as (
    select
      matched.*,
      row_number() over(partition by matched.key order by matched.weight desc,matched.id) as rank
    from matched
  )
  select
    input.key,
    case max(ranked.weight) when 3 then 'block' when 2 then 'review' when 1 then 'monitor' else 'allow' end,
    coalesce(array_agg(ranked.id order by ranked.weight desc,ranked.id)
      filter (where ranked.rank<=100),'{}'::uuid[]),
    count(ranked.id)::bigint,
    count(ranked.id)>100,
    snapshot.version
  from inputs input
  left join ranked on ranked.key=input.key
  cross join policy_snapshot snapshot
  group by input.key,snapshot.version
  order by input.key;
end;
$$;

create or replace function public.get_product_review_policy_inputs_v1(
  p_items jsonb
) returns table(
  product_id uuid,
  review_version_id uuid,
  snapshot jsonb
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_count integer;
begin
  if jsonb_typeof(coalesce(p_items,'null'::jsonb))<>'array' then
    raise exception using errcode='22023',message='PRODUCT_REVIEW_POLICY_INPUT_INVALID';
  end if;
  v_count:=jsonb_array_length(p_items);
  if v_count not between 1 and 50
    or exists (
      select 1 from jsonb_array_elements(p_items) as items(value)
      where coalesce(items.value->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        or coalesce(items.value->>'review_version_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    )
    or (
      select count(distinct items.value->>'product_id')
      from jsonb_array_elements(p_items) as items(value)
    )<>v_count then
    raise exception using errcode='22023',message='PRODUCT_REVIEW_POLICY_INPUT_INVALID';
  end if;

  return query
  select
    product.id,
    version.id,
    version.snapshot
  from jsonb_array_elements(p_items) with ordinality as request(item,position)
  join public.products product on product.id=(request.item->>'product_id')::uuid
  join public.product_review_versions version
    on version.id=(request.item->>'review_version_id')::uuid
    and version.product_id=product.id
  where product.status='pending_review'
    and product.current_review_version_id=version.id
    and version.status='pending'
  order by request.position;
end;
$$;

create or replace function public.build_product_review_snapshot(p_product_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'product',jsonb_build_object(
      'sku',product.sku,
      'name',product.name,
      'category',product.category,
      'category_id',product.category_id,
      'brand_id',product.brand_id,
      'ip_license_id',product.ip_license_id,
      'catalog_attributes',product.catalog_attributes,
      'resource_type',product.resource_type,
      'description',product.description,
      'cover_url',product.cover_url,
      'gallery',product.gallery,
      'base_price',product.base_price,
      'currency',product.currency,
      'customizable',product.customizable,
      'customization_schema',product.customization_schema,
      'metadata',product.metadata,
      'policy_decision',product.policy_decision,
      'policy_rule_ids',product.policy_rule_ids,
      'policy_version',product.policy_version,
      'policy_matched_count',product.policy_matched_count,
      'policy_rule_ids_truncated',product.policy_rule_ids_truncated
    ),
    'variants',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',variant.id,'name',variant.name,'sku',variant.sku,
        'barcode',variant.barcode,'image_url',variant.image_url,
        'attributes',variant.attributes,'price',variant.price,
        'weight_grams',variant.weight_grams
      ) order by variant.created_at,variant.id)
      from public.product_variants variant where variant.product_id=product.id
    ),'[]'::jsonb),
    'template',(
      select jsonb_build_object(
        'id',template.id,'template_key',template.template_key,'title',template.title,
        'category',template.category,'base_model',template.base_model,
        'fixed_attributes',template.fixed_attributes,
        'editable_attributes',template.editable_attributes,
        'manufacturing_rules',template.manufacturing_rules,'version',template.version
      )
      from public.product_templates template
      where template.product_id=product.id
      order by template.version desc,template.updated_at desc
      limit 1
    )
  )
  from public.products product where product.id=p_product_id;
$$;

create or replace function public.get_merchant_product_mutation_replay_v2(
  p_actor_id uuid,
  p_store_id uuid,
  p_action text,
  p_idempotency_key uuid,
  p_request_fingerprint text
) returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_existing private.merchant_product_mutation_idempotency%rowtype;
begin
  if p_actor_id is null or p_store_id is null or p_idempotency_key is null
    or p_action not in ('create','update')
    or p_request_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception using errcode='22023',message='PRODUCT_MUTATION_INVALID';
  end if;
  select receipt.* into v_existing
  from private.merchant_product_mutation_idempotency receipt
  where receipt.actor_id=p_actor_id
    and receipt.action=p_action
    and receipt.idempotency_key=p_idempotency_key;
  if not found then return null; end if;
  if v_existing.store_id<>p_store_id
    or v_existing.request_fingerprint<>p_request_fingerprint then
    raise exception using errcode='P0001',message='PRODUCT_MUTATION_IDEMPOTENCY_CONFLICT';
  end if;
  return v_existing.response_payload;
end;
$$;

create or replace function public.create_merchant_product_idempotent_v2(
  p_actor_id uuid,
  p_store_id uuid,
  p_idempotency_key uuid,
  p_request_fingerprint text,
  p_product jsonb,
  p_normalized_policy_text text
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_existing private.merchant_product_mutation_idempotency%rowtype;
  v_policy record;
  v_response jsonb;
  v_product_id uuid;
  v_status text := p_product->>'status';
  v_checked_at timestamptz := statement_timestamp();
begin
  if p_actor_id is null or p_store_id is null or p_idempotency_key is null
    or jsonb_typeof(coalesce(p_product,'null'::jsonb))<>'object'
    or p_request_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception using errcode='22023',message='PRODUCT_MUTATION_INVALID';
  end if;
  begin
    v_product_id := (p_product->>'id')::uuid;
  exception when others then
    raise exception using errcode='22023',message='PRODUCT_MUTATION_INVALID';
  end;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_actor_id::text || ':create:' || p_idempotency_key::text,0
  ));
  select receipt.* into v_existing
  from private.merchant_product_mutation_idempotency receipt
  where receipt.actor_id=p_actor_id
    and receipt.action='create'
    and receipt.idempotency_key=p_idempotency_key;
  if found then
    if v_existing.store_id<>p_store_id
      or v_existing.request_fingerprint<>p_request_fingerprint then
      raise exception using errcode='P0001',message='PRODUCT_MUTATION_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.response_payload;
  end if;

  if not exists (
    select 1 from public.stores store
    where store.id=p_store_id and store.owner_id=p_actor_id and store.status='active'
  ) then
    raise exception using errcode='P0001',message='PRODUCT_MUTATION_STATE_CONFLICT';
  end if;

  if v_status='pending_review' then
    select assessment.* into v_policy
    from public.assert_sensitive_policy_snapshot_v2(
      'product',p_normalized_policy_text,p_product->>'policy_decision',
      coalesce(array(
        select value::uuid from jsonb_array_elements_text(
          coalesce(p_product->'policy_rule_ids','[]'::jsonb)
        ) value
      ),'{}'::uuid[]),
      (p_product->>'policy_matched_count')::integer,
      (p_product->>'policy_rule_ids_truncated')::boolean,
      p_product->>'policy_version'
    ) assessment;
    perform public.assert_product_rights_v2(
      p_store_id,
      nullif(p_product->>'brand_id','')::uuid,
      nullif(p_product->>'ip_license_id','')::uuid,
      nullif(p_product->>'category_id','')::uuid,
      v_checked_at
    );
  end if;

  insert into public.products(
    id,store_id,sku,name,category,category_id,brand_id,ip_license_id,
    resource_type,description,cover_url,gallery,base_price,currency,
    customizable,customization_schema,catalog_attributes,metadata,status,
    submitted_at,reviewed_at,reviewed_by,review_reason,
    current_review_version_id,approved_review_version_id,created_at,updated_at,
    policy_decision,policy_rule_ids,policy_version,policy_matched_count,
    policy_rule_ids_truncated
  ) values (
    v_product_id,p_store_id,p_product->>'sku',p_product->>'name',
    p_product->>'category',nullif(p_product->>'category_id','')::uuid,
    nullif(p_product->>'brand_id','')::uuid,nullif(p_product->>'ip_license_id','')::uuid,
    p_product->>'resource_type',p_product->>'description',p_product->>'cover_url',
    coalesce(p_product->'gallery','[]'::jsonb),(p_product->>'base_price')::numeric,
    p_product->>'currency',coalesce((p_product->>'customizable')::boolean,true),
    coalesce(p_product->'customization_schema','{}'::jsonb),
    coalesce(p_product->'catalog_attributes','{}'::jsonb),
    coalesce(p_product->'metadata','{}'::jsonb),v_status,
    nullif(p_product->>'submitted_at','')::timestamptz,
    nullif(p_product->>'reviewed_at','')::timestamptz,
    nullif(p_product->>'reviewed_by','')::uuid,p_product->>'review_reason',
    nullif(p_product->>'current_review_version_id','')::uuid,
    nullif(p_product->>'approved_review_version_id','')::uuid,
    (p_product->>'created_at')::timestamptz,(p_product->>'updated_at')::timestamptz,
    case when v_status='pending_review' then v_policy.decision else 'allow' end,
    case when v_status='pending_review' then v_policy.rule_ids else '{}'::uuid[] end,
    case when v_status='pending_review' then v_policy.policy_version else null end,
    case when v_status='pending_review' then v_policy.matched_count::integer else 0 end,
    case when v_status='pending_review' then v_policy.rule_ids_truncated else false end
  );

  select to_jsonb(product) into v_response
  from public.products product where product.id=v_product_id;
  insert into private.merchant_product_mutation_idempotency(
    actor_id,store_id,action,idempotency_key,request_fingerprint,
    product_id,response_payload
  ) values (
    p_actor_id,p_store_id,'create',p_idempotency_key,p_request_fingerprint,
    v_product_id,v_response
  );
  return v_response;
end;
$$;

create or replace function public.update_merchant_product_idempotent_v2(
  p_actor_id uuid,
  p_store_id uuid,
  p_product_id uuid,
  p_idempotency_key uuid,
  p_request_fingerprint text,
  p_expected_updated_at timestamptz,
  p_patch jsonb,
  p_normalized_policy_text text
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_existing private.merchant_product_mutation_idempotency%rowtype;
  v_current public.products%rowtype;
  v_next public.products%rowtype;
  v_policy record;
  v_response jsonb;
  v_checked_at timestamptz := statement_timestamp();
begin
  if p_actor_id is null or p_store_id is null or p_product_id is null
    or p_idempotency_key is null
    or jsonb_typeof(coalesce(p_patch,'null'::jsonb))<>'object'
    or p_request_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception using errcode='22023',message='PRODUCT_MUTATION_INVALID';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_actor_id::text || ':update:' || p_idempotency_key::text,0
  ));
  select receipt.* into v_existing
  from private.merchant_product_mutation_idempotency receipt
  where receipt.actor_id=p_actor_id
    and receipt.action='update'
    and receipt.idempotency_key=p_idempotency_key;
  if found then
    if v_existing.store_id<>p_store_id
      or v_existing.product_id<>p_product_id
      or v_existing.request_fingerprint<>p_request_fingerprint then
      raise exception using errcode='P0001',message='PRODUCT_MUTATION_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.response_payload;
  end if;

  select product.* into v_current
  from public.products product
  where product.id=p_product_id and product.store_id=p_store_id
  for update;
  if not found or p_expected_updated_at is null
    or v_current.updated_at is distinct from p_expected_updated_at then
    raise exception using errcode='P0001',message='PRODUCT_MUTATION_STATE_CONFLICT';
  end if;
  if not exists (
    select 1 from public.stores store
    where store.id=p_store_id and store.owner_id=p_actor_id and store.status='active'
  ) then
    raise exception using errcode='P0001',message='PRODUCT_MUTATION_STATE_CONFLICT';
  end if;

  v_next := jsonb_populate_record(v_current,p_patch);
  if v_next.status='pending_review' then
    select assessment.* into v_policy
    from public.assert_sensitive_policy_snapshot_v2(
      'product',p_normalized_policy_text,v_next.policy_decision,
      v_next.policy_rule_ids,v_next.policy_matched_count,
      v_next.policy_rule_ids_truncated,v_next.policy_version
    ) assessment;
    perform public.assert_product_rights_v2(
      p_store_id,v_next.brand_id,v_next.ip_license_id,v_next.category_id,v_checked_at
    );
    v_next.policy_decision:=v_policy.decision;
    v_next.policy_rule_ids:=v_policy.rule_ids;
    v_next.policy_version:=v_policy.policy_version;
    v_next.policy_matched_count:=v_policy.matched_count::integer;
    v_next.policy_rule_ids_truncated:=v_policy.rule_ids_truncated;
  else
    v_next.policy_decision:='allow';
    v_next.policy_rule_ids:='{}'::uuid[];
    v_next.policy_version:=null;
    v_next.policy_matched_count:=0;
    v_next.policy_rule_ids_truncated:=false;
  end if;

  update public.products as product set
    sku=v_next.sku,name=v_next.name,category=v_next.category,
    category_id=v_next.category_id,brand_id=v_next.brand_id,
    ip_license_id=v_next.ip_license_id,resource_type=v_next.resource_type,
    description=v_next.description,cover_url=v_next.cover_url,
    gallery=v_next.gallery,base_price=v_next.base_price,currency=v_next.currency,
    customizable=v_next.customizable,customization_schema=v_next.customization_schema,
    catalog_attributes=v_next.catalog_attributes,metadata=v_next.metadata,
    status=v_next.status,submitted_at=v_next.submitted_at,
    reviewed_at=v_next.reviewed_at,reviewed_by=v_next.reviewed_by,
    review_reason=v_next.review_reason,updated_at=v_next.updated_at,
    policy_decision=v_next.policy_decision,policy_rule_ids=v_next.policy_rule_ids,
    policy_version=v_next.policy_version,policy_matched_count=v_next.policy_matched_count,
    policy_rule_ids_truncated=v_next.policy_rule_ids_truncated
  where product.id=p_product_id and product.store_id=p_store_id;

  select to_jsonb(product) into v_response
  from public.products product where product.id=p_product_id;
  insert into private.merchant_product_mutation_idempotency(
    actor_id,store_id,action,idempotency_key,request_fingerprint,
    product_id,response_payload
  ) values (
    p_actor_id,p_store_id,'update',p_idempotency_key,p_request_fingerprint,
    p_product_id,v_response
  );
  return v_response;
end;
$$;

create or replace function public.review_product_version_v2(
  p_product_id uuid,
  p_review_version_id uuid,
  p_decision text,
  p_reason text,
  p_admin_id uuid,
  p_normalized_policy_text text,
  p_policy_decision text,
  p_policy_rule_ids uuid[],
  p_policy_matched_count integer,
  p_policy_rule_ids_truncated boolean,
  p_policy_version text
) returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_version public.product_review_versions%rowtype;
  v_store public.stores%rowtype;
  v_policy record;
  v_reason text := nullif(btrim(coalesce(p_reason,'')),'');
  v_approved boolean := p_decision='approve';
  v_checked_at timestamptz := statement_timestamp();
begin
  if p_product_id is null or p_review_version_id is null or p_admin_id is null
    or p_decision not in ('approve','reject')
    or (not v_approved and char_length(coalesce(v_reason,''))<4) then
    raise exception using errcode='22023',message='PRODUCT_REVIEW_INPUT_INVALID';
  end if;

  if v_approved then
    perform pg_catalog.pg_advisory_xact_lock_shared(
      pg_catalog.hashtextextended('policy-enforcement-v2',0)
    );
  end if;
  select product.* into v_product
  from public.products product where product.id=p_product_id for update;
  if not found then
    raise exception using errcode='P0001',message='PRODUCT_REVIEW_NOT_FOUND';
  end if;
  select version.* into v_version
  from public.product_review_versions version
  where version.id=p_review_version_id and version.product_id=p_product_id
  for update;
  if not found then
    raise exception using errcode='P0001',message='PRODUCT_REVIEW_VERSION_NOT_FOUND';
  end if;
  if v_product.status<>'pending_review'
    or v_product.current_review_version_id is distinct from v_version.id
    or v_version.status<>'pending' then
    raise exception using errcode='40001',message='PRODUCT_REVIEW_VERSION_CHANGED';
  end if;
  select store.* into v_store
  from public.stores store where store.id=v_product.store_id for share;
  if not found or v_store.status<>'active' then
    raise exception using errcode='23514',message='PRODUCT_REVIEW_STORE_NOT_ACTIVE';
  end if;

  if v_approved then
    select assessment.* into v_policy
    from public.assert_sensitive_policy_snapshot_v2(
      'product',p_normalized_policy_text,p_policy_decision,
      coalesce(p_policy_rule_ids,'{}'::uuid[]),p_policy_matched_count,
      p_policy_rule_ids_truncated,p_policy_version
    ) assessment;
    perform public.assert_product_rights_v2(
      v_product.store_id,v_product.brand_id,v_product.ip_license_id,
      v_product.category_id,v_checked_at
    );
  end if;

  update public.product_review_versions as version set
    status=case when v_approved then 'approved' else 'rejected' end,
    reviewed_by=p_admin_id,
    reviewed_at=v_checked_at,
    review_reason=v_reason
  where version.id=v_version.id;

  update public.products as product set
    status=case when v_approved then 'active' else 'rejected' end,
    approved_review_version_id=case when v_approved then v_version.id else approved_review_version_id end,
    reviewed_by=p_admin_id,
    reviewed_at=v_checked_at,
    review_reason=v_reason,
    updated_at=v_checked_at,
    policy_decision=case when v_approved then v_policy.decision else product.policy_decision end,
    policy_rule_ids=case when v_approved then v_policy.rule_ids else product.policy_rule_ids end,
    policy_version=case when v_approved then v_policy.policy_version else product.policy_version end,
    policy_matched_count=case when v_approved then v_policy.matched_count::integer else product.policy_matched_count end,
    policy_rule_ids_truncated=case when v_approved then v_policy.rule_ids_truncated else product.policy_rule_ids_truncated end
  where product.id=v_product.id;

  if v_store.owner_id is not null then
    insert into public.notifications(
      user_id,type,category,title,body,data,source_event_key
    ) values (
      v_store.owner_id,'product_review','system',
      case when v_approved then '商品审核已通过' else '商品审核需要修改' end,
      case when v_approved then '《' || v_product.name || '》已上架到市场。' else v_reason end,
      jsonb_build_object(
        'product_id',v_product.id,'decision',p_decision,
        'policy_version',case when v_approved then v_policy.policy_version else v_product.policy_version end,
        'policy_matched_count',case when v_approved then v_policy.matched_count else v_product.policy_matched_count end,
        'policy_rule_ids_truncated',case when v_approved then v_policy.rule_ids_truncated else v_product.policy_rule_ids_truncated end
      ),
      'product-review:' || v_version.id::text
    ) on conflict do nothing;
  end if;
end;
$$;

create or replace function public.review_product_versions_batch_idempotent_v2(
  p_actor_id uuid,
  p_decision text,
  p_reason text,
  p_items jsonb,
  p_idempotency_key uuid,
  p_request_fingerprint text
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_batch public.platform_admin_batch_actions%rowtype;
  v_item jsonb;
  v_safe_items jsonb;
  v_total integer;
  v_succeeded integer := 0;
  v_failed integer := 0;
  v_error text;
begin
  if jsonb_typeof(coalesce(p_items,'null'::jsonb))<>'array' then
    raise exception using errcode='22023',message='PRODUCT_REVIEW_BATCH_INPUT_INVALID';
  end if;
  v_total:=jsonb_array_length(p_items);
  if p_actor_id is null or p_idempotency_key is null
    or p_decision not in ('approve','reject')
    or v_total not between 1 and 50
    or p_request_fingerprint !~ '^[0-9a-f]{64}$'
    or (p_decision='reject' and char_length(btrim(coalesce(p_reason,'')))<4)
    or exists (
      select 1 from jsonb_array_elements(p_items) as items(value)
      where coalesce(items.value->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        or coalesce(items.value->>'review_version_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        or (p_decision='approve' and (
          items.value->>'normalized_policy_text' is null
          or char_length(items.value->>'normalized_policy_text')>32768
          or coalesce(items.value->>'policy_version','') !~ '^[0-9a-f]{32}$'
        ))
    )
    or (
      select count(distinct items.value->>'product_id')
      from jsonb_array_elements(p_items) as items(value)
    )<>v_total then
    raise exception using errcode='22023',message='PRODUCT_REVIEW_BATCH_INPUT_INVALID';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_actor_id::text || ':product-review-batch:' || p_idempotency_key::text,0
  ));
  select batch.* into v_batch
  from public.platform_admin_batch_actions batch
  where batch.actor_id=p_actor_id and batch.idempotency_key=p_idempotency_key;
  if found then
    if v_batch.request_fingerprint<>p_request_fingerprint then
      raise exception using errcode='P0001',message='PRODUCT_BATCH_IDEMPOTENCY_CONFLICT';
    end if;
    return v_batch.id;
  end if;

  if p_decision='approve' then
    perform pg_catalog.pg_advisory_xact_lock_shared(
      pg_catalog.hashtextextended('policy-enforcement-v2',0)
    );
  end if;
  select jsonb_agg(jsonb_build_object(
    'product_id',items.value->>'product_id',
    'review_version_id',items.value->>'review_version_id'
  ) order by items.value->>'product_id') into v_safe_items
  from jsonb_array_elements(p_items) as items(value);

  insert into public.platform_admin_batch_actions(
    actor_id,action,idempotency_key,request_fingerprint,total_count,input
  ) values (
    p_actor_id,'product_review_' || p_decision,p_idempotency_key,
    p_request_fingerprint,v_total,v_safe_items
  ) returning * into v_batch;

  for v_item in
    select items.value from jsonb_array_elements(p_items) as items(value)
    order by items.value->>'product_id'
  loop
    begin
      perform public.review_product_version_v2(
        (v_item->>'product_id')::uuid,
        (v_item->>'review_version_id')::uuid,
        p_decision,nullif(btrim(coalesce(p_reason,'')),''),p_actor_id,
        coalesce(v_item->>'normalized_policy_text',''),
        coalesce(v_item->>'policy_decision','allow'),
        coalesce(array(
          select value::uuid from jsonb_array_elements_text(
            coalesce(v_item->'policy_rule_ids','[]'::jsonb)
          ) value
        ),'{}'::uuid[]),
        coalesce((v_item->>'policy_matched_count')::integer,0),
        coalesce((v_item->>'policy_rule_ids_truncated')::boolean,false),
        v_item->>'policy_version'
      );
      insert into public.platform_admin_batch_action_items(batch_id,resource_id,status)
      values(v_batch.id,(v_item->>'product_id')::uuid,'succeeded');
      v_succeeded:=v_succeeded+1;
    exception when others then
      if sqlerrm not in (
        'PRODUCT_REVIEW_INPUT_INVALID','PRODUCT_REVIEW_NOT_FOUND',
        'PRODUCT_REVIEW_VERSION_NOT_FOUND','PRODUCT_REVIEW_VERSION_CHANGED',
        'PRODUCT_REVIEW_STORE_NOT_ACTIVE','SENSITIVE_POLICY_BLOCKED',
        'POLICY_SNAPSHOT_CHANGED','BRAND_NOT_ACTIVE','BRAND_LICENSE_REQUIRED',
        'IP_LICENSE_NOT_ACTIVE','IP_LICENSE_EVIDENCE_MISSING',
        'IP_LICENSE_NOT_EFFECTIVE','IP_LICENSE_BRAND_MISMATCH',
        'IP_LICENSE_CATEGORY_MISMATCH'
      ) then
        raise;
      end if;
      v_error:=case sqlerrm
        when 'SENSITIVE_POLICY_BLOCKED' then '商品命中平台禁止规则'
        when 'POLICY_SNAPSHOT_CHANGED' then '策略版本已变化，请重新审核'
        when 'BRAND_NOT_ACTIVE' then '品牌当前不可用'
        when 'BRAND_LICENSE_REQUIRED' then '店铺缺少品牌授权'
        when 'IP_LICENSE_NOT_ACTIVE' then 'IP 授权当前不可用'
        when 'IP_LICENSE_EVIDENCE_MISSING' then 'IP 授权缺少凭证'
        when 'IP_LICENSE_NOT_EFFECTIVE' then 'IP 授权不在有效期或不属于该店铺'
        when 'IP_LICENSE_BRAND_MISMATCH' then '品牌与 IP 授权不匹配'
        when 'IP_LICENSE_CATEGORY_MISMATCH' then 'IP 授权不覆盖商品类目'
        else '商品状态或审核版本已经变化'
      end;
      insert into public.platform_admin_batch_action_items(
        batch_id,resource_id,status,error_message
      ) values (
        v_batch.id,(v_item->>'product_id')::uuid,'failed',v_error
      );
      v_failed:=v_failed+1;
    end;
  end loop;

  update public.platform_admin_batch_actions set
    status=case when v_failed=0 then 'completed' when v_succeeded=0 then 'failed' else 'partial' end,
    succeeded_count=v_succeeded,
    failed_count=v_failed,
    completed_at=statement_timestamp()
  where id=v_batch.id;
  insert into public.platform_admin_audit_events(
    actor_id,permission,action,resource_type,resource_id,
    source_event_key,reason,after_state
  ) values (
    p_actor_id,'platform.catalog.review','product_review.batch_' || p_decision,
    'product_batch',v_batch.id::text,p_idempotency_key::text,
    btrim(coalesce(p_reason,'')),
    jsonb_build_object('total',v_total,'succeeded',v_succeeded,'failed',v_failed)
  );
  return v_batch.id;
end;
$$;

create or replace function public.upsert_content_publication_idempotent_v2(
  p_creation_id uuid,
  p_owner_id uuid,
  p_expected_version integer,
  p_payload jsonb,
  p_normalized_policy_text text,
  p_policy_decision text,
  p_policy_rule_ids uuid[],
  p_policy_matched_count integer,
  p_policy_rule_ids_truncated boolean,
  p_policy_version text,
  p_request_fingerprint text,
  p_source_event_key text
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_existing public.content_publication_events%rowtype;
  v_creation public.creation_projects%rowtype;
  v_policy record;
  v_title text := left(btrim(coalesce(p_payload->>'title','')),120);
  v_body text := left(btrim(coalesce(p_payload->>'body','')),2000);
  v_kind text := p_payload->>'content_kind';
  v_cover text := nullif(btrim(coalesce(p_payload->>'cover_asset_ref','')),'');
  v_video text := nullif(btrim(coalesce(p_payload->>'video_asset_ref','')),'');
  v_related_ids uuid[] := coalesce(array(
    select item::uuid
    from jsonb_array_elements_text(
      coalesce(p_payload->'related_product_ids','[]'::jsonb)
    ) as values_list(item)
  ),'{}'::uuid[]);
  v_to_status text;
  v_to_version integer;
  v_now timestamptz := statement_timestamp();
  v_action text;
begin
  if p_creation_id is null or p_owner_id is null or coalesce(p_expected_version,-1)<0
    or jsonb_typeof(coalesce(p_payload,'null'::jsonb))<>'object'
    or char_length(btrim(coalesce(p_source_event_key,''))) not between 8 and 200
    or p_request_fingerprint !~ '^[0-9a-f]{64}$'
    or p_policy_version !~ '^[0-9a-f]{32}$'
    or p_policy_decision not in ('allow','monitor','review','block')
    or v_kind not in ('product','scene','video')
    or char_length(v_title)<1 or char_length(v_body)<1
    or cardinality(v_related_ids)>10
    or v_cover is null then
    raise exception using errcode='22023',message='CONTENT_PUBLICATION_INPUT_INVALID';
  end if;
  if v_cover !~* '^(storage://ai-assets/[0-9a-f-]{36}/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}(/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}){0,5}|/generated/[0-9a-f-]{36}\.(png|jpg|jpeg|webp))$'
    or (v_video is not null and v_video !~* '^storage://ai-assets/[0-9a-f-]{36}/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}(/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}){0,5}$') then
    raise exception using errcode='22023',message='CONTENT_PUBLICATION_ASSET_INVALID';
  end if;
  if v_kind='video' and v_video is null then
    raise exception using errcode='22023',message='CONTENT_PUBLICATION_VIDEO_REQUIRED';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_source_event_key,0)
  );
  select event.* into v_existing
  from public.content_publication_events event
  where event.source_event_key=p_source_event_key;
  if found then
    if v_existing.creation_id is distinct from p_creation_id
      or v_existing.metadata->>'request_fingerprint' is distinct from p_request_fingerprint then
      raise exception using errcode='P0001',message='CONTENT_PUBLICATION_IDEMPOTENCY_CONFLICT';
    end if;
    return p_creation_id;
  end if;

  select assessment.* into v_policy
  from public.assert_sensitive_policy_snapshot_v2(
    'content',p_normalized_policy_text,p_policy_decision,
    coalesce(p_policy_rule_ids,'{}'::uuid[]),p_policy_matched_count,
    p_policy_rule_ids_truncated,p_policy_version
  ) assessment;

  select creation.* into v_creation
  from public.creation_projects creation
  where creation.id=p_creation_id for update;
  if not found or v_creation.user_id is distinct from p_owner_id then
    raise exception using errcode='P0001',message='CONTENT_PUBLICATION_NOT_FOUND';
  end if;
  if v_creation.publication_status='deleted' or v_creation.moderation_status='hidden' then
    raise exception using errcode='P0001',message='CONTENT_PUBLICATION_NOT_EDITABLE';
  end if;
  if v_creation.status not in ('completed','published') then
    raise exception using errcode='P0001',message='CONTENT_PUBLICATION_CREATION_INCOMPLETE';
  end if;
  if v_creation.publication_version is distinct from p_expected_version then
    raise exception using errcode='40001',message='CONTENT_PUBLICATION_VERSION_CONFLICT';
  end if;

  v_to_status:=case when v_policy.decision='review' then 'pending_review' else 'published' end;
  v_to_version:=v_creation.publication_version+1;
  v_action:=case when v_creation.publication_version=0 then 'submit' else 'edit' end;

  update public.creation_projects as creation set
    content_kind=v_kind,
    publication_status=v_to_status,
    public_title=v_title,
    public_body=v_body,
    cover_asset_ref=v_cover,
    video_asset_ref=v_video,
    related_product_ids=v_related_ids,
    visibility='public',
    publication_version=v_to_version,
    publication_policy_decision=v_policy.decision,
    publication_policy_rule_ids=v_policy.rule_ids,
    publication_policy_version=v_policy.policy_version,
    publication_policy_matched_count=v_policy.matched_count::integer,
    publication_policy_rule_ids_truncated=v_policy.rule_ids_truncated,
    publication_review_note=null,
    publication_reviewed_by=null,
    publication_reviewed_at=null,
    published_at=case when v_to_status='published' then coalesce(v_creation.published_at,v_now) else null end,
    deleted_at=null,
    status=case when v_to_status='published' then 'published' else 'completed' end,
    updated_at=v_now
  where creation.id=p_creation_id;

  insert into public.content_publication_events(
    creation_id,actor_id,actor_role,action,from_status,to_status,
    from_version,to_version,reason,policy_decision,policy_rule_ids,
    policy_version,policy_matched_count,policy_rule_ids_truncated,
    source_event_key,metadata
  ) values (
    p_creation_id,p_owner_id,'consumer',v_action,v_creation.publication_status,
    v_to_status,v_creation.publication_version,v_to_version,
    '内容发布资料已提交',v_policy.decision,v_policy.rule_ids,
    v_policy.policy_version,v_policy.matched_count::integer,
    v_policy.rule_ids_truncated,p_source_event_key,
    jsonb_build_object(
      'content_kind',v_kind,
      'related_product_count',cardinality(v_related_ids),
      'request_fingerprint',p_request_fingerprint,
      'policy_version',v_policy.policy_version,
      'policy_matched_count',v_policy.matched_count,
      'policy_rule_ids_truncated',v_policy.rule_ids_truncated
    )
  );
  return p_creation_id;
end;
$$;

revoke all on function public.lock_policy_governance_mutation_v2(),
  public.assert_sensitive_policy_snapshot_v2(text,text,text,uuid[],integer,boolean,text),
  public.assert_product_rights_v2(uuid,uuid,uuid,uuid,timestamptz),
  public.evaluate_sensitive_policy_batch_v1(text,jsonb),
  public.get_product_review_policy_inputs_v1(jsonb),
  public.build_product_review_snapshot(uuid),
  public.get_merchant_product_mutation_replay_v2(uuid,uuid,text,uuid,text),
  public.create_merchant_product_idempotent_v2(uuid,uuid,uuid,text,jsonb,text),
  public.update_merchant_product_idempotent_v2(uuid,uuid,uuid,uuid,text,timestamptz,jsonb,text),
  public.review_product_version_v2(uuid,uuid,text,text,uuid,text,text,uuid[],integer,boolean,text),
  public.review_product_versions_batch_idempotent_v2(uuid,text,text,jsonb,uuid,text),
  public.upsert_content_publication_idempotent_v2(uuid,uuid,integer,jsonb,text,text,uuid[],integer,boolean,text,text,text)
from public,anon,authenticated,service_role;

grant execute on function public.lock_policy_governance_mutation_v2(),
  public.assert_sensitive_policy_snapshot_v2(text,text,text,uuid[],integer,boolean,text),
  public.assert_product_rights_v2(uuid,uuid,uuid,uuid,timestamptz),
  public.evaluate_sensitive_policy_batch_v1(text,jsonb),
  public.get_product_review_policy_inputs_v1(jsonb),
  public.build_product_review_snapshot(uuid),
  public.get_merchant_product_mutation_replay_v2(uuid,uuid,text,uuid,text),
  public.create_merchant_product_idempotent_v2(uuid,uuid,uuid,text,jsonb,text),
  public.update_merchant_product_idempotent_v2(uuid,uuid,uuid,uuid,text,timestamptz,jsonb,text),
  public.review_product_version_v2(uuid,uuid,text,text,uuid,text,text,uuid[],integer,boolean,text),
  public.review_product_versions_batch_idempotent_v2(uuid,text,text,jsonb,uuid,text),
  public.upsert_content_publication_idempotent_v2(uuid,uuid,integer,jsonb,text,text,uuid[],integer,boolean,text,text,text)
to service_role;

comment on function public.assert_sensitive_policy_snapshot_v2(text,text,text,uuid[],integer,boolean,text) is
  'Server-only atomic policy snapshot assertion. A shared governance lock prevents rule changes until the surrounding business write commits.';
comment on function public.assert_product_rights_v2(uuid,uuid,uuid,uuid,timestamptz) is
  'Server-only atomic product-rights assertion under the shared governance lock.';
comment on function public.evaluate_sensitive_policy_batch_v1(text,jsonb) is
  'Server-only complete sensitive-policy preflight for at most 50 normalized texts; terms are never returned.';
comment on function public.get_product_review_policy_inputs_v1(jsonb) is
  'Server-only bounded immutable review snapshots used to prepare atomic batch policy checks.';
comment on function public.create_merchant_product_idempotent_v2(uuid,uuid,uuid,text,jsonb,text) is
  'Atomic merchant product creation with policy snapshot and rights enforcement in the receipt transaction.';
comment on function public.update_merchant_product_idempotent_v2(uuid,uuid,uuid,uuid,text,timestamptz,jsonb,text) is
  'Atomic merchant product update/submission with policy snapshot and rights enforcement in the receipt transaction.';
comment on function public.review_product_version_v2(uuid,uuid,text,text,uuid,text,text,uuid[],integer,boolean,text) is
  'Atomic single-product review using current policy and rights state before activation.';
comment on function public.review_product_versions_batch_idempotent_v2(uuid,text,text,jsonb,uuid,text) is
  'Atomic per-item batch review. Normalized text is transient and stripped from persisted batch input.';
comment on function public.upsert_content_publication_idempotent_v2(uuid,uuid,integer,jsonb,text,text,uuid[],integer,boolean,text,text,text) is
  'Atomic content publication with current policy assertion and immutable policy summary.';
