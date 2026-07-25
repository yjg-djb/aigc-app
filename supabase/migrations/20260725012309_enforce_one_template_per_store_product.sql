-- Version aligned with the migration recorded by the remote Supabase project.
create unique index if not exists product_templates_store_product_unique_idx
  on public.product_templates(store_id, product_id)
  where store_id is not null
    and product_id is not null;
