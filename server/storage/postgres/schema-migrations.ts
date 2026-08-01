import { createHash } from "node:crypto";

import type { PostgresMigration } from "./migrations.ts";

const publicReadModelsSql = `
create extension if not exists pg_trgm;

create table if not exists profiles (
  id uuid primary key,
  display_name text not null default '',
  bio text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists stores (
  id uuid primary key,
  owner_id uuid references profiles(id) on delete set null,
  name text not null,
  slug text not null unique,
  store_type text not null check (store_type in ('brand','creator','merchant')),
  description text,
  logo_url text,
  status text not null default 'draft',
  qualification_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists product_categories (
  id uuid primary key,
  parent_id uuid references product_categories(id) on delete restrict,
  name text not null,
  slug text not null unique,
  allows_products boolean not null default true,
  status text not null default 'active' check (status in ('active','disabled')),
  sort_order integer not null default 0,
  manufacturing_requirements jsonb not null default '{"allowed_materials":[],"allowed_processes":[],"required_limitations":[],"required_quality_checks":[]}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists category_attributes (
  id uuid primary key,
  category_id uuid not null references product_categories(id) on delete cascade,
  key text not null,
  label text not null,
  layer text not null check (layer in ('sales','display','manufacturing','ai_editable')),
  value_type text not null default 'text' check (value_type in ('text','select','number','boolean')),
  required boolean not null default false,
  unit text,
  options jsonb not null default '[]'::jsonb,
  applies_to_descendants boolean not null default true,
  status text not null default 'active' check (status in ('active','disabled')),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (category_id,key)
);

create table if not exists products (
  id uuid primary key,
  store_id uuid references stores(id) on delete restrict,
  category_id uuid references product_categories(id) on delete set null,
  sku text,
  name text not null,
  category text not null default '',
  brand_id uuid,
  ip_license_id uuid,
  brand_rights_current boolean not null default true,
  ip_rights_current boolean not null default true,
  catalog_attributes jsonb not null default '{}'::jsonb,
  resource_type text not null default 'product' check (resource_type in ('product','template','element')),
  description text,
  cover_url text,
  gallery jsonb not null default '[]'::jsonb,
  base_price numeric(12,2) not null check (base_price >= 0),
  currency text not null default 'CNY',
  delivery_min_days integer not null default 7 check (delivery_min_days >= 0),
  delivery_max_days integer not null default 14 check (delivery_max_days >= delivery_min_days),
  after_sales_summary text not null default '质量问题可申请售后复核',
  shipping_method text not null default '标准可追踪配送',
  shipping_fee numeric(12,2) not null default 0 check (shipping_fee >= 0),
  price_version uuid not null default gen_random_uuid(),
  price_updated_at timestamptz not null default now(),
  customizable boolean not null default true,
  customization_schema jsonb not null default '{}'::jsonb,
  status text not null default 'draft',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists product_variants (
  id uuid primary key,
  product_id uuid not null references products(id) on delete cascade,
  name text not null,
  sku text,
  barcode text,
  image_url text,
  attributes jsonb not null default '{}'::jsonb,
  price numeric(12,2) not null check (price >= 0),
  price_version uuid not null default gen_random_uuid(),
  price_updated_at timestamptz not null default now(),
  stock integer not null default 0 check (stock >= 0),
  low_stock_threshold integer not null default 0 check (low_stock_threshold >= 0),
  weight_grams integer,
  manufacturing_spec jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists product_reviews (
  id uuid primary key,
  product_id uuid not null references products(id) on delete cascade,
  reviewer_name text not null,
  rating smallint not null check (rating between 1 and 5),
  body text not null default '',
  status text not null default 'active' check (status in ('active','hidden')),
  published_at timestamptz not null default now()
);

create table if not exists creation_projects (
  id uuid primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  public_title text not null default '',
  public_body text not null default '',
  cover_asset_ref text,
  content_kind text not null default 'design',
  publication_status text not null default 'draft',
  moderation_status text not null default 'active',
  visibility text not null default 'private',
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists market_experience_versions (
  id uuid primary key,
  version_no bigint generated by default as identity unique,
  label text not null,
  status text not null default 'draft' check (status in ('draft','published','withdrawn','archived')),
  cache_version uuid not null default gen_random_uuid(),
  layout jsonb not null default '{}'::jsonb,
  effective_from timestamptz not null default now(),
  effective_until timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (effective_until is null or effective_until > effective_from)
);

create table if not exists market_experience_items (
  id uuid primary key,
  version_id uuid not null references market_experience_versions(id) on delete cascade,
  item_key text not null,
  item_type text not null check (item_type in ('brand_intro','store','topic','section')),
  sort_order integer not null default 0,
  store_id uuid references stores(id) on delete restrict,
  title text not null,
  subtitle text not null default '',
  asset_url text,
  payload jsonb not null default '{}'::jsonb,
  is_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (version_id,item_key)
);

create index if not exists product_categories_public_idx on product_categories(status,allows_products,sort_order,name);
create index if not exists category_attributes_public_idx on category_attributes(category_id,status,sort_order,label);
create index if not exists products_public_idx on products(status,created_at desc,id desc);
create index if not exists products_category_status_idx on products(category_id,status);
create index if not exists product_variants_product_idx on product_variants(product_id,created_at,id);
create index if not exists product_reviews_public_idx on product_reviews(product_id,status,published_at desc,id desc);
create index if not exists market_experience_current_idx on market_experience_versions(status,version_no desc);
create index if not exists market_experience_items_page_idx on market_experience_items(version_id,is_enabled,sort_order,id);
create index if not exists products_search_name_trgm_idx on products using gin (lower(name) gin_trgm_ops) where status='active';
create index if not exists stores_search_name_trgm_idx on stores using gin (lower(name) gin_trgm_ops) where status='active';
create index if not exists profiles_search_name_trgm_idx on profiles using gin (lower(display_name) gin_trgm_ops);
create index if not exists creation_projects_search_title_trgm_idx on creation_projects using gin (lower(public_title) gin_trgm_ops)
  where publication_status='published' and moderation_status='active' and visibility='public';
`;

