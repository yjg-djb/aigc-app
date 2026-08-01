-- Bind platform category manufacturing requirements to store capabilities, SKUs, and AI templates.

alter table public.product_categories
  add column if not exists manufacturing_requirements jsonb not null default '{"allowed_materials":[],"allowed_processes":[],"required_limitations":[],"required_quality_checks":[]}'::jsonb;

alter table public.manufacturing_profiles
  add column if not exists quality_checks jsonb not null default '[]'::jsonb;

alter table public.product_variants
  add column if not exists manufacturing_spec jsonb not null default '{"materials":[],"processes":[],"limitations":[],"quality_checks":[]}'::jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'product_categories_manufacturing_requirements_check') then
    alter table public.product_categories add constraint product_categories_manufacturing_requirements_check check (
      jsonb_typeof(manufacturing_requirements) = 'object'
      and jsonb_typeof(coalesce(manufacturing_requirements->'allowed_materials', '[]'::jsonb)) = 'array'
      and jsonb_typeof(coalesce(manufacturing_requirements->'allowed_processes', '[]'::jsonb)) = 'array'
      and jsonb_typeof(coalesce(manufacturing_requirements->'required_limitations', '[]'::jsonb)) = 'array'
      and jsonb_typeof(coalesce(manufacturing_requirements->'required_quality_checks', '[]'::jsonb)) = 'array'
    );
  end if;
  if not exists (select 1 from pg_constraint where conname = 'manufacturing_profiles_quality_checks_check') then
    alter table public.manufacturing_profiles add constraint manufacturing_profiles_quality_checks_check
      check (jsonb_typeof(quality_checks) = 'array');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'product_variants_manufacturing_spec_check') then
    alter table public.product_variants add constraint product_variants_manufacturing_spec_check check (
      jsonb_typeof(manufacturing_spec) = 'object'
      and jsonb_typeof(coalesce(manufacturing_spec->'materials', '[]'::jsonb)) = 'array'
      and jsonb_typeof(coalesce(manufacturing_spec->'processes', '[]'::jsonb)) = 'array'
      and jsonb_typeof(coalesce(manufacturing_spec->'limitations', '[]'::jsonb)) = 'array'
      and jsonb_typeof(coalesce(manufacturing_spec->'quality_checks', '[]'::jsonb)) = 'array'
    );
  end if;
end $$;

update public.product_categories set manufacturing_requirements = '{
  "allowed_materials":["925银","18K金","铂金","镀金银","玫瑰金色","925银镀金","珍珠母贝","银镀金","天然石"],
  "allowed_processes":["激光刻字","镶嵌","抛光","电镀","珐琅"],
  "required_limitations":["不可改变承力结构"],
  "required_quality_checks":["边缘无锐角"]
}'::jsonb where id = '61000000-0000-4000-8000-000000000001';

update public.product_categories set manufacturing_requirements = '{
  "allowed_materials":["三层防水面料","三层防水复合面料","四向弹力防水面料","三层防水布","抓绒内胆","防泼水尼龙","轻量软壳","再生聚酯","矿砂棉"],
  "allowed_processes":["数码印花","激光切割","刺绣","反光热贴","压胶","车缝"],
  "required_limitations":["不可改变整体版型"],
  "required_quality_checks":["图案避开压胶线"]
}'::jsonb where id = '61000000-0000-4000-8000-000000000004';

update public.product_categories set manufacturing_requirements = '{
  "allowed_materials":["帆布","尼龙","皮革边","防泼水织物","铝合金","硅胶","植鞣皮","ABS"],
  "allowed_processes":["数码印花","激光切割","刺绣","热压","车缝"],
  "required_limitations":["不可破坏承重与闭合结构"],
  "required_quality_checks":["承重连接点通过拉力检查"]
}'::jsonb where id = '61000000-0000-4000-8000-000000000007';

update public.manufacturing_profiles as profile
set quality_checks = coalesce((
  select jsonb_agg(distinct quality_check)
  from public.product_templates as template
  cross join lateral jsonb_array_elements(template.manufacturing_rules->'quality_checks') as quality_check
  where template.store_id = profile.shop_id and template.status = 'active'
), '[]'::jsonb)
where profile.quality_checks = '[]'::jsonb;

