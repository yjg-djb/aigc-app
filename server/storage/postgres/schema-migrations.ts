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

const merchantCatalogSql = `
alter table stores
  add column if not exists application jsonb not null default '{}'::jsonb,
  add column if not exists rejection_reason text,
  add column if not exists suspension_reason text,
  add column if not exists suspended_at timestamptz,
  add column if not exists restored_at timestamptz,
  add column if not exists submitted_at timestamptz,
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid references profiles(id) on delete set null,
  add column if not exists qualification_type text,
  add column if not exists qualification_number text,
  add column if not exists qualification_verified_at timestamptz,
  add column if not exists qualification_updated_by uuid references profiles(id) on delete set null,
  add column if not exists profile_version bigint not null default 1;

do $$ begin
  if not exists (select 1 from pg_constraint where conname='stores_status_check') then
    alter table stores add constraint stores_status_check
      check (status in ('draft','pending','active','rejected','disabled'));
  end if;
end $$;

create unique index if not exists stores_owner_unique_idx on stores(owner_id) where owner_id is not null;
create index if not exists stores_governance_queue_idx on stores(status,updated_at desc,id desc);
create index if not exists stores_qualification_expiry_idx on stores(qualification_expires_at,id);

create table if not exists store_governance_events (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references stores(id) on delete restrict,
  actor_id uuid not null references profiles(id) on delete restrict,
  action text not null check (action in ('approve','reject','disable','restore','qualification_update')),
  from_status text not null,
  to_status text not null,
  reason text not null default '',
  source_event_key text not null unique,
  request_fingerprint text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists store_governance_events_store_created_idx
  on store_governance_events(store_id,created_at desc,id desc);

create table if not exists manufacturing_profiles (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null unique references stores(id) on delete cascade,
  equipment jsonb not null default '[]'::jsonb check (jsonb_typeof(equipment)='array'),
  materials jsonb not null default '[]'::jsonb check (jsonb_typeof(materials)='array'),
  process jsonb not null default '[]'::jsonb check (jsonb_typeof(process)='array'),
  limitations jsonb not null default '[]'::jsonb check (jsonb_typeof(limitations)='array'),
  quality_checks jsonb not null default '[]'::jsonb check (jsonb_typeof(quality_checks)='array'),
  status text not null default 'draft' check (status in ('draft','active')),
  version bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists product_templates (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references stores(id) on delete cascade,
  product_id uuid not null references products(id) on delete cascade,
  template_key text not null,
  title text not null,
  category text not null,
  base_model text not null,
  fixed_attributes jsonb not null default '[]'::jsonb check (jsonb_typeof(fixed_attributes)='array'),
  editable_attributes jsonb not null default '[]'::jsonb check (jsonb_typeof(editable_attributes)='array'),
  manufacturing_rules jsonb not null default '{}'::jsonb check (jsonb_typeof(manufacturing_rules)='object'),
  status text not null default 'draft' check (status in ('draft','active','archived')),
  version bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id,product_id),
  unique (template_key)
);
create index if not exists product_templates_product_status_idx on product_templates(product_id,status);

create table if not exists merchant_catalog_tasks (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references stores(id) on delete cascade,
  created_by uuid not null references profiles(id) on delete restrict,
  deployment_scope text not null default 'preview' check (deployment_scope in ('preview','production')),
  task_type text not null check (task_type in ('price_adjust','stock_adjust','status_change','product_import')),
  status text not null default 'queued' check (status in ('queued','running','retry_wait','completed','partial','failed','rolled_back')),
  idempotency_key uuid not null,
  request_fingerprint text not null check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  item_count integer not null default 0 check (item_count between 1 and 500),
  success_count integer not null default 0 check (success_count >= 0),
  failure_count integer not null default 0 check (failure_count >= 0),
  result jsonb not null default '{}'::jsonb,
  lease_owner text,
  lease_expires_at timestamptz,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id,idempotency_key)
);
create index if not exists merchant_catalog_tasks_store_created_idx
  on merchant_catalog_tasks(store_id,created_at desc,id desc);
create index if not exists merchant_catalog_tasks_worker_queue_idx
  on merchant_catalog_tasks(status,lease_expires_at,created_at,id)
  where status in ('queued','retry_wait');

create table if not exists merchant_catalog_task_items (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references merchant_catalog_tasks(id) on delete cascade,
  source_row integer check (source_row is null or source_row > 0),
  target_type text not null check (target_type in ('product','variant')),
  target_id uuid,
  payload jsonb not null default '{}'::jsonb,
  before_state jsonb,
  after_state jsonb,
  status text not null default 'pending' check (status in ('pending','processing','succeeded','failed','rolled_back','rollback_failed')),
  error_code text,
  error_message text,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (task_id,source_row)
);
create index if not exists merchant_catalog_task_items_task_status_idx
  on merchant_catalog_task_items(task_id,status,source_row,id);

alter table manufacturing_profiles enable row level security;
alter table product_templates enable row level security;
alter table merchant_catalog_tasks enable row level security;
alter table merchant_catalog_task_items enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname=current_schema() and tablename='manufacturing_profiles' and policyname='manufacturing_profiles_owner') then
    create policy manufacturing_profiles_owner on manufacturing_profiles using (
      exists (select 1 from stores where stores.id=manufacturing_profiles.store_id and stores.owner_id=nullif(current_setting('app.account_id',true),'')::uuid)
    ) with check (
      exists (select 1 from stores where stores.id=manufacturing_profiles.store_id and stores.owner_id=nullif(current_setting('app.account_id',true),'')::uuid)
    );
  end if;
  if not exists (select 1 from pg_policies where schemaname=current_schema() and tablename='product_templates' and policyname='product_templates_owner') then
    create policy product_templates_owner on product_templates using (
      exists (select 1 from stores where stores.id=product_templates.store_id and stores.owner_id=nullif(current_setting('app.account_id',true),'')::uuid)
    ) with check (
      exists (select 1 from stores where stores.id=product_templates.store_id and stores.owner_id=nullif(current_setting('app.account_id',true),'')::uuid)
    );
  end if;
end $$;
`;

