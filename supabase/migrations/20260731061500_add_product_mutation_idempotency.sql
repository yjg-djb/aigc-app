-- Durable merchant product mutation receipts. The receipt and product write
-- share one database transaction so a lost HTTP response can be replayed
-- without creating or submitting the product twice.

create schema if not exists private;

create table if not exists private.merchant_product_mutation_idempotency (
  actor_id uuid not null references public.profiles(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete cascade,
  action text not null check (action in ('create','update')),
  idempotency_key uuid not null,
  request_fingerprint text not null check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  product_id uuid not null references public.products(id) on delete cascade,
  response_payload jsonb not null check (jsonb_typeof(response_payload) = 'object'),
  created_at timestamptz not null default now(),
  primary key (actor_id, action, idempotency_key)
);

create index if not exists merchant_product_mutation_store_created_idx
  on private.merchant_product_mutation_idempotency(store_id, created_at desc);

revoke all on private.merchant_product_mutation_idempotency
from public, anon, authenticated, service_role;
grant select, insert on private.merchant_product_mutation_idempotency to service_role;

create or replace function public.get_merchant_product_mutation_replay(
  p_actor_id uuid,
  p_store_id uuid,
  p_action text,
  p_idempotency_key uuid,
  p_request_fingerprint text
) returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_existing private.merchant_product_mutation_idempotency%rowtype;
begin
  if p_action not in ('create','update')
    or p_request_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'PRODUCT_MUTATION_INVALID';
  end if;

  select * into v_existing
  from private.merchant_product_mutation_idempotency
  where actor_id=p_actor_id and action=p_action and idempotency_key=p_idempotency_key;

  if not found then return null; end if;
  if v_existing.store_id<>p_store_id
    or v_existing.request_fingerprint<>p_request_fingerprint then
    raise exception 'PRODUCT_MUTATION_IDEMPOTENCY_CONFLICT';
  end if;
  return v_existing.response_payload;
end;
$$;

create or replace function public.create_merchant_product_idempotent(
  p_actor_id uuid,
  p_store_id uuid,
  p_idempotency_key uuid,
  p_request_fingerprint text,
  p_product jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_existing private.merchant_product_mutation_idempotency%rowtype;
  v_response jsonb;
begin
  if p_request_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'PRODUCT_MUTATION_INVALID';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(
    p_actor_id::text || ':create:' || p_idempotency_key::text, 0
  ));

  select * into v_existing
  from private.merchant_product_mutation_idempotency
  where actor_id=p_actor_id and action='create' and idempotency_key=p_idempotency_key;
  if found then
    if v_existing.store_id<>p_store_id
      or v_existing.request_fingerprint<>p_request_fingerprint then
      raise exception 'PRODUCT_MUTATION_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.response_payload;
  end if;

  if not exists (
    select 1 from public.stores
    where id=p_store_id and owner_id=p_actor_id and status='active'
  ) then
    raise exception 'PRODUCT_MUTATION_STATE_CONFLICT';
  end if;

  insert into public.products (
    id, store_id, sku, name, category, category_id, brand_id, ip_license_id,
    resource_type, description, cover_url, gallery, base_price, currency,
    customizable, customization_schema, catalog_attributes, metadata, status,
    submitted_at, reviewed_at, reviewed_by, review_reason,
    current_review_version_id, approved_review_version_id, created_at, updated_at,
    policy_decision, policy_rule_ids
  ) values (
    (p_product->>'id')::uuid, p_store_id, p_product->>'sku', p_product->>'name',
    p_product->>'category', nullif(p_product->>'category_id','')::uuid,
    nullif(p_product->>'brand_id','')::uuid, nullif(p_product->>'ip_license_id','')::uuid,
    p_product->>'resource_type', p_product->>'description', p_product->>'cover_url',
    coalesce(p_product->'gallery','[]'::jsonb), (p_product->>'base_price')::numeric,
    p_product->>'currency', coalesce((p_product->>'customizable')::boolean,true),
    coalesce(p_product->'customization_schema','{}'::jsonb),
    coalesce(p_product->'catalog_attributes','{}'::jsonb),
    coalesce(p_product->'metadata','{}'::jsonb), p_product->>'status',
    nullif(p_product->>'submitted_at','')::timestamptz,
    nullif(p_product->>'reviewed_at','')::timestamptz,
    nullif(p_product->>'reviewed_by','')::uuid, p_product->>'review_reason',
    nullif(p_product->>'current_review_version_id','')::uuid,
    nullif(p_product->>'approved_review_version_id','')::uuid,
    (p_product->>'created_at')::timestamptz, (p_product->>'updated_at')::timestamptz,
    coalesce(p_product->>'policy_decision','allow'),
    coalesce(array(
      select value::uuid
      from jsonb_array_elements_text(coalesce(p_product->'policy_rule_ids','[]'::jsonb))
    ), '{}'::uuid[])
  );

  select to_jsonb(product) into v_response
  from public.products product where product.id=(p_product->>'id')::uuid;

  insert into private.merchant_product_mutation_idempotency (
    actor_id, store_id, action, idempotency_key, request_fingerprint,
    product_id, response_payload
  ) values (
    p_actor_id, p_store_id, 'create', p_idempotency_key,
    p_request_fingerprint, (p_product->>'id')::uuid, v_response
  );
  return v_response;
end;
$$;

create or replace function public.update_merchant_product_idempotent(
  p_actor_id uuid,
  p_store_id uuid,
  p_product_id uuid,
  p_idempotency_key uuid,
  p_request_fingerprint text,
  p_expected_updated_at timestamptz,
  p_patch jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_existing private.merchant_product_mutation_idempotency%rowtype;
  v_current public.products%rowtype;
  v_next public.products%rowtype;
  v_response jsonb;
begin
  if p_request_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'PRODUCT_MUTATION_INVALID';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(
    p_actor_id::text || ':update:' || p_idempotency_key::text, 0
  ));

  select * into v_existing
  from private.merchant_product_mutation_idempotency
  where actor_id=p_actor_id and action='update' and idempotency_key=p_idempotency_key;
  if found then
    if v_existing.store_id<>p_store_id
      or v_existing.product_id<>p_product_id
      or v_existing.request_fingerprint<>p_request_fingerprint then
      raise exception 'PRODUCT_MUTATION_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.response_payload;
  end if;

  select * into v_current from public.products
  where id=p_product_id and store_id=p_store_id for update;
  if not found
    or p_expected_updated_at is null
    or v_current.updated_at is distinct from p_expected_updated_at then
    raise exception 'PRODUCT_MUTATION_STATE_CONFLICT';
  end if;
  if not exists (
    select 1 from public.stores
    where id=p_store_id and owner_id=p_actor_id and status='active'
  ) then
    raise exception 'PRODUCT_MUTATION_STATE_CONFLICT';
  end if;

  v_next := jsonb_populate_record(v_current, p_patch);
  update public.products set
    sku=v_next.sku, name=v_next.name, category=v_next.category,
    category_id=v_next.category_id, brand_id=v_next.brand_id,
    ip_license_id=v_next.ip_license_id, resource_type=v_next.resource_type,
    description=v_next.description, cover_url=v_next.cover_url,
    gallery=v_next.gallery, base_price=v_next.base_price, currency=v_next.currency,
    customizable=v_next.customizable, customization_schema=v_next.customization_schema,
    catalog_attributes=v_next.catalog_attributes, metadata=v_next.metadata,
    status=v_next.status, submitted_at=v_next.submitted_at,
    reviewed_at=v_next.reviewed_at, reviewed_by=v_next.reviewed_by,
    review_reason=v_next.review_reason, updated_at=v_next.updated_at,
    policy_decision=v_next.policy_decision, policy_rule_ids=v_next.policy_rule_ids
  where id=p_product_id and store_id=p_store_id;

  select to_jsonb(product) into v_response
  from public.products product where product.id=p_product_id;

  insert into private.merchant_product_mutation_idempotency (
    actor_id, store_id, action, idempotency_key, request_fingerprint,
    product_id, response_payload
  ) values (
    p_actor_id, p_store_id, 'update', p_idempotency_key,
    p_request_fingerprint, p_product_id, v_response
  );
  return v_response;
end;
$$;

revoke all on function public.get_merchant_product_mutation_replay(uuid,uuid,text,uuid,text)
from public, anon, authenticated;
revoke all on function public.create_merchant_product_idempotent(uuid,uuid,uuid,text,jsonb)
from public, anon, authenticated;
revoke all on function public.update_merchant_product_idempotent(uuid,uuid,uuid,uuid,text,timestamptz,jsonb)
from public, anon, authenticated;
grant execute on function public.get_merchant_product_mutation_replay(uuid,uuid,text,uuid,text) to service_role;
grant execute on function public.create_merchant_product_idempotent(uuid,uuid,uuid,text,jsonb) to service_role;
grant execute on function public.update_merchant_product_idempotent(uuid,uuid,uuid,uuid,text,timestamptz,jsonb) to service_role;
