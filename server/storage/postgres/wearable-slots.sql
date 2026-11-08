-- Separate from the installed clothing-only classifier; no existing rows are rewritten.
create function wearable_jewelry_slot(value text) returns text language sql immutable as $$
 select case lower(trim(value))
  when '戒指' then 'hand' when '婚戒' then 'hand' when 'ring' then 'hand'
  when '耳环' then 'ear' when '耳饰' then 'ear' when 'earring' then 'ear'
  when '项链' then 'neck' when '吊坠' then 'neck' when 'necklace' then 'neck' when 'pendant' then 'neck'
  else null end
$$;

create function wearable_work_slot(brief jsonb) returns text language plpgsql immutable as $$
declare identity_id text:=brief->'identity_fingerprint'->>'specialist_skill_id';
 capability_id text:=brief->'category_capability'->>'specialist_skill_id';
 specialist text:=coalesce(nullif(identity_id,''),nullif(capability_id,''));
 family text:=brief->'category_capability'->>'family'; subcategory text:=brief->'category_capability'->>'subcategory';
 attrs jsonb:=coalesce(brief->'catalog_attributes','{}'::jsonb);
 garment text; placement text; clue text; inferred text;
begin
 garment:=try_on_slot_for(coalesce(attrs->>'try_on_slot',brief->>'try_on_slot'),
  array[brief->>'product_type',brief->'identity_fingerprint'->>'product_form']);
 if garment is not null then
  if identity_id in('category.jewelry.ring','category.jewelry.wedding_ring','category.jewelry.earwear','category.jewelry.necklace')
   or capability_id in('category.jewelry.ring','category.jewelry.wedding_ring','category.jewelry.earwear','category.jewelry.necklace')
   or wearable_jewelry_slot(attrs->>'product_type') is not null or wearable_jewelry_slot(brief->>'product_type') is not null
  then return null; end if;
  return garment;
 end if;
 placement:=case specialist when 'category.jewelry.ring' then 'hand' when 'category.jewelry.wedding_ring' then 'hand'
  when 'category.jewelry.earwear' then 'ear' when 'category.jewelry.necklace' then 'neck' else null end;
 if placement is null or (nullif(identity_id,'') is not null and nullif(capability_id,'') is not null and identity_id<>capability_id)
  or (family is not null and family<>'jewelry') or (subcategory is not null and subcategory<>split_part(specialist,'.',3))
  or attrs->>'try_on_slot' is not null or brief->>'try_on_slot' is not null then return null; end if;
 foreach clue in array array[attrs->>'product_type',brief->>'product_type',brief->'identity_fingerprint'->>'product_form'] loop
  if try_on_slot_for(null,array[clue]) is not null then return null; end if;
  inferred:=wearable_jewelry_slot(clue); if inferred is not null and inferred<>placement then return null; end if;
 end loop;
 return placement;
end $$;

create function wearable_catalog_slot(attrs jsonb,variant_attrs jsonb,metadata jsonb,category text) returns text language plpgsql immutable as $$
declare explicit_slot text:=coalesce(variant_attrs->>'try_on_slot',attrs->>'try_on_slot',metadata->>'try_on_slot');
 garment text; placement text; variant_placement text;
begin
 garment:=try_on_slot_for(explicit_slot,array[attrs->>'product_type',category]);
 if garment is not null then
  if wearable_jewelry_slot(attrs->>'product_type') is not null then return null; end if;
  if variant_attrs ? 'product_type' and try_on_slot_for(null,array[variant_attrs->>'product_type']) is distinct from garment
   then return null; end if;
  return garment;
 end if;
 placement:=wearable_jewelry_slot(attrs->>'product_type');
 if placement is null or explicit_slot is not null or try_on_slot_for(null,array[category]) is not null then return null; end if;
 if variant_attrs ? 'product_type' then
  variant_placement:=wearable_jewelry_slot(variant_attrs->>'product_type');
  if variant_placement is distinct from placement then return null; end if;
 end if;
 return placement;
end $$;
