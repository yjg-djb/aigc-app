-- Version aligned with the migration recorded by the remote Supabase project.
drop policy if exists "public reads active product templates"
  on public.product_templates;
drop policy if exists "store owners read own product templates"
  on public.product_templates;

create policy "read active or owned product templates"
  on public.product_templates for select
  to anon, authenticated
  using (
    status = 'active'
    or exists (
      select 1
      from public.stores as managed_store
      where managed_store.id = product_templates.store_id
        and managed_store.owner_id = (select auth.uid())
        and managed_store.status = 'active'
    )
  );
