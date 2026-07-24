do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'product_variants_name_length_check'
      and conrelid = 'public.product_variants'::regclass
  ) then
    alter table public.product_variants
      add constraint product_variants_name_length_check
      check (char_length(btrim(name)) between 1 and 80);
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'product_variants_sku_not_blank_check'
      and conrelid = 'public.product_variants'::regclass
  ) then
    alter table public.product_variants
      add constraint product_variants_sku_not_blank_check
      check (sku is null or char_length(btrim(sku)) between 1 and 100);
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'product_variants_price_nonnegative_check'
      and conrelid = 'public.product_variants'::regclass
  ) then
    alter table public.product_variants
      add constraint product_variants_price_nonnegative_check
      check (price >= 0);
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'product_variants_stock_nonnegative_check'
      and conrelid = 'public.product_variants'::regclass
  ) then
    alter table public.product_variants
      add constraint product_variants_stock_nonnegative_check
      check (stock >= 0);
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'product_variants_attributes_object_check'
      and conrelid = 'public.product_variants'::regclass
  ) then
    alter table public.product_variants
      add constraint product_variants_attributes_object_check
      check (jsonb_typeof(attributes) = 'object');
  end if;
end
$$;