const publicReadModelsMigration: PostgresMigration = {
  id:"0001_public_read_models",
  checksum:createHash("sha256").update(publicReadModelsSql).digest("hex"),
  async up(transaction) {
    await transaction.query(publicReadModelsSql);
  },
};

const accountIdentitySql = `
alter table profiles
  add column if not exists identity_issuer text,
  add column if not exists identity_subject text,
  add column if not exists email text,
  add column if not exists profile_version bigint not null default 1,
  add column if not exists account_status text not null default 'active';

create unique index if not exists profiles_identity_subject_idx
  on profiles(identity_issuer,identity_subject)
  where identity_issuer is not null and identity_subject is not null;

do $$ begin
  if not exists (select 1 from pg_constraint where conname='profiles_account_status_check') then
    alter table profiles add constraint profiles_account_status_check
      check (account_status in ('active','deletion_scheduled','deletion_executing','deleted'));
  end if;
end $$;

create table if not exists account_roles (
  user_id uuid not null references profiles(id) on delete cascade,
  role text not null check (role in ('consumer','merchant','admin')),
  active boolean not null default true,
  source text not null default 'identity_provider',
  assigned_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id,role)
);

create table if not exists account_preferences (
  user_id uuid primary key references profiles(id) on delete cascade,
  auto_save_creations boolean not null default true,
  publish_public_by_default boolean not null default false,
  personalized_recommendations boolean not null default true,
  analytics_consent boolean not null default false,
  discoverable_profile boolean not null default true,
  version bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists account_action_idempotency (
  user_id uuid not null references profiles(id) on delete cascade,
  action text not null,
  idempotency_key uuid not null,
  request_fingerprint text not null,
  response_payload jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id,action,idempotency_key)
);

create table if not exists account_data_export_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','processing','ready','failed','cancelled','expired')),
  format text not null default 'json' check (format='json'),
  export_payload jsonb,
  requested_at timestamptz not null default now(),
  completed_at timestamptz,
  expires_at timestamptz,
  size_bytes bigint,
  error_code text
);

create table if not exists account_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references profiles(id) on delete set null,
  subject_hash text not null,
  status text not null default 'scheduled' check (status in ('scheduled','executing','cancelled','completed','failed')),
  version bigint not null default 1,
  requested_at timestamptz not null default now(),
  scheduled_for timestamptz not null,
  cancelled_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists account_security_events (
  id bigint generated always as identity primary key,
  user_id uuid references profiles(id) on delete set null,
  subject_hash text not null,
  event_type text not null,
  summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists account_export_jobs_user_requested_idx
  on account_data_export_jobs(user_id,requested_at desc,id desc);
create index if not exists account_deletion_requests_user_requested_idx
  on account_deletion_requests(user_id,requested_at desc,id desc);
create unique index if not exists account_deletion_requests_one_active_idx
  on account_deletion_requests(user_id)
  where user_id is not null and status in ('scheduled','executing');
create index if not exists account_security_events_user_created_idx
  on account_security_events(user_id,created_at desc,id desc);

alter table account_preferences enable row level security;
alter table account_data_export_jobs enable row level security;
alter table account_deletion_requests enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname=current_schema() and tablename='account_preferences' and policyname='account_preferences_owner') then
    create policy account_preferences_owner on account_preferences
      using (user_id=nullif(current_setting('app.account_id',true),'')::uuid)
      with check (user_id=nullif(current_setting('app.account_id',true),'')::uuid);
  end if;
  if not exists (select 1 from pg_policies where schemaname=current_schema() and tablename='account_data_export_jobs' and policyname='account_export_owner') then
    create policy account_export_owner on account_data_export_jobs
      using (user_id=nullif(current_setting('app.account_id',true),'')::uuid)
      with check (user_id=nullif(current_setting('app.account_id',true),'')::uuid);
  end if;
  if not exists (select 1 from pg_policies where schemaname=current_schema() and tablename='account_deletion_requests' and policyname='account_deletion_owner') then
    create policy account_deletion_owner on account_deletion_requests
      using (user_id=nullif(current_setting('app.account_id',true),'')::uuid)
      with check (user_id=nullif(current_setting('app.account_id',true),'')::uuid);
  end if;
end $$;
`;

const accountIdentityMigration: PostgresMigration = {
  id:"0002_account_identity_privacy",
  checksum:createHash("sha256").update(accountIdentitySql).digest("hex"),
  async up(transaction) {
    await transaction.query(accountIdentitySql);
  },
};

export const postgresSchemaMigrations: readonly PostgresMigration[] = [
  publicReadModelsMigration,
  accountIdentityMigration,
];
