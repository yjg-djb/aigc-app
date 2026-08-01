-- Immutable product review evidence: product content, saleable SKU data and AI template rules.

create table if not exists public.product_review_versions (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete cascade,
  version integer not null check (version > 0),
  base_version_id uuid references public.product_review_versions(id) on delete set null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','withdrawn')),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  submitted_by uuid references public.profiles(id) on delete set null,
  submitted_at timestamptz not null default now(),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  review_reason text,
  unique(product_id, version)
);

create unique index if not exists product_review_versions_one_pending_idx
  on public.product_review_versions(product_id) where status = 'pending';
create index if not exists product_review_versions_product_version_idx
  on public.product_review_versions(product_id, version desc);
create index if not exists product_review_versions_store_submitted_idx
  on public.product_review_versions(store_id, submitted_at desc);

alter table public.products
  add column if not exists current_review_version_id uuid,
  add column if not exists approved_review_version_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'products_current_review_version_id_fkey') then
    alter table public.products add constraint products_current_review_version_id_fkey
      foreign key (current_review_version_id) references public.product_review_versions(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'products_approved_review_version_id_fkey') then
    alter table public.products add constraint products_approved_review_version_id_fkey
      foreign key (approved_review_version_id) references public.product_review_versions(id) on delete set null;
  end if;
end $$;

create or replace function public.build_product_review_snapshot(p_product_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'product', jsonb_build_object(
      'sku', product.sku,
      'name', product.name,
      'category', product.category,
      'category_id', product.category_id,
      'catalog_attributes', product.catalog_attributes,
      'resource_type', product.resource_type,
      'description', product.description,
      'cover_url', product.cover_url,
      'gallery', product.gallery,
      'base_price', product.base_price,
      'currency', product.currency,
      'customizable', product.customizable,
      'customization_schema', product.customization_schema,
      'metadata', product.metadata
    ),
    'variants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', variant.id,
        'name', variant.name,
        'sku', variant.sku,
        'barcode', variant.barcode,
        'image_url', variant.image_url,
        'attributes', variant.attributes,
        'price', variant.price,
        'weight_grams', variant.weight_grams
      ) order by variant.created_at, variant.id)
      from public.product_variants as variant
      where variant.product_id = product.id
    ), '[]'::jsonb),
    'template', (
      select jsonb_build_object(
        'id', template.id,
        'template_key', template.template_key,
        'title', template.title,
        'category', template.category,
        'base_model', template.base_model,
        'fixed_attributes', template.fixed_attributes,
        'editable_attributes', template.editable_attributes,
        'manufacturing_rules', template.manufacturing_rules,
        'version', template.version
      )
      from public.product_templates as template
      where template.product_id = product.id
      order by template.version desc, template.updated_at desc
      limit 1
    )
  )
  from public.products as product
  where product.id = p_product_id;
$$;

-- Existing reviewed products become version 1, so the next submission has a real comparison base.
insert into public.product_review_versions (
  product_id, store_id, version, status, snapshot, submitted_by,
  submitted_at, reviewed_by, reviewed_at, review_reason
)
select
  product.id,
  product.store_id,
  1,
  case product.status when 'active' then 'approved' when 'rejected' then 'rejected' else 'pending' end,
  public.build_product_review_snapshot(product.id),
  store.owner_id,
  coalesce(product.submitted_at, product.created_at),
  product.reviewed_by,
  product.reviewed_at,
  product.review_reason
from public.products as product
join public.stores as store on store.id = product.store_id
where product.status in ('active','pending_review','rejected')
  and not exists (
    select 1 from public.product_review_versions as version where version.product_id = product.id
  );

update public.products as product
set
  current_review_version_id = version.id,
  approved_review_version_id = case when version.status = 'approved' then version.id else product.approved_review_version_id end
from public.product_review_versions as version
where version.product_id = product.id and version.version = 1
  and product.current_review_version_id is null;

create or replace function public.capture_product_review_version()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_latest public.product_review_versions%rowtype;
  v_version_id uuid;
  v_base_version_id uuid;
  v_owner_id uuid;
begin
  if tg_op = 'UPDATE' then
    if old.status = 'pending_review' and new.status <> 'pending_review' then
      update public.product_review_versions
      set status = 'withdrawn'
      where id = old.current_review_version_id and status = 'pending'
      returning base_version_id into v_base_version_id;
      if found then
        update public.products set current_review_version_id = v_base_version_id where id = new.id;
      end if;
      return new;
    end if;

    if old.status = 'pending_review' or new.status <> 'pending_review' then
      return new;
    end if;
  elsif new.status <> 'pending_review' then
    return new;
  end if;

  select * into v_latest
  from public.product_review_versions
  where product_id = new.id
  order by version desc
  limit 1;

  select owner_id into v_owner_id from public.stores where id = new.store_id;
  insert into public.product_review_versions (
    product_id, store_id, version, base_version_id, status,
    snapshot, submitted_by, submitted_at
  ) values (
    new.id,
    new.store_id,
    coalesce(v_latest.version, 0) + 1,
    v_latest.id,
    'pending',
    public.build_product_review_snapshot(new.id),
    v_owner_id,
    coalesce(new.submitted_at, now())
  ) returning id into v_version_id;

  update public.products set current_review_version_id = v_version_id where id = new.id;
  return new;
end;
$$;

drop trigger if exists products_capture_review_version_trigger on public.products;
create trigger products_capture_review_version_trigger
after insert or update of status on public.products
for each row execute function public.capture_product_review_version();

