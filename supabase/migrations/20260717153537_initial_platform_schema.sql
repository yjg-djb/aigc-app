create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  avatar_url text,
  bio text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name, avatar_url)
  values (
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'display_name', ''),
      nullif(new.raw_user_meta_data ->> 'full_name', ''),
      split_part(coalesce(new.email, ''), '@', 1),
      ''
    ),
    nullif(new.raw_user_meta_data ->> 'avatar_url', '')
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

create table if not exists public.stores (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references public.profiles(id) on delete set null,
  name text not null,
  slug text unique not null,
  store_type text not null check (store_type in ('brand','creator','merchant')),
  logo_url text,
  description text,
  status text not null default 'active' check (status in ('draft','active','disabled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  store_id uuid references public.stores(id) on delete set null,
  sku text unique,
  name text not null,
  category text not null,
  resource_type text not null default 'product' check (resource_type in ('product','template','element')),
  description text,
  cover_url text,
  gallery jsonb not null default '[]'::jsonb,
  base_price numeric(12,2) not null default 0,
  currency text not null default 'CNY',
  customizable boolean not null default true,
  customization_schema jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft','active','archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.product_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  name text not null,
  sku text unique,
  attributes jsonb not null default '{}'::jsonb,
  price numeric(12,2) not null default 0,
  stock integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.creation_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  product_id uuid references public.products(id) on delete set null,
  title text,
  status text not null default 'draft' check (status in ('draft','generating','completed','published')),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.generation_jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.creation_projects(id) on delete set null,
  user_id uuid references public.profiles(id) on delete set null,
  status text not null default 'queued',
  mode text not null default 'live',
  model text not null,
  prompt text not null,
  input jsonb not null default '{}'::jsonb,
  image_url text,
  error_message text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table if not exists public.creation_assets (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.creation_projects(id) on delete cascade,
  asset_type text not null check (asset_type in ('reference','product','scene','video')),
  url text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.display_scenes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.creation_projects(id) on delete set null,
  user_id uuid references public.profiles(id) on delete set null,
  title text,
  status text not null default 'completed',
  mode text not null default 'live',
  model text not null,
  prompt text not null,
  input jsonb not null default '{}'::jsonb,
  image_url text not null,
  created_at timestamptz not null default now()
);

create index if not exists products_category_status_idx on public.products(category, status);
create index if not exists products_store_idx on public.products(store_id);
create index if not exists projects_user_created_idx on public.creation_projects(user_id, created_at desc);
create index if not exists generation_jobs_project_idx on public.generation_jobs(project_id, created_at desc);
create index if not exists display_scenes_project_idx on public.display_scenes(project_id, created_at desc);

alter table public.profiles enable row level security;
alter table public.stores enable row level security;
alter table public.products enable row level security;
alter table public.product_variants enable row level security;
alter table public.creation_projects enable row level security;
alter table public.generation_jobs enable row level security;
alter table public.creation_assets enable row level security;
alter table public.display_scenes enable row level security;

create policy "public can read active stores" on public.stores for select
  to anon, authenticated using (status = 'active');
create policy "public can read active products" on public.products for select
  to anon, authenticated using (status = 'active');
create policy "public can read active variants" on public.product_variants for select
  to anon, authenticated using (
  exists (select 1 from public.products p where p.id = product_id and p.status = 'active')
);
create policy "users manage own profiles" on public.profiles for all
  to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
create policy "users manage own projects" on public.creation_projects for all
  to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "users read own jobs" on public.generation_jobs for select
  to authenticated using ((select auth.uid()) = user_id);
create policy "users read own creation assets" on public.creation_assets for select
  to authenticated using (
    exists (
      select 1 from public.creation_projects p
      where p.id = project_id and p.user_id = (select auth.uid())
    )
  );
create policy "users manage own scenes" on public.display_scenes for all
  to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

grant usage on schema public to anon, authenticated, service_role;
grant select on public.stores, public.products, public.product_variants to anon, authenticated;
grant select, insert, update, delete on public.profiles, public.creation_projects, public.display_scenes to authenticated;
grant select on public.generation_jobs, public.creation_assets to authenticated;
grant all privileges on public.profiles, public.stores, public.products, public.product_variants,
  public.creation_projects, public.generation_jobs, public.creation_assets, public.display_scenes to service_role;

insert into storage.buckets (id, name, public)
values ('ai-assets', 'ai-assets', true)
on conflict (id) do update set public = excluded.public;

create policy "public reads generated assets" on storage.objects for select
  to anon, authenticated using (bucket_id = 'ai-assets');
create policy "users upload generated assets" on storage.objects for insert
  to authenticated with check (
    bucket_id = 'ai-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "users update own generated assets" on storage.objects for update
  to authenticated using (
    bucket_id = 'ai-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  ) with check (
    bucket_id = 'ai-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "users delete own generated assets" on storage.objects for delete
  to authenticated using (
    bucket_id = 'ai-assets'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