const merchantCatalogMigration: PostgresMigration = {
  id:"0003_merchant_catalog_manufacturing",
  checksum:createHash("sha256").update(merchantCatalogSql).digest("hex"),
  async up(transaction) {
    await transaction.query(merchantCatalogSql);
  },
};

const productGovernanceSql = `
alter table products
  add column if not exists submitted_at timestamptz,
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid references profiles(id) on delete set null,
  add column if not exists review_reason text,
  add column if not exists current_review_version_id uuid,
  add column if not exists approved_review_version_id uuid,
  add column if not exists governance_reason text,
  add column if not exists governed_at timestamptz,
  add column if not exists governed_by uuid references profiles(id) on delete set null;

create unique index if not exists products_store_sku_unique_idx on products(store_id,lower(sku)) where sku is not null and sku<>'';
create index if not exists products_review_queue_idx on products(status,updated_at desc,id desc);

alter table product_variants add column if not exists attributes_hash text generated always as (md5(attributes::text)) stored;
create unique index if not exists product_variants_product_sku_unique_idx on product_variants(product_id,lower(sku)) where sku is not null and sku<>'';
create unique index if not exists product_variants_product_barcode_unique_idx on product_variants(product_id,lower(barcode)) where barcode is not null and barcode<>'';
create unique index if not exists product_variants_product_attributes_unique_idx on product_variants(product_id,attributes_hash) where attributes<>'{}'::jsonb;

create table if not exists product_review_versions (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products(id) on delete cascade,
  store_id uuid not null references stores(id) on delete cascade,
  version integer not null check (version>0),
  base_version_id uuid references product_review_versions(id) on delete set null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','withdrawn')),
  snapshot jsonb not null check (jsonb_typeof(snapshot)='object'),
  submitted_by uuid references profiles(id) on delete set null,
  submitted_at timestamptz not null default now(),
  reviewed_by uuid references profiles(id) on delete set null,
  reviewed_at timestamptz,
  review_reason text,
  unique(product_id,version)
);
create unique index if not exists product_review_versions_one_pending_idx on product_review_versions(product_id) where status='pending';
create index if not exists product_review_versions_store_status_idx on product_review_versions(store_id,status,submitted_at desc,id desc);

do $$ begin
  if not exists (select 1 from pg_constraint where conname='products_current_review_version_fkey') then
    alter table products add constraint products_current_review_version_fkey foreign key(current_review_version_id) references product_review_versions(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname='products_approved_review_version_fkey') then
    alter table products add constraint products_approved_review_version_fkey foreign key(approved_review_version_id) references product_review_versions(id) on delete set null;
  end if;
end $$;

create table if not exists product_mutation_idempotency (
  actor_id uuid not null references profiles(id) on delete cascade,
  store_id uuid not null references stores(id) on delete cascade,
  action text not null,
  idempotency_key uuid not null,
  request_fingerprint text not null check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  product_id uuid references products(id) on delete set null,
  response_payload jsonb not null,
  created_at timestamptz not null default now(),
  primary key(actor_id,action,idempotency_key)
);
create index if not exists product_mutation_store_created_idx on product_mutation_idempotency(store_id,created_at desc);

create table if not exists inventory_movements (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references stores(id) on delete restrict,
  product_id uuid not null references products(id) on delete restrict,
  variant_id uuid references product_variants(id) on delete set null,
  event_type text not null check (event_type in ('initial','increase','decrease','deleted')),
  previous_stock integer,
  new_stock integer,
  delta integer not null,
  source text not null,
  reason text,
  reference_type text,
  reference_id text,
  created_by uuid references profiles(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (previous_stock is null or previous_stock>=0),
  check (new_stock is null or new_stock>=0)
);
create index if not exists inventory_movements_store_created_idx on inventory_movements(store_id,created_at desc,id desc);
create index if not exists inventory_movements_variant_created_idx on inventory_movements(variant_id,created_at desc,id desc);

create or replace function prevent_inventory_movement_mutation() returns trigger language plpgsql as $$
begin raise exception 'INVENTORY_MOVEMENT_IMMUTABLE'; end $$;
drop trigger if exists inventory_movements_immutable on inventory_movements;
create trigger inventory_movements_immutable before update or delete on inventory_movements for each row execute function prevent_inventory_movement_mutation();

create table if not exists platform_product_review_batches (
  id uuid primary key default gen_random_uuid(),actor_id uuid not null references profiles(id) on delete restrict,
  decision text not null check (decision in ('approve','reject')),reason text not null default '',idempotency_key uuid not null,
  request_fingerprint text not null,total_count integer not null,succeeded_count integer not null default 0,failed_count integer not null default 0,
  status text not null default 'running' check (status in ('running','completed','partial','failed')),created_at timestamptz not null default now(),completed_at timestamptz,
  unique(actor_id,idempotency_key)
);
create table if not exists platform_product_review_batch_items (
  id uuid primary key default gen_random_uuid(),batch_id uuid not null references platform_product_review_batches(id) on delete cascade,
  product_id uuid not null references products(id) on delete restrict,review_version_id uuid not null references product_review_versions(id) on delete restrict,
  status text not null check (status in ('succeeded','failed')),error_message text,created_at timestamptz not null default now(),unique(batch_id,product_id)
);

alter table product_review_versions enable row level security;
alter table inventory_movements enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname=current_schema() and tablename='product_review_versions' and policyname='product_review_versions_owner') then
    create policy product_review_versions_owner on product_review_versions using (
      exists(select 1 from stores where stores.id=product_review_versions.store_id and stores.owner_id=nullif(current_setting('app.account_id',true),'')::uuid)
    );
  end if;
  if not exists (select 1 from pg_policies where schemaname=current_schema() and tablename='inventory_movements' and policyname='inventory_movements_owner') then
    create policy inventory_movements_owner on inventory_movements using (
      exists(select 1 from stores where stores.id=inventory_movements.store_id and stores.owner_id=nullif(current_setting('app.account_id',true),'')::uuid)
    );
  end if;
end $$;
`;

const productGovernanceMigration: PostgresMigration = {
  id:"0004_product_inventory_governance",
  checksum:createHash("sha256").update(productGovernanceSql).digest("hex"),
  async up(transaction) { await transaction.query(productGovernanceSql); },
};

export const postgresSchemaMigrations: readonly PostgresMigration[] = [
  publicReadModelsMigration,
  accountIdentityMigration,
  merchantCatalogMigration,
  productGovernanceMigration,
];