create or replace function public.prevent_reviewed_product_mutation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if old.status = 'pending_review' and new.status = 'pending_review' and (
    old.sku, old.name, old.category, old.category_id, old.catalog_attributes,
    old.resource_type, old.description, old.cover_url, old.gallery, old.base_price,
    old.currency, old.customizable, old.customization_schema, old.metadata
  ) is distinct from (
    new.sku, new.name, new.category, new.category_id, new.catalog_attributes,
    new.resource_type, new.description, new.cover_url, new.gallery, new.base_price,
    new.currency, new.customizable, new.customization_schema, new.metadata
  ) then
    raise exception 'PRODUCT_REVIEW_LOCKED: withdraw the review before changing product content';
  end if;
  if old.status = 'active' and new.status = 'active' and (
    old.sku, old.name, old.category, old.category_id, old.catalog_attributes,
    old.resource_type, old.description, old.cover_url, old.gallery, old.base_price,
    old.currency, old.customizable, old.customization_schema, old.metadata
  ) is distinct from (
    new.sku, new.name, new.category, new.category_id, new.catalog_attributes,
    new.resource_type, new.description, new.cover_url, new.gallery, new.base_price,
    new.currency, new.customizable, new.customization_schema, new.metadata
  ) then
    raise exception 'ACTIVE_PRODUCT_REVIEW_REQUIRED: content changes must enter review';
  end if;
  return new;
end;
$$;

drop trigger if exists products_prevent_reviewed_mutation_trigger on public.products;
create trigger products_prevent_reviewed_mutation_trigger
before update on public.products
for each row execute function public.prevent_reviewed_product_mutation();

create or replace function public.prevent_review_asset_mutation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_product_id uuid;
  v_status text;
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then return old; end if;
  v_product_id := case when tg_op = 'DELETE' then old.product_id else new.product_id end;
  if v_product_id is null then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  select status into v_status from public.products where id = v_product_id;
  if v_status = 'pending_review' then
    raise exception 'PRODUCT_REVIEW_LOCKED: withdraw the review before changing SKU or template evidence';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists product_variants_review_lock_insert_delete on public.product_variants;
create trigger product_variants_review_lock_insert_delete
before insert or delete on public.product_variants
for each row execute function public.prevent_review_asset_mutation();

drop trigger if exists product_variants_review_lock_content_update on public.product_variants;
create trigger product_variants_review_lock_content_update
before update of name, sku, barcode, image_url, attributes, price, weight_grams, product_id
on public.product_variants
for each row execute function public.prevent_review_asset_mutation();

drop trigger if exists product_templates_review_lock_insert_delete on public.product_templates;
create trigger product_templates_review_lock_insert_delete
before insert or delete on public.product_templates
for each row execute function public.prevent_review_asset_mutation();

drop trigger if exists product_templates_review_lock_content_update on public.product_templates;
create trigger product_templates_review_lock_content_update
before update of template_key, title, category, base_model, fixed_attributes,
  editable_attributes, manufacturing_rules, version, product_id
on public.product_templates
for each row execute function public.prevent_review_asset_mutation();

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
set search_path = public, pg_temp
as $$
declare
  v_product public.products%rowtype;
  v_version public.product_review_versions%rowtype;
  v_store_status text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_approved boolean := p_decision = 'approve';
begin
  if p_decision not in ('approve','reject') then raise exception 'Invalid product review decision'; end if;
  if not v_approved and char_length(coalesce(v_reason, '')) < 4 then raise exception 'A rejection reason is required'; end if;

  select * into v_product from public.products where id = p_product_id for update;
  if not found then raise exception 'Product not found'; end if;
  select * into v_version from public.product_review_versions
    where id = p_review_version_id and product_id = p_product_id for update;
  if not found then raise exception 'Review version not found'; end if;
  if v_product.status <> 'pending_review'
    or v_product.current_review_version_id is distinct from v_version.id
    or v_version.status <> 'pending' then
    raise exception 'Product review version has changed';
  end if;
  select status into v_store_status from public.stores where id = v_product.store_id;
  if v_store_status is distinct from 'active' then raise exception 'Store is not active'; end if;

  update public.product_review_versions set
    status = case when v_approved then 'approved' else 'rejected' end,
    reviewed_by = p_admin_id,
    reviewed_at = now(),
    review_reason = v_reason
  where id = v_version.id;

  update public.products set
    status = case when v_approved then 'active' else 'rejected' end,
    approved_review_version_id = case when v_approved then v_version.id else approved_review_version_id end,
    reviewed_by = p_admin_id,
    reviewed_at = now(),
    review_reason = v_reason,
    updated_at = now()
  where id = v_product.id;
end;
$$;

create or replace function public.protect_product_review_evidence()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if old.status <> 'pending' then
    raise exception 'Product review evidence is immutable after review';
  end if;
  if (old.product_id, old.store_id, old.version, old.base_version_id, old.snapshot, old.submitted_by, old.submitted_at)
    is distinct from
    (new.product_id, new.store_id, new.version, new.base_version_id, new.snapshot, new.submitted_by, new.submitted_at) then
    raise exception 'Product review snapshot evidence is immutable';
  end if;
  return new;
end;
$$;

drop trigger if exists product_review_versions_protect_evidence_trigger on public.product_review_versions;
create trigger product_review_versions_protect_evidence_trigger
before update on public.product_review_versions
for each row execute function public.protect_product_review_evidence();

alter table public.product_review_versions enable row level security;
revoke all on public.product_review_versions from public, anon, authenticated;
grant select, insert, update on public.product_review_versions to service_role;
revoke delete on public.product_review_versions from service_role;

revoke all on function public.build_product_review_snapshot(uuid) from public, anon, authenticated;
grant execute on function public.build_product_review_snapshot(uuid) to service_role;
revoke all on function public.review_product_version(uuid, uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.review_product_version(uuid, uuid, text, text, uuid) to service_role;
