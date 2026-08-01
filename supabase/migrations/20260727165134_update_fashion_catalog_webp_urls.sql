-- Keep previously seeded test products aligned with the optimized public
-- catalog assets. This is a data-only forward migration; authorization and
-- RLS policies are unchanged.
with asset_replacements (sku, old_url, new_url) as (
  values
    (
      'TEST-AI-TEE-001',
      '/product-assets/fashion-collection/tee-arc-white.png',
      '/product-assets/fashion-collection/tee-arc-white.webp'
    ),
    (
      'TEST-AI-SKI-001',
      '/product-assets/fashion-collection/ski-polar-glacier.png',
      '/product-assets/fashion-collection/ski-polar-glacier.webp'
    )
)
update public.products as product
set
  cover_url = replacement.new_url,
  gallery = (
    select coalesce(
      jsonb_agg(
        case
          when gallery_item.asset_url = replacement.old_url
            then replacement.new_url
          else gallery_item.asset_url
        end
        order by gallery_item.position
      ),
      '[]'::jsonb
    )
    from jsonb_array_elements_text(coalesce(product.gallery, '[]'::jsonb))
      with ordinality as gallery_item(asset_url, position)
  ),
  updated_at = now()
from asset_replacements as replacement
where product.sku = replacement.sku
  and product.cover_url = replacement.old_url;
