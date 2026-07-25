-- Align the Data API grant layer with the existing RLS policy surface.
-- Remote migration version: 20260725101053.
-- Business traffic currently goes through the trusted API server, but these
-- grants remain useful as a constrained browser-facing contract.

-- Stop future public-schema objects from inheriting the legacy "grant all"
-- defaults. New migrations must opt Data API roles in explicitly.
alter default privileges for role postgres in schema public
  revoke all privileges on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all privileges on sequences from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke execute on functions from anon, authenticated;

-- Remove table-level privileges inherited from the old project defaults.
-- Column-level public store reads are reasserted below.
revoke all privileges on all tables in schema public from anon, authenticated;
revoke all privileges on all sequences in schema public from anon, authenticated;

-- Public catalog surface.
grant select on table
  public.products,
  public.product_variants,
  public.product_templates
to anon, authenticated;

grant select (
  id,
  name,
  slug,
  store_type,
  logo_url,
  description,
  status,
  created_at,
  updated_at
) on table public.stores to anon, authenticated;

-- User-owned editable resources.
grant select, insert, update, delete on table
  public.profiles,
  public.creation_projects,
  public.display_scenes,
  public.favorites,
  public.cart_items,
  public.addresses
to authenticated;

-- User-owned or role-relevant read models.
grant select on table
  public.generation_jobs,
  public.creation_assets,
  public.orders,
  public.order_items,
  public.order_fulfillments,
  public.payments,
  public.design_sessions
to authenticated;

grant select, update on table public.notifications to authenticated;

-- Store-owned design configuration.
grant select, insert, update on table
  public.product_templates,
  public.manufacturing_profiles
to authenticated;

-- Guard against accidentally retaining schema-changing table privileges.
do $$
declare
  protected_table text;
  forbidden_privilege text;
begin
  foreach protected_table in array array[
    'profiles',
    'creation_projects',
    'generation_jobs',
    'creation_assets',
    'display_scenes',
    'favorites',
    'cart_items',
    'addresses',
    'orders',
    'order_items',
    'order_fulfillments',
    'payments',
    'notifications',
    'products',
    'product_variants',
    'product_templates',
    'manufacturing_profiles',
    'design_sessions'
  ]
  loop
    foreach forbidden_privilege in array array['TRUNCATE', 'REFERENCES', 'TRIGGER']
    loop
      if has_table_privilege(
        'authenticated',
        format('public.%I', protected_table),
        forbidden_privilege
      ) then
        raise exception
          'authenticated still has % on public.% after privilege hardening',
          forbidden_privilege,
          protected_table;
      end if;
    end loop;
  end loop;
end;
$$;
