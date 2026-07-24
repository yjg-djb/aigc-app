-- Tighten the public API surface and add the indexes required by common joins.

drop policy if exists "public reads generated assets" on storage.objects;

revoke all privileges on table
  public.profiles,
  public.creation_projects,
  public.generation_jobs,
  public.creation_assets,
  public.display_scenes,
  public.favorites,
  public.cart_items,
  public.addresses,
  public.orders,
  public.order_items,
  public.payments,
  public.notifications
from anon;

revoke insert, update, delete, truncate, references, trigger on table
  public.stores,
  public.products,
  public.product_variants
from anon, authenticated;

create index if not exists stores_owner_idx
  on public.stores(owner_id);
create index if not exists product_variants_product_idx
  on public.product_variants(product_id);
create index if not exists projects_product_idx
  on public.creation_projects(product_id);
create index if not exists generation_jobs_user_idx
  on public.generation_jobs(user_id);
create index if not exists creation_assets_project_idx
  on public.creation_assets(project_id);
create index if not exists display_scenes_user_idx
  on public.display_scenes(user_id);
create index if not exists favorites_product_idx
  on public.favorites(product_id);
create index if not exists cart_items_product_idx
  on public.cart_items(product_id);
create index if not exists cart_items_variant_idx
  on public.cart_items(variant_id);
create index if not exists orders_address_idx
  on public.orders(address_id);
create index if not exists order_items_product_idx
  on public.order_items(product_id);
create index if not exists order_items_variant_idx
  on public.order_items(variant_id);
create index if not exists payments_user_idx
  on public.payments(user_id);
