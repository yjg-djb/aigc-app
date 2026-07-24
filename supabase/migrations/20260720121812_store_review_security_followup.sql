create index if not exists stores_reviewed_by_idx
  on public.stores(reviewed_by)
  where reviewed_by is not null;

revoke execute on function public.create_order(jsonb, uuid, text, uuid)
  from public, anon, authenticated;

grant execute on function public.create_order(jsonb, uuid, text, uuid)
  to service_role;
