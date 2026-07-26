-- Keep the existing identifiers stable while migrating the user-visible demo
-- fashion store and its product attribution to the IDO brand.
with target_store as (
  select id
  from public.stores
  where slug = 'store-556368f9b7b6'
    and name in ('Z.D.Y LAB', 'IDO LAB')
)
update public.products as product
set
  metadata = jsonb_set(
    coalesce(product.metadata, '{}'::jsonb),
    '{source}',
    to_jsonb('IDO LAB'::text),
    true
  ),
  updated_at = now()
from target_store
where product.store_id = target_store.id
  and product.metadata ->> 'source' = 'Z.D.Y LAB';

update public.stores
set
  name = 'IDO LAB',
  updated_at = now()
where slug = 'store-556368f9b7b6'
  and name = 'Z.D.Y LAB';
