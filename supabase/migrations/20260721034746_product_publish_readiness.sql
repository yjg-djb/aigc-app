-- Product images are public storefront assets, but writes stay behind the
-- authenticated merchant API. No client-side storage.objects write policy is
-- granted for this bucket.
insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'product-assets',
  'product-assets',
  true,
  6291456,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- NOT VALID keeps the migration safe when an older environment already has
-- incomplete active rows. PostgreSQL still enforces the rule for every new or
-- updated row; legacy rows can be audited and validated separately.
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'products_active_publish_ready_check'
      and conrelid = 'public.products'::regclass
  ) then
    alter table public.products
      add constraint products_active_publish_ready_check
      check (
        status <> 'active'
        or (
          char_length(btrim(name)) between 1 and 120
          and char_length(btrim(category)) between 1 and 80
          and base_price > 0
          and char_length(btrim(coalesce(cover_url, ''))) > 0
        )
      ) not valid;
  end if;
end
$$;

comment on constraint products_active_publish_ready_check on public.products is
  'Active products require a name, category, positive price, and cover image.';
