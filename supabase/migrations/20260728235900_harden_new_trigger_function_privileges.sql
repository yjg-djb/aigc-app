-- Trigger functions run only through their owning database triggers. PostgreSQL
-- grants EXECUTE to PUBLIC for new functions by default, so revoke that implicit
-- RPC surface explicitly after the inventory, review and manufacturing migrations.
revoke all on function public.capture_inventory_movement()
  from public, anon, authenticated;
revoke all on function public.prevent_inventory_movement_mutation()
  from public, anon, authenticated;
revoke all on function public.capture_product_review_version()
  from public, anon, authenticated;
revoke all on function public.prevent_review_asset_mutation()
  from public, anon, authenticated;
revoke all on function public.prevent_reviewed_product_mutation()
  from public, anon, authenticated;
revoke all on function public.protect_product_review_evidence()
  from public, anon, authenticated;
revoke all on function public.deactivate_templates_for_manufacturing_change()
  from public, anon, authenticated;
revoke all on function public.enforce_product_template_manufacturing_binding()
  from public, anon, authenticated;
