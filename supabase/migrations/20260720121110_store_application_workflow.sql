alter table public.stores
  add column if not exists application jsonb not null default '{}'::jsonb,
  add column if not exists rejection_reason text,
  add column if not exists submitted_at timestamptz,
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid;

alter table public.stores
  alter column status set default 'draft';

alter table public.stores
  drop constraint if exists stores_status_check;

alter table public.stores
  add constraint stores_status_check
  check (status in ('draft', 'pending', 'active', 'rejected', 'disabled'));

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'stores_reviewed_by_fkey'
      and conrelid = 'public.stores'::regclass
  ) then
    alter table public.stores
      add constraint stores_reviewed_by_fkey
      foreign key (reviewed_by) references public.profiles(id) on delete set null;
  end if;
end $$;

create unique index if not exists stores_owner_unique_idx
  on public.stores(owner_id)
  where owner_id is not null;

create index if not exists stores_review_queue_idx
  on public.stores(status, submitted_at desc)
  where status in ('pending', 'rejected');

revoke select on table public.stores from anon, authenticated;
grant select (
  id, name, slug, store_type, logo_url, description, status, created_at, updated_at
) on table public.stores to anon, authenticated;