update public.product_variants as variant
set manufacturing_spec = jsonb_build_object(
  'materials', coalesce(template.manufacturing_rules->'required_materials', '[]'::jsonb),
  'processes', coalesce(template.manufacturing_rules->'allowed_processes', '[]'::jsonb),
  'limitations', coalesce(template.manufacturing_rules->'forbidden_changes', '[]'::jsonb),
  'quality_checks', coalesce(template.manufacturing_rules->'quality_checks', '[]'::jsonb)
)
from public.products as product
left join lateral (
  select candidate.manufacturing_rules
  from public.product_templates as candidate
  where candidate.product_id = product.id
  order by candidate.version desc, candidate.updated_at desc
  limit 1
) as template on true
where variant.product_id = product.id
  and variant.manufacturing_spec = '{"materials":[],"processes":[],"limitations":[],"quality_checks":[]}'::jsonb;

create or replace function public.resolve_category_manufacturing_requirements(p_category_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with recursive chain as (
    select category.id, category.parent_id, category.manufacturing_requirements, 0 as depth
    from public.product_categories as category where category.id = p_category_id
    union all
    select parent.id, parent.parent_id, parent.manufacturing_requirements, chain.depth + 1
    from public.product_categories as parent join chain on parent.id = chain.parent_id
  )
  select jsonb_build_object(
    'allowed_materials', coalesce((select manufacturing_requirements->'allowed_materials' from chain where jsonb_array_length(coalesce(manufacturing_requirements->'allowed_materials','[]'::jsonb)) > 0 order by depth asc limit 1), '[]'::jsonb),
    'allowed_processes', coalesce((select manufacturing_requirements->'allowed_processes' from chain where jsonb_array_length(coalesce(manufacturing_requirements->'allowed_processes','[]'::jsonb)) > 0 order by depth asc limit 1), '[]'::jsonb),
    'required_limitations', coalesce((select jsonb_agg(distinct value) from chain cross join lateral jsonb_array_elements(coalesce(manufacturing_requirements->'required_limitations','[]'::jsonb)) as value), '[]'::jsonb),
    'required_quality_checks', coalesce((select jsonb_agg(distinct value) from chain cross join lateral jsonb_array_elements(coalesce(manufacturing_requirements->'required_quality_checks','[]'::jsonb)) as value), '[]'::jsonb)
  );
$$;

create or replace function public.enforce_product_template_manufacturing_binding()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_product public.products%rowtype;
  v_profile public.manufacturing_profiles%rowtype;
  v_requirements jsonb;
  v_spec jsonb;
begin
  if new.status <> 'active' then return new; end if;
  select * into v_product from public.products where id = new.product_id and store_id = new.store_id;
  if not found or v_product.status <> 'active' or not v_product.customizable then
    raise exception 'MANUFACTURING_BINDING_BLOCKED: product must be active and customizable';
  end if;
  select * into v_profile from public.manufacturing_profiles where shop_id = new.store_id and status = 'active';
  if not found then raise exception 'MANUFACTURING_BINDING_BLOCKED: active manufacturing profile required'; end if;
  v_requirements := public.resolve_category_manufacturing_requirements(v_product.category_id);
  if jsonb_array_length(v_requirements->'allowed_materials') > 0 and not (v_requirements->'allowed_materials' @> new.manufacturing_rules->'required_materials') then
    raise exception 'MANUFACTURING_BINDING_BLOCKED: template material is outside category requirements';
  end if;
  if jsonb_array_length(v_requirements->'allowed_processes') > 0 and not (v_requirements->'allowed_processes' @> new.manufacturing_rules->'allowed_processes') then
    raise exception 'MANUFACTURING_BINDING_BLOCKED: template process is outside category requirements';
  end if;
  if not (v_profile.materials @> new.manufacturing_rules->'required_materials') or not (v_profile.process @> new.manufacturing_rules->'allowed_processes') then
    raise exception 'MANUFACTURING_BINDING_BLOCKED: template exceeds store manufacturing capability';
  end if;
  if not (new.manufacturing_rules->'forbidden_changes' @> v_requirements->'required_limitations') or not (v_profile.limitations @> v_requirements->'required_limitations') then
    raise exception 'MANUFACTURING_BINDING_BLOCKED: category limitations are not covered';
  end if;
  if not (new.manufacturing_rules->'quality_checks' @> v_requirements->'required_quality_checks') or not (v_profile.quality_checks @> v_requirements->'required_quality_checks') then
    raise exception 'MANUFACTURING_BINDING_BLOCKED: category quality checks are not covered';
  end if;
  if not exists (select 1 from public.product_variants where product_id = new.product_id) then
    raise exception 'MANUFACTURING_BINDING_BLOCKED: at least one SKU manufacturing spec is required';
  end if;
  for v_spec in select manufacturing_spec from public.product_variants where product_id = new.product_id loop
    if jsonb_array_length(v_spec->'materials') = 0 or jsonb_array_length(v_spec->'processes') = 0 or jsonb_array_length(v_spec->'limitations') = 0 or jsonb_array_length(v_spec->'quality_checks') = 0 then
      raise exception 'MANUFACTURING_BINDING_BLOCKED: every SKU needs a complete manufacturing spec';
    end if;
    if not (new.manufacturing_rules->'required_materials' @> v_spec->'materials') or not (v_profile.materials @> v_spec->'materials') then
      raise exception 'MANUFACTURING_BINDING_BLOCKED: SKU material is not covered';
    end if;
    if not (new.manufacturing_rules->'allowed_processes' @> v_spec->'processes') or not (v_profile.process @> v_spec->'processes') then
      raise exception 'MANUFACTURING_BINDING_BLOCKED: SKU process is not covered';
    end if;
    if not (new.manufacturing_rules->'forbidden_changes' @> v_spec->'limitations') or not (v_profile.limitations @> v_spec->'limitations') then
      raise exception 'MANUFACTURING_BINDING_BLOCKED: SKU limitations are not covered';
    end if;
    if not (new.manufacturing_rules->'quality_checks' @> v_spec->'quality_checks') or not (v_profile.quality_checks @> v_spec->'quality_checks') then
      raise exception 'MANUFACTURING_BINDING_BLOCKED: SKU quality checks are not covered';
    end if;
  end loop;
  return new;
end;
$$;

-- Existing active templates are reclassified before the trigger is installed so
-- legacy data cannot remain consumer-visible without the new four-way binding.
update public.product_templates as template
set status = 'draft', version = version + 1, updated_at = now()
from public.products as product
left join public.manufacturing_profiles as profile
  on profile.shop_id = product.store_id and profile.status = 'active'
cross join lateral public.resolve_category_manufacturing_requirements(product.category_id) as resolved(requirements)
where template.product_id = product.id
  and template.store_id = product.store_id
  and template.status = 'active'
  and (
    product.status <> 'active' or not product.customizable or profile.id is null
    or not exists (select 1 from public.product_variants where product_id = product.id)
    or (
      jsonb_array_length(coalesce(requirements->'allowed_materials', '[]'::jsonb)) > 0
      and not (coalesce(requirements->'allowed_materials', '[]'::jsonb) @> coalesce(template.manufacturing_rules->'required_materials', '[]'::jsonb))
    )
    or (
      jsonb_array_length(coalesce(requirements->'allowed_processes', '[]'::jsonb)) > 0
      and not (coalesce(requirements->'allowed_processes', '[]'::jsonb) @> coalesce(template.manufacturing_rules->'allowed_processes', '[]'::jsonb))
    )
    or not (coalesce(profile.materials, '[]'::jsonb) @> coalesce(template.manufacturing_rules->'required_materials', '[]'::jsonb))
    or not (coalesce(profile.process, '[]'::jsonb) @> coalesce(template.manufacturing_rules->'allowed_processes', '[]'::jsonb))
    or not (coalesce(template.manufacturing_rules->'forbidden_changes', '[]'::jsonb) @> coalesce(requirements->'required_limitations', '[]'::jsonb))
    or not (coalesce(profile.limitations, '[]'::jsonb) @> coalesce(requirements->'required_limitations', '[]'::jsonb))
    or not (coalesce(template.manufacturing_rules->'quality_checks', '[]'::jsonb) @> coalesce(requirements->'required_quality_checks', '[]'::jsonb))
    or not (coalesce(profile.quality_checks, '[]'::jsonb) @> coalesce(requirements->'required_quality_checks', '[]'::jsonb))
    or exists (
      select 1 from public.product_variants as variant
      where variant.product_id = product.id and (
        jsonb_array_length(coalesce(variant.manufacturing_spec->'materials', '[]'::jsonb)) = 0
        or jsonb_array_length(coalesce(variant.manufacturing_spec->'processes', '[]'::jsonb)) = 0
        or jsonb_array_length(coalesce(variant.manufacturing_spec->'limitations', '[]'::jsonb)) = 0
        or jsonb_array_length(coalesce(variant.manufacturing_spec->'quality_checks', '[]'::jsonb)) = 0
        or not (coalesce(template.manufacturing_rules->'required_materials', '[]'::jsonb) @> coalesce(variant.manufacturing_spec->'materials', '[]'::jsonb))
        or not (coalesce(template.manufacturing_rules->'allowed_processes', '[]'::jsonb) @> coalesce(variant.manufacturing_spec->'processes', '[]'::jsonb))
        or not (coalesce(template.manufacturing_rules->'forbidden_changes', '[]'::jsonb) @> coalesce(variant.manufacturing_spec->'limitations', '[]'::jsonb))
        or not (coalesce(template.manufacturing_rules->'quality_checks', '[]'::jsonb) @> coalesce(variant.manufacturing_spec->'quality_checks', '[]'::jsonb))
        or not (coalesce(profile.materials, '[]'::jsonb) @> coalesce(variant.manufacturing_spec->'materials', '[]'::jsonb))
        or not (coalesce(profile.process, '[]'::jsonb) @> coalesce(variant.manufacturing_spec->'processes', '[]'::jsonb))
        or not (coalesce(profile.limitations, '[]'::jsonb) @> coalesce(variant.manufacturing_spec->'limitations', '[]'::jsonb))
        or not (coalesce(profile.quality_checks, '[]'::jsonb) @> coalesce(variant.manufacturing_spec->'quality_checks', '[]'::jsonb))
      )
    )
  );

drop trigger if exists product_templates_enforce_manufacturing_binding on public.product_templates;
create trigger product_templates_enforce_manufacturing_binding
before insert or update of status, manufacturing_rules, product_id on public.product_templates
for each row execute function public.enforce_product_template_manufacturing_binding();

create or replace function public.deactivate_templates_for_manufacturing_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_product_id uuid;
begin
  if tg_table_name = 'manufacturing_profiles' then
    update public.product_templates set status = 'draft', version = version + 1, updated_at = now()
    where store_id = new.shop_id and status = 'active';
    return new;
  end if;
  if tg_table_name = 'product_categories' then
    with recursive descendants as (
      select id from public.product_categories where id = new.id
      union all select child.id from public.product_categories as child join descendants on child.parent_id = descendants.id
    )
    update public.product_templates as template set status = 'draft', version = version + 1, updated_at = now()
    from public.products as product
    where template.product_id = product.id and product.category_id in (select id from descendants) and template.status = 'active';
    return new;
  end if;
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then return old; end if;
  if tg_op = 'UPDATE' and old.product_id is distinct from new.product_id then
    update public.product_templates set status = 'draft', version = version + 1, updated_at = now()
    where product_id = old.product_id and status = 'active';
  end if;
  v_product_id := case when tg_op = 'DELETE' then old.product_id else new.product_id end;
  update public.product_templates set status = 'draft', version = version + 1, updated_at = now()
  where product_id = v_product_id and status = 'active';
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists manufacturing_profiles_deactivate_templates on public.manufacturing_profiles;
create trigger manufacturing_profiles_deactivate_templates
after update of materials, process, limitations, quality_checks, status on public.manufacturing_profiles
for each row when (
  old.materials is distinct from new.materials or old.process is distinct from new.process
  or old.limitations is distinct from new.limitations or old.quality_checks is distinct from new.quality_checks
  or old.status is distinct from new.status
) execute function public.deactivate_templates_for_manufacturing_change();

drop trigger if exists manufacturing_profiles_deactivate_templates_insert on public.manufacturing_profiles;
create trigger manufacturing_profiles_deactivate_templates_insert
after insert on public.manufacturing_profiles
for each row execute function public.deactivate_templates_for_manufacturing_change();

drop trigger if exists product_categories_deactivate_templates on public.product_categories;
create trigger product_categories_deactivate_templates
after update of manufacturing_requirements on public.product_categories
for each row when (old.manufacturing_requirements is distinct from new.manufacturing_requirements)
execute function public.deactivate_templates_for_manufacturing_change();

drop trigger if exists product_variants_deactivate_template_insert_delete on public.product_variants;
create trigger product_variants_deactivate_template_insert_delete
after insert or delete on public.product_variants
for each row execute function public.deactivate_templates_for_manufacturing_change();

drop trigger if exists product_variants_deactivate_template_content_update on public.product_variants;
create trigger product_variants_deactivate_template_content_update
after update of name, sku, barcode, image_url, attributes, manufacturing_spec, price, weight_grams, product_id on public.product_variants
for each row when (
  old.name is distinct from new.name or old.sku is distinct from new.sku
  or old.barcode is distinct from new.barcode or old.image_url is distinct from new.image_url
  or old.attributes is distinct from new.attributes or old.manufacturing_spec is distinct from new.manufacturing_spec
  or old.price is distinct from new.price or old.weight_grams is distinct from new.weight_grams
  or old.product_id is distinct from new.product_id
) execute function public.deactivate_templates_for_manufacturing_change();

create or replace function public.build_product_review_snapshot(p_product_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'product', jsonb_build_object(
      'sku', product.sku, 'name', product.name, 'category', product.category,
      'category_id', product.category_id, 'catalog_attributes', product.catalog_attributes,
      'resource_type', product.resource_type, 'description', product.description,
      'cover_url', product.cover_url, 'gallery', product.gallery, 'base_price', product.base_price,
      'currency', product.currency, 'customizable', product.customizable,
      'customization_schema', product.customization_schema, 'metadata', product.metadata
    ),
    'variants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', variant.id, 'name', variant.name, 'sku', variant.sku, 'barcode', variant.barcode,
        'image_url', variant.image_url, 'attributes', variant.attributes,
        'manufacturing_spec', variant.manufacturing_spec, 'price', variant.price,
        'weight_grams', variant.weight_grams
      ) order by variant.created_at, variant.id)
      from public.product_variants as variant where variant.product_id = product.id
    ), '[]'::jsonb),
    'template', (
      select jsonb_build_object(
        'id', template.id, 'template_key', template.template_key, 'title', template.title,
        'category', template.category, 'base_model', template.base_model,
        'fixed_attributes', template.fixed_attributes, 'editable_attributes', template.editable_attributes,
        'manufacturing_rules', template.manufacturing_rules, 'version', template.version
      ) from public.product_templates as template where template.product_id = product.id
      order by template.version desc, template.updated_at desc limit 1
    )
  ) from public.products as product where product.id = p_product_id;
$$;

drop trigger if exists product_variants_review_lock_content_update on public.product_variants;
create trigger product_variants_review_lock_content_update
before update of name, sku, barcode, image_url, attributes, manufacturing_spec, price, weight_grams, product_id
on public.product_variants
for each row execute function public.prevent_review_asset_mutation();

revoke all on function public.resolve_category_manufacturing_requirements(uuid) from public, anon, authenticated;
grant execute on function public.resolve_category_manufacturing_requirements(uuid) to service_role;
