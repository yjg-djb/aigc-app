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

const aiGenerationSql=`
create table if not exists ai_credit_accounts (
  user_id uuid primary key references profiles(id) on delete cascade,
  available_credits integer not null default 100 check(available_credits>=0),reserved_credits integer not null default 0 check(reserved_credits>=0),
  lifetime_charged_credits integer not null default 0 check(lifetime_charged_credits>=0),plan_key text not null default 'starter',
  cycle_ends_at timestamptz not null default (now()+interval '30 days'),updated_at timestamptz not null default now()
);
create table if not exists ai_generation_jobs (
  id uuid primary key,user_id uuid not null references profiles(id) on delete cascade,project_id uuid,
  kind text not null check(kind in ('product','scene')),status text not null default 'queued' check(status in ('queued','processing','completed','failed','cancel_requested','cancelled')),
  provider text not null,model text not null,mode text not null check(mode in ('live','demo')),prompt text not null,
  input jsonb not null,input_fingerprint text not null check(input_fingerprint~'^[0-9a-f]{64}$'),billing_price_version text not null,
  estimated_credits integer not null check(estimated_credits>0),provider_invoked boolean not null default false,
  attempt_count integer not null default 0 check(attempt_count between 0 and 3),max_attempts integer not null default 3 check(max_attempts between 1 and 3),
  available_at timestamptz not null default now(),lease_owner text,lease_until timestamptz,
  image_url text,storage_path text,error_code text,error_message text,retryable boolean not null default true,
  cancel_requested_at timestamptz,started_at timestamptz,completed_at timestamptz,
  created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create index if not exists ai_generation_queue_idx on ai_generation_jobs(status,available_at,created_at) where status='queued';
create index if not exists ai_generation_user_created_idx on ai_generation_jobs(user_id,created_at desc);
create table if not exists ai_credit_reservations (
  id uuid primary key default gen_random_uuid(),generation_id uuid not null references ai_generation_jobs(id) on delete restrict,user_id uuid not null references profiles(id) on delete restrict,
  attempt_count integer not null,credits integer not null check(credits>0),price_version text not null,status text not null check(status in ('reserved','charged','released')),
  provider_invoked boolean not null default false,final_status text,created_at timestamptz not null default now(),settled_at timestamptz,unique(generation_id,attempt_count)
);
create table if not exists ai_generation_cost_events (
  id uuid primary key default gen_random_uuid(),generation_id uuid not null references ai_generation_jobs(id) on delete restrict,user_id uuid not null references profiles(id) on delete restrict,
  attempt_count integer not null,provider text not null,model text not null,status text not null check(status in ('started','completed','failed','timeout','cancelled')),
  estimated_cost_micros bigint not null default 0 check(estimated_cost_micros>=0),provider_invoked boolean not null default false,
  provider_request_id text,error_code text,started_at timestamptz not null default now(),finished_at timestamptz,unique(generation_id,attempt_count)
);
create table if not exists ai_generation_safety_events (
  id uuid primary key default gen_random_uuid(),generation_id uuid,user_id uuid not null references profiles(id) on delete restrict,
  request_type text not null,stage text not null,decision text not null check(decision in ('allow','review','block')),policy_version text not null,
  categories text[] not null default '{}',rule_ids text[] not null default '{}',input_fingerprint text not null,created_at timestamptz not null default now()
);
create index if not exists ai_safety_user_created_idx on ai_generation_safety_events(user_id,created_at desc);
create table if not exists ai_manual_tasks (
  id uuid primary key default gen_random_uuid(),generation_id uuid references ai_generation_jobs(id) on delete set null,user_id uuid not null references profiles(id) on delete restrict,
  task_type text not null check(task_type in ('generation_failure','safety_review','cost_anomaly','worker_incident','quota_review')),
  source_type text not null,source_id text not null,title text not null,priority text not null check(priority in ('low','medium','high','critical')),
  status text not null default 'open' check(status in ('open','in_progress','resolved','dismissed')),assigned_to uuid references profiles(id) on delete set null,
  reason text not null,resolution text,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),resolved_at timestamptz,
  unique(task_type,source_type,source_id)
);
create table if not exists ai_manual_task_events (
  id uuid primary key default gen_random_uuid(),task_id uuid not null references ai_manual_tasks(id) on delete cascade,actor_id uuid references profiles(id) on delete set null,
  action text not null,from_status text,to_status text not null,reason text not null,idempotency_key uuid,created_at timestamptz not null default now(),
  unique(task_id,idempotency_key)
);
create table if not exists ai_design_sessions (
  id uuid primary key default gen_random_uuid(),user_id uuid not null references profiles(id) on delete cascade,status text not null default 'active' check(status in ('active','completed','failed','abandoned')),
  current_stage text not null default 'intent',template jsonb not null default '{}'::jsonb,manufacturing_profile jsonb not null default '{}'::jsonb,
  intent jsonb not null default '{}'::jsonb,strategies jsonb not null default '[]'::jsonb,final_design jsonb not null default '{}'::jsonb,
  version integer not null default 1,created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create index if not exists ai_design_session_user_idx on ai_design_sessions(user_id,updated_at desc);
create table if not exists ai_display_sessions (
  id uuid primary key default gen_random_uuid(),user_id uuid not null references profiles(id) on delete cascade,work_key text not null,title text not null,product_type text not null,
  subject_kind text not null,scene_preset text not null,status text not null default 'active' check(status in ('active','completed','partial','failed','cancelled')),
  generation_ids jsonb not null default '{}'::jsonb,generation_input jsonb not null,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),completed_at timestamptz,expires_at timestamptz not null default(now()+interval '24 hours')
);
create index if not exists ai_display_user_work_idx on ai_display_sessions(user_id,work_key,updated_at desc);
create table if not exists ai_template_usage (
  user_id uuid not null references profiles(id) on delete cascade,template_key text not null,template_title text not null,product_type text not null,source_type text not null,
  preview_url text,use_count integer not null default 1,last_used_at timestamptz not null default now(),primary key(user_id,template_key)
);
create table if not exists ai_worker_heartbeats (
  worker_id text primary key,runtime_name text not null,deployment_scope text not null,release_sha text,status text not null default 'healthy',
  processed_count integer not null default 0,failed_count integer not null default 0,last_job_at timestamptz,last_error_at timestamptz,heartbeat_at timestamptz not null default now()
);
create or replace function prevent_ai_evidence_delete() returns trigger language plpgsql as $$ begin raise exception 'AI_EVIDENCE_IMMUTABLE'; end $$;
drop trigger if exists ai_safety_evidence_immutable on ai_generation_safety_events;
create trigger ai_safety_evidence_immutable before update or delete on ai_generation_safety_events for each row execute function prevent_ai_evidence_delete();
drop trigger if exists ai_manual_event_immutable on ai_manual_task_events;
create trigger ai_manual_event_immutable before update or delete on ai_manual_task_events for each row execute function prevent_ai_evidence_delete();
alter table ai_credit_accounts enable row level security;alter table ai_generation_jobs enable row level security;alter table ai_credit_reservations enable row level security;
alter table ai_generation_cost_events enable row level security;alter table ai_generation_safety_events enable row level security;alter table ai_design_sessions enable row level security;
alter table ai_display_sessions enable row level security;alter table ai_template_usage enable row level security;
do $$ declare table_name text;begin foreach table_name in array array['ai_credit_accounts','ai_generation_jobs','ai_credit_reservations','ai_generation_cost_events','ai_generation_safety_events','ai_design_sessions','ai_display_sessions','ai_template_usage'] loop
  if not exists(select 1 from pg_policies where schemaname=current_schema() and tablename=table_name and policyname=table_name||'_owner') then execute format('create policy %I on %I using(user_id=nullif(current_setting(''app.account_id'',true),'''')::uuid)',table_name||'_owner',table_name);end if;
end loop;end $$;
`;
const aiGenerationMigration:PostgresMigration={id:"0005_ai_generation_pipeline",checksum:createHash("sha256").update(aiGenerationSql).digest("hex"),async up(transaction){await transaction.query(aiGenerationSql);}};

const commerceOrdersSql=`
create sequence if not exists order_number_sequence;
create table if not exists addresses (
  id uuid primary key default gen_random_uuid(),user_id uuid not null references profiles(id) on delete cascade,
  recipient text not null,phone text not null,province text not null default '',city text not null default '',district text not null default '',detail text not null,
  is_default boolean not null default false,created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create index if not exists addresses_user_default_idx on addresses(user_id,is_default desc,updated_at desc);
create unique index if not exists addresses_one_default_idx on addresses(user_id) where is_default;
create table if not exists cart_items (
  id uuid primary key default gen_random_uuid(),user_id uuid not null references profiles(id) on delete cascade,
  product_id uuid not null references products(id) on delete cascade,variant_id uuid references product_variants(id) on delete cascade,
  quantity integer not null check(quantity between 1 and 99),customization jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create unique index if not exists cart_items_selection_idx on cart_items(user_id,product_id,coalesce(variant_id,'00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists cart_items_user_updated_idx on cart_items(user_id,updated_at desc);
create table if not exists orders (
  id uuid primary key default gen_random_uuid(),order_no text not null unique,user_id uuid not null references profiles(id) on delete restrict,
  address_id uuid references addresses(id) on delete set null,address_snapshot jsonb,
  status text not null default 'pending_payment' check(status in ('pending_payment','paid','processing','shipped','completed','cancelled','refunded')),
  payment_status text not null default 'unpaid' check(payment_status in ('unpaid','paid','refunding','refunded','failed')),
  subtotal numeric(12,2) not null check(subtotal>=0),shipping_fee numeric(12,2) not null default 0 check(shipping_fee>=0),discount numeric(12,2) not null default 0 check(discount>=0),total numeric(12,2) not null check(total>=0),currency text not null default 'CNY',
  note text not null default '',metadata jsonb not null default '{}'::jsonb,idempotency_key uuid not null,checkout_request_fingerprint text not null check(checkout_request_fingerprint~'^[0-9a-f]{64}$'),
  version bigint not null default 1,paid_at timestamptz,processing_at timestamptz,shipped_at timestamptz,completed_at timestamptz,cancelled_at timestamptz,refunded_at timestamptz,
  tracking_carrier text,tracking_no text,admin_note text,status_updated_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),updated_at timestamptz not null default now(),unique(user_id,idempotency_key)
);
create index if not exists orders_user_created_idx on orders(user_id,created_at desc,id desc);
create index if not exists orders_status_created_idx on orders(status,created_at desc,id desc);
create table if not exists order_fulfillments (
  id uuid primary key default gen_random_uuid(),order_id uuid not null references orders(id) on delete cascade,store_id uuid not null references stores(id) on delete restrict,store_name text not null,
  status text not null default 'pending_payment' check(status in ('pending_payment','paid','processing','shipped','completed','cancelled','refunded')),
  subtotal numeric(12,2) not null check(subtotal>=0),tracking_carrier text,tracking_no text,merchant_note text,
  processing_at timestamptz,shipped_at timestamptz,completed_at timestamptz,cancelled_at timestamptz,refunded_at timestamptz,status_updated_by uuid references profiles(id) on delete set null,
  version bigint not null default 1,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),unique(order_id,store_id)
);
create index if not exists order_fulfillments_store_status_idx on order_fulfillments(store_id,status,updated_at desc);
create table if not exists order_items (
  id uuid primary key default gen_random_uuid(),order_id uuid not null references orders(id) on delete cascade,fulfillment_id uuid not null references order_fulfillments(id) on delete cascade,
  product_id uuid references products(id) on delete set null,variant_id uuid references product_variants(id) on delete set null,store_id uuid not null references stores(id) on delete restrict,
  product_name text not null,product_image text,sku text,unit_price numeric(12,2) not null check(unit_price>=0),quantity integer not null check(quantity between 1 and 99),
  customization jsonb not null default '{}'::jsonb,line_total numeric(12,2) not null check(line_total>=0),price_version uuid not null,
  inventory_restored_at timestamptz,inventory_restore_reason text,created_at timestamptz not null default now()
);
create index if not exists order_items_order_idx on order_items(order_id,created_at,id);
create table if not exists commerce_action_idempotency (
  actor_id uuid not null references profiles(id) on delete restrict,scope text not null,target_id uuid not null,idempotency_key uuid not null,
  request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),response_payload jsonb not null,created_at timestamptz not null default now(),primary key(actor_id,scope,idempotency_key)
);
create table if not exists commerce_outbox (
  id uuid primary key default gen_random_uuid(),event_key text not null unique,event_type text not null,aggregate_type text not null,aggregate_id uuid not null,user_id uuid references profiles(id) on delete cascade,
  payload jsonb not null,status text not null default 'pending' check(status in ('pending','processing','sent','failed')),attempt_count integer not null default 0,
  available_at timestamptz not null default now(),lease_owner text,lease_until timestamptz,last_error text,created_at timestamptz not null default now(),sent_at timestamptz
);
create index if not exists commerce_outbox_pending_idx on commerce_outbox(status,available_at,created_at) where status in ('pending','failed');
create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),user_id uuid not null references profiles(id) on delete cascade,type text not null,title text not null,body text not null default '',data jsonb not null default '{}'::jsonb,
  is_read boolean not null default false,read_at timestamptz,source_event_key text unique,created_at timestamptz not null default now()
);
create index if not exists notifications_user_created_idx on notifications(user_id,created_at desc,id desc);
create table if not exists notification_preferences (
  user_id uuid primary key references profiles(id) on delete cascade,follow_enabled boolean not null default true,
  interaction_enabled boolean not null default true,include_message_preview boolean not null default true,
  created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
alter table addresses enable row level security;alter table cart_items enable row level security;alter table orders enable row level security;alter table notifications enable row level security;
do $$ declare table_name text;begin foreach table_name in array array['addresses','cart_items','orders','notifications'] loop
  if not exists(select 1 from pg_policies where schemaname=current_schema() and tablename=table_name and policyname=table_name||'_owner') then execute format('create policy %I on %I using(user_id=nullif(current_setting(''app.account_id'',true),'''')::uuid)',table_name||'_owner',table_name);end if;
end loop;end $$;
alter table notification_preferences enable row level security;
do $$ begin if not exists(select 1 from pg_policies where schemaname=current_schema() and tablename='notification_preferences' and policyname='notification_preferences_owner') then create policy notification_preferences_owner on notification_preferences using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);end if;end $$;
`;
const commerceOrdersMigration:PostgresMigration={id:"0006_commerce_orders_outbox",checksum:createHash("sha256").update(commerceOrdersSql).digest("hex"),async up(transaction){await transaction.query(commerceOrdersSql);}};

const contentCommunitySql=`
alter table creation_projects
  alter column id set default gen_random_uuid(),
  add column if not exists product_id uuid references products(id) on delete set null,
  add column if not exists title text,
  add column if not exists payload jsonb not null default '{}'::jsonb,
  add column if not exists status text not null default 'draft',
  add column if not exists publication_version integer not null default 0,
  add column if not exists video_asset_ref text,
  add column if not exists related_product_ids uuid[] not null default '{}',
  add column if not exists publication_policy_decision text not null default 'allow',
  add column if not exists publication_policy_rule_ids text[] not null default '{}',
  add column if not exists publication_review_note text,
  add column if not exists publication_reviewed_by uuid references profiles(id) on delete set null,
  add column if not exists publication_reviewed_at timestamptz,
  add column if not exists moderation_reason text,
  add column if not exists deleted_at timestamptz,
  add column if not exists like_count integer not null default 0,
  add column if not exists comment_count integer not null default 0,
  add column if not exists share_count integer not null default 0;
create index if not exists creation_projects_owner_updated_idx on creation_projects(user_id,updated_at desc,id desc);
create index if not exists creation_projects_feed_idx on creation_projects(published_at desc,id desc) where publication_status='published' and moderation_status='active' and visibility='public';
create table if not exists product_favorites (
  user_id uuid not null references profiles(id) on delete cascade,product_id uuid not null references products(id) on delete cascade,created_at timestamptz not null default now(),primary key(user_id,product_id)
);
create table if not exists content_publication_events (
  id uuid primary key default gen_random_uuid(),creation_id uuid not null references creation_projects(id) on delete cascade,actor_id uuid references profiles(id) on delete set null,
  actor_role text not null,action text not null,from_status text,to_status text,from_version integer,to_version integer,reason text,
  policy_decision text,policy_rule_ids text[] not null default '{}',source_event_key text not null unique,request_fingerprint text not null,metadata jsonb not null default '{}'::jsonb,created_at timestamptz not null default now()
);
create table if not exists content_publication_appeals (
  id uuid primary key default gen_random_uuid(),creation_id uuid not null references creation_projects(id) on delete cascade,publication_version integer not null,
  submitted_by uuid not null references profiles(id) on delete cascade,reason text not null,status text not null default 'pending' check(status in ('pending','approved','rejected','superseded')),
  reviewed_by uuid references profiles(id) on delete set null,reviewed_at timestamptz,resolution_note text,request_fingerprint text not null,source_event_key text not null unique,
  created_at timestamptz not null default now(),updated_at timestamptz not null default now(),unique(creation_id,publication_version)
);
create table if not exists content_follows (
  follower_id uuid not null references profiles(id) on delete cascade,creator_id uuid not null references profiles(id) on delete cascade,created_at timestamptz not null default now(),primary key(follower_id,creator_id),check(follower_id<>creator_id)
);
create table if not exists content_reactions (
  user_id uuid not null references profiles(id) on delete cascade,creation_id uuid not null references creation_projects(id) on delete cascade,reaction_kind text not null check(reaction_kind in ('like','save')),created_at timestamptz not null default now(),primary key(user_id,creation_id,reaction_kind)
);
create table if not exists content_comments (
  id uuid primary key default gen_random_uuid(),creation_id uuid not null references creation_projects(id) on delete cascade,user_id uuid not null references profiles(id) on delete cascade,
  parent_id uuid references content_comments(id) on delete set null,body text not null,status text not null default 'published' check(status in ('published','deleted')),
  moderation_status text not null default 'active' check(moderation_status in ('active','reviewing','hidden')),policy_decision text not null default 'allow',source_event_key text not null unique,
  created_at timestamptz not null default now(),updated_at timestamptz not null default now(),deleted_at timestamptz
);
create index if not exists content_comments_creation_idx on content_comments(creation_id,created_at desc,id desc);
create table if not exists content_share_events (
  id uuid primary key default gen_random_uuid(),creation_id uuid not null references creation_projects(id) on delete cascade,user_id uuid not null references profiles(id) on delete cascade,
  channel text not null,source_event_key text not null unique,created_at timestamptz not null default now()
);
create table if not exists content_interaction_events (
  id uuid primary key default gen_random_uuid(),user_id uuid not null references profiles(id) on delete cascade,creation_id uuid references creation_projects(id) on delete cascade,
  target_user_id uuid references profiles(id) on delete cascade,action text not null,request_fingerprint text not null,source_event_key text not null unique,response_payload jsonb not null,created_at timestamptz not null default now()
);
create index if not exists content_interaction_rate_idx on content_interaction_events(user_id,action,created_at desc);
create table if not exists content_reports (
  id uuid primary key default gen_random_uuid(),reporter_id uuid not null references profiles(id) on delete cascade,resource_type text not null check(resource_type in ('creation','comment')),resource_id uuid not null,
  category text not null,details text not null default '',status text not null default 'pending' check(status in ('pending','under_review','resolved','dismissed')),
  assigned_to uuid references profiles(id) on delete set null,resolution text,request_fingerprint text not null,source_event_key text not null unique,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),resolved_at timestamptz
);
create unique index if not exists content_reports_pending_idx on content_reports(reporter_id,resource_type,resource_id) where status in ('pending','under_review');
create table if not exists content_moderation_appeals (
  id uuid primary key default gen_random_uuid(),resource_type text not null check(resource_type in ('creation','comment')),resource_id uuid not null,submitted_by uuid not null references profiles(id) on delete cascade,
  reason text not null,status text not null default 'pending' check(status in ('pending','approved','rejected')),reviewed_by uuid references profiles(id) on delete set null,reviewed_at timestamptz,resolution_note text,
  source_event_key text not null unique,created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create unique index if not exists content_moderation_appeals_pending_idx on content_moderation_appeals(resource_type,resource_id) where status='pending';
create table if not exists content_moderation_events (
  id uuid primary key default gen_random_uuid(),resource_type text not null check(resource_type in ('creation','comment')),resource_id uuid not null,actor_id uuid references profiles(id) on delete set null,
  actor_role text not null,action text not null,from_status text,to_status text not null,reason text,report_id uuid references content_reports(id) on delete set null,appeal_id uuid references content_moderation_appeals(id) on delete set null,
  source_event_key text not null unique,metadata jsonb not null default '{}'::jsonb,created_at timestamptz not null default now()
);
create index if not exists content_moderation_resource_idx on content_moderation_events(resource_type,resource_id,created_at desc,id desc);
alter table creation_projects enable row level security;alter table product_favorites enable row level security;alter table content_publication_appeals enable row level security;
alter table content_follows enable row level security;alter table content_reactions enable row level security;alter table content_comments enable row level security;
do $$ begin
  if not exists(select 1 from pg_policies where schemaname=current_schema() and tablename='creation_projects' and policyname='creation_projects_owner') then create policy creation_projects_owner on creation_projects using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);end if;
  if not exists(select 1 from pg_policies where schemaname=current_schema() and tablename='product_favorites' and policyname='product_favorites_owner') then create policy product_favorites_owner on product_favorites using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);end if;
  if not exists(select 1 from pg_policies where schemaname=current_schema() and tablename='content_publication_appeals' and policyname='content_publication_appeals_owner') then create policy content_publication_appeals_owner on content_publication_appeals using(submitted_by=nullif(current_setting('app.account_id',true),'')::uuid);end if;
  if not exists(select 1 from pg_policies where schemaname=current_schema() and tablename='content_follows' and policyname='content_follows_owner') then create policy content_follows_owner on content_follows using(follower_id=nullif(current_setting('app.account_id',true),'')::uuid);end if;
  if not exists(select 1 from pg_policies where schemaname=current_schema() and tablename='content_reactions' and policyname='content_reactions_owner') then create policy content_reactions_owner on content_reactions using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);end if;
  if not exists(select 1 from pg_policies where schemaname=current_schema() and tablename='content_comments' and policyname='content_comments_owner') then create policy content_comments_owner on content_comments using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);end if;
end $$;
`;
const contentCommunityMigration:PostgresMigration={id:"0007_content_community",checksum:createHash("sha256").update(contentCommunitySql).digest("hex"),async up(transaction){await transaction.query(contentCommunitySql);}};

const afterSalesSettlementSql=`
alter table stores add column if not exists commission_rate numeric(7,6) not null default 0.10 check(commission_rate between 0 and 1);
alter table stores add column if not exists settlement_delay_days integer not null default 7 check(settlement_delay_days between 0 and 90);
create sequence if not exists after_sale_number_sequence;create sequence if not exists refund_number_sequence;create sequence if not exists settlement_batch_number_sequence;create sequence if not exists reconciliation_number_sequence;
create table if not exists payments(
  id uuid primary key default gen_random_uuid(),order_id uuid not null references orders(id) on delete restrict,provider text not null,provider_payment_id text,
  amount numeric(12,2) not null check(amount>=0),currency text not null default 'CNY',status text not null check(status in('pending','succeeded','failed','partially_refunded','refunded')),
  source_event_key text unique,metadata jsonb not null default '{}'::jsonb,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),unique(provider,provider_payment_id)
);
create index if not exists payments_order_idx on payments(order_id,created_at desc);
create table if not exists after_sale_requests(
  id uuid primary key default gen_random_uuid(),request_no text not null unique,order_id uuid not null references orders(id) on delete restrict,fulfillment_id uuid not null references order_fulfillments(id) on delete restrict,
  order_item_id uuid references order_items(id) on delete set null,user_id uuid not null references profiles(id) on delete restrict,store_id uuid not null references stores(id) on delete restrict,
  request_type text not null check(request_type in('cancel_refund','refund_only','return_refund','exchange','reship')),status text not null default 'pending_merchant',reason_code text not null,reason text not null,
  requested_amount numeric(12,2) not null check(requested_amount>=0),approved_amount numeric(12,2),consumer_evidence jsonb not null default '{}'::jsonb,merchant_response text not null default '',platform_decision text not null default '',
  return_address jsonb not null default '{}'::jsonb,return_tracking_carrier text,return_tracking_no text,return_shipped_at timestamptz,return_received_at timestamptz,inspection_note text,inspected_at timestamptz,
  replacement_tracking_carrier text,replacement_tracking_no text,replacement_shipped_at timestamptz,response_due_at timestamptz,return_due_at timestamptz,refund_due_at timestamptz,refund_requested_at timestamptz,refund_confirmed_at timestamptz,resolved_at timestamptz,
  version bigint not null default 1,created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create unique index if not exists after_sale_active_fulfillment_idx on after_sale_requests(fulfillment_id) where status not in('refund_confirmed','resolved','rejected','withdrawn');
create index if not exists after_sale_user_created_idx on after_sale_requests(user_id,created_at desc);create index if not exists after_sale_store_status_idx on after_sale_requests(store_id,status,updated_at desc);
create table if not exists after_sale_events(
  id uuid primary key default gen_random_uuid(),request_id uuid not null references after_sale_requests(id) on delete restrict,actor_id uuid references profiles(id) on delete set null,actor_role text not null,action text not null,
  from_status text,to_status text not null,note text not null default '',evidence jsonb not null default '{}'::jsonb,source_event_key text not null unique,created_at timestamptz not null default now()
);
create table if not exists after_sale_idempotency(
  actor_id uuid not null references profiles(id) on delete restrict,scope text not null,idempotency_key uuid not null,request_fingerprint text not null,response_id uuid not null,response_payload jsonb,created_at timestamptz not null default now(),primary key(actor_id,scope,idempotency_key)
);
create table if not exists after_sale_messages(
  id uuid primary key default gen_random_uuid(),request_id uuid not null references after_sale_requests(id) on delete restrict,sender_id uuid not null references profiles(id) on delete restrict,sender_role text not null,
  audience text not null check(audience in('participants','merchant_platform','platform_internal')),body text not null,attachments jsonb not null default '[]'::jsonb,source_event_key text not null unique,created_at timestamptz not null default now()
);
create index if not exists after_sale_messages_request_idx on after_sale_messages(request_id,created_at desc,id desc);
create table if not exists after_sale_message_reads(request_id uuid not null references after_sale_requests(id) on delete cascade,user_id uuid not null references profiles(id) on delete cascade,last_read_at timestamptz not null default now(),primary key(request_id,user_id));
create table if not exists payment_refunds(
  id uuid primary key default gen_random_uuid(),refund_no text not null unique,after_sale_id uuid not null unique references after_sale_requests(id) on delete restrict,order_id uuid not null references orders(id) on delete restrict,payment_id uuid not null references payments(id) on delete restrict,
  provider text not null,provider_refund_id text,amount numeric(12,2) not null check(amount>0),currency text not null,status text not null check(status in('pending','processing','succeeded','failed')),
  attempt_count integer not null default 1,failure_code text,failure_message text,requested_by uuid references profiles(id) on delete set null,requested_at timestamptz not null default now(),completed_at timestamptz,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),unique(provider,provider_refund_id)
);
create table if not exists payment_refund_events(
  id uuid primary key default gen_random_uuid(),refund_id uuid references payment_refunds(id) on delete restrict,after_sale_id uuid references after_sale_requests(id) on delete restrict,source_event_key text not null unique,event_type text not null,provider text not null,provider_event_id text,
  signature_verified boolean not null default false,payload_hash text not null,metadata jsonb not null default '{}'::jsonb,occurred_at timestamptz not null,received_at timestamptz not null default now()
);
create table if not exists store_settlement_entries(
  id uuid primary key default gen_random_uuid(),store_id uuid not null references stores(id) on delete restrict,order_id uuid references orders(id) on delete restrict,fulfillment_id uuid references order_fulfillments(id) on delete restrict,payment_refund_id uuid references payment_refunds(id) on delete restrict,
  entry_type text not null check(entry_type in('sale','commission','refund','commission_refund','adjustment')),amount numeric(12,2) not null,currency text not null,available_at timestamptz not null,source_event_key text not null unique,metadata jsonb not null default '{}'::jsonb,created_at timestamptz not null default now()
);
create index if not exists settlement_entries_store_idx on store_settlement_entries(store_id,available_at,created_at desc);
create table if not exists store_settlement_batches(
  id uuid primary key default gen_random_uuid(),batch_no text not null unique,store_id uuid not null references stores(id) on delete restrict,status text not null default 'draft' check(status in('draft','approved','paid','failed')),
  cutoff_at timestamptz not null,currency text not null,payable_amount numeric(12,2) not null,created_by uuid not null references profiles(id) on delete restrict,approved_by uuid references profiles(id),paid_by uuid references profiles(id),
  payout_provider text,payout_reference text,note text not null default '',idempotency_key uuid not null,request_fingerprint text not null,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),approved_at timestamptz,paid_at timestamptz,unique(created_by,idempotency_key)
);
create unique index if not exists settlement_batch_payout_ref_idx on store_settlement_batches(payout_provider,payout_reference) where payout_reference is not null;
create table if not exists store_settlement_batch_entries(batch_id uuid not null references store_settlement_batches(id) on delete restrict,settlement_entry_id uuid not null unique references store_settlement_entries(id) on delete restrict,amount numeric(12,2) not null,created_at timestamptz not null default now(),primary key(batch_id,settlement_entry_id));
create table if not exists store_settlement_batch_events(id uuid primary key default gen_random_uuid(),batch_id uuid not null references store_settlement_batches(id) on delete restrict,actor_id uuid references profiles(id),action text not null,from_status text,to_status text not null,note text not null default '',source_event_key text not null unique,created_at timestamptz not null default now());
create table if not exists settlement_reconciliation_imports(
  id uuid primary key default gen_random_uuid(),import_no text not null unique,provider text not null,filename text not null,file_sha256 text not null,row_count integer not null,matched_count integer not null default 0,difference_count integer not null default 0,
  imported_by uuid not null references profiles(id),idempotency_key uuid not null,request_fingerprint text not null,created_at timestamptz not null default now(),unique(imported_by,idempotency_key)
);
create table if not exists settlement_reconciliation_items(
  id uuid primary key default gen_random_uuid(),import_id uuid not null references settlement_reconciliation_imports(id) on delete restrict,settlement_batch_id uuid references store_settlement_batches(id) on delete restrict,source_row integer,
  provider_reference text,provider_amount numeric(12,2),internal_amount numeric(12,2),difference_amount numeric(12,2) not null default 0,provider_currency text,internal_currency text,provider_status text,internal_status text,
  difference_type text not null check(difference_type in('matched','missing_internal','missing_provider','amount_mismatch','currency_mismatch','status_mismatch')),created_at timestamptz not null default now()
);
create table if not exists settlement_adjustments(
  id uuid primary key default gen_random_uuid(),reconciliation_item_id uuid not null references settlement_reconciliation_items(id) on delete restrict,store_id uuid not null references stores(id),amount numeric(12,2) not null,reason text not null,status text not null default 'pending' check(status in('pending','approved','rejected')),
  requested_by uuid not null references profiles(id),reviewed_by uuid references profiles(id),review_note text,idempotency_key uuid not null,request_fingerprint text not null,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),reviewed_at timestamptz,unique(requested_by,idempotency_key)
);
create table if not exists settlement_adjustment_events(id uuid primary key default gen_random_uuid(),adjustment_id uuid not null references settlement_adjustments(id) on delete restrict,actor_id uuid not null references profiles(id),action text not null,from_status text,to_status text not null,note text not null,source_event_key text not null unique,created_at timestamptz not null default now());
create or replace function prevent_financial_evidence_mutation() returns trigger language plpgsql as $$ begin raise exception 'FINANCIAL_EVIDENCE_IMMUTABLE';end $$;
drop trigger if exists after_sale_events_immutable on after_sale_events;create trigger after_sale_events_immutable before update or delete on after_sale_events for each row execute function prevent_financial_evidence_mutation();
drop trigger if exists payment_refund_events_immutable on payment_refund_events;create trigger payment_refund_events_immutable before update or delete on payment_refund_events for each row execute function prevent_financial_evidence_mutation();
drop trigger if exists settlement_entries_immutable on store_settlement_entries;create trigger settlement_entries_immutable before update or delete on store_settlement_entries for each row execute function prevent_financial_evidence_mutation();
drop trigger if exists settlement_batch_entries_immutable on store_settlement_batch_entries;create trigger settlement_batch_entries_immutable before update or delete on store_settlement_batch_entries for each row execute function prevent_financial_evidence_mutation();
drop trigger if exists settlement_reconciliation_items_immutable on settlement_reconciliation_items;create trigger settlement_reconciliation_items_immutable before update or delete on settlement_reconciliation_items for each row execute function prevent_financial_evidence_mutation();
alter table after_sale_requests enable row level security;alter table after_sale_messages enable row level security;
do $$ begin
 if not exists(select 1 from pg_policies where schemaname=current_schema() and tablename='after_sale_requests' and policyname='after_sale_requests_owner') then create policy after_sale_requests_owner on after_sale_requests using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);end if;
 if not exists(select 1 from pg_policies where schemaname=current_schema() and tablename='after_sale_messages' and policyname='after_sale_messages_participant') then create policy after_sale_messages_participant on after_sale_messages using(exists(select 1 from after_sale_requests r where r.id=request_id and r.user_id=nullif(current_setting('app.account_id',true),'')::uuid));end if;
end $$;
`;
const afterSalesSettlementMigration:PostgresMigration={id:"0008_after_sales_settlements",checksum:createHash("sha256").update(afterSalesSettlementSql).digest("hex"),async up(transaction){await transaction.query(afterSalesSettlementSql);}};

const platformGovernanceSql=`
create table if not exists platform_admin_role_assignments(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references profiles(id) on delete restrict,role text not null,status text not null default 'active' check(status in('active','revoked')),
 assigned_by uuid references profiles(id),reason text not null,expires_at timestamptz,revoked_at timestamptz,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),unique(user_id,role)
);create index if not exists platform_roles_queue_idx on platform_admin_role_assignments(status,created_at desc,id desc);
create table if not exists platform_admin_audit_events(
 id uuid primary key default gen_random_uuid(),actor_id uuid references profiles(id) on delete set null,permission text not null,action text not null,resource_type text not null,resource_id text,
 source_event_key text not null unique,reason text not null default '',before_state jsonb not null default '{}'::jsonb,after_state jsonb not null default '{}'::jsonb,metadata jsonb not null default '{}'::jsonb,trace_id text,created_at timestamptz not null default now()
);create index if not exists platform_audit_cursor_idx on platform_admin_audit_events(created_at desc,id desc);create index if not exists platform_audit_resource_idx on platform_admin_audit_events(resource_type,resource_id,created_at desc);
create table if not exists platform_admin_takeover_plans(
 id uuid primary key default gen_random_uuid(),candidate_user_id uuid not null references profiles(id) on delete restrict,status text not null default 'armed' check(status in('armed','activated','revoked','expired')),
 token_hash text not null,token_last4 text not null,created_by uuid not null references profiles(id) on delete restrict,reason text not null,expires_at timestamptz not null,source_event_key text not null unique,
 activated_at timestamptz,activated_by uuid references profiles(id),activation_event_key text unique,revoked_at timestamptz,revoked_by uuid references profiles(id),created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);create unique index if not exists takeover_candidate_armed_idx on platform_admin_takeover_plans(candidate_user_id) where status='armed';
create table if not exists policy_governance_resources(
 id uuid primary key,resource_type text not null check(resource_type in('brand','ip_license','sensitive_term')),status text not null,payload jsonb not null,version integer not null default 1,
 created_by uuid not null references profiles(id),reviewed_by uuid references profiles(id),reviewed_at timestamptz,note text not null default '',created_at timestamptz not null default now(),updated_at timestamptz not null default now(),unique(resource_type,id)
);create index if not exists policy_resources_queue_idx on policy_governance_resources(resource_type,status,updated_at desc,id desc);
create table if not exists policy_governance_events(
 id uuid primary key default gen_random_uuid(),resource_type text not null,resource_id uuid not null,actor_id uuid references profiles(id),action text not null,from_status text,to_status text not null,reason text not null,
 source_event_key text not null unique,before_state jsonb not null default '{}'::jsonb,after_state jsonb not null default '{}'::jsonb,created_at timestamptz not null default now()
);
drop trigger if exists platform_admin_audit_immutable on platform_admin_audit_events;create trigger platform_admin_audit_immutable before update or delete on platform_admin_audit_events for each row execute function prevent_financial_evidence_mutation();
drop trigger if exists policy_governance_events_immutable on policy_governance_events;create trigger policy_governance_events_immutable before update or delete on policy_governance_events for each row execute function prevent_financial_evidence_mutation();
`;
const platformGovernanceMigration:PostgresMigration={id:"0009_platform_governance",checksum:createHash("sha256").update(platformGovernanceSql).digest("hex"),async up(transaction){await transaction.query(platformGovernanceSql);}};

const observabilityReleaseSql=`
create table if not exists experience_metrics(
 id bigint generated always as identity primary key,deployment_scope text not null,release_sha text,request_id text,name text not null,route_group text not null,value numeric(14,3) not null,rating text not null,
 api_surface text,outcome text,created_at timestamptz not null default now()
);create index if not exists experience_metrics_window_idx on experience_metrics(deployment_scope,created_at desc,id desc);
create table if not exists conversion_funnel_events(
 id bigint generated always as identity primary key,deployment_scope text not null,release_sha text,event_name text not null,route_group text not null,source_group text not null,quantity integer not null check(quantity between 1 and 50),
 trusted boolean not null default false,source_event_key text unique,created_at timestamptz not null default now()
);create index if not exists conversion_funnel_window_idx on conversion_funnel_events(deployment_scope,created_at desc,id desc);
create table if not exists platform_slo_states(
 deployment_scope text not null,objective_code text not null,status text not null,actual numeric(16,3) not null,target numeric(16,3) not null,unit text not null,release_sha text,checked_at timestamptz not null,updated_at timestamptz not null default now(),primary key(deployment_scope,objective_code)
);
create table if not exists platform_slo_alert_events(
 id uuid primary key default gen_random_uuid(),deployment_scope text not null,objective_code text not null,from_status text,to_status text not null,actual numeric(16,3) not null,target numeric(16,3) not null,unit text not null,release_sha text,
 source_event_key text not null unique,created_at timestamptz not null default now()
);create index if not exists platform_slo_alert_window_idx on platform_slo_alert_events(deployment_scope,created_at desc,id desc);
create table if not exists platform_alert_delivery_jobs(
 id uuid primary key default gen_random_uuid(),alert_event_id uuid not null unique references platform_slo_alert_events(id) on delete restrict,deployment_scope text not null,provider_code text not null,objective_code text not null,severity text not null,
 status text not null default 'queued' check(status in('queued','leased','retry','delivered','dead_letter')),attempt_count integer not null default 0,max_attempts integer not null default 5,next_attempt_at timestamptz not null default now(),
 lease_owner text,lease_expires_at timestamptz,last_error_code text,provider_reference_hash text,source_event_key text not null unique,created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);create index if not exists platform_alert_delivery_queue_idx on platform_alert_delivery_jobs(deployment_scope,provider_code,status,next_attempt_at,updated_at,id);
create table if not exists platform_alert_delivery_attempts(
 id bigint generated always as identity primary key,job_id uuid not null references platform_alert_delivery_jobs(id) on delete restrict,attempt_no integer not null,result text not null check(result in('delivered','retry','dead_letter')),
 error_code text,provider_reference_hash text,duration_ms integer not null,attempted_at timestamptz not null default now(),unique(job_id,attempt_no)
);create index if not exists alert_delivery_attempts_job_idx on platform_alert_delivery_attempts(job_id,attempted_at desc,id desc);
create table if not exists platform_alert_requeue_events(
 id uuid primary key default gen_random_uuid(),job_id uuid not null references platform_alert_delivery_jobs(id) on delete restrict,actor_id uuid not null references profiles(id) on delete restrict,reason text not null,source_event_key text not null unique,created_at timestamptz not null default now()
);
drop trigger if exists platform_slo_alert_events_immutable on platform_slo_alert_events;create trigger platform_slo_alert_events_immutable before update or delete on platform_slo_alert_events for each row execute function prevent_financial_evidence_mutation();
drop trigger if exists platform_alert_attempts_immutable on platform_alert_delivery_attempts;create trigger platform_alert_attempts_immutable before update or delete on platform_alert_delivery_attempts for each row execute function prevent_financial_evidence_mutation();
drop trigger if exists platform_alert_requeue_immutable on platform_alert_requeue_events;create trigger platform_alert_requeue_immutable before update or delete on platform_alert_requeue_events for each row execute function prevent_financial_evidence_mutation();
create or replace function record_order_conversion_fact() returns trigger language plpgsql as $$ begin insert into conversion_funnel_events(deployment_scope,event_name,route_group,source_group,quantity,trusted,source_event_key) values('server','order_created','checkout','checkout',1,true,'order:'||new.id::text||':created') on conflict(source_event_key) do nothing;return new;end $$;
drop trigger if exists orders_conversion_fact on orders;create trigger orders_conversion_fact after insert on orders for each row execute function record_order_conversion_fact();
create or replace function record_generation_conversion_fact() returns trigger language plpgsql as $$ begin if new.status='completed' and old.status is distinct from new.status then insert into conversion_funnel_events(deployment_scope,event_name,route_group,source_group,quantity,trusted,source_event_key) values('server','generation_succeeded','create','creation',1,true,'generation:'||new.id::text||':completed') on conflict(source_event_key) do nothing;end if;return new;end $$;
drop trigger if exists ai_generation_conversion_fact on ai_generation_jobs;create trigger ai_generation_conversion_fact after update on ai_generation_jobs for each row execute function record_generation_conversion_fact();
create or replace function record_payment_conversion_fact() returns trigger language plpgsql as $$ declare owner_id uuid;previous_count bigint;begin if new.status='succeeded' and (tg_op='INSERT' or old.status is distinct from new.status) then insert into conversion_funnel_events(deployment_scope,event_name,route_group,source_group,quantity,trusted,source_event_key) values('server','payment_confirmed','checkout','checkout',1,true,'payment:'||new.id::text||':succeeded') on conflict(source_event_key) do nothing;select user_id into owner_id from orders where id=new.order_id;select count(*) into previous_count from payments p join orders o on o.id=p.order_id where o.user_id=owner_id and p.status='succeeded' and p.id<>new.id;if previous_count>0 then insert into conversion_funnel_events(deployment_scope,event_name,route_group,source_group,quantity,trusted,source_event_key) values('server','repeat_purchase_confirmed','checkout','checkout',1,true,'payment:'||new.id::text||':repeat') on conflict(source_event_key) do nothing;end if;end if;return new;end $$;
drop trigger if exists payments_conversion_fact on payments;create trigger payments_conversion_fact after insert or update on payments for each row execute function record_payment_conversion_fact();
`;
const observabilityReleaseMigration:PostgresMigration={id:"0010_observability_release",checksum:createHash("sha256").update(observabilityReleaseSql).digest("hex"),async up(transaction){await transaction.query(observabilityReleaseSql);}};

const legacyDataContinuitySql=`
create table if not exists generation_jobs(
  id uuid primary key,project_id uuid references creation_projects(id) on delete set null,user_id uuid references profiles(id) on delete set null,
  status text not null default 'queued',mode text not null default 'live',model text not null,prompt text not null,input jsonb not null default '{}'::jsonb,
  image_url text,error_message text,created_at timestamptz not null default now(),completed_at timestamptz
);
create index if not exists generation_jobs_project_idx on generation_jobs(project_id,created_at desc);
create table if not exists creation_assets(
  id uuid primary key,project_id uuid references creation_projects(id) on delete cascade,asset_type text not null,url text not null,
  metadata jsonb not null default '{}'::jsonb,created_at timestamptz not null default now()
);
create table if not exists display_scenes(
  id uuid primary key,project_id uuid references creation_projects(id) on delete set null,user_id uuid references profiles(id) on delete set null,
  title text,status text not null default 'completed',mode text not null default 'live',model text not null,prompt text not null,input jsonb not null default '{}'::jsonb,
  image_url text not null,created_at timestamptz not null default now()
);
create index if not exists display_scenes_project_idx on display_scenes(project_id,created_at desc);
create table if not exists legacy_import_runs(
  id uuid primary key,source text not null,source_manifest_sha256 text not null,started_at timestamptz not null,completed_at timestamptz,
  status text not null check(status in('running','completed','failed')),row_counts jsonb not null default '{}'::jsonb,storage_counts jsonb not null default '{}'::jsonb
);
create table if not exists legacy_import_records(
  run_id uuid not null references legacy_import_runs(id) on delete restrict,source_table text not null,source_id text not null,payload jsonb not null,
  imported_at timestamptz not null default now(),primary key(run_id,source_table,source_id)
);
`;
const legacyDataContinuityMigration:PostgresMigration={id:"0011_legacy_data_continuity",checksum:createHash("sha256").update(legacyDataContinuitySql).digest("hex"),async up(transaction){await transaction.query(legacyDataContinuitySql);}};

const checkoutAuthoritySql=`
create table if not exists commerce_cart_states(
 user_id uuid primary key references profiles(id) on delete cascade,version uuid not null default gen_random_uuid(),updated_at timestamptz not null default now()
);
insert into commerce_cart_states(user_id) select distinct user_id from cart_items on conflict(user_id) do nothing;
create or replace function rotate_commerce_cart_version() returns trigger language plpgsql as $$ declare owner_id uuid;begin if tg_op='DELETE' then owner_id=old.user_id;else owner_id=new.user_id;end if;insert into commerce_cart_states(user_id) values(owner_id) on conflict(user_id) do update set version=gen_random_uuid(),updated_at=now();if tg_op='DELETE' then return old;end if;return new;end $$;
drop trigger if exists cart_items_rotate_cart_version on cart_items;create trigger cart_items_rotate_cart_version after insert or update or delete on cart_items for each row execute function rotate_commerce_cart_version();
alter table commerce_cart_states enable row level security;
do $$ begin if not exists(select 1 from pg_policies where schemaname=current_schema() and tablename='commerce_cart_states' and policyname='commerce_cart_states_owner') then create policy commerce_cart_states_owner on commerce_cart_states using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);end if;end $$;
alter table orders add column if not exists checkout_cart_version uuid,add column if not exists payment_due_at timestamptz,add column if not exists expired_at timestamptz;
update orders set payment_due_at=created_at+interval '30 minutes' where status='pending_payment' and payment_status='unpaid' and payment_due_at is null;
create index if not exists orders_pending_payment_due_idx on orders(payment_due_at,id) where status='pending_payment' and payment_status='unpaid';
create index if not exists orders_user_idempotency_idx on orders(user_id,idempotency_key);
create table if not exists order_lifecycle_events(
 id uuid primary key default gen_random_uuid(),order_id uuid not null references orders(id) on delete restrict,user_id uuid not null references profiles(id) on delete restrict,
 event_type text not null check(event_type in('pending_payment_expired')),from_status text not null,to_status text not null,source_event_key text not null unique,
 metadata jsonb not null default '{}'::jsonb,created_at timestamptz not null default now()
);
create index if not exists order_lifecycle_events_order_idx on order_lifecycle_events(order_id,created_at,id);
drop trigger if exists order_lifecycle_events_immutable on order_lifecycle_events;create trigger order_lifecycle_events_immutable before update or delete on order_lifecycle_events for each row execute function prevent_financial_evidence_mutation();
alter table order_lifecycle_events enable row level security;
do $$ begin if not exists(select 1 from pg_policies where schemaname=current_schema() and tablename='order_lifecycle_events' and policyname='order_lifecycle_events_owner') then create policy order_lifecycle_events_owner on order_lifecycle_events using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);end if;end $$;
`;
const checkoutAuthorityMigration:PostgresMigration={id:"0012_checkout_authority",checksum:createHash("sha256").update(checkoutAuthoritySql).digest("hex"),async up(transaction){await transaction.query(checkoutAuthoritySql);}};

const contentPublicationAuthoritySql=`
create table if not exists content_creation_events(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references profiles(id) on delete cascade,
 creation_id uuid not null references creation_projects(id) on delete cascade,action text not null check(action in('create')),
 source_event_key text not null unique,request_fingerprint text not null,created_at timestamptz not null default now()
);
create index if not exists content_creation_events_owner_created_idx on content_creation_events(user_id,created_at desc,id desc);
alter table content_creation_events enable row level security;
do $$ begin if not exists(select 1 from pg_policies where schemaname=current_schema() and tablename='content_creation_events' and policyname='content_creation_events_owner') then create policy content_creation_events_owner on content_creation_events using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);end if;end $$;
`;
const contentPublicationAuthorityMigration:PostgresMigration={id:"0013_content_publication_authority",checksum:createHash("sha256").update(contentPublicationAuthoritySql).digest("hex"),async up(transaction){await transaction.query(contentPublicationAuthoritySql);}};

const paymentAuthoritySql=`
alter table payments
 add column if not exists amount_minor bigint,
 add column if not exists idempotency_key uuid,
 add column if not exists request_fingerprint text,
 add column if not exists client_action jsonb not null default '{}'::jsonb,
 add column if not exists provider_expires_at timestamptz,
 add column if not exists failure_code text,
 add column if not exists last_provider_query_at timestamptz,
 add column if not exists completed_at timestamptz;
update payments set amount_minor=round(amount*100)::bigint where amount_minor is null;
alter table payments alter column amount_minor set not null;
do $$ begin
 if not exists(select 1 from pg_constraint where conname='payments_amount_minor_nonnegative') then alter table payments add constraint payments_amount_minor_nonnegative check(amount_minor>=0);end if;
 if not exists(select 1 from pg_constraint where conname='payments_intent_evidence_complete') then alter table payments add constraint payments_intent_evidence_complete check((idempotency_key is null and request_fingerprint is null) or (idempotency_key is not null and request_fingerprint is not null));end if;
end $$;
create unique index if not exists payments_order_idempotency_idx on payments(order_id,idempotency_key) where idempotency_key is not null;
create index if not exists payments_order_status_created_idx on payments(order_id,status,created_at desc,id desc);
alter table orders add column if not exists payment_anomaly text;
do $$ begin if not exists(select 1 from pg_constraint where conname='orders_payment_anomaly_allowed') then alter table orders add constraint orders_payment_anomaly_allowed check(payment_anomaly is null or payment_anomaly in('late_succeeded','duplicate_succeeded','amount_mismatch'));end if;end $$;
create table if not exists payment_provider_events(
 id uuid primary key default gen_random_uuid(),payment_id uuid references payments(id) on delete restrict,order_id uuid references orders(id) on delete restrict,
 source_event_key text not null unique,outcome text not null check(outcome in('pending','failed','succeeded','late_succeeded','duplicate_succeeded','amount_mismatch','orphaned')),
 provider text not null,provider_event_id text not null,provider_payment_id text not null,verification_method text not null check(verification_method in('webhook_signature','provider_query')),
 signature_verified boolean not null default false,payload_hash text not null,amount_minor bigint not null check(amount_minor>=0),currency text not null,
 occurred_at timestamptz not null,received_at timestamptz not null default now(),metadata jsonb not null default '{}'::jsonb
);
create index if not exists payment_provider_events_order_received_idx on payment_provider_events(order_id,received_at desc,id desc);
create index if not exists payment_provider_events_provider_reference_idx on payment_provider_events(provider,provider_payment_id,occurred_at desc,id desc);
drop trigger if exists payment_provider_events_immutable on payment_provider_events;create trigger payment_provider_events_immutable before update or delete on payment_provider_events for each row execute function prevent_financial_evidence_mutation();
`;
const paymentAuthorityMigration:PostgresMigration={id:"0014_payment_authority",checksum:createHash("sha256").update(paymentAuthoritySql).digest("hex"),async up(transaction){await transaction.query(paymentAuthoritySql);}};

const paymentAnomalyObservabilitySql=`
do $$ begin if not exists(select 1 from pg_constraint where conname='payment_provider_events_anomaly_linked') then alter table payment_provider_events add constraint payment_provider_events_anomaly_linked check(outcome not in('amount_mismatch','duplicate_succeeded','late_succeeded') or (payment_id is not null and order_id is not null));end if;end $$;
create index if not exists payment_provider_events_anomaly_received_idx on payment_provider_events(received_at desc,id desc) where outcome in('amount_mismatch','duplicate_succeeded','late_succeeded');
create index if not exists payment_provider_events_anomaly_outcome_received_idx on payment_provider_events(outcome,received_at desc,id desc) where outcome in('amount_mismatch','duplicate_succeeded','late_succeeded');
`;
const paymentAnomalyObservabilityMigration:PostgresMigration={id:"0015_payment_anomaly_observability",checksum:createHash("sha256").update(paymentAnomalyObservabilitySql).digest("hex"),async up(transaction){await transaction.query(paymentAnomalyObservabilitySql);}};

const paymentAnomalyAlertOutboxSql=`
create unique index if not exists payment_provider_events_alert_link_idx on payment_provider_events(id,order_id,payment_id);
create table if not exists platform_operational_alert_events(
 id uuid primary key default gen_random_uuid(),deployment_scope text not null,event_type text not null check(event_type in('payment_anomaly')),
 outcome text not null check(outcome in('amount_mismatch','duplicate_succeeded','late_succeeded')),provider text not null,
 source_provider_event_id uuid not null unique,order_id uuid not null references orders(id) on delete restrict,payment_id uuid not null references payments(id) on delete restrict,
 source_event_key text not null unique,created_at timestamptz not null default now(),
 foreign key(source_provider_event_id,order_id,payment_id) references payment_provider_events(id,order_id,payment_id) on delete restrict
);
create index if not exists platform_operational_alert_window_idx on platform_operational_alert_events(deployment_scope,created_at desc,id desc);
alter table platform_alert_delivery_jobs alter column alert_event_id drop not null;
alter table platform_alert_delivery_jobs add column if not exists operational_event_id uuid references platform_operational_alert_events(id) on delete restrict;
create unique index if not exists platform_alert_delivery_operational_event_idx on platform_alert_delivery_jobs(operational_event_id) where operational_event_id is not null;
do $$ begin if not exists(select 1 from pg_constraint where conname='platform_alert_delivery_exactly_one_source') then alter table platform_alert_delivery_jobs add constraint platform_alert_delivery_exactly_one_source check(num_nonnulls(alert_event_id,operational_event_id)=1);end if;end $$;
create or replace function validate_payment_anomaly_alert_source() returns trigger language plpgsql as $$ begin if not exists(select 1 from payment_provider_events e where e.id=new.source_provider_event_id and e.order_id=new.order_id and e.payment_id=new.payment_id and e.outcome=new.outcome and e.provider=new.provider and e.outcome in('amount_mismatch','duplicate_succeeded','late_succeeded')) then raise exception 'PAYMENT_ANOMALY_ALERT_SOURCE_INVALID';end if;return new;end $$;
drop trigger if exists platform_operational_alert_source_valid on platform_operational_alert_events;create trigger platform_operational_alert_source_valid before insert or update on platform_operational_alert_events for each row execute function validate_payment_anomaly_alert_source();
drop trigger if exists platform_operational_alert_events_immutable on platform_operational_alert_events;create trigger platform_operational_alert_events_immutable before update or delete on platform_operational_alert_events for each row execute function prevent_financial_evidence_mutation();
`;
const paymentAnomalyAlertOutboxMigration:PostgresMigration={id:"0016_payment_anomaly_alert_outbox",checksum:createHash("sha256").update(paymentAnomalyAlertOutboxSql).digest("hex"),async up(transaction){await transaction.query(paymentAnomalyAlertOutboxSql);}};

const paymentOperationsObservabilitySql=`
create index if not exists payment_provider_events_orphaned_received_idx on payment_provider_events(received_at desc,id desc) where outcome='orphaned';
create index if not exists payment_provider_events_orphaned_provider_received_idx on payment_provider_events(provider,received_at desc,id desc) where outcome='orphaned';
create index if not exists payments_query_backlog_due_idx on payments((coalesce(last_provider_query_at,updated_at,created_at)),id) where status='pending' and provider_payment_id is not null;
create index if not exists payments_query_backlog_page_idx on payments(created_at,id) where status='pending' and provider_payment_id is not null;
`;
const paymentOperationsObservabilityMigration:PostgresMigration={id:"0017_payment_operations_observability",checksum:createHash("sha256").update(paymentOperationsObservabilitySql).digest("hex"),async up(transaction){await transaction.query(paymentOperationsObservabilitySql);}};

const paymentQuerySchedulerSql=`
create unique index if not exists payments_id_order_unique_idx on payments(id,order_id);
create table if not exists payment_query_jobs(
 id uuid primary key default gen_random_uuid(),payment_id uuid not null unique,order_id uuid not null,
 status text not null default 'scheduled' check(status in('scheduled','leased','retry_wait','completed','dead_letter')),
 attempt_count integer not null default 0 check(attempt_count>=0),max_attempts integer not null default 8 check(max_attempts between 1 and 20),
 next_attempt_at timestamptz not null default now(),lease_owner text,lease_until timestamptz,
 last_error_code text,last_error_message text,last_error_retryable boolean,last_outcome text check(last_outcome is null or last_outcome in('pending','failed','succeeded','late_succeeded','duplicate_succeeded','amount_mismatch','orphaned')),
 completed_at timestamptz,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 foreign key(payment_id,order_id) references payments(id,order_id) on delete restrict,
 check((status='leased' and lease_owner is not null and lease_until is not null) or (status<>'leased' and lease_owner is null and lease_until is null))
);
create index if not exists payment_query_jobs_due_idx on payment_query_jobs(next_attempt_at,id) where status in('scheduled','retry_wait');
create index if not exists payment_query_jobs_expired_lease_idx on payment_query_jobs(lease_until,id) where status='leased';
create index if not exists payment_query_jobs_status_created_idx on payment_query_jobs(status,created_at,id);
create table if not exists payment_query_job_events(
 id uuid primary key default gen_random_uuid(),job_id uuid not null references payment_query_jobs(id) on delete restrict,
 attempt_no integer not null check(attempt_no>=1),event_type text not null check(event_type in('claimed','query_fact','retry_scheduled','completed','dead_letter')),
 worker_id text not null,outcome text check(outcome is null or outcome in('pending','failed','succeeded','late_succeeded','duplicate_succeeded','amount_mismatch','orphaned')),
 error_code text,error_message text,retryable boolean,created_at timestamptz not null default now(),unique(job_id,attempt_no,event_type)
);
create index if not exists payment_query_job_events_job_created_idx on payment_query_job_events(job_id,created_at,id);
drop trigger if exists payment_query_job_events_immutable on payment_query_job_events;create trigger payment_query_job_events_immutable before update or delete on payment_query_job_events for each row execute function prevent_financial_evidence_mutation();
insert into payment_query_jobs(payment_id,order_id,status,next_attempt_at)
 select p.id,p.order_id,'scheduled',coalesce(p.last_provider_query_at,p.updated_at,p.created_at)
 from payments p where p.status='pending' and p.provider_payment_id is not null
 on conflict(payment_id) do nothing;
`;
const paymentQuerySchedulerMigration:PostgresMigration={id:"0018_payment_query_scheduler",checksum:createHash("sha256").update(paymentQuerySchedulerSql).digest("hex"),async up(transaction){await transaction.query(paymentQuerySchedulerSql);}};

const checkoutSubmissionRecoverySql=`
create unique index if not exists orders_id_user_unique_idx on orders(id,user_id);
create table if not exists checkout_order_submission_intents(
 user_id uuid not null references profiles(id) on delete restrict,idempotency_key uuid not null,session_binding_id uuid not null,
 status text not null default 'prepared' check(status in('prepared','submitted','resolved','consumed','expired','failed')),
 checkout_payload jsonb check(checkout_payload is null or(jsonb_typeof(checkout_payload)='object' and octet_length(checkout_payload::text)<=700000)),request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),
 order_id uuid,failure_code text,expires_at timestamptz not null default now()+interval '30 minutes',
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),primary key(user_id,idempotency_key),
 foreign key(order_id,user_id) references orders(id,user_id) on delete restrict
);
create unique index if not exists checkout_order_submission_intents_active_session_idx on checkout_order_submission_intents(user_id,session_binding_id) where status in('prepared','submitted');
create index if not exists checkout_order_submission_intents_recovery_idx on checkout_order_submission_intents(user_id,session_binding_id,created_at desc,idempotency_key desc) where status<>'consumed';
create index if not exists checkout_order_submission_intents_retention_idx on checkout_order_submission_intents(expires_at,user_id,idempotency_key) where checkout_payload is not null;
create table if not exists checkout_order_submission_intent_events(
 id uuid primary key default gen_random_uuid(),user_id uuid not null,idempotency_key uuid not null,
 event_type text not null check(event_type in('prepared','submitted','resolved','consumed','expired','failed')),
 order_id uuid,failure_code text,created_at timestamptz not null default now(),
 foreign key(user_id,idempotency_key) references checkout_order_submission_intents(user_id,idempotency_key) on delete restrict,
 foreign key(order_id,user_id) references orders(id,user_id) on delete restrict,
 unique(user_id,idempotency_key,event_type)
);
create index if not exists checkout_order_submission_intent_events_intent_idx on checkout_order_submission_intent_events(user_id,idempotency_key,created_at,id);
drop trigger if exists checkout_order_submission_intent_events_immutable on checkout_order_submission_intent_events;create trigger checkout_order_submission_intent_events_immutable before update or delete on checkout_order_submission_intent_events for each row execute function prevent_financial_evidence_mutation();
alter table checkout_order_submission_intents enable row level security;
alter table checkout_order_submission_intent_events enable row level security;
do $$ begin if not exists(select 1 from pg_policies where schemaname=current_schema() and tablename='checkout_order_submission_intents' and policyname='checkout_order_submission_intents_owner') then create policy checkout_order_submission_intents_owner on checkout_order_submission_intents using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);end if;end $$;
do $$ begin if not exists(select 1 from pg_policies where schemaname=current_schema() and tablename='checkout_order_submission_intent_events' and policyname='checkout_order_submission_intent_events_owner') then create policy checkout_order_submission_intent_events_owner on checkout_order_submission_intent_events using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);end if;end $$;
`;
const checkoutSubmissionRecoveryMigration:PostgresMigration={id:"0019_checkout_submission_recovery",checksum:createHash("sha256").update(checkoutSubmissionRecoverySql).digest("hex"),async up(transaction){await transaction.query(checkoutSubmissionRecoverySql);}};

const afterSalesReadPaginationSql=`
create index if not exists after_sale_user_page_idx on after_sale_requests(user_id,created_at desc,id desc);
create index if not exists after_sale_store_page_idx on after_sale_requests(store_id,created_at desc,id desc);
create index if not exists after_sale_order_page_idx on after_sale_requests(order_id,created_at desc,id desc);
create index if not exists after_sale_status_page_idx on after_sale_requests(status,created_at desc,id desc);
create index if not exists after_sale_created_page_idx on after_sale_requests(created_at desc,id desc);
`;
const afterSalesReadPaginationMigration:PostgresMigration={id:"0020_after_sales_read_pagination",checksum:createHash("sha256").update(afterSalesReadPaginationSql).digest("hex"),async up(transaction){await transaction.query(afterSalesReadPaginationSql);}};

const settlementBatchReadPaginationSql=`
create index if not exists settlement_batches_created_page_idx on store_settlement_batches(created_at desc,id desc);
create index if not exists settlement_batches_status_page_idx on store_settlement_batches(status,created_at desc,id desc);
create index if not exists settlement_batch_events_batch_created_idx on store_settlement_batch_events(batch_id,created_at,id);
`;
const settlementBatchReadPaginationMigration:PostgresMigration={id:"0021_settlement_batch_read_pagination",checksum:createHash("sha256").update(settlementBatchReadPaginationSql).digest("hex"),async up(transaction){await transaction.query(settlementBatchReadPaginationSql);}};

const settlementReconciliationReadPaginationSql=`
create index if not exists settlement_reconciliation_imports_created_page_idx on settlement_reconciliation_imports(created_at desc,id desc);
create index if not exists settlement_reconciliation_items_import_source_page_idx on settlement_reconciliation_items(import_id,source_row asc nulls last,id asc);
`;
const settlementReconciliationReadPaginationMigration:PostgresMigration={id:"0022_settlement_reconciliation_read_pagination",checksum:createHash("sha256").update(settlementReconciliationReadPaginationSql).digest("hex"),async up(transaction){await transaction.query(settlementReconciliationReadPaginationSql);}};

const settlementAdjustmentReadPaginationSql=`
create index if not exists settlement_adjustments_created_page_idx on settlement_adjustments(created_at desc,id desc);
create index if not exists settlement_adjustments_status_created_page_idx on settlement_adjustments(status,created_at desc,id desc);
`;
const settlementAdjustmentReadPaginationMigration:PostgresMigration={id:"0023_settlement_adjustment_read_pagination",checksum:createHash("sha256").update(settlementAdjustmentReadPaginationSql).digest("hex"),async up(transaction){await transaction.query(settlementAdjustmentReadPaginationSql);}};

const settlementReconciliationExportAuditSql=`
create table if not exists settlement_reconciliation_export_events(
  id uuid primary key default gen_random_uuid(),export_id uuid not null,actor_id uuid not null references profiles(id) on delete restrict,import_id uuid,
  event_type text not null check(event_type in('requested','prepared','rejected_too_large','rejected_not_found')),observed_row_count integer check(observed_row_count is null or observed_row_count>=0),row_count_complete boolean not null,max_rows integer not null check(max_rows>0),source_event_key text not null unique,created_at timestamptz not null default now(),unique(export_id,event_type)
);
create index if not exists settlement_reconciliation_export_events_actor_created_idx on settlement_reconciliation_export_events(actor_id,created_at desc,id desc);
create index if not exists settlement_reconciliation_export_events_import_created_idx on settlement_reconciliation_export_events(import_id,created_at desc,id desc) where import_id is not null;
create index if not exists settlement_reconciliation_items_export_created_idx on settlement_reconciliation_items(import_id,created_at desc,id desc);
create index if not exists settlement_reconciliation_items_export_all_created_idx on settlement_reconciliation_items(created_at desc,id desc);
drop trigger if exists settlement_reconciliation_export_events_immutable on settlement_reconciliation_export_events;create trigger settlement_reconciliation_export_events_immutable before update or delete on settlement_reconciliation_export_events for each row execute function prevent_financial_evidence_mutation();
`;
const settlementReconciliationExportAuditMigration:PostgresMigration={id:"0024_settlement_reconciliation_export_audit",checksum:createHash("sha256").update(settlementReconciliationExportAuditSql).digest("hex"),async up(transaction){await transaction.query(settlementReconciliationExportAuditSql);}};

const settlementReconciliationImportBatchingSql=`
create index if not exists settlement_batches_provider_paid_reconciliation_idx on store_settlement_batches(payout_provider,batch_no,id) where status='paid';
`;
const settlementReconciliationImportBatchingMigration:PostgresMigration={id:"0025_settlement_reconciliation_import_batching",checksum:createHash("sha256").update(settlementReconciliationImportBatchingSql).digest("hex"),async up(transaction){await transaction.query(settlementReconciliationImportBatchingSql);}};

const merchantSettlementReportPaginationSql=`
create index if not exists settlement_entries_merchant_page_idx on store_settlement_entries(store_id,currency,created_at desc,id desc);
create index if not exists settlement_batches_merchant_page_idx on store_settlement_batches(store_id,currency,created_at desc,id desc);
create index if not exists settlement_batches_merchant_paid_summary_idx on store_settlement_batches(store_id,currency) include(payable_amount) where status='paid';
`;
const merchantSettlementReportPaginationMigration:PostgresMigration={id:"0026_merchant_settlement_report_pagination",checksum:createHash("sha256").update(merchantSettlementReportPaginationSql).digest("hex"),async up(transaction){await transaction.query(merchantSettlementReportPaginationSql);}};

const settlementBatchCreationHardeningSql=`
create index if not exists settlement_entries_batch_candidate_idx on store_settlement_entries(store_id,currency,available_at,created_at,id) include(amount);
`;
const settlementBatchCreationHardeningMigration:PostgresMigration={id:"0027_settlement_batch_creation_hardening",checksum:createHash("sha256").update(settlementBatchCreationHardeningSql).digest("hex"),async up(transaction){await transaction.query(settlementBatchCreationHardeningSql);}};

const settlementBatchActionHardeningSql=`
alter table store_settlement_batch_events add column if not exists idempotency_key uuid;
alter table store_settlement_batch_events add column if not exists request_fingerprint text;
update store_settlement_batch_events set idempotency_key=split_part(source_event_key,':',4)::uuid,request_fingerprint=note where idempotency_key is null and request_fingerprint is null and source_event_key~*'^settlement:action:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' and note~'^[0-9a-f]{64}$';
do $$begin if not exists(select 1 from pg_constraint where conname='settlement_batch_event_fingerprint_valid') then alter table store_settlement_batch_events add constraint settlement_batch_event_fingerprint_valid check(request_fingerprint is null or request_fingerprint~'^[0-9a-f]{64}$');end if;end$$;
create unique index if not exists settlement_batch_events_actor_idempotency_idx on store_settlement_batch_events(actor_id,idempotency_key) where idempotency_key is not null;
drop trigger if exists settlement_batch_events_immutable on store_settlement_batch_events;create trigger settlement_batch_events_immutable before update or delete on store_settlement_batch_events for each row execute function prevent_financial_evidence_mutation();
`;
const settlementBatchActionHardeningMigration:PostgresMigration={id:"0028_settlement_batch_action_hardening",checksum:createHash("sha256").update(settlementBatchActionHardeningSql).digest("hex"),async up(transaction){await transaction.query(settlementBatchActionHardeningSql);}};

const settlementAdjustmentActionHardeningSql=`
alter table settlement_adjustment_events add column if not exists idempotency_key uuid;
alter table settlement_adjustment_events add column if not exists request_fingerprint text;
update settlement_adjustment_events set idempotency_key=split_part(source_event_key,':',4)::uuid,request_fingerprint=note where idempotency_key is null and request_fingerprint is null and source_event_key~*'^adjustment:action:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' and note~'^[0-9a-f]{64}$';
do $$begin if not exists(select 1 from pg_constraint where conname='settlement_adjustment_event_fingerprint_valid') then alter table settlement_adjustment_events add constraint settlement_adjustment_event_fingerprint_valid check(request_fingerprint is null or request_fingerprint~'^[0-9a-f]{64}$');end if;end$$;
create unique index if not exists settlement_adjustment_events_actor_idempotency_idx on settlement_adjustment_events(actor_id,idempotency_key) where idempotency_key is not null;
drop trigger if exists settlement_adjustment_events_immutable on settlement_adjustment_events;create trigger settlement_adjustment_events_immutable before update or delete on settlement_adjustment_events for each row execute function prevent_financial_evidence_mutation();
`;
const settlementAdjustmentActionHardeningMigration:PostgresMigration={id:"0029_settlement_adjustment_action_hardening",checksum:createHash("sha256").update(settlementAdjustmentActionHardeningSql).digest("hex"),async up(transaction){await transaction.query(settlementAdjustmentActionHardeningSql);}};

const settlementAdjustmentCreationHardeningSql=`
drop trigger if exists settlement_adjustment_events_immutable on settlement_adjustment_events;
update settlement_adjustment_events e set idempotency_key=a.idempotency_key,request_fingerprint=a.request_fingerprint from settlement_adjustments a where e.adjustment_id=a.id and e.action='create' and e.idempotency_key is null and e.request_fingerprint is null and e.source_event_key='adjustment:create:'||a.requested_by::text||':'||a.idempotency_key::text;
create unique index if not exists settlement_adjustments_active_item_idx on settlement_adjustments(reconciliation_item_id) where status in('pending','approved');
create trigger settlement_adjustment_events_immutable before update or delete on settlement_adjustment_events for each row execute function prevent_financial_evidence_mutation();
`;
const settlementAdjustmentCreationHardeningMigration:PostgresMigration={id:"0030_settlement_adjustment_creation_hardening",checksum:createHash("sha256").update(settlementAdjustmentCreationHardeningSql).digest("hex"),async up(transaction){await transaction.query(settlementAdjustmentCreationHardeningSql);}};

const refundCommandRecoverySql=`
do $$ begin
 if exists(select 1 from payment_refunds where status in('pending','processing')) or exists(select 1 from after_sale_requests where status='refund_processing') then
  raise exception 'REFUND_COMMAND_MIGRATION_REQUIRES_ACTIVE_REFUND_RECONCILIATION';
 end if;
end $$;
alter table payment_refund_events add column if not exists actor_id uuid references profiles(id) on delete restrict;
alter table payment_refund_events add column if not exists idempotency_key uuid;
alter table payment_refund_events add column if not exists request_fingerprint text;
alter table payment_refund_events add constraint payment_refund_events_request_fingerprint_check check(request_fingerprint is null or request_fingerprint~'^[0-9a-f]{64}$');
create unique index if not exists payment_refund_events_actor_idempotency_idx on payment_refund_events(actor_id,idempotency_key) where actor_id is not null and idempotency_key is not null;
create unique index if not exists payment_refunds_id_after_sale_payment_idx on payment_refunds(id,after_sale_id,payment_id);
create table if not exists payment_refund_commands(
 id uuid primary key default gen_random_uuid(),refund_id uuid not null,after_sale_id uuid not null,payment_id uuid not null,actor_id uuid not null references profiles(id) on delete restrict,
 action text not null check(action in('prepare_refund','retry_refund')),idempotency_key uuid not null,request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),provider_idempotency_key uuid not null,
 provider text not null,provider_payment_id text not null,amount numeric(12,2) not null check(amount>0),currency text not null,
 status text not null default 'scheduled' check(status in('scheduled','leased','retry_wait','completed','dead_letter')),
 attempt_count integer not null default 0 check(attempt_count>=0),max_attempts integer not null default 8 check(max_attempts between 1 and 20),next_attempt_at timestamptz not null default now(),
 lease_owner text,lease_until timestamptz,last_error_code text,last_error_message text,last_error_retryable boolean,
 provider_status text check(provider_status is null or provider_status in('pending','succeeded','failed')),provider_refund_id text,completed_at timestamptz,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),unique(actor_id,idempotency_key),
 foreign key(refund_id,after_sale_id,payment_id) references payment_refunds(id,after_sale_id,payment_id) on delete restrict,
 check((status='leased' and lease_owner is not null and lease_until is not null) or (status<>'leased' and lease_owner is null and lease_until is null))
);
create unique index if not exists payment_refund_commands_active_refund_idx on payment_refund_commands(refund_id) where status in('scheduled','leased','retry_wait');
create index if not exists payment_refund_commands_due_idx on payment_refund_commands(provider,next_attempt_at,id) where status in('scheduled','retry_wait');
create index if not exists payment_refund_commands_expired_lease_idx on payment_refund_commands(provider,lease_until,id) where status='leased';
create table if not exists payment_refund_command_events(
 id uuid primary key default gen_random_uuid(),command_id uuid not null references payment_refund_commands(id) on delete restrict,attempt_no integer not null check(attempt_no>=0),
 event_type text not null check(event_type in('scheduled','claimed','provider_result','retry_scheduled','completed','dead_letter')),worker_id text not null,
 provider_status text check(provider_status is null or provider_status in('pending','succeeded','failed')),provider_event_id text,provider_refund_id text,
 error_code text,error_message text,retryable boolean,created_at timestamptz not null default now(),unique(command_id,attempt_no,event_type)
);
create index if not exists payment_refund_command_events_command_created_idx on payment_refund_command_events(command_id,created_at,id);
drop trigger if exists payment_refund_command_events_immutable on payment_refund_command_events;
create trigger payment_refund_command_events_immutable before update or delete on payment_refund_command_events for each row execute function prevent_financial_evidence_mutation();
`;
const refundCommandRecoveryMigration:PostgresMigration={id:"0031_refund_command_recovery",checksum:createHash("sha256").update(refundCommandRecoverySql).digest("hex"),async up(transaction){await transaction.query(refundCommandRecoverySql);}};

const refundInventoryAuthoritySql=`
do $$ begin
 if exists(select 1 from payment_refunds where status in('pending','processing')) or exists(select 1 from after_sale_requests where status='refund_processing') then
  raise exception 'REFUND_INVENTORY_AUTHORITY_MIGRATION_REQUIRES_ACTIVE_REFUND_RECONCILIATION';
 end if;
end $$;
alter table payment_refunds add column if not exists inventory_action text not null default 'none';
alter table payment_refunds add column if not exists inventory_scope_kind text not null default 'fulfillment';
alter table payment_refunds add column if not exists inventory_scope_order_item_id uuid references order_items(id) on delete restrict;
alter table payment_refunds add column if not exists inventory_scope_amount numeric(12,2) not null default 0;
alter table payment_refunds add column if not exists inventory_expected_item_count integer not null default 0;
alter table payment_refunds add column if not exists inventory_decision_reason text not null default 'legacy_unbound';
alter table payment_refunds add column if not exists fulfillment_refund_complete boolean not null default false;
do $$ begin
 if not exists(select 1 from pg_constraint where conname='payment_refunds_inventory_action_check') then alter table payment_refunds add constraint payment_refunds_inventory_action_check check(inventory_action in('none','restore_if_unshipped','restore_returned'));end if;
 if not exists(select 1 from pg_constraint where conname='payment_refunds_inventory_scope_check') then alter table payment_refunds add constraint payment_refunds_inventory_scope_check check((inventory_scope_kind='fulfillment' and inventory_scope_order_item_id is null) or (inventory_scope_kind='order_item' and inventory_scope_order_item_id is not null));end if;
 if not exists(select 1 from pg_constraint where conname='payment_refunds_inventory_scope_amount_check') then alter table payment_refunds add constraint payment_refunds_inventory_scope_amount_check check(inventory_scope_amount>=0);end if;
 if not exists(select 1 from pg_constraint where conname='payment_refunds_inventory_item_count_check') then alter table payment_refunds add constraint payment_refunds_inventory_item_count_check check(inventory_expected_item_count between 0 and 50);end if;
end $$;
create table if not exists payment_refund_inventory_effects(
 refund_id uuid primary key references payment_refunds(id) on delete restrict,after_sale_id uuid not null references after_sale_requests(id) on delete restrict,
 fulfillment_id uuid not null references order_fulfillments(id) on delete restrict,order_item_id uuid references order_items(id) on delete restrict,
 request_type text not null check(request_type in('cancel_refund','refund_only','return_refund')),inventory_action text not null check(inventory_action in('none','restore_if_unshipped','restore_returned')),
 decision_reason text not null,expected_item_count integer not null check(expected_item_count between 0 and 50),target_item_count integer not null check(target_item_count between 0 and 51),
 restored_item_count integer not null check(restored_item_count between 0 and 50),restored_quantity integer not null check(restored_quantity>=0),movement_count integer not null check(movement_count between 0 and 50),
 provider_event_id text not null,created_at timestamptz not null default now()
);
create index if not exists payment_refund_inventory_effects_decision_idx on payment_refund_inventory_effects(decision_reason,created_at desc,refund_id);
drop trigger if exists payment_refund_inventory_effects_immutable on payment_refund_inventory_effects;
create trigger payment_refund_inventory_effects_immutable before update or delete on payment_refund_inventory_effects for each row execute function prevent_financial_evidence_mutation();
`;
const refundInventoryAuthorityMigration:PostgresMigration={id:"0032_refund_inventory_authority",checksum:createHash("sha256").update(refundInventoryAuthoritySql).digest("hex"),async up(transaction){await transaction.query(refundInventoryAuthoritySql);}};

const refundInventoryOperationsReadSql=`
create index if not exists payment_refund_inventory_effects_created_page_idx on payment_refund_inventory_effects(created_at desc,refund_id desc) include(decision_reason,inventory_action,restored_quantity);
`;
const refundInventoryOperationsReadMigration:PostgresMigration={id:"0033_refund_inventory_operations_read",checksum:createHash("sha256").update(refundInventoryOperationsReadSql).digest("hex"),async up(transaction){await transaction.query(refundInventoryOperationsReadSql);}};

const refundInventoryItemAuthoritySql=`
do $$ begin
 if exists(select 1 from payment_refunds where status in('pending','processing')) or exists(select 1 from after_sale_requests where status='refund_processing') then
  raise exception 'REFUND_INVENTORY_ITEM_AUTHORITY_MIGRATION_REQUIRES_ACTIVE_REFUND_RECONCILIATION';
 end if;
end $$;
alter table payment_refunds add column if not exists inventory_scope_fingerprint text;
do $$ begin
 if not exists(select 1 from pg_constraint where conname='payment_refunds_inventory_scope_fingerprint_check') then alter table payment_refunds add constraint payment_refunds_inventory_scope_fingerprint_check check(inventory_scope_fingerprint is null or inventory_scope_fingerprint~'^[0-9a-f]{64}$');end if;
 if not exists(select 1 from pg_constraint where conname='payment_refunds_active_inventory_scope_check') then alter table payment_refunds add constraint payment_refunds_active_inventory_scope_check check(inventory_scope_fingerprint is not null or status in('succeeded','failed'));end if;
end $$;
create table if not exists payment_refund_inventory_scope_items(
 refund_id uuid not null references payment_refunds(id) on delete restrict,scope_ordinal integer not null check(scope_ordinal between 1 and 50),
 order_item_id uuid not null references order_items(id) on delete restrict,fulfillment_id uuid not null references order_fulfillments(id) on delete restrict,
 store_id uuid not null,product_id uuid,variant_id uuid,quantity integer not null check(quantity between 1 and 99),line_total numeric(12,2) not null check(line_total>=0),
 was_inventory_restored boolean not null,created_at timestamptz not null default now(),primary key(refund_id,order_item_id),unique(refund_id,scope_ordinal)
);
create index if not exists payment_refund_inventory_scope_items_order_item_idx on payment_refund_inventory_scope_items(order_item_id,refund_id);
drop trigger if exists payment_refund_inventory_scope_items_immutable on payment_refund_inventory_scope_items;
create trigger payment_refund_inventory_scope_items_immutable before update or delete on payment_refund_inventory_scope_items for each row execute function prevent_financial_evidence_mutation();
create or replace function prevent_refund_inventory_authority_mutation() returns trigger language plpgsql as $$
begin
 if old.inventory_action is distinct from new.inventory_action or old.inventory_scope_kind is distinct from new.inventory_scope_kind
  or old.inventory_scope_order_item_id is distinct from new.inventory_scope_order_item_id or old.inventory_scope_amount is distinct from new.inventory_scope_amount
  or old.inventory_expected_item_count is distinct from new.inventory_expected_item_count or old.inventory_decision_reason is distinct from new.inventory_decision_reason
  or old.fulfillment_refund_complete is distinct from new.fulfillment_refund_complete or old.inventory_scope_fingerprint is distinct from new.inventory_scope_fingerprint then
  raise exception 'REFUND_INVENTORY_AUTHORITY_IMMUTABLE';
 end if;
 return new;
end $$;
drop trigger if exists payment_refunds_inventory_authority_immutable on payment_refunds;
create trigger payment_refunds_inventory_authority_immutable before update on payment_refunds for each row execute function prevent_refund_inventory_authority_mutation();
alter table payment_refund_inventory_effects add column if not exists inventory_scope_fingerprint text;
do $$ begin
 if not exists(select 1 from pg_constraint where conname='payment_refund_inventory_effects_scope_fingerprint_check') then alter table payment_refund_inventory_effects add constraint payment_refund_inventory_effects_scope_fingerprint_check check(inventory_scope_fingerprint is null or inventory_scope_fingerprint~'^[0-9a-f]{64}$');end if;
end $$;
`;
const refundInventoryItemAuthorityMigration:PostgresMigration={id:"0034_refund_inventory_item_authority",checksum:createHash("sha256").update(refundInventoryItemAuthoritySql).digest("hex"),async up(transaction){await transaction.query(refundInventoryItemAuthoritySql);}};

const refundInventoryCompensationSql=`
alter table inventory_movements add column if not exists source_event_key text;
create unique index if not exists inventory_movements_source_event_key_idx on inventory_movements(source_event_key) where source_event_key is not null;
create table if not exists refund_inventory_compensations(
 id uuid primary key default gen_random_uuid(),refund_id uuid not null references payment_refund_inventory_effects(refund_id) on delete restrict,
 inventory_scope_fingerprint text not null check(inventory_scope_fingerprint~'^[0-9a-f]{64}$'),selection_fingerprint text not null check(selection_fingerprint~'^[0-9a-f]{64}$'),
 expected_item_count integer not null check(expected_item_count between 1 and 50),total_quantity integer not null check(total_quantity between 1 and 4950),
 reason text not null check(char_length(reason) between 8 and 500),status text not null default 'pending' check(status in('pending','approved','rejected')),
 requested_by uuid not null references profiles(id) on delete restrict,reviewed_by uuid references profiles(id) on delete restrict,review_note text,
 idempotency_key uuid not null,request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),reviewed_at timestamptz,
 constraint ric_requests_actor_key unique(requested_by,idempotency_key),unique(id,refund_id),
 check((status='pending' and reviewed_by is null and review_note is null and reviewed_at is null) or (status in('approved','rejected') and reviewed_by is not null and reviewed_by<>requested_by and review_note is not null and char_length(review_note) between 8 and 500 and reviewed_at is not null))
);
create unique index if not exists refund_inventory_compensations_active_refund_idx on refund_inventory_compensations(refund_id) where status in('pending','approved');
create index if not exists refund_inventory_compensations_refund_created_idx on refund_inventory_compensations(refund_id,created_at desc,id desc);
create table if not exists refund_inventory_compensation_items(
 compensation_id uuid not null,refund_id uuid not null,order_item_id uuid not null,created_at timestamptz not null default now(),
 primary key(compensation_id,order_item_id),foreign key(compensation_id,refund_id) references refund_inventory_compensations(id,refund_id) on delete restrict,
 foreign key(refund_id,order_item_id) references payment_refund_inventory_scope_items(refund_id,order_item_id) on delete restrict
);
create index if not exists refund_inventory_compensation_items_refund_item_idx on refund_inventory_compensation_items(refund_id,order_item_id,compensation_id);
create table if not exists refund_inventory_compensation_events(
 id uuid primary key default gen_random_uuid(),compensation_id uuid not null references refund_inventory_compensations(id) on delete restrict,
 actor_id uuid not null references profiles(id) on delete restrict,action text not null check(action in('create','approve','reject')),
 from_status text check(from_status is null or from_status in('pending','approved','rejected')),to_status text not null check(to_status in('pending','approved','rejected')),
 note text not null check(char_length(note) between 8 and 500),source_event_key text not null,idempotency_key uuid not null,
 request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),created_at timestamptz not null default now(),
 check((action='create' and from_status is null and to_status='pending') or (action='approve' and from_status='pending' and to_status='approved') or (action='reject' and from_status='pending' and to_status='rejected')),
 constraint ric_events_source_key unique(source_event_key),constraint ric_events_actor_key unique(actor_id,idempotency_key)
);
create index if not exists refund_inventory_compensation_events_parent_idx on refund_inventory_compensation_events(compensation_id,created_at,id);
create or replace function govern_refund_inventory_compensation_mutation() returns trigger language plpgsql as $$
begin
 if tg_op='DELETE' then raise exception 'REFUND_INVENTORY_COMPENSATION_IMMUTABLE';end if;
 if old.id is distinct from new.id or old.refund_id is distinct from new.refund_id or old.inventory_scope_fingerprint is distinct from new.inventory_scope_fingerprint
  or old.selection_fingerprint is distinct from new.selection_fingerprint or old.expected_item_count is distinct from new.expected_item_count
  or old.total_quantity is distinct from new.total_quantity or old.reason is distinct from new.reason or old.requested_by is distinct from new.requested_by
  or old.idempotency_key is distinct from new.idempotency_key or old.request_fingerprint is distinct from new.request_fingerprint or old.created_at is distinct from new.created_at then
  raise exception 'REFUND_INVENTORY_COMPENSATION_AUTHORITY_IMMUTABLE';
 end if;
 if old.status=new.status or old.status<>'pending' or new.status not in('approved','rejected')
  or new.reviewed_by is null or new.reviewed_by=new.requested_by or new.review_note is null or char_length(new.review_note)<8 or new.reviewed_at is null then
  raise exception 'REFUND_INVENTORY_COMPENSATION_TRANSITION_INVALID';
 end if;
 return new;
end $$;
drop trigger if exists refund_inventory_compensations_governed on refund_inventory_compensations;
create trigger refund_inventory_compensations_governed before update or delete on refund_inventory_compensations for each row execute function govern_refund_inventory_compensation_mutation();
drop trigger if exists refund_inventory_compensation_items_immutable on refund_inventory_compensation_items;
create trigger refund_inventory_compensation_items_immutable before update or delete on refund_inventory_compensation_items for each row execute function prevent_financial_evidence_mutation();
drop trigger if exists refund_inventory_compensation_events_immutable on refund_inventory_compensation_events;
create trigger refund_inventory_compensation_events_immutable before update or delete on refund_inventory_compensation_events for each row execute function prevent_financial_evidence_mutation();
`;
const refundInventoryCompensationMigration:PostgresMigration={id:"0035_refund_inventory_compensation",checksum:createHash("sha256").update(refundInventoryCompensationSql).digest("hex"),async up(transaction){await transaction.query(refundInventoryCompensationSql);}};

const refundInventoryRemediationAlertSchedulerSql=`
create or replace function refund_inventory_remediation_alert_fingerprint(
 deployment_scope_value text,compensation_id_value uuid,refund_id_value uuid,sla_minutes_value integer,pending_since_value timestamptz,observed_at_value timestamptz
) returns text language sql immutable strict parallel safe as $$
 select encode(sha256(convert_to(concat_ws('|','v1',deployment_scope_value,compensation_id_value::text,refund_id_value::text,sla_minutes_value::text,
  to_char(pending_since_value at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),to_char(observed_at_value at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),'UTF8')),'hex')
$$;
create table if not exists platform_refund_inventory_remediation_alert_events(
 id uuid primary key default gen_random_uuid(),deployment_scope text not null,event_type text not null default 'refund_inventory_compensation_review_overdue' check(event_type='refund_inventory_compensation_review_overdue'),
 compensation_id uuid not null,refund_id uuid not null,sla_minutes integer not null check(sla_minutes between 1 and 1440),pending_since timestamptz not null,observed_at timestamptz not null,
 source_fingerprint text not null check(source_fingerprint~'^[0-9a-f]{64}$'),source_event_key text not null unique,created_at timestamptz not null,
 foreign key(compensation_id,refund_id) references refund_inventory_compensations(id,refund_id) on delete restrict,
 constraint platform_refund_inventory_remediation_alert_scope unique(deployment_scope,compensation_id,sla_minutes),
 check(observed_at>=pending_since+make_interval(mins=>sla_minutes)),check(created_at=observed_at)
);
create unique index if not exists refund_inventory_compensation_events_create_idx on refund_inventory_compensation_events(compensation_id) where action='create';
create index if not exists refund_inventory_compensations_pending_alert_idx on refund_inventory_compensations(created_at,id) where status='pending';
create index if not exists platform_refund_inventory_remediation_alert_window_idx on platform_refund_inventory_remediation_alert_events(deployment_scope,created_at desc,id desc);
create or replace function validate_refund_inventory_remediation_alert_source() returns trigger language plpgsql as $$
begin
 if new.source_event_key<>'refund-inventory-remediation:v1:'||new.deployment_scope||':'||new.compensation_id::text||':'||new.sla_minutes::text
  or new.source_fingerprint<>refund_inventory_remediation_alert_fingerprint(new.deployment_scope,new.compensation_id,new.refund_id,new.sla_minutes,new.pending_since,new.observed_at)
  or not exists(select 1 from refund_inventory_compensations c join refund_inventory_compensation_events e on e.compensation_id=c.id and e.action='create' and e.from_status is null and e.to_status='pending'
   where c.id=new.compensation_id and c.refund_id=new.refund_id and c.status='pending' and e.created_at=new.pending_since) then
  raise exception 'REFUND_INVENTORY_REMEDIATION_ALERT_SOURCE_INVALID';
 end if;
 return new;
end $$;
drop trigger if exists platform_refund_inventory_remediation_alert_source_valid on platform_refund_inventory_remediation_alert_events;
create trigger platform_refund_inventory_remediation_alert_source_valid before insert or update on platform_refund_inventory_remediation_alert_events for each row execute function validate_refund_inventory_remediation_alert_source();
drop trigger if exists platform_refund_inventory_remediation_alert_events_immutable on platform_refund_inventory_remediation_alert_events;
create trigger platform_refund_inventory_remediation_alert_events_immutable before update or delete on platform_refund_inventory_remediation_alert_events for each row execute function prevent_financial_evidence_mutation();
alter table platform_alert_delivery_jobs drop constraint if exists platform_alert_delivery_exactly_one_source;
alter table platform_alert_delivery_jobs add column if not exists refund_inventory_remediation_event_id uuid references platform_refund_inventory_remediation_alert_events(id) on delete restrict;
create unique index if not exists platform_alert_delivery_refund_inventory_remediation_event_idx on platform_alert_delivery_jobs(refund_inventory_remediation_event_id) where refund_inventory_remediation_event_id is not null;
alter table platform_alert_delivery_jobs add constraint platform_alert_delivery_exactly_one_source check(num_nonnulls(alert_event_id,operational_event_id,refund_inventory_remediation_event_id)=1);
`;
const refundInventoryRemediationAlertSchedulerMigration:PostgresMigration={id:"0036_refund_inventory_remediation_alert_scheduler",checksum:createHash("sha256").update(refundInventoryRemediationAlertSchedulerSql).digest("hex"),async up(transaction){await transaction.query(refundInventoryRemediationAlertSchedulerSql);}};

const alertDeliveryLeaseFencingSql=`
update platform_alert_delivery_jobs set status='retry',next_attempt_at=now(),lease_owner=null,lease_expires_at=null,last_error_code='ALERT_DELIVERY_LEASE_PROTOCOL_UPGRADED',updated_at=now() where status='leased';
update platform_alert_delivery_jobs set lease_owner=null,lease_expires_at=null,updated_at=now() where status<>'leased' and (lease_owner is not null or lease_expires_at is not null);
alter table platform_alert_delivery_jobs add constraint platform_alert_delivery_attempt_bounds check(attempt_count between 0 and max_attempts and max_attempts between 1 and 100);
alter table platform_alert_delivery_jobs add constraint platform_alert_delivery_lease_state check(
 (status='leased' and attempt_count>=1 and lease_owner is not null and length(btrim(lease_owner)) between 1 and 200 and lease_expires_at is not null)
 or (status<>'leased' and lease_owner is null and lease_expires_at is null)
);
create index platform_alert_delivery_expired_lease_idx on platform_alert_delivery_jobs(deployment_scope,provider_code,lease_expires_at,id) where status='leased';
`;
const alertDeliveryLeaseFencingMigration:PostgresMigration={id:"0037_alert_delivery_lease_fencing",checksum:createHash("sha256").update(alertDeliveryLeaseFencingSql).digest("hex"),async up(transaction){await transaction.query(alertDeliveryLeaseFencingSql);}};

const alertRequeueReceiptsSql=`
alter table platform_alert_requeue_events add column receipt_version smallint not null default 1;
alter table platform_alert_requeue_events add column deployment_scope text;
alter table platform_alert_requeue_events add column provider_code text;
alter table platform_alert_requeue_events add column idempotency_key uuid;
alter table platform_alert_requeue_events add column request_fingerprint text;
alter table platform_alert_requeue_events add column expected_job_updated_at timestamptz;
alter table platform_alert_requeue_events add column result_status text;
alter table platform_alert_requeue_events add column result_attempt_count integer;
alter table platform_alert_requeue_events add column result_max_attempts integer;
alter table platform_alert_requeue_events add column result_next_attempt_at timestamptz;
alter table platform_alert_requeue_events add column result_job_updated_at timestamptz;
alter table platform_alert_requeue_events add constraint platform_alert_requeue_receipt_shape check(
 (receipt_version=1 and deployment_scope is null and provider_code is null and idempotency_key is null and request_fingerprint is null and expected_job_updated_at is null and result_status is null and result_attempt_count is null and result_max_attempts is null and result_next_attempt_at is null and result_job_updated_at is null)
 or
 (receipt_version=2 and length(btrim(deployment_scope)) between 1 and 200 and provider_code~'^[a-z0-9][a-z0-9_-]{1,62}$' and idempotency_key is not null and request_fingerprint~'^[0-9a-f]{64}$' and length(reason) between 4 and 500 and reason not like E'%\n[fingerprint:%' and expected_job_updated_at is not null and result_status='queued' and result_attempt_count between 0 and result_max_attempts and result_max_attempts between 1 and 100 and result_next_attempt_at is not null and result_job_updated_at>=expected_job_updated_at)
);
create unique index platform_alert_requeue_idempotency_idx on platform_alert_requeue_events(idempotency_key) where receipt_version=2;
create index platform_alert_requeue_job_history_idx on platform_alert_requeue_events(job_id,created_at desc,id desc);
create or replace function validate_platform_alert_requeue_receipt() returns trigger language plpgsql as $$
begin
 if new.receipt_version=2 and (
  new.source_event_key<>'alert-requeue:v2:'||new.idempotency_key::text
  or not exists(select 1 from platform_alert_delivery_jobs j where j.id=new.job_id and j.deployment_scope=new.deployment_scope and j.provider_code=new.provider_code and j.status=new.result_status and j.attempt_count=new.result_attempt_count and j.max_attempts=new.result_max_attempts and j.next_attempt_at=new.result_next_attempt_at and j.updated_at=new.result_job_updated_at and j.last_error_code is null and j.lease_owner is null and j.lease_expires_at is null)
 ) then raise exception 'ALERT_REQUEUE_RECEIPT_INVALID';end if;
 return new;
end $$;
drop trigger if exists platform_alert_requeue_receipt_valid on platform_alert_requeue_events;
create trigger platform_alert_requeue_receipt_valid before insert on platform_alert_requeue_events for each row execute function validate_platform_alert_requeue_receipt();
`;
const alertRequeueReceiptsMigration:PostgresMigration={id:"0038_alert_requeue_receipts",checksum:createHash("sha256").update(alertRequeueReceiptsSql).digest("hex"),async up(transaction){await transaction.query(alertRequeueReceiptsSql);}};

const observabilityIngestReceiptsSql=`
create table observability_ingest_receipts(
 idempotency_key uuid primary key,ingest_kind text not null check(ingest_kind in('client_telemetry','conversion_funnel')),
 deployment_scope text not null check(length(btrim(deployment_scope)) between 1 and 200),actor_id uuid references profiles(id) on delete restrict,
 request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),accepted_count smallint not null check(accepted_count between 1 and 20),
 created_at timestamptz not null default now(),
 constraint observability_ingest_receipt_actor_shape check((ingest_kind='client_telemetry' and actor_id is null) or (ingest_kind='conversion_funnel' and actor_id is not null))
);
create index observability_ingest_receipts_retention_idx on observability_ingest_receipts(created_at,idempotency_key);
alter table experience_metrics add column ingest_idempotency_key uuid references observability_ingest_receipts(idempotency_key) on delete restrict;
alter table experience_metrics add column ingest_ordinal smallint;
alter table experience_metrics add constraint experience_metrics_ingest_receipt_shape check((ingest_idempotency_key is null and ingest_ordinal is null) or (ingest_idempotency_key is not null and ingest_ordinal between 1 and 20));
create unique index experience_metrics_ingest_receipt_ordinal_idx on experience_metrics(ingest_idempotency_key,ingest_ordinal) where ingest_idempotency_key is not null;
alter table conversion_funnel_events add column ingest_idempotency_key uuid references observability_ingest_receipts(idempotency_key) on delete restrict;
alter table conversion_funnel_events add column ingest_ordinal smallint;
alter table conversion_funnel_events add constraint conversion_funnel_events_ingest_receipt_shape check((ingest_idempotency_key is null and ingest_ordinal is null) or (ingest_idempotency_key is not null and ingest_ordinal between 1 and 20));
create unique index conversion_funnel_events_ingest_receipt_ordinal_idx on conversion_funnel_events(ingest_idempotency_key,ingest_ordinal) where ingest_idempotency_key is not null;
create or replace function prevent_observability_ingest_receipt_update() returns trigger language plpgsql as $$ begin raise exception 'OBSERVABILITY_INGEST_RECEIPT_IMMUTABLE';end $$;
create trigger observability_ingest_receipts_immutable before update on observability_ingest_receipts for each row execute function prevent_observability_ingest_receipt_update();
`;
const observabilityIngestReceiptsMigration:PostgresMigration={id:"0039_observability_ingest_receipts",checksum:createHash("sha256").update(observabilityIngestReceiptsSql).digest("hex"),async up(transaction){await transaction.query(observabilityIngestReceiptsSql);}};

const experienceMetricMinuteRollupsSql=`
create or replace function experience_metric_value_bucket(metric_name text,metric_value numeric) returns smallint language sql immutable strict parallel safe as $$
 select case when metric_value<=0 then 0 else least(255,greatest(1,ceil(ln(1+metric_value)/ln(1+case when metric_name='cls' then 5 else 120000 end)*255)::integer)) end::smallint
$$;
create or replace function experience_metric_bucket_upper_bound(metric_name text,bucket smallint) returns numeric language sql immutable strict parallel safe as $$
 select case when bucket<=0 then 0 else round((exp(ln(1+case when metric_name='cls' then 5 else 120000 end)*bucket::numeric/255)-1)::numeric,3) end
$$;
create table experience_metric_minute_rollups(
 deployment_scope text not null check(length(btrim(deployment_scope)) between 1 and 200),
 bucket_started_at timestamptz not null check(bucket_started_at=date_trunc('minute',bucket_started_at)),
 name text not null check(name in('api_latency','cls','fcp','frontend_error','interaction_latency','lcp','resource_error','ttfb','unhandled_rejection')),
 value_bucket smallint not null check(value_bucket between 0 and 255),rating text not null check(rating in('good','needs_improvement','poor')),
 outcome text not null default '',sample_count bigint not null check(sample_count>0),
 primary key(deployment_scope,bucket_started_at,name,value_bucket,rating,outcome),
 constraint experience_metric_minute_rollup_outcome_shape check((name='api_latency' and outcome in('client_error','network_error','server_error','success')) or(name<>'api_latency' and outcome=''))
);
create index experience_metric_minute_rollups_window_idx on experience_metric_minute_rollups(deployment_scope,bucket_started_at,name,value_bucket);
create index experience_metric_minute_rollups_retention_idx on experience_metric_minute_rollups(bucket_started_at,deployment_scope,name,value_bucket);
create or replace function validate_experience_metric_rollup_increment() returns trigger language plpgsql as $$
begin
 if new.deployment_scope<>old.deployment_scope or new.bucket_started_at<>old.bucket_started_at or new.name<>old.name or new.value_bucket<>old.value_bucket or new.rating<>old.rating or new.outcome<>old.outcome or new.sample_count<=old.sample_count then raise exception 'EXPERIENCE_METRIC_ROLLUP_INVALID_UPDATE';end if;
 return new;
end $$;
create trigger experience_metric_minute_rollups_increment_only before update on experience_metric_minute_rollups for each row execute function validate_experience_metric_rollup_increment();
insert into experience_metric_minute_rollups(deployment_scope,bucket_started_at,name,value_bucket,rating,outcome,sample_count)
select deployment_scope,date_trunc('minute',created_at),name,experience_metric_value_bucket(name,value),rating,coalesce(outcome,''),count(*)::bigint
from experience_metrics where created_at>=date_trunc('minute',statement_timestamp())-interval '14 minutes'
group by deployment_scope,date_trunc('minute',created_at),name,experience_metric_value_bucket(name,value),rating,coalesce(outcome,'')
on conflict(deployment_scope,bucket_started_at,name,value_bucket,rating,outcome) do update set sample_count=experience_metric_minute_rollups.sample_count+excluded.sample_count;
`;
const experienceMetricMinuteRollupsMigration:PostgresMigration={id:"0040_experience_metric_minute_rollups",checksum:createHash("sha256").update(experienceMetricMinuteRollupsSql).digest("hex"),async up(transaction){await transaction.query(experienceMetricMinuteRollupsSql);}};

const conversionFunnelDailyRollupsSql=`
create table conversion_funnel_rollup_state(
 singleton boolean primary key default true,coverage_started_on date not null,created_at timestamptz not null default now(),constraint conversion_funnel_rollup_state_singleton check(singleton)
);
create or replace function prevent_conversion_funnel_rollup_state_mutation() returns trigger language plpgsql as $$
begin raise exception 'CONVERSION_FUNNEL_ROLLUP_STATE_IMMUTABLE';end $$;
create trigger conversion_funnel_rollup_state_immutable before update or delete on conversion_funnel_rollup_state for each row execute function prevent_conversion_funnel_rollup_state_mutation();
create table conversion_funnel_daily_rollups(
 deployment_scope text not null,bucket_started_on date not null,event_name text not null,trusted boolean not null,quantity bigint not null,
 primary key(deployment_scope,bucket_started_on,event_name,trusted),constraint conversion_funnel_daily_rollup_scope check(length(btrim(deployment_scope)) between 1 and 200),
 constraint conversion_funnel_daily_rollup_event_name check(event_name in('cart_item_added','checkout_started','creation_started','generation_succeeded','order_created','payment_confirmed','repeat_purchase_confirmed','template_impression')),
 constraint conversion_funnel_daily_rollup_quantity check(quantity>0)
);
create index conversion_funnel_daily_rollups_retention_idx on conversion_funnel_daily_rollups(bucket_started_on,deployment_scope,event_name,trusted);
create or replace function validate_conversion_funnel_rollup_increment() returns trigger language plpgsql as $$
begin
 if new.deployment_scope<>old.deployment_scope or new.bucket_started_on<>old.bucket_started_on or new.event_name<>old.event_name or new.trusted<>old.trusted or new.quantity<=old.quantity then raise exception 'CONVERSION_FUNNEL_ROLLUP_INVALID_UPDATE';end if;
 return new;
end $$;
create trigger conversion_funnel_daily_rollups_increment_only before update on conversion_funnel_daily_rollups for each row execute function validate_conversion_funnel_rollup_increment();
create or replace function materialize_conversion_funnel_daily_rollups() returns trigger language plpgsql as $$
begin
 insert into conversion_funnel_daily_rollups(deployment_scope,bucket_started_on,event_name,trusted,quantity)
 select deployment_scope,(created_at at time zone 'UTC')::date,event_name,trusted,sum(quantity)::bigint from inserted_conversion_events
 group by deployment_scope,(created_at at time zone 'UTC')::date,event_name,trusted
 on conflict(deployment_scope,bucket_started_on,event_name,trusted) do update set quantity=conversion_funnel_daily_rollups.quantity+excluded.quantity;
 return null;
end $$;
lock table conversion_funnel_events in share row exclusive mode;
insert into conversion_funnel_rollup_state(singleton,coverage_started_on) values(true,(now() at time zone 'UTC')::date-29);
do $$
declare backfill_rows integer;
begin
 if exists(select 1 from conversion_funnel_events event cross join conversion_funnel_rollup_state state where event.created_at>=(state.coverage_started_on::timestamp at time zone 'UTC') and event.created_at<=now() and (length(btrim(event.deployment_scope)) not between 1 and 200 or event.event_name not in('cart_item_added','checkout_started','creation_started','generation_succeeded','order_created','payment_confirmed','repeat_purchase_confirmed','template_impression'))) then raise exception 'CONVERSION_FUNNEL_ROLLUP_BACKFILL_INVALID';end if;
 select count(*)::integer into backfill_rows from(select 1 from conversion_funnel_events event cross join conversion_funnel_rollup_state state where event.created_at>=(state.coverage_started_on::timestamp at time zone 'UTC') and event.created_at<=now() limit 500001) bounded;
 if backfill_rows>500000 then raise exception 'CONVERSION_FUNNEL_ROLLUP_BACKFILL_TOO_LARGE';end if;
end $$;
insert into conversion_funnel_daily_rollups(deployment_scope,bucket_started_on,event_name,trusted,quantity)
select event.deployment_scope,(event.created_at at time zone 'UTC')::date,event.event_name,event.trusted,sum(event.quantity)::bigint
from conversion_funnel_events event cross join conversion_funnel_rollup_state state
where event.created_at>=(state.coverage_started_on::timestamp at time zone 'UTC') and event.created_at<=now()
group by event.deployment_scope,(event.created_at at time zone 'UTC')::date,event.event_name,event.trusted;
create trigger conversion_funnel_events_daily_rollup after insert on conversion_funnel_events referencing new table as inserted_conversion_events for each statement execute function materialize_conversion_funnel_daily_rollups();
`;
const conversionFunnelDailyRollupsMigration:PostgresMigration={id:"0041_conversion_funnel_daily_rollups",checksum:createHash("sha256").update(conversionFunnelDailyRollupsSql).digest("hex"),async up(transaction){await transaction.query(conversionFunnelDailyRollupsSql);}};

const merchantPolicyOptionPaginationSql=`
alter table policy_governance_resources add constraint merchant_policy_active_brand_option_shape check(
 resource_type<>'brand' or status<>'active' or (
  lower(coalesce(payload->>'owner_store_id',''))~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  and length(btrim(coalesce(payload->>'name',''))) between 1 and 120
  and length(btrim(coalesce(payload->>'owner_entity_name',''))) between 1 and 200
  and (payload->>'logo_url' is null or length(payload->>'logo_url') between 1 and 2048)
 )
);
alter table policy_governance_resources add constraint merchant_policy_active_license_option_shape check(
 resource_type<>'ip_license' or status<>'active' or (
  lower(coalesce(payload->>'licensee_store_id',''))~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  and (payload->>'brand_id' is null or lower(payload->>'brand_id')~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
  and (payload->>'brand_id' is not null or length(btrim(coalesce(payload->>'ip_name',''))) between 1 and 160)
  and length(coalesce(payload->>'ip_name',''))<=160
  and length(coalesce(payload->>'license_reference',''))<=120
  and jsonb_typeof(coalesce(payload->'territories','[]'::jsonb))='array' and jsonb_array_length(coalesce(payload->'territories','[]'::jsonb))<=30
  and jsonb_typeof(coalesce(payload->'channels','[]'::jsonb))='array' and jsonb_array_length(coalesce(payload->'channels','[]'::jsonb))<=20
  and jsonb_typeof(coalesce(payload->'category_ids','[]'::jsonb))='array' and jsonb_array_length(coalesce(payload->'category_ids','[]'::jsonb))<=100
  and coalesce(payload->>'starts_at','')~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
  and coalesce(payload->>'expires_at','')~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
  and (payload->>'starts_at')<(payload->>'expires_at')
  and length(btrim(coalesce(payload->>'evidence_object_path',''))) between 1 and 500
 )
);
create index merchant_policy_owned_brands_page_idx on policy_governance_resources((payload->>'owner_store_id'),updated_at desc,id desc) where resource_type='brand' and status='active';
create index merchant_policy_active_licenses_page_idx on policy_governance_resources((payload->>'licensee_store_id'),(payload->>'expires_at'),id) where resource_type='ip_license' and status='active';
`;
const merchantPolicyOptionPaginationMigration:PostgresMigration={id:"0042_merchant_policy_option_pagination",checksum:createHash("sha256").update(merchantPolicyOptionPaginationSql).digest("hex"),async up(transaction){await transaction.query(merchantPolicyOptionPaginationSql);}};

const productPolicyBindingAuthoritySql=`
alter table products add constraint products_brand_policy_resource_fkey foreign key(brand_id) references policy_governance_resources(id) on delete restrict;
alter table products add constraint products_ip_license_policy_resource_fkey foreign key(ip_license_id) references policy_governance_resources(id) on delete restrict;
create index products_brand_policy_binding_idx on products(brand_id,store_id) where brand_id is not null;
create index products_ip_license_policy_binding_idx on products(ip_license_id,store_id) where ip_license_id is not null;
create or replace function validate_product_policy_binding() returns trigger language plpgsql as $$
declare brand_payload jsonb;license_payload jsonb;
begin
 if tg_op='UPDATE'
  and new.store_id is not distinct from old.store_id
  and new.category_id is not distinct from old.category_id
  and new.brand_id is not distinct from old.brand_id
  and new.ip_license_id is not distinct from old.ip_license_id
  and not(new.status in('pending_review','active') and new.status is distinct from old.status)
 then return new;end if;
 if new.ip_license_id is not null then
  select payload into license_payload from policy_governance_resources
   where id=new.ip_license_id and resource_type='ip_license' and status='active' for share;
  if not found then raise exception 'PRODUCT_IP_LICENSE_NOT_ACTIVE';end if;
  if license_payload->>'licensee_store_id'<>new.store_id::text then raise exception 'PRODUCT_IP_LICENSE_STORE_MISMATCH';end if;
  if (license_payload->>'starts_at')::timestamptz>statement_timestamp() or (license_payload->>'expires_at')::timestamptz<=statement_timestamp() then raise exception 'PRODUCT_IP_LICENSE_TIME_INVALID';end if;
  if nullif(license_payload->>'brand_id','')::uuid is distinct from new.brand_id then raise exception 'PRODUCT_IP_LICENSE_BRAND_MISMATCH';end if;
  if jsonb_array_length(coalesce(license_payload->'channels','[]'::jsonb))>0 and not(coalesce(license_payload->'channels','[]'::jsonb)?'marketplace') then raise exception 'PRODUCT_IP_LICENSE_CHANNEL_FORBIDDEN';end if;
  if jsonb_array_length(coalesce(license_payload->'category_ids','[]'::jsonb))>0 and (new.category_id is null or not(coalesce(license_payload->'category_ids','[]'::jsonb)?new.category_id::text)) then raise exception 'PRODUCT_IP_LICENSE_CATEGORY_FORBIDDEN';end if;
 end if;
 if new.brand_id is not null then
  select payload into brand_payload from policy_governance_resources
   where id=new.brand_id and resource_type='brand' and status='active' for share;
  if not found then raise exception 'PRODUCT_BRAND_NOT_ACTIVE';end if;
  if new.ip_license_id is null and brand_payload->>'owner_store_id'<>new.store_id::text then raise exception 'PRODUCT_BRAND_NOT_OWNED';end if;
 end if;
 return new;
end $$;
create trigger products_policy_binding_authority before insert or update of store_id,category_id,brand_id,ip_license_id,status on products for each row execute function validate_product_policy_binding();
do $$
declare invalid_product uuid;
begin
 select id into invalid_product from products product where (product.brand_id is not null or product.ip_license_id is not null) and not(
  (product.brand_id is null or exists(select 1 from policy_governance_resources brand where brand.id=product.brand_id and brand.resource_type='brand' and brand.status='active' and (product.ip_license_id is not null or brand.payload->>'owner_store_id'=product.store_id::text)))
  and (product.ip_license_id is null or exists(select 1 from policy_governance_resources license where license.id=product.ip_license_id and license.resource_type='ip_license' and license.status='active' and license.payload->>'licensee_store_id'=product.store_id::text and (license.payload->>'starts_at')::timestamptz<=statement_timestamp() and (license.payload->>'expires_at')::timestamptz>statement_timestamp() and nullif(license.payload->>'brand_id','')::uuid is not distinct from product.brand_id and (jsonb_array_length(coalesce(license.payload->'channels','[]'::jsonb))=0 or coalesce(license.payload->'channels','[]'::jsonb)?'marketplace') and (jsonb_array_length(coalesce(license.payload->'category_ids','[]'::jsonb))=0 or product.category_id is not null and coalesce(license.payload->'category_ids','[]'::jsonb)?product.category_id::text)))
 ) limit 1;
 if invalid_product is not null then raise exception 'PRODUCT_POLICY_BINDING_BACKFILL_INVALID:%',invalid_product;end if;
end $$;
`;
const productPolicyBindingAuthorityMigration:PostgresMigration={id:"0043_product_policy_binding_authority",checksum:createHash("sha256").update(productPolicyBindingAuthoritySql).digest("hex"),async up(transaction){await transaction.query(productPolicyBindingAuthoritySql);}};

const merchantProductReadPaginationSql=`
create index merchant_products_updated_page_idx on products(store_id,updated_at desc,id desc);
create index merchant_products_status_updated_page_idx on products(store_id,status,updated_at desc,id desc);
`;
const merchantProductReadPaginationMigration:PostgresMigration={id:"0044_merchant_product_read_pagination",checksum:createHash("sha256").update(merchantProductReadPaginationSql).digest("hex"),async up(transaction){await transaction.query(merchantProductReadPaginationSql);}};

const productReviewQueuePaginationSql=`
create index admin_product_reviews_status_updated_page_idx on products(status,updated_at desc,id desc);
`;
const productReviewQueuePaginationMigration:PostgresMigration={id:"0045_product_review_queue_pagination",checksum:createHash("sha256").update(productReviewQueuePaginationSql).digest("hex"),async up(transaction){await transaction.query(productReviewQueuePaginationSql);}};

const contentSafetyReadPaginationSql=`
create index content_reports_created_page_idx on content_reports(created_at desc,id desc);
create index content_reports_resource_created_page_idx on content_reports(resource_type,created_at desc,id desc);
create index content_reports_status_created_page_idx on content_reports(status,created_at desc,id desc);
create index content_reports_resource_status_created_page_idx on content_reports(resource_type,status,created_at desc,id desc);
`;
const contentSafetyReadPaginationMigration:PostgresMigration={id:"0046_content_safety_read_pagination",checksum:createHash("sha256").update(contentSafetyReadPaginationSql).digest("hex"),async up(transaction){await transaction.query(contentSafetyReadPaginationSql);}};

const contentSafetyAuthorizationAuditSql=`
insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata,created_at)
select e.actor_id,'platform.content.moderate','content_moderation.'||e.action,'content_'||e.resource_type,e.resource_id::text,
       regexp_replace(e.source_event_key,'^content-moderation:','content-moderation-audit:'),coalesce(nullif(e.reason,''),'Historical content moderation'),
       jsonb_build_object('moderation_status',e.from_status,'report_id',e.report_id,'appeal_id',e.appeal_id),
       jsonb_build_object('moderation_status',e.to_status),
       jsonb_strip_nulls(jsonb_build_object('request_fingerprint',e.metadata->>'request_fingerprint','content_event_id',e.id,'backfilled',true)),e.created_at
from content_moderation_events e
where e.actor_role='platform' and e.source_event_key like 'content-moderation:%'
on conflict(source_event_key) do nothing;

insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata,created_at)
select e.actor_id,'platform.content.moderate','content_publication.'||e.action,'content_creation',e.creation_id::text,
       case when e.source_event_key like 'content-publication-appeal-review:%'
         then regexp_replace(e.source_event_key,'^content-publication-appeal-review:','content-publication-appeal-review-audit:')
         else regexp_replace(e.source_event_key,'^content-publication-review:','content-publication-review-audit:') end,
       coalesce(nullif(e.reason,''),'Historical content publication moderation'),
       jsonb_build_object('publication_status',e.from_status,'publication_version',e.from_version),
       jsonb_build_object('publication_status',e.to_status,'publication_version',e.to_version),
       jsonb_build_object('request_fingerprint',e.request_fingerprint,'content_event_id',e.id,'backfilled',true),e.created_at
from content_publication_events e
where e.actor_role='platform' and (e.source_event_key like 'content-publication-review:%' or e.source_event_key like 'content-publication-appeal-review:%')
on conflict(source_event_key) do nothing;

do $$ begin
 if exists(
   select 1 from content_moderation_events e
   left join platform_admin_audit_events a on a.source_event_key=regexp_replace(e.source_event_key,'^content-moderation:','content-moderation-audit:')
   where e.actor_role='platform' and e.source_event_key like 'content-moderation:%'
     and not(
       a.id is not null and a.actor_id is not distinct from e.actor_id and a.permission='platform.content.moderate'
       and a.action='content_moderation.'||e.action and a.resource_type='content_'||e.resource_type and a.resource_id=e.resource_id::text
       and coalesce(a.before_state->>'moderation_status','')=coalesce(e.from_status,'')
       and coalesce(a.after_state->>'moderation_status','')=coalesce(e.to_status,'')
       and a.metadata->>'content_event_id'=e.id::text
       and coalesce(a.metadata->>'request_fingerprint','')=coalesce(e.metadata->>'request_fingerprint','')
     )
 ) then raise exception 'CONTENT_MODERATION_AUDIT_BACKFILL_INCOMPLETE';end if;
 if exists(
   select 1 from content_publication_events e
   left join platform_admin_audit_events a on a.source_event_key=case when e.source_event_key like 'content-publication-appeal-review:%'
     then regexp_replace(e.source_event_key,'^content-publication-appeal-review:','content-publication-appeal-review-audit:')
     else regexp_replace(e.source_event_key,'^content-publication-review:','content-publication-review-audit:') end
   where e.actor_role='platform' and (e.source_event_key like 'content-publication-review:%' or e.source_event_key like 'content-publication-appeal-review:%')
     and not(
       a.id is not null and a.actor_id is not distinct from e.actor_id and a.permission='platform.content.moderate'
       and a.action='content_publication.'||e.action and a.resource_type='content_creation' and a.resource_id=e.creation_id::text
       and coalesce(a.before_state->>'publication_status','')=coalesce(e.from_status,'')
       and coalesce(a.after_state->>'publication_status','')=coalesce(e.to_status,'')
       and a.metadata->>'content_event_id'=e.id::text and a.metadata->>'request_fingerprint'=e.request_fingerprint
     )
 ) then raise exception 'CONTENT_PUBLICATION_AUDIT_BACKFILL_INCOMPLETE';end if;
end $$;

create unique index platform_content_audit_event_idx on platform_admin_audit_events((metadata->>'content_event_id')) where permission='platform.content.moderate';

create or replace function require_content_moderation_platform_audit() returns trigger language plpgsql as $$
begin
 if new.actor_role='platform' and new.source_event_key like 'content-moderation:%' and not exists(
   select 1 from platform_admin_audit_events a
   where a.source_event_key=regexp_replace(new.source_event_key,'^content-moderation:','content-moderation-audit:')
     and a.actor_id is not distinct from new.actor_id and a.permission='platform.content.moderate'
     and a.action='content_moderation.'||new.action and a.resource_type='content_'||new.resource_type and a.resource_id=new.resource_id::text
     and coalesce(a.before_state->>'moderation_status','')=coalesce(new.from_status,'')
     and coalesce(a.after_state->>'moderation_status','')=coalesce(new.to_status,'')
     and a.metadata->>'content_event_id'=new.id::text
     and coalesce(a.metadata->>'request_fingerprint','')=coalesce(new.metadata->>'request_fingerprint','')
 ) then raise exception 'CONTENT_MODERATION_PLATFORM_AUDIT_REQUIRED';end if;
 return new;
end $$;
drop trigger if exists content_moderation_platform_audit_required on content_moderation_events;
create constraint trigger content_moderation_platform_audit_required after insert on content_moderation_events deferrable initially deferred for each row execute function require_content_moderation_platform_audit();

create or replace function require_content_publication_platform_audit() returns trigger language plpgsql as $$
declare expected_key text;
begin
 if new.actor_role='platform' and (new.source_event_key like 'content-publication-review:%' or new.source_event_key like 'content-publication-appeal-review:%') then
   expected_key:=case when new.source_event_key like 'content-publication-appeal-review:%'
     then regexp_replace(new.source_event_key,'^content-publication-appeal-review:','content-publication-appeal-review-audit:')
     else regexp_replace(new.source_event_key,'^content-publication-review:','content-publication-review-audit:') end;
   if not exists(
     select 1 from platform_admin_audit_events a where a.source_event_key=expected_key
       and a.actor_id is not distinct from new.actor_id and a.permission='platform.content.moderate'
       and a.action='content_publication.'||new.action and a.resource_type='content_creation' and a.resource_id=new.creation_id::text
       and coalesce(a.before_state->>'publication_status','')=coalesce(new.from_status,'')
       and coalesce(a.after_state->>'publication_status','')=coalesce(new.to_status,'')
       and a.metadata->>'content_event_id'=new.id::text and a.metadata->>'request_fingerprint'=new.request_fingerprint
   ) then raise exception 'CONTENT_PUBLICATION_PLATFORM_AUDIT_REQUIRED';end if;
 end if;
 return new;
end $$;
drop trigger if exists content_publication_platform_audit_required on content_publication_events;
create constraint trigger content_publication_platform_audit_required after insert on content_publication_events deferrable initially deferred for each row execute function require_content_publication_platform_audit();
`;
const contentSafetyAuthorizationAuditMigration:PostgresMigration={id:"0047_content_safety_authorization_audit",checksum:createHash("sha256").update(contentSafetyAuthorizationAuditSql).digest("hex"),async up(transaction){await transaction.query(contentSafetyAuthorizationAuditSql);}};

const productReviewAuthorizationAuditSql=`
insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata,created_at)
select r.actor_id,'platform.catalog.review','product_review.'||case when r.response_payload->>'status'='active' then 'approve' else 'reject' end,
       'catalog_product',coalesce(r.product_id::text,r.response_payload->>'id'),'product-review-audit:'||r.actor_id::text||':'||r.idempotency_key::text,
       coalesce(r.response_payload->>'review_reason',''),jsonb_build_object('product_status','pending_review','review_version_status','pending'),
       jsonb_build_object('product_status',r.response_payload->>'status','review_version_status',case when r.response_payload->>'status'='active' then 'approved' else 'rejected' end),
       jsonb_build_object('request_fingerprint',r.request_fingerprint,'review_version_id',coalesce(r.response_payload#>>'{review_version,id}',r.response_payload->>'current_review_version_id'),'product_review_receipt_key',r.idempotency_key::text),r.created_at
from product_mutation_idempotency r
where r.action='review' and r.response_payload->>'status' in('active','rejected')
on conflict(source_event_key) do nothing;

insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata,created_at)
select b.actor_id,'platform.catalog.review','product_review.'||b.decision,'catalog_product',i.product_id::text,
       'product-review-batch-item-audit:'||b.id::text||':'||i.id::text,b.reason,
       jsonb_build_object('product_status','pending_review','review_version_status','pending'),
       jsonb_build_object('product_status',case when b.decision='approve' then 'active' else 'rejected' end,'review_version_status',case when b.decision='approve' then 'approved' else 'rejected' end),
       jsonb_build_object('request_fingerprint',b.request_fingerprint,'review_version_id',i.review_version_id::text,'product_review_batch_id',b.id::text,'product_review_batch_item_id',i.id::text),i.created_at
from platform_product_review_batches b join platform_product_review_batch_items i on i.batch_id=b.id
where i.status='succeeded'
on conflict(source_event_key) do nothing;

insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata,created_at)
select b.actor_id,'platform.catalog.review','product_review.batch.'||b.decision,'product_review_batch',b.id::text,
       'product-review-batch-audit:'||b.actor_id::text||':'||b.idempotency_key::text,b.reason,
       jsonb_build_object('status','running','total_count',b.total_count),
       jsonb_build_object('status',b.status,'total_count',b.total_count,'succeeded_count',b.succeeded_count,'failed_count',b.failed_count),
       jsonb_build_object('request_fingerprint',b.request_fingerprint,'product_review_batch_summary_id',b.id::text,'idempotency_key',b.idempotency_key::text),coalesce(b.completed_at,b.created_at)
from platform_product_review_batches b where b.status<>'running'
on conflict(source_event_key) do nothing;

do $$ begin
 if exists(select 1 from platform_product_review_batches where status='running') then raise exception 'PRODUCT_REVIEW_BATCH_RUNNING_BACKFILL_BLOCKED';end if;
 if exists(
   select 1 from product_mutation_idempotency r left join platform_admin_audit_events a on a.source_event_key='product-review-audit:'||r.actor_id::text||':'||r.idempotency_key::text
   where r.action='review' and r.response_payload->>'status' in('active','rejected') and not(
     a.id is not null and a.actor_id=r.actor_id and a.permission='platform.catalog.review'
     and a.action='product_review.'||case when r.response_payload->>'status'='active' then 'approve' else 'reject' end
     and a.resource_type='catalog_product' and a.resource_id=coalesce(r.product_id::text,r.response_payload->>'id')
     and a.before_state->>'product_status'='pending_review' and a.after_state->>'product_status'=r.response_payload->>'status'
     and a.metadata->>'request_fingerprint'=r.request_fingerprint
     and a.metadata->>'review_version_id'=coalesce(r.response_payload#>>'{review_version,id}',r.response_payload->>'current_review_version_id')
     and a.metadata->>'product_review_receipt_key'=r.idempotency_key::text
   )
 ) then raise exception 'PRODUCT_REVIEW_AUDIT_BACKFILL_INCOMPLETE';end if;
 if exists(
   select 1 from platform_product_review_batches b join platform_product_review_batch_items i on i.batch_id=b.id
   left join platform_admin_audit_events a on a.source_event_key='product-review-batch-item-audit:'||b.id::text||':'||i.id::text
   where i.status='succeeded' and not(
     a.id is not null and a.actor_id=b.actor_id and a.permission='platform.catalog.review' and a.action='product_review.'||b.decision
     and a.resource_type='catalog_product' and a.resource_id=i.product_id::text and a.before_state->>'product_status'='pending_review'
     and a.after_state->>'product_status'=case when b.decision='approve' then 'active' else 'rejected' end
     and a.metadata->>'request_fingerprint'=b.request_fingerprint and a.metadata->>'review_version_id'=i.review_version_id::text
     and a.metadata->>'product_review_batch_item_id'=i.id::text
   )
 ) then raise exception 'PRODUCT_REVIEW_BATCH_ITEM_AUDIT_BACKFILL_INCOMPLETE';end if;
 if exists(
   select 1 from platform_product_review_batches b left join platform_admin_audit_events a on a.source_event_key='product-review-batch-audit:'||b.actor_id::text||':'||b.idempotency_key::text
   where b.status<>'running' and not(
     a.id is not null and a.actor_id=b.actor_id and a.permission='platform.catalog.review' and a.action='product_review.batch.'||b.decision
     and a.resource_type='product_review_batch' and a.resource_id=b.id::text and a.before_state->>'status'='running' and a.after_state->>'status'=b.status
     and (a.after_state->>'total_count')::integer=b.total_count and (a.after_state->>'succeeded_count')::integer=b.succeeded_count
     and (a.after_state->>'failed_count')::integer=b.failed_count and a.metadata->>'request_fingerprint'=b.request_fingerprint
     and a.metadata->>'product_review_batch_summary_id'=b.id::text and a.metadata->>'idempotency_key'=b.idempotency_key::text
   )
 ) then raise exception 'PRODUCT_REVIEW_BATCH_AUDIT_BACKFILL_INCOMPLETE';end if;
end $$;

create unique index platform_catalog_review_receipt_audit_idx on platform_admin_audit_events(actor_id,(metadata->>'product_review_receipt_key')) where permission='platform.catalog.review' and metadata?'product_review_receipt_key';
create unique index platform_catalog_review_batch_item_audit_idx on platform_admin_audit_events((metadata->>'product_review_batch_item_id')) where permission='platform.catalog.review' and metadata?'product_review_batch_item_id';
create unique index platform_catalog_review_batch_summary_audit_idx on platform_admin_audit_events((metadata->>'product_review_batch_summary_id')) where permission='platform.catalog.review' and metadata?'product_review_batch_summary_id';

create or replace function prevent_product_review_batch_item_mutation() returns trigger language plpgsql as $$ begin raise exception 'PRODUCT_REVIEW_BATCH_ITEM_IMMUTABLE';end $$;
drop trigger if exists product_review_batch_items_immutable on platform_product_review_batch_items;
create trigger product_review_batch_items_immutable before update or delete on platform_product_review_batch_items for each row execute function prevent_product_review_batch_item_mutation();

create or replace function prevent_completed_product_review_batch_mutation() returns trigger language plpgsql as $$
begin if tg_op='DELETE' or old.status<>'running' then raise exception 'PRODUCT_REVIEW_BATCH_IMMUTABLE';end if;return new;end $$;
drop trigger if exists product_review_batches_immutable on platform_product_review_batches;
create trigger product_review_batches_immutable before update or delete on platform_product_review_batches for each row execute function prevent_completed_product_review_batch_mutation();

create or replace function require_product_review_transition_audit() returns trigger language plpgsql as $$
declare decision text;
begin
 if old.status='pending_review' and new.status in('active','rejected') then
   decision:=case when new.status='active' then 'approve' else 'reject' end;
   if not exists(
     select 1 from platform_admin_audit_events a where a.actor_id=new.reviewed_by and a.permission='platform.catalog.review'
       and a.action='product_review.'||decision and a.resource_type='catalog_product' and a.resource_id=new.id::text
       and a.before_state->>'product_status'='pending_review' and a.before_state->>'review_version_status'='pending'
       and a.after_state->>'product_status'=new.status and a.after_state->>'review_version_status'=case when decision='approve' then 'approved' else 'rejected' end
       and a.metadata->>'review_version_id'=old.current_review_version_id::text and coalesce(a.metadata->>'request_fingerprint','')~'^[0-9a-f]{64}$'
   ) then raise exception 'PRODUCT_REVIEW_PLATFORM_AUDIT_REQUIRED';end if;
 end if;
 return new;
end $$;
drop trigger if exists product_review_transition_audit_required on products;
create constraint trigger product_review_transition_audit_required after update of status on products deferrable initially deferred for each row execute function require_product_review_transition_audit();

create or replace function require_product_review_batch_item_audit() returns trigger language plpgsql as $$
declare batch platform_product_review_batches%rowtype;
begin
 if new.status='succeeded' then
   select * into batch from platform_product_review_batches where id=new.batch_id;
   if not exists(
     select 1 from platform_admin_audit_events a where a.source_event_key='product-review-batch-item-audit:'||new.batch_id::text||':'||new.id::text
       and a.actor_id=batch.actor_id and a.permission='platform.catalog.review' and a.action='product_review.'||batch.decision
       and a.resource_type='catalog_product' and a.resource_id=new.product_id::text and a.before_state->>'product_status'='pending_review'
       and a.after_state->>'product_status'=case when batch.decision='approve' then 'active' else 'rejected' end
       and a.metadata->>'review_version_id'=new.review_version_id::text and a.metadata->>'product_review_batch_item_id'=new.id::text
       and a.metadata->>'request_fingerprint'=batch.request_fingerprint
   ) then raise exception 'PRODUCT_REVIEW_BATCH_ITEM_AUDIT_REQUIRED';end if;
 end if;
 return new;
end $$;
drop trigger if exists product_review_batch_item_audit_required on platform_product_review_batch_items;
create constraint trigger product_review_batch_item_audit_required after insert on platform_product_review_batch_items deferrable initially deferred for each row execute function require_product_review_batch_item_audit();

create or replace function require_product_review_batch_summary_audit() returns trigger language plpgsql as $$
declare batch platform_product_review_batches%rowtype;
begin
 select * into batch from platform_product_review_batches where id=new.id;
 if batch.status<>'running' and not exists(
   select 1 from platform_admin_audit_events a where a.source_event_key='product-review-batch-audit:'||batch.actor_id::text||':'||batch.idempotency_key::text
     and a.actor_id=batch.actor_id and a.permission='platform.catalog.review' and a.action='product_review.batch.'||batch.decision
     and a.resource_type='product_review_batch' and a.resource_id=batch.id::text and a.before_state->>'status'='running' and a.after_state->>'status'=batch.status
     and (a.after_state->>'total_count')::integer=batch.total_count and (a.after_state->>'succeeded_count')::integer=batch.succeeded_count
     and (a.after_state->>'failed_count')::integer=batch.failed_count and a.metadata->>'request_fingerprint'=batch.request_fingerprint
     and a.metadata->>'product_review_batch_summary_id'=batch.id::text and a.metadata->>'idempotency_key'=batch.idempotency_key::text
 ) then raise exception 'PRODUCT_REVIEW_BATCH_AUDIT_REQUIRED';end if;
 return new;
end $$;
drop trigger if exists product_review_batch_audit_required on platform_product_review_batches;
create constraint trigger product_review_batch_audit_required after insert or update on platform_product_review_batches deferrable initially deferred for each row execute function require_product_review_batch_summary_audit();
`;
const productReviewAuthorizationAuditMigration:PostgresMigration={id:"0048_product_review_authorization_audit",checksum:createHash("sha256").update(productReviewAuthorizationAuditSql).digest("hex"),async up(transaction){await transaction.query(productReviewAuthorizationAuditSql);}};

const merchantStoreAuthorizationAuditSql=`
insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata,created_at)
select e.actor_id,case when e.action in('approve','reject') then 'platform.merchant.review' else 'platform.merchant.govern' end,
       'merchant_store.'||e.action,'merchant_store',e.store_id::text,'merchant-store-audit:'||e.id::text,e.reason,
       jsonb_build_object('store_status',e.from_status),jsonb_build_object('store_status',e.to_status),
       jsonb_strip_nulls(jsonb_build_object('request_fingerprint',e.request_fingerprint,'store_governance_event_id',e.id::text,
         'idempotency_key',split_part(e.source_event_key,':',3),'qualification_type',case when e.action='qualification_update' then e.metadata#>>'{after,type}' end,
         'qualification_expires_at',case when e.action='qualification_update' then e.metadata#>>'{after,expires_at}' end,'backfilled',true)),e.created_at
from store_governance_events e
on conflict(source_event_key) do nothing;

do $$ begin
 if exists(
   select 1 from store_governance_events e left join platform_admin_audit_events a on a.source_event_key='merchant-store-audit:'||e.id::text
   where not(
     a.id is not null and a.actor_id=e.actor_id
     and a.permission=case when e.action in('approve','reject') then 'platform.merchant.review' else 'platform.merchant.govern' end
     and a.action='merchant_store.'||e.action and a.resource_type='merchant_store' and a.resource_id=e.store_id::text
     and a.before_state->>'store_status'=e.from_status and a.after_state->>'store_status'=e.to_status
     and a.metadata->>'request_fingerprint'=e.request_fingerprint and a.metadata->>'store_governance_event_id'=e.id::text
     and a.metadata->>'idempotency_key'=split_part(e.source_event_key,':',3)
     and (e.action<>'qualification_update' or (
       coalesce(a.metadata->>'qualification_type','')=coalesce(e.metadata#>>'{after,type}','')
       and coalesce(a.metadata->>'qualification_expires_at','')=coalesce(e.metadata#>>'{after,expires_at}','')
     ))
   )
 ) then raise exception 'STORE_GOVERNANCE_AUDIT_BACKFILL_INCOMPLETE';end if;
end $$;

create unique index platform_merchant_store_event_audit_idx on platform_admin_audit_events((metadata->>'store_governance_event_id')) where permission in('platform.merchant.review','platform.merchant.govern') and metadata?'store_governance_event_id';

create or replace function prevent_store_governance_event_mutation() returns trigger language plpgsql as $$ begin raise exception 'STORE_GOVERNANCE_EVENT_IMMUTABLE';end $$;
drop trigger if exists store_governance_events_immutable on store_governance_events;
create trigger store_governance_events_immutable before update or delete on store_governance_events for each row execute function prevent_store_governance_event_mutation();

create or replace function require_store_governance_platform_audit() returns trigger language plpgsql as $$
declare expected_permission text;
begin
 expected_permission:=case when new.action in('approve','reject') then 'platform.merchant.review' else 'platform.merchant.govern' end;
 if not exists(
   select 1 from platform_admin_audit_events a where a.source_event_key='merchant-store-audit:'||new.id::text
     and a.actor_id=new.actor_id and a.permission=expected_permission and a.action='merchant_store.'||new.action
     and a.resource_type='merchant_store' and a.resource_id=new.store_id::text
     and a.before_state->>'store_status'=new.from_status and a.after_state->>'store_status'=new.to_status
     and a.metadata->>'request_fingerprint'=new.request_fingerprint and a.metadata->>'store_governance_event_id'=new.id::text
     and a.metadata->>'idempotency_key'=split_part(new.source_event_key,':',3)
     and (new.action<>'qualification_update' or (
       coalesce(a.metadata->>'qualification_type','')=coalesce(new.metadata#>>'{after,type}','')
       and coalesce(a.metadata->>'qualification_expires_at','')=coalesce(new.metadata#>>'{after,expires_at}','')
     ))
 ) then raise exception 'STORE_GOVERNANCE_PLATFORM_AUDIT_REQUIRED';end if;
 return new;
end $$;
drop trigger if exists store_governance_platform_audit_required on store_governance_events;
create constraint trigger store_governance_platform_audit_required after insert on store_governance_events deferrable initially deferred for each row execute function require_store_governance_platform_audit();

create or replace function require_store_status_governance_event() returns trigger language plpgsql as $$
declare expected_action text;
begin
 expected_action:=case when old.status='pending' and new.status='active' then 'approve' when old.status='pending' and new.status='rejected' then 'reject'
   when old.status='active' and new.status='disabled' then 'disable' when old.status='disabled' and new.status='active' then 'restore' end;
 if expected_action is not null and not exists(
   select 1 from store_governance_events e join platform_admin_audit_events a on a.source_event_key='merchant-store-audit:'||e.id::text
   where e.store_id=new.id and e.actor_id=new.reviewed_by and e.action=expected_action and e.from_status=old.status and e.to_status=new.status
     and e.created_at=transaction_timestamp() and a.metadata->>'store_governance_event_id'=e.id::text
 ) then raise exception 'STORE_STATUS_GOVERNANCE_EVENT_REQUIRED';end if;
 return new;
end $$;
drop trigger if exists store_status_governance_event_required on stores;
create constraint trigger store_status_governance_event_required after update of status on stores deferrable initially deferred for each row execute function require_store_status_governance_event();

create or replace function require_store_qualification_governance_event() returns trigger language plpgsql as $$
begin
 if (old.qualification_type,old.qualification_number,old.qualification_expires_at) is distinct from (new.qualification_type,new.qualification_number,new.qualification_expires_at) and not exists(
   select 1 from store_governance_events e join platform_admin_audit_events a on a.source_event_key='merchant-store-audit:'||e.id::text
   where e.store_id=new.id and e.actor_id=new.qualification_updated_by and e.action='qualification_update' and e.from_status=new.status and e.to_status=new.status
     and e.created_at=transaction_timestamp() and e.metadata#>>'{after,type}'=new.qualification_type and e.metadata#>>'{after,number}'=new.qualification_number
     and (e.metadata#>>'{after,expires_at}')::timestamptz is not distinct from new.qualification_expires_at
     and a.metadata->>'store_governance_event_id'=e.id::text
 ) then raise exception 'STORE_QUALIFICATION_GOVERNANCE_EVENT_REQUIRED';end if;
 return new;
end $$;
drop trigger if exists store_qualification_governance_event_required on stores;
create constraint trigger store_qualification_governance_event_required after update of qualification_type,qualification_number,qualification_expires_at on stores deferrable initially deferred for each row execute function require_store_qualification_governance_event();
`;
const merchantStoreAuthorizationAuditMigration:PostgresMigration={id:"0049_merchant_store_authorization_audit",checksum:createHash("sha256").update(merchantStoreAuthorizationAuditSql).digest("hex"),async up(transaction){await transaction.query(merchantStoreAuthorizationAuditSql);}};

const merchantStoreGovernancePaginationSql=`
create index stores_governance_qualification_page_idx on stores(status,qualification_expires_at desc,id desc) where qualification_expires_at is not null;
create index stores_governance_missing_qualification_page_idx on stores(updated_at desc,id desc) where status='active' and qualification_expires_at is null;
`;
const merchantStoreGovernancePaginationMigration:PostgresMigration={id:"0050_merchant_store_governance_pagination",checksum:createHash("sha256").update(merchantStoreGovernancePaginationSql).digest("hex"),async up(transaction){await transaction.query(merchantStoreGovernancePaginationSql);}};

const merchantProductVariantHardeningSql=`
do $$ begin
 if exists(select 1 from product_variants group by product_id having count(*)>500) then raise exception 'PRODUCT_VARIANT_LIMIT_EXCEEDED';end if;
end $$;
create index product_variants_product_updated_page_idx on product_variants(product_id,updated_at desc,id desc);
create or replace function enforce_product_variant_limit() returns trigger language plpgsql as $$
begin
 if tg_op='UPDATE' and old.product_id=new.product_id then return new;end if;
 perform pg_advisory_xact_lock(hashtextextended('product-variant-limit:'||new.product_id::text,0));
 if (select count(*) from product_variants where product_id=new.product_id)>=500 then raise exception 'PRODUCT_VARIANT_LIMIT_EXCEEDED';end if;
 return new;
end $$;
drop trigger if exists product_variants_limit_guard on product_variants;
create trigger product_variants_limit_guard before insert or update of product_id on product_variants for each row execute function enforce_product_variant_limit();
`;
const merchantProductVariantHardeningMigration:PostgresMigration={id:"0051_merchant_product_variant_hardening",checksum:createHash("sha256").update(merchantProductVariantHardeningSql).digest("hex"),async up(transaction){await transaction.query(merchantProductVariantHardeningSql);}};

const productCategoryAuthoritySql=`
alter table product_categories add constraint product_categories_public_payload_bounds check(
 length(btrim(name)) between 1 and 120 and length(slug) between 1 and 120 and sort_order between -1000000 and 1000000
 and jsonb_typeof(manufacturing_requirements)='object' and octet_length(manufacturing_requirements::text)<=16384
 and jsonb_typeof(coalesce(manufacturing_requirements->'allowed_materials','[]'::jsonb))='array' and jsonb_array_length(coalesce(manufacturing_requirements->'allowed_materials','[]'::jsonb))<=50
 and jsonb_typeof(coalesce(manufacturing_requirements->'allowed_processes','[]'::jsonb))='array' and jsonb_array_length(coalesce(manufacturing_requirements->'allowed_processes','[]'::jsonb))<=50
 and jsonb_typeof(coalesce(manufacturing_requirements->'required_limitations','[]'::jsonb))='array' and jsonb_array_length(coalesce(manufacturing_requirements->'required_limitations','[]'::jsonb))<=50
 and jsonb_typeof(coalesce(manufacturing_requirements->'required_quality_checks','[]'::jsonb))='array' and jsonb_array_length(coalesce(manufacturing_requirements->'required_quality_checks','[]'::jsonb))<=50
);
alter table category_attributes add constraint category_attributes_public_payload_bounds check(
 length(btrim(key)) between 1 and 80 and length(btrim(label)) between 1 and 120 and length(coalesce(unit,''))<=40
 and jsonb_typeof(options)='array' and jsonb_array_length(options)<=50 and octet_length(options::text)<=8192
 and sort_order between -1000000 and 1000000
);
do $$ begin
 if exists(select 1 from category_attributes group by category_id having count(*)>50) then raise exception 'PRODUCT_CATEGORY_ATTRIBUTE_LIMIT_EXCEEDED';end if;
 if exists(select 1 from products product left join product_categories category on category.id=product.category_id and category.status='active' and category.allows_products=true where product.status='pending_review' and category.id is null) then raise exception 'PRODUCT_CATEGORY_AUTHORITY_BACKFILL_INVALID';end if;
end $$;
update products product set category=category.name from product_categories category where category.id=product.category_id and category.status='active' and category.allows_products=true and product.category is distinct from category.name;
create index product_categories_active_product_page_idx on product_categories(sort_order,name,id) where status='active' and allows_products=true;
create or replace function enforce_product_category_attribute_limit() returns trigger language plpgsql as $$
begin
 if tg_op='UPDATE' and old.category_id=new.category_id then return new;end if;
 perform pg_advisory_xact_lock(hashtextextended('product-category-attribute-limit:'||new.category_id::text,0));
 if (select count(*) from category_attributes where category_id=new.category_id)>=50 then raise exception 'PRODUCT_CATEGORY_ATTRIBUTE_LIMIT_EXCEEDED';end if;
 return new;
end $$;
drop trigger if exists category_attributes_limit_guard on category_attributes;
create trigger category_attributes_limit_guard before insert or update of category_id on category_attributes for each row execute function enforce_product_category_attribute_limit();
create or replace function validate_product_category_authority() returns trigger language plpgsql as $$
declare authoritative_name text;
begin
 if new.category_id is null then
  if new.status='pending_review' or (tg_op='UPDATE' and new.status='active' and old.status is distinct from new.status) then raise exception 'PRODUCT_CATEGORY_REQUIRED';end if;
  return new;
 end if;
 select name into authoritative_name from product_categories where id=new.category_id and status='active' and allows_products=true for key share;
 if not found then raise exception 'PRODUCT_CATEGORY_NOT_ACTIVE';end if;
 new.category=authoritative_name;
 return new;
end $$;
drop trigger if exists products_category_authority on products;
create trigger products_category_authority before insert or update of category_id,category,status on products for each row execute function validate_product_category_authority();
`;
const productCategoryAuthorityMigration:PostgresMigration={id:"0052_product_category_authority",checksum:createHash("sha256").update(productCategoryAuthoritySql).digest("hex"),async up(transaction){await transaction.query(productCategoryAuthoritySql);}};

const merchantCatalogTaskReadAuthoritySql=`
do $$ begin
 if exists(select 1 from merchant_catalog_tasks where jsonb_typeof(result)<>'object' or octet_length(result::text)>65536) then raise exception 'CATALOG_TASK_RESULT_PAYLOAD_TOO_LARGE';end if;
end $$;
alter table merchant_catalog_tasks add constraint merchant_catalog_tasks_result_bounds check(jsonb_typeof(result)='object' and octet_length(result::text)<=65536);
alter table merchant_catalog_tasks
 add column rollback_idempotency_key uuid,
 add column rollback_request_fingerprint text,
 add column rolled_back_by uuid references profiles(id) on delete restrict,
 add column rolled_back_at timestamptz,
 add constraint merchant_catalog_tasks_rollback_receipt_shape check(
   (rollback_idempotency_key is null and rollback_request_fingerprint is null and rolled_back_by is null and rolled_back_at is null)
   or (rollback_idempotency_key is not null and rollback_request_fingerprint ~ '^[0-9a-f]{64}$' and rolled_back_by is not null and rolled_back_at is not null and status='rolled_back')
 );
create unique index merchant_catalog_tasks_rollback_idempotency_idx on merchant_catalog_tasks(store_id,rollback_idempotency_key) where rollback_idempotency_key is not null;
create index merchant_catalog_task_items_page_idx on merchant_catalog_task_items(task_id,source_row,id);
create index product_categories_active_name_idx on product_categories(name,id) where status='active' and allows_products=true;
`;
const merchantCatalogTaskReadAuthorityMigration:PostgresMigration={id:"0053_merchant_catalog_task_read_authority",checksum:createHash("sha256").update(merchantCatalogTaskReadAuthoritySql).digest("hex"),async up(transaction){await transaction.query(merchantCatalogTaskReadAuthoritySql);}};

const merchantInventoryReadPaginationSql=`
create index merchant_inventory_alert_page_idx on product_variants(id) include(product_id,stock,low_stock_threshold) where stock<=low_stock_threshold;
`;
const merchantInventoryReadPaginationMigration:PostgresMigration={id:"0054_merchant_inventory_read_pagination",checksum:createHash("sha256").update(merchantInventoryReadPaginationSql).digest("hex"),async up(transaction){await transaction.query(merchantInventoryReadPaginationSql);}};

const orderOperationsReadPaginationSql=`
create index orders_admin_created_page_idx on orders(created_at desc,id desc);
create index orders_admin_status_created_page_idx on orders(status,created_at desc,id desc);
create index order_fulfillments_order_page_idx on order_fulfillments(order_id,created_at,id);
create index order_fulfillments_store_updated_page_idx on order_fulfillments(store_id,updated_at desc,id desc) where status<>'pending_payment';
create index order_fulfillments_store_status_updated_page_idx on order_fulfillments(store_id,status,updated_at desc,id desc);
create index order_items_fulfillment_page_idx on order_items(fulfillment_id,created_at,id) where fulfillment_id is not null;
`;
const orderOperationsReadPaginationMigration:PostgresMigration={id:"0055_order_operations_read_pagination",checksum:createHash("sha256").update(orderOperationsReadPaginationSql).digest("hex"),async up(transaction){await transaction.query(orderOperationsReadPaginationSql);}};

const orderOperationsMutationReceiptSql=`
do $$begin
 if exists(select 1 from commerce_action_idempotency where jsonb_typeof(response_payload)<>'object') then raise exception 'COMMERCE_ACTION_RECEIPT_RESPONSE_INVALID' using errcode='23514';end if;
end$$;
alter table commerce_action_idempotency add constraint commerce_action_idempotency_response_object check(jsonb_typeof(response_payload)='object');
create index commerce_action_idempotency_target_idx on commerce_action_idempotency(scope,target_id,created_at desc,idempotency_key);
create or replace function prevent_commerce_action_receipt_mutation() returns trigger language plpgsql as $$begin raise exception 'COMMERCE_ACTION_RECEIPT_IMMUTABLE' using errcode='23514';end$$;
create trigger commerce_action_idempotency_immutable before update or delete on commerce_action_idempotency for each row execute function prevent_commerce_action_receipt_mutation();
`;
const orderOperationsMutationReceiptMigration:PostgresMigration={id:"0056_order_operations_mutation_receipts",checksum:createHash("sha256").update(orderOperationsMutationReceiptSql).digest("hex"),async up(transaction){await transaction.query(orderOperationsMutationReceiptSql);}};

const notificationAuthoritySql=`
do $$begin
 if exists(select 1 from notifications where length(type) not between 1 and 80 or length(title) not between 1 and 160 or length(body)>1000 or jsonb_typeof(data)<>'object' or pg_column_size(data)>16384) then raise exception 'NOTIFICATION_PAYLOAD_INVALID' using errcode='23514';end if;
end$$;
update notifications set read_at=created_at where is_read and read_at is null;
update notifications set read_at=null where not is_read and read_at is not null;
alter table notifications add constraint notifications_display_shape check(length(type) between 1 and 80 and length(title) between 1 and 160 and length(body)<=1000 and jsonb_typeof(data)='object' and pg_column_size(data)<=16384);
alter table notifications add constraint notifications_read_state check((is_read and read_at is not null) or (not is_read and read_at is null));
create index notifications_user_unread_idx on notifications(user_id,created_at desc,id desc) where not is_read;
alter table notification_preferences add column version bigint not null default 1;
alter table notification_preferences add constraint notification_preferences_version_positive check(version>=1);
`;
const notificationAuthorityMigration:PostgresMigration={id:"0057_notification_read_write_authority",checksum:createHash("sha256").update(notificationAuthoritySql).digest("hex"),async up(transaction){await transaction.query(notificationAuthoritySql);}};

const notificationOutboxDeliverySql=`
do $$begin
 if exists(select 1 from commerce_outbox where length(event_key) not between 1 and 500 or length(event_type) not between 1 and 120 or length(aggregate_type) not between 1 and 80 or jsonb_typeof(payload)<>'object' or pg_column_size(payload)>32768 or attempt_count<0 or attempt_count>10 or length(coalesce(lease_owner,''))>120 or length(coalesce(last_error,''))>500) then raise exception 'NOTIFICATION_OUTBOX_LEGACY_SHAPE_INVALID' using errcode='23514';end if;
end$$;
alter table commerce_outbox add column delivery_outcome text,add column delivery_worker text,add column dead_at timestamptz;
alter table commerce_outbox drop constraint commerce_outbox_status_check;
alter table commerce_outbox add constraint commerce_outbox_status_check check(status in ('pending','processing','sent','failed','dead'));
update commerce_outbox set status='failed',lease_owner=null,lease_until=null,last_error=coalesce(last_error,'NOTIFICATION_OUTBOX_LEGACY_PROCESSING_RECOVERED'),available_at=now() where status='processing';
update commerce_outbox set delivery_outcome='delivered',delivery_worker='legacy' where status='sent';
update commerce_outbox set status='dead',delivery_outcome='dead_letter',delivery_worker='migration',dead_at=now(),last_error=coalesce(last_error,'NOTIFICATION_OUTBOX_ATTEMPTS_EXHAUSTED') where status in ('pending','failed') and attempt_count>=10;
alter table commerce_outbox add constraint commerce_outbox_payload_bounds check(length(event_key) between 1 and 500 and length(event_type) between 1 and 120 and length(aggregate_type) between 1 and 80 and jsonb_typeof(payload)='object' and pg_column_size(payload)<=32768 and attempt_count between 0 and 10 and length(coalesce(lease_owner,''))<=120 and length(coalesce(delivery_worker,''))<=120 and length(coalesce(last_error,''))<=500);
alter table commerce_outbox add constraint commerce_outbox_delivery_outcome check(delivery_outcome is null or delivery_outcome in ('delivered','deduplicated','suppressed_preference','dead_letter'));
alter table commerce_outbox add constraint commerce_outbox_delivery_state check(
 (status='processing' and lease_owner is not null and lease_until is not null and delivery_worker is null and sent_at is null and dead_at is null and delivery_outcome is null)
 or (status in ('pending','failed') and lease_owner is null and lease_until is null and delivery_worker is null and sent_at is null and dead_at is null and delivery_outcome is null)
 or (status='sent' and lease_owner is null and lease_until is null and delivery_worker is not null and sent_at is not null and dead_at is null and delivery_outcome in ('delivered','deduplicated','suppressed_preference') and last_error is null)
 or (status='dead' and lease_owner is null and lease_until is null and delivery_worker is not null and sent_at is null and dead_at is not null and delivery_outcome='dead_letter' and last_error is not null)
);
drop index commerce_outbox_pending_idx;
create index commerce_outbox_dispatch_idx on commerce_outbox(event_type,available_at,created_at,id) where status in ('pending','failed');
create index commerce_outbox_expired_lease_idx on commerce_outbox(lease_until,id) where status='processing';
`;
const notificationOutboxDeliveryMigration:PostgresMigration={id:"0058_notification_outbox_delivery_authority",checksum:createHash("sha256").update(notificationOutboxDeliverySql).digest("hex"),async up(transaction){await transaction.query(notificationOutboxDeliverySql);}};

const ownedCollectionsAuthoritySql=`
do $$begin
 if exists(select 1 from creation_projects where jsonb_typeof(payload)<>'object' or pg_column_size(payload)>65536 or length(coalesce(title,''))>120) then raise exception 'CONTENT_CREATION_PAYLOAD_INVALID' using errcode='23514';end if;
end$$;
alter table creation_projects add constraint creation_projects_private_payload_bounds check(jsonb_typeof(payload)='object' and pg_column_size(payload)<=65536 and length(coalesce(title,''))<=120);
create index product_favorites_owner_created_page_idx on product_favorites(user_id,created_at desc,product_id desc);
create table content_favorite_mutation_receipts(
 user_id uuid not null references profiles(id) on delete restrict,
 idempotency_key uuid not null,
 product_id uuid not null,
 active boolean not null,
 request_fingerprint text not null,
 response_payload jsonb not null,
 created_at timestamptz not null default now(),
 primary key(user_id,idempotency_key),
 constraint content_favorite_receipt_shape check(
   request_fingerprint ~ '^[0-9a-f]{64}$' and jsonb_typeof(response_payload)='object' and pg_column_size(response_payload)<=2048
   and response_payload->>'product_id'=product_id::text
   and (response_payload->>'active')::boolean=active
   and ((active and response_payload->>'created_at' is not null) or (not active and response_payload->'created_at'='null'::jsonb))
 )
);
create index content_favorite_receipts_product_idx on content_favorite_mutation_receipts(user_id,product_id,created_at desc,idempotency_key);
alter table content_favorite_mutation_receipts enable row level security;
create policy content_favorite_mutation_receipts_owner on content_favorite_mutation_receipts using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
create or replace function prevent_content_favorite_receipt_mutation() returns trigger language plpgsql as $$begin raise exception 'CONTENT_FAVORITE_RECEIPT_IMMUTABLE' using errcode='23514';end$$;
create trigger content_favorite_mutation_receipts_immutable before update or delete on content_favorite_mutation_receipts for each row execute function prevent_content_favorite_receipt_mutation();
`;
const ownedCollectionsAuthorityMigration:PostgresMigration={id:"0059_owned_collections_authority",checksum:createHash("sha256").update(ownedCollectionsAuthoritySql).digest("hex"),async up(transaction){await transaction.query(ownedCollectionsAuthoritySql);}};

const checkoutCollectionsAuthoritySql=`
do $$begin
 if exists(select 1 from addresses group by user_id having count(*)>20) then raise exception 'ADDRESS_COLLECTION_LIMIT_BACKFILL_EXCEEDED' using errcode='23514';end if;
 if exists(select 1 from cart_items group by user_id having count(*)>50) then raise exception 'CART_COLLECTION_LIMIT_BACKFILL_EXCEEDED' using errcode='23514';end if;
 if exists(select 1 from addresses where length(btrim(recipient)) not between 1 and 80 or length(btrim(phone)) not between 1 and 40 or length(province)>80 or length(city)>80 or length(district)>80 or length(btrim(detail)) not between 1 and 300) then raise exception 'ADDRESS_FIELD_BOUNDS_BACKFILL_INVALID' using errcode='23514';end if;
 if exists(select 1 from cart_items where jsonb_typeof(customization)<>'object' or pg_column_size(customization)>16384) then raise exception 'CART_CUSTOMIZATION_BACKFILL_INVALID' using errcode='23514';end if;
end$$;
alter table addresses add constraint addresses_checkout_field_bounds check(length(btrim(recipient)) between 1 and 80 and length(btrim(phone)) between 1 and 40 and length(province)<=80 and length(city)<=80 and length(district)<=80 and length(btrim(detail)) between 1 and 300);
alter table cart_items add constraint cart_items_checkout_customization_bounds check(jsonb_typeof(customization)='object' and pg_column_size(customization)<=16384);
create index addresses_owner_checkout_idx on addresses(user_id,is_default desc,updated_at desc,id desc);
create index cart_items_owner_checkout_idx on cart_items(user_id,updated_at desc,id desc);
create or replace function enforce_address_collection_limit() returns trigger language plpgsql as $$begin
 perform pg_advisory_xact_lock(hashtextextended('address:'||new.user_id::text,0));
 if (select count(*) from addresses where user_id=new.user_id)>=20 then raise exception 'ADDRESS_COLLECTION_LIMIT_EXCEEDED' using errcode='23514';end if;
 return new;
end$$;
create trigger addresses_collection_limit before insert on addresses for each row execute function enforce_address_collection_limit();
create or replace function enforce_cart_collection_limit() returns trigger language plpgsql as $$begin
 perform pg_advisory_xact_lock(hashtextextended('cart-limit:'||new.user_id::text,0));
 if (select count(*) from cart_items where user_id=new.user_id)>=50 then raise exception 'CART_COLLECTION_LIMIT_EXCEEDED' using errcode='23514';end if;
 return new;
end$$;
create trigger cart_items_collection_limit before insert on cart_items for each row execute function enforce_cart_collection_limit();
`;
const checkoutCollectionsAuthorityMigration:PostgresMigration={id:"0060_checkout_collections_authority",checksum:createHash("sha256").update(checkoutCollectionsAuthoritySql).digest("hex"),async up(transaction){await transaction.query(checkoutCollectionsAuthoritySql);}};

const afterSalesIdempotencyAuthoritySql=`
do $$begin
 if exists(select 1 from after_sale_idempotency group by actor_id,idempotency_key having count(*)>1) then raise exception 'AFTER_SALE_IDEMPOTENCY_ACCOUNT_KEY_DUPLICATE' using errcode='23514';end if;
end$$;
create unique index after_sale_idempotency_actor_key_idx on after_sale_idempotency(actor_id,idempotency_key);
`;
const afterSalesIdempotencyAuthorityMigration:PostgresMigration={id:"0061_after_sales_idempotency_authority",checksum:createHash("sha256").update(afterSalesIdempotencyAuthoritySql).digest("hex"),async up(transaction){await transaction.query(afterSalesIdempotencyAuthoritySql);}};

const afterSaleMessageReadAuthoritySql=`
create table after_sale_message_read_authority(
 request_id uuid not null references after_sale_requests(id) on delete cascade,
 user_id uuid not null references profiles(id) on delete cascade,
 reader_role text not null check(reader_role in('consumer','merchant','platform')),
 last_read_message_id uuid not null,
 last_read_message_created_at timestamptz not null,
 updated_at timestamptz not null default now(),
 primary key(request_id,user_id,reader_role)
);
create index after_sale_message_read_authority_user_idx on after_sale_message_read_authority(user_id,updated_at desc,request_id,reader_role);
create or replace function validate_after_sale_message_read_target() returns trigger language plpgsql as $$declare authoritative_created_at timestamptz;begin
 select m.created_at into authoritative_created_at
 from after_sale_messages m join after_sale_requests r on r.id=m.request_id
 where m.request_id=new.request_id and m.id=new.last_read_message_id
   and ((new.reader_role='consumer' and r.user_id=new.user_id and m.audience='participants' and exists(select 1 from account_roles ar where ar.user_id=new.user_id and ar.role='consumer' and ar.active))
     or (new.reader_role='merchant' and m.audience in('participants','merchant_platform') and exists(select 1 from account_roles ar where ar.user_id=new.user_id and ar.role in('merchant','admin') and ar.active) and exists(select 1 from stores s where s.id=r.store_id and s.owner_id=new.user_id and s.status='active'))
     or (new.reader_role='platform' and exists(select 1 from account_roles ar where ar.user_id=new.user_id and ar.role='admin' and ar.active)));
 if authoritative_created_at is null or authoritative_created_at<>new.last_read_message_created_at then raise exception 'AFTER_SALE_MESSAGE_READ_TARGET_INVALID' using errcode='23514';end if;
 if tg_op='UPDATE' and old.last_read_message_id is not null and (new.last_read_message_created_at,new.last_read_message_id)<(old.last_read_message_created_at,old.last_read_message_id) then raise exception 'AFTER_SALE_MESSAGE_READ_REGRESSION' using errcode='23514';end if;
 return new;
end$$;
create trigger after_sale_message_read_authority_exact_target before insert or update of request_id,user_id,reader_role,last_read_message_id,last_read_message_created_at on after_sale_message_read_authority for each row execute function validate_after_sale_message_read_target();
`;
const afterSaleMessageReadAuthorityMigration:PostgresMigration={id:"0062_after_sale_message_read_authority",checksum:createHash("sha256").update(afterSaleMessageReadAuthoritySql).digest("hex"),async up(transaction){await transaction.query(afterSaleMessageReadAuthoritySql);}};

const aiDisplayAdmissionAuthoritySql=`
alter table ai_display_sessions add column idempotency_key uuid;
alter table ai_display_sessions add column request_fingerprint text;
update ai_display_sessions set idempotency_key=id,request_fingerprint=repeat('0',64) where idempotency_key is null or request_fingerprint is null;
alter table ai_display_sessions alter column idempotency_key set not null;
alter table ai_display_sessions alter column request_fingerprint set not null;
alter table ai_display_sessions add constraint ai_display_request_fingerprint_shape check(request_fingerprint~'^[0-9a-f]{64}$');
create unique index ai_display_session_idempotency_idx on ai_display_sessions(user_id,idempotency_key);
create or replace function validate_ai_display_generation_bindings() returns trigger language plpgsql as $$declare binding record;begin
 if jsonb_typeof(new.generation_ids)<>'object' or exists(select 1 from jsonb_object_keys(new.generation_ids) key where key not in('front','side','back')) then raise exception 'AI_DISPLAY_BINDING_SHAPE_INVALID' using errcode='23514';end if;
 if (select count(*) from jsonb_each_text(new.generation_ids))<>(select count(distinct value) from jsonb_each_text(new.generation_ids)) then raise exception 'AI_DISPLAY_BINDING_DUPLICATE' using errcode='23514';end if;
 for binding in select key,value from jsonb_each_text(new.generation_ids) loop
  if binding.value!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' or not exists(select 1 from ai_generation_jobs j where j.id=binding.value::uuid and j.user_id=new.user_id and j.kind='scene') then raise exception 'AI_DISPLAY_BINDING_TARGET_INVALID' using errcode='23514';end if;
 end loop;
 return new;
end$$;
create trigger ai_display_generation_bindings_exact before insert or update of user_id,generation_ids on ai_display_sessions for each row execute function validate_ai_display_generation_bindings();
`;
const aiDisplayAdmissionAuthorityMigration:PostgresMigration={id:"0063_ai_display_admission_authority",checksum:createHash("sha256").update(aiDisplayAdmissionAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiDisplayAdmissionAuthoritySql);}};

const aiDesignGenerationAuthoritySql=`
do $$begin
 if exists(select 1 from ai_design_sessions s where nullif(s.final_design->>'activeGenerationId','') is not null and case when s.final_design->>'activeGenerationId'~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then not exists(select 1 from ai_generation_jobs j where j.id=(s.final_design->>'activeGenerationId')::uuid and j.user_id=s.user_id and j.kind='product') else true end) then raise exception 'AI_DESIGN_GENERATION_EXISTING_BINDING_INVALID' using errcode='23514';end if;
end$$;
create or replace function validate_ai_design_generation_binding() returns trigger language plpgsql as $$declare active_id text;begin
 active_id=nullif(new.final_design->>'activeGenerationId','');
 if active_id is not null then
  if active_id!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then raise exception 'AI_DESIGN_GENERATION_BINDING_INVALID' using errcode='23514';end if;
  if not exists(select 1 from ai_generation_jobs j where j.id=active_id::uuid and j.user_id=new.user_id and j.kind='product') then raise exception 'AI_DESIGN_GENERATION_BINDING_TARGET_INVALID' using errcode='23514';end if;
 end if;
 if new.final_design->>'status'='generating' and active_id is null then raise exception 'AI_DESIGN_GENERATION_BINDING_REQUIRED' using errcode='23514';end if;
 return new;
end$$;
create trigger ai_design_generation_binding_exact before insert or update of user_id,final_design on ai_design_sessions for each row execute function validate_ai_design_generation_binding();
create table ai_design_generation_receipts(
 idempotency_key uuid primary key,
 user_id uuid not null references profiles(id) on delete restrict,
 session_id uuid not null references ai_design_sessions(id) on delete restrict,
 expected_session_version integer not null check(expected_session_version>=1),
 result_session_version integer not null check(result_session_version=expected_session_version+1),
 strategy_id text not null,
 strategy jsonb not null check(jsonb_typeof(strategy)='object' and strategy->>'id'=strategy_id),
 request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),
 generation_input_fingerprint text not null check(generation_input_fingerprint~'^[0-9a-f]{64}$'),
 created_at timestamptz not null default now(),
 unique(session_id,expected_session_version)
);
create index ai_design_generation_receipt_user_idx on ai_design_generation_receipts(user_id,created_at desc,idempotency_key);
create or replace function validate_ai_design_generation_receipt() returns trigger language plpgsql as $$begin
 if not exists(select 1 from ai_design_sessions s where s.id=new.session_id and s.user_id=new.user_id and s.version=new.result_session_version and s.final_design->>'activeGenerationId'=new.idempotency_key::text and s.final_design->>'pendingStrategyId'=new.strategy_id) then raise exception 'AI_DESIGN_GENERATION_RECEIPT_SESSION_INVALID' using errcode='23514';end if;
 if not exists(select 1 from ai_generation_jobs j where j.id=new.idempotency_key and j.user_id=new.user_id and j.kind='product' and j.input_fingerprint=new.generation_input_fingerprint) then raise exception 'AI_DESIGN_GENERATION_RECEIPT_JOB_INVALID' using errcode='23514';end if;
 return new;
end$$;
create trigger ai_design_generation_receipt_exact before insert on ai_design_generation_receipts for each row execute function validate_ai_design_generation_receipt();
create trigger ai_design_generation_receipt_immutable before update or delete on ai_design_generation_receipts for each row execute function prevent_ai_evidence_delete();
alter table ai_design_generation_receipts enable row level security;
create policy ai_design_generation_receipts_owner on ai_design_generation_receipts using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
`;
const aiDesignGenerationAuthorityMigration:PostgresMigration={id:"0064_ai_design_generation_authority",checksum:createHash("sha256").update(aiDesignGenerationAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiDesignGenerationAuthoritySql);}};

const aiDesignRetryAuthoritySql=`
create table ai_design_generation_retry_receipts(
 idempotency_key uuid primary key,
 user_id uuid not null references profiles(id) on delete restrict,
 session_id uuid not null references ai_design_sessions(id) on delete restrict,
 generation_id uuid not null references ai_generation_jobs(id) on delete restrict,
 expected_session_version integer not null check(expected_session_version>=1),
 result_session_version integer not null check(result_session_version=expected_session_version+1),
 expected_price_version text not null,
 reserved_attempt_count integer not null check(reserved_attempt_count>=2),
 request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),
 created_at timestamptz not null default now(),
 unique(session_id,expected_session_version)
);
create index ai_design_generation_retry_receipt_user_idx on ai_design_generation_retry_receipts(user_id,created_at desc,idempotency_key);
create or replace function validate_ai_design_generation_retry_receipt() returns trigger language plpgsql as $$begin
 if not exists(select 1 from ai_design_sessions s where s.id=new.session_id and s.user_id=new.user_id and s.version=new.result_session_version and s.final_design->>'activeGenerationId'=new.generation_id::text and s.final_design->>'status'='generating') then raise exception 'AI_DESIGN_RETRY_RECEIPT_SESSION_INVALID' using errcode='23514';end if;
 if not exists(select 1 from ai_generation_jobs j where j.id=new.generation_id and j.user_id=new.user_id and j.kind='product' and j.billing_price_version=new.expected_price_version and j.status='queued') then raise exception 'AI_DESIGN_RETRY_RECEIPT_JOB_INVALID' using errcode='23514';end if;
 if not exists(select 1 from ai_credit_reservations r where r.generation_id=new.generation_id and r.user_id=new.user_id and r.attempt_count=new.reserved_attempt_count and r.price_version=new.expected_price_version and r.status='reserved') then raise exception 'AI_DESIGN_RETRY_RECEIPT_RESERVATION_INVALID' using errcode='23514';end if;
 return new;
end$$;
create trigger ai_design_generation_retry_receipt_exact before insert on ai_design_generation_retry_receipts for each row execute function validate_ai_design_generation_retry_receipt();
create trigger ai_design_generation_retry_receipt_immutable before update or delete on ai_design_generation_retry_receipts for each row execute function prevent_ai_evidence_delete();
alter table ai_design_generation_retry_receipts enable row level security;
create policy ai_design_generation_retry_receipts_owner on ai_design_generation_retry_receipts using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
`;
const aiDesignRetryAuthorityMigration:PostgresMigration={id:"0065_ai_design_retry_authority",checksum:createHash("sha256").update(aiDesignRetryAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiDesignRetryAuthoritySql);}};

const aiDesignApplyAuthoritySql=`
do $$begin
 if exists(select 1 from ai_design_sessions s where (s.status='completed' or s.final_design->>'status'='completed') and (s.status<>'completed' or s.current_stage<>'completed' or s.final_design->>'status'<>'completed' or nullif(s.final_design->>'activeGenerationId','') is not null or case when s.final_design->>'appliedGenerationId'~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' and s.final_design->>'generationId'=s.final_design->>'appliedGenerationId' then not exists(select 1 from ai_generation_jobs j where j.id=(s.final_design->>'appliedGenerationId')::uuid and j.user_id=s.user_id and j.kind='product' and j.status='completed' and j.image_url=s.final_design->>'imageUrl') or not exists(select 1 from ai_design_generation_receipts r where r.user_id=s.user_id and r.session_id=s.id and r.idempotency_key=(s.final_design->>'appliedGenerationId')::uuid) else true end)) then raise exception 'AI_DESIGN_APPLY_EXISTING_BINDING_INVALID' using errcode='23514';end if;
end$$;
create or replace function validate_ai_design_apply_binding() returns trigger language plpgsql as $$declare applied_id text;generation_id text;begin
 if new.status='completed' or new.final_design->>'status'='completed' then
  applied_id=nullif(new.final_design->>'appliedGenerationId','');generation_id=nullif(new.final_design->>'generationId','');
  if new.status<>'completed' or new.current_stage<>'completed' or new.final_design->>'status'<>'completed' or applied_id is null or generation_id is distinct from applied_id or applied_id!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' or nullif(new.final_design->>'activeGenerationId','') is not null then raise exception 'AI_DESIGN_APPLY_BINDING_INVALID' using errcode='23514';end if;
  if not exists(select 1 from ai_generation_jobs j where j.id=applied_id::uuid and j.user_id=new.user_id and j.kind='product' and j.status='completed' and j.image_url=new.final_design->>'imageUrl') then raise exception 'AI_DESIGN_APPLY_BINDING_TARGET_INVALID' using errcode='23514';end if;
  if not exists(select 1 from ai_design_generation_receipts r where r.user_id=new.user_id and r.session_id=new.id and r.idempotency_key=applied_id::uuid) then raise exception 'AI_DESIGN_APPLY_BINDING_ORIGIN_INVALID' using errcode='23514';end if;
 end if;
 return new;
end$$;
create trigger ai_design_apply_binding_exact before insert or update of user_id,status,current_stage,final_design on ai_design_sessions for each row execute function validate_ai_design_apply_binding();
create table ai_design_generation_apply_receipts(
 idempotency_key uuid not null,
 user_id uuid not null references profiles(id) on delete restrict,
 session_id uuid not null references ai_design_sessions(id) on delete restrict,
 generation_id uuid not null references ai_generation_jobs(id) on delete restrict,
 expected_session_version integer not null check(expected_session_version>=1),
 result_session_version integer not null check(result_session_version=expected_session_version+1),
 generation_image_url text not null,
 generation_completed_at timestamptz not null,
 request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),
 created_at timestamptz not null default now(),
 primary key(user_id,idempotency_key),
 unique(session_id,expected_session_version)
);
create index ai_design_generation_apply_receipt_user_idx on ai_design_generation_apply_receipts(user_id,created_at desc,idempotency_key);
create or replace function validate_ai_design_generation_apply_receipt() returns trigger language plpgsql as $$begin
 if not exists(select 1 from ai_design_sessions s where s.id=new.session_id and s.user_id=new.user_id and s.version=new.result_session_version and s.status='completed' and s.current_stage='completed' and s.final_design->>'status'='completed' and s.final_design->>'appliedGenerationId'=new.generation_id::text and s.final_design->>'generationId'=new.generation_id::text and s.final_design->>'imageUrl'=new.generation_image_url and nullif(s.final_design->>'activeGenerationId','') is null) then raise exception 'AI_DESIGN_APPLY_RECEIPT_SESSION_INVALID' using errcode='23514';end if;
 if not exists(select 1 from ai_generation_jobs j where j.id=new.generation_id and j.user_id=new.user_id and j.kind='product' and j.status='completed' and j.image_url=new.generation_image_url and j.completed_at=new.generation_completed_at) then raise exception 'AI_DESIGN_APPLY_RECEIPT_JOB_INVALID' using errcode='23514';end if;
 if not exists(select 1 from ai_design_generation_receipts r where r.user_id=new.user_id and r.session_id=new.session_id and r.idempotency_key=new.generation_id) then raise exception 'AI_DESIGN_APPLY_RECEIPT_ORIGIN_INVALID' using errcode='23514';end if;
 return new;
end$$;
create trigger ai_design_generation_apply_receipt_exact before insert on ai_design_generation_apply_receipts for each row execute function validate_ai_design_generation_apply_receipt();
create trigger ai_design_generation_apply_receipt_immutable before update or delete on ai_design_generation_apply_receipts for each row execute function prevent_ai_evidence_delete();
alter table ai_design_generation_apply_receipts enable row level security;
create policy ai_design_generation_apply_receipts_owner on ai_design_generation_apply_receipts using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
`;
const aiDesignApplyAuthorityMigration:PostgresMigration={id:"0066_ai_design_apply_authority",checksum:createHash("sha256").update(aiDesignApplyAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiDesignApplyAuthoritySql);}};

const aiDesignCancelAuthoritySql=`
create or replace function validate_ai_design_cancel_binding() returns trigger language plpgsql as $$declare cancelled_id text;expected_job_status text;begin
 if new.final_design->>'status' in ('cancelling','cancelled') then
  cancelled_id=nullif(new.final_design->>'cancelledGenerationId','');expected_job_status=case when new.final_design->>'status'='cancelled' then 'cancelled' else 'cancel_requested' end;
  if cancelled_id is null or cancelled_id!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' or (new.final_design->>'status'='cancelled' and nullif(new.final_design->>'activeGenerationId','') is not null) or (new.final_design->>'status'='cancelling' and new.final_design->>'activeGenerationId' is distinct from cancelled_id) then raise exception 'AI_DESIGN_CANCEL_BINDING_INVALID' using errcode='23514';end if;
  if not exists(select 1 from ai_generation_jobs j where j.id=cancelled_id::uuid and j.user_id=new.user_id and j.kind='product' and j.status=expected_job_status) then raise exception 'AI_DESIGN_CANCEL_BINDING_TARGET_INVALID' using errcode='23514';end if;
  if not exists(select 1 from ai_design_generation_receipts r where r.user_id=new.user_id and r.session_id=new.id and r.idempotency_key=cancelled_id::uuid) then raise exception 'AI_DESIGN_CANCEL_BINDING_ORIGIN_INVALID' using errcode='23514';end if;
 end if;
 return new;
end$$;
create trigger ai_design_cancel_binding_exact before insert or update of user_id,final_design on ai_design_sessions for each row execute function validate_ai_design_cancel_binding();
create table ai_design_generation_cancel_receipts(
 idempotency_key uuid not null,
 user_id uuid not null references profiles(id) on delete restrict,
 session_id uuid not null references ai_design_sessions(id) on delete restrict,
 generation_id uuid not null references ai_generation_jobs(id) on delete restrict,
 expected_session_version integer not null check(expected_session_version>=1),
 result_session_version integer not null check(result_session_version=expected_session_version+1),
 result_generation_status text not null check(result_generation_status in ('cancel_requested','cancelled')),
 result_session_status text not null check(result_session_status in ('cancelling','cancelled')),
 request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),
 created_at timestamptz not null default now(),
 primary key(user_id,idempotency_key),
 unique(session_id,expected_session_version),
 check((result_generation_status='cancelled')=(result_session_status='cancelled'))
);
create index ai_design_generation_cancel_receipt_user_idx on ai_design_generation_cancel_receipts(user_id,created_at desc,idempotency_key);
create or replace function validate_ai_design_generation_cancel_receipt() returns trigger language plpgsql as $$begin
 if not exists(select 1 from ai_design_sessions s where s.id=new.session_id and s.user_id=new.user_id and s.version=new.result_session_version and s.final_design->>'cancelledGenerationId'=new.generation_id::text and s.final_design->>'status'=new.result_session_status and case when new.result_session_status='cancelled' then nullif(s.final_design->>'activeGenerationId','') is null else s.final_design->>'activeGenerationId'=new.generation_id::text end) then raise exception 'AI_DESIGN_CANCEL_RECEIPT_SESSION_INVALID' using errcode='23514';end if;
 if not exists(select 1 from ai_generation_jobs j where j.id=new.generation_id and j.user_id=new.user_id and j.kind='product' and j.status=new.result_generation_status) then raise exception 'AI_DESIGN_CANCEL_RECEIPT_JOB_INVALID' using errcode='23514';end if;
 if not exists(select 1 from ai_design_generation_receipts r where r.user_id=new.user_id and r.session_id=new.session_id and r.idempotency_key=new.generation_id) then raise exception 'AI_DESIGN_CANCEL_RECEIPT_ORIGIN_INVALID' using errcode='23514';end if;
 return new;
end$$;
create trigger ai_design_generation_cancel_receipt_exact before insert on ai_design_generation_cancel_receipts for each row execute function validate_ai_design_generation_cancel_receipt();
create trigger ai_design_generation_cancel_receipt_immutable before update or delete on ai_design_generation_cancel_receipts for each row execute function prevent_ai_evidence_delete();
alter table ai_design_generation_cancel_receipts enable row level security;
create policy ai_design_generation_cancel_receipts_owner on ai_design_generation_cancel_receipts using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
`;
const aiDesignCancelAuthorityMigration:PostgresMigration={id:"0067_ai_design_cancel_authority",checksum:createHash("sha256").update(aiDesignCancelAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiDesignCancelAuthoritySql);}};

const aiDesignResetAuthoritySql=`
create table ai_design_session_reset_receipts(
 idempotency_key uuid not null,
 user_id uuid not null references profiles(id) on delete restrict,
 session_id uuid not null references ai_design_sessions(id) on delete restrict,
 previous_generation_id uuid references ai_generation_jobs(id) on delete restrict,
 previous_generation_status text,
 expected_session_version integer not null check(expected_session_version>=1),
 result_session_version integer not null check(result_session_version=expected_session_version+1),
 request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),
 created_at timestamptz not null default now(),
 primary key(user_id,idempotency_key),
 unique(session_id,expected_session_version),
 check((previous_generation_id is null)=(previous_generation_status is null)),
 check(previous_generation_status is null or previous_generation_status in('completed','failed','cancelled'))
);
create index ai_design_session_reset_receipt_user_idx on ai_design_session_reset_receipts(user_id,created_at desc,idempotency_key);
create or replace function validate_ai_design_session_reset_receipt() returns trigger language plpgsql as $$begin
 if not exists(select 1 from ai_design_sessions s where s.id=new.session_id and s.user_id=new.user_id and s.version=new.result_session_version and s.status='active' and s.current_stage='strategy_generation' and s.final_design='{}'::jsonb) then raise exception 'AI_DESIGN_RESET_RECEIPT_SESSION_INVALID' using errcode='23514';end if;
 if new.previous_generation_id is not null and not exists(select 1 from ai_generation_jobs j where j.id=new.previous_generation_id and j.user_id=new.user_id and j.kind='product' and j.status=new.previous_generation_status) then raise exception 'AI_DESIGN_RESET_RECEIPT_JOB_INVALID' using errcode='23514';end if;
 if new.previous_generation_id is not null and not exists(select 1 from ai_design_generation_receipts r where r.user_id=new.user_id and r.session_id=new.session_id and r.idempotency_key=new.previous_generation_id) then raise exception 'AI_DESIGN_RESET_RECEIPT_ORIGIN_INVALID' using errcode='23514';end if;
 return new;
end$$;
create trigger ai_design_session_reset_receipt_exact before insert on ai_design_session_reset_receipts for each row execute function validate_ai_design_session_reset_receipt();
create trigger ai_design_session_reset_receipt_immutable before update or delete on ai_design_session_reset_receipts for each row execute function prevent_ai_evidence_delete();
create or replace function validate_ai_design_reset_transition() returns trigger language plpgsql as $$begin
 if old.final_design<>'{}'::jsonb and new.final_design='{}'::jsonb then
  if new.status<>'active' or new.current_stage<>'strategy_generation' or new.version<>old.version+1 then raise exception 'AI_DESIGN_RESET_TRANSITION_INVALID' using errcode='23514';end if;
  if not exists(select 1 from ai_design_session_reset_receipts r where r.user_id=new.user_id and r.session_id=new.id and r.expected_session_version=old.version and r.result_session_version=new.version) then raise exception 'AI_DESIGN_RESET_RECEIPT_REQUIRED' using errcode='23514';end if;
 end if;
 return new;
end$$;
create constraint trigger ai_design_reset_transition_exact after update of user_id,status,current_stage,final_design,version on ai_design_sessions deferrable initially deferred for each row execute function validate_ai_design_reset_transition();
alter table ai_design_session_reset_receipts enable row level security;
create policy ai_design_session_reset_receipts_owner on ai_design_session_reset_receipts using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
`;
const aiDesignResetAuthorityMigration:PostgresMigration={id:"0068_ai_design_reset_authority",checksum:createHash("sha256").update(aiDesignResetAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiDesignResetAuthoritySql);}};

const aiDesignIntentAuthoritySql=`
create table ai_design_intent_receipts(
 idempotency_key uuid not null,
 user_id uuid not null references profiles(id) on delete restrict,
 session_id uuid not null references ai_design_sessions(id) on delete restrict,
 expected_session_version integer not null check(expected_session_version>=1),
 result_session_version integer not null check(result_session_version=expected_session_version+1),
 result_intent jsonb not null check(jsonb_typeof(result_intent)='object'),
 request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),
 created_at timestamptz not null default now(),
 primary key(user_id,idempotency_key),
 unique(session_id,expected_session_version)
);
create index ai_design_intent_receipt_user_idx on ai_design_intent_receipts(user_id,created_at desc,idempotency_key);
create or replace function validate_ai_design_intent_receipt() returns trigger language plpgsql as $$begin
 if not exists(select 1 from ai_design_sessions s where s.id=new.session_id and s.user_id=new.user_id and s.version=new.result_session_version and s.status='active' and s.current_stage='strategy_generation' and s.intent=new.result_intent and s.strategies='[]'::jsonb and s.final_design='{}'::jsonb) then raise exception 'AI_DESIGN_INTENT_RECEIPT_SESSION_INVALID' using errcode='23514';end if;
 return new;
end$$;
create trigger ai_design_intent_receipt_exact before insert on ai_design_intent_receipts for each row execute function validate_ai_design_intent_receipt();
create trigger ai_design_intent_receipt_immutable before update or delete on ai_design_intent_receipts for each row execute function prevent_ai_evidence_delete();
create or replace function validate_ai_design_intent_transition() returns trigger language plpgsql as $$begin
 if new.intent is distinct from old.intent then
  if new.user_id is distinct from old.user_id or new.status<>'active' or new.current_stage<>'strategy_generation' or new.strategies<>'[]'::jsonb or new.final_design<>'{}'::jsonb or new.version<>old.version+1 then raise exception 'AI_DESIGN_INTENT_TRANSITION_INVALID' using errcode='23514';end if;
  if not exists(select 1 from ai_design_intent_receipts r where r.user_id=new.user_id and r.session_id=new.id and r.expected_session_version=old.version and r.result_session_version=new.version and r.result_intent=new.intent) then raise exception 'AI_DESIGN_INTENT_RECEIPT_REQUIRED' using errcode='23514';end if;
 end if;
 return new;
end$$;
create constraint trigger ai_design_intent_transition_exact after update of user_id,status,current_stage,intent,strategies,final_design,version on ai_design_sessions deferrable initially deferred for each row execute function validate_ai_design_intent_transition();
alter table ai_design_intent_receipts enable row level security;
create policy ai_design_intent_receipts_owner on ai_design_intent_receipts using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
`;
const aiDesignIntentAuthorityMigration:PostgresMigration={id:"0069_ai_design_intent_authority",checksum:createHash("sha256").update(aiDesignIntentAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiDesignIntentAuthoritySql);}};

const aiDesignStrategiesAuthoritySql=`
create table ai_design_strategy_receipts(
 idempotency_key uuid not null,
 user_id uuid not null references profiles(id) on delete restrict,
 session_id uuid not null references ai_design_sessions(id) on delete restrict,
 expected_session_version integer not null check(expected_session_version>=1),
 result_session_version integer not null check(result_session_version=expected_session_version+1),
 result_intent jsonb not null check(jsonb_typeof(result_intent)='object'),
 result_strategies jsonb not null check(jsonb_typeof(result_strategies)='array' and jsonb_array_length(result_strategies)>0),
 intent_fingerprint text not null check(intent_fingerprint~'^[0-9a-f]{64}$'),
 request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),
 created_at timestamptz not null default now(),
 primary key(user_id,idempotency_key),
 unique(session_id,expected_session_version)
);
create index ai_design_strategy_receipt_user_idx on ai_design_strategy_receipts(user_id,created_at desc,idempotency_key);
create or replace function validate_ai_design_strategy_receipt() returns trigger language plpgsql as $$begin
 if not exists(select 1 from ai_design_sessions s where s.id=new.session_id and s.user_id=new.user_id and s.version=new.result_session_version and s.status='active' and s.current_stage='strategy_generation' and s.intent=new.result_intent and s.strategies=new.result_strategies and s.final_design='{}'::jsonb) then raise exception 'AI_DESIGN_STRATEGIES_RECEIPT_SESSION_INVALID' using errcode='23514';end if;
 return new;
end$$;
create trigger ai_design_strategy_receipt_exact before insert on ai_design_strategy_receipts for each row execute function validate_ai_design_strategy_receipt();
create trigger ai_design_strategy_receipt_immutable before update or delete on ai_design_strategy_receipts for each row execute function prevent_ai_evidence_delete();
create or replace function validate_ai_design_strategies_transition() returns trigger language plpgsql as $$begin
 if new.strategies is distinct from old.strategies then
  if new.intent is distinct from old.intent and new.strategies='[]'::jsonb and exists(select 1 from ai_design_intent_receipts r where r.user_id=new.user_id and r.session_id=new.id and r.expected_session_version=old.version and r.result_session_version=new.version and r.result_intent=new.intent) then return new;end if;
  if new.user_id is distinct from old.user_id or new.intent is distinct from old.intent or new.status<>'active' or new.current_stage<>'strategy_generation' or new.final_design<>'{}'::jsonb or new.version<>old.version+1 or new.strategies='[]'::jsonb then raise exception 'AI_DESIGN_STRATEGIES_TRANSITION_INVALID' using errcode='23514';end if;
  if not exists(select 1 from ai_design_strategy_receipts r where r.user_id=new.user_id and r.session_id=new.id and r.expected_session_version=old.version and r.result_session_version=new.version and r.result_intent=new.intent and r.result_strategies=new.strategies) then raise exception 'AI_DESIGN_STRATEGIES_RECEIPT_REQUIRED' using errcode='23514';end if;
 end if;
 return new;
end$$;
create constraint trigger ai_design_strategies_transition_exact after update of user_id,status,current_stage,intent,strategies,final_design,version on ai_design_sessions deferrable initially deferred for each row execute function validate_ai_design_strategies_transition();
alter table ai_design_strategy_receipts enable row level security;
create policy ai_design_strategy_receipts_owner on ai_design_strategy_receipts using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
`;
const aiDesignStrategiesAuthorityMigration:PostgresMigration={id:"0070_ai_design_strategies_authority",checksum:createHash("sha256").update(aiDesignStrategiesAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiDesignStrategiesAuthoritySql);}};

const aiDesignSessionCreateAuthoritySql=`
create table ai_design_session_create_receipts(
 idempotency_key uuid not null,
 user_id uuid not null references profiles(id) on delete restrict,
 session_id uuid not null references ai_design_sessions(id) on delete restrict,
 result_session_version integer not null default 1 check(result_session_version=1),
 result_template jsonb not null check(jsonb_typeof(result_template)='object'),
 result_manufacturing_profile jsonb not null check(jsonb_typeof(result_manufacturing_profile)='object'),
 request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),
 receipt_version smallint not null default 1 check(receipt_version=1),
 created_at timestamptz not null default now(),
 primary key(user_id,idempotency_key),
 unique(session_id)
);
create index ai_design_session_create_receipt_user_idx on ai_design_session_create_receipts(user_id,created_at desc,idempotency_key);
create or replace function validate_ai_design_session_create_receipt() returns trigger language plpgsql as $$begin
 if not exists(select 1 from ai_design_sessions s where s.id=new.session_id and s.user_id=new.user_id and s.version=new.result_session_version and s.version=1 and s.status='active' and s.current_stage='intent' and s.template=new.result_template and s.manufacturing_profile=new.result_manufacturing_profile and s.intent='{}'::jsonb and s.strategies='[]'::jsonb and s.final_design='{}'::jsonb) then raise exception 'AI_DESIGN_SESSION_CREATE_RECEIPT_INVALID' using errcode='23514';end if;
 return new;
end$$;
create trigger ai_design_session_create_receipt_exact before insert on ai_design_session_create_receipts for each row execute function validate_ai_design_session_create_receipt();
create trigger ai_design_session_create_receipt_immutable before update or delete on ai_design_session_create_receipts for each row execute function prevent_ai_evidence_delete();
create or replace function validate_ai_design_session_create() returns trigger language plpgsql as $$begin
 if new.version<>1 or new.status<>'active' or new.current_stage<>'intent' or new.intent<>'{}'::jsonb or new.strategies<>'[]'::jsonb or new.final_design<>'{}'::jsonb then raise exception 'AI_DESIGN_SESSION_CREATE_STATE_INVALID' using errcode='23514';end if;
 if not exists(select 1 from ai_design_session_create_receipts r where r.user_id=new.user_id and r.session_id=new.id and r.result_session_version=new.version and r.result_template=new.template and r.result_manufacturing_profile=new.manufacturing_profile) then raise exception 'AI_DESIGN_SESSION_CREATE_RECEIPT_REQUIRED' using errcode='23514';end if;
 return new;
end$$;
create constraint trigger ai_design_session_create_exact after insert on ai_design_sessions deferrable initially deferred for each row execute function validate_ai_design_session_create();
alter table ai_design_session_create_receipts enable row level security;
create policy ai_design_session_create_receipts_owner on ai_design_session_create_receipts using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
`;
const aiDesignSessionCreateAuthorityMigration:PostgresMigration={id:"0071_ai_design_session_create_authority",checksum:createHash("sha256").update(aiDesignSessionCreateAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiDesignSessionCreateAuthoritySql);}};

const aiTemplateUsageAuthoritySql=`
alter table ai_template_usage add column if not exists baseline_use_count integer;
alter table ai_template_usage add column if not exists baseline_template_title text;
alter table ai_template_usage add column if not exists baseline_product_type text;
alter table ai_template_usage add column if not exists baseline_source_type text;
alter table ai_template_usage add column if not exists baseline_preview_url text;
alter table ai_template_usage add column if not exists baseline_last_used_at timestamptz;
alter table ai_template_usage add column if not exists last_event_sequence bigint;
update ai_template_usage set baseline_use_count=use_count,baseline_template_title=template_title,baseline_product_type=product_type,baseline_source_type=source_type,baseline_preview_url=preview_url,baseline_last_used_at=last_used_at,last_event_sequence=0 where baseline_use_count is null;
alter table ai_template_usage alter column baseline_use_count set default 0;
alter table ai_template_usage alter column baseline_use_count set not null;
alter table ai_template_usage alter column last_event_sequence set default 0;
alter table ai_template_usage alter column last_event_sequence set not null;
alter table ai_template_usage add constraint ai_template_usage_authority_count check(use_count>=baseline_use_count and baseline_use_count>=0);
create table ai_template_usage_events(
 event_sequence bigserial primary key,
 user_id uuid not null references profiles(id) on delete restrict,
 event_type text not null check(event_type in('generation_admitted','explicit_selection')),
 event_id uuid not null,
 generation_id uuid references ai_generation_jobs(id) on delete restrict,
 template_key text not null check(length(template_key) between 1 and 200),
 template_title text not null check(length(template_title) between 1 and 160),
 product_type text not null check(length(product_type) between 1 and 120),
 source_type text not null check(length(source_type) between 1 and 120),
 preview_url text,
 request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),
 counts_toward_projection boolean not null default true,
 created_at timestamptz not null default now(),
 unique(user_id,event_type,event_id)
);
create index ai_template_usage_event_projection_idx on ai_template_usage_events(user_id,template_key,event_sequence desc) where counts_toward_projection;
insert into ai_template_usage_events(user_id,event_type,event_id,generation_id,template_key,template_title,product_type,source_type,preview_url,request_fingerprint,counts_toward_projection,created_at)
 select j.user_id,'generation_admitted',j.id,j.id,left(btrim(j.input->>'templateId'),200),left(btrim(coalesce(nullif(j.input->>'templateTitle',''),nullif(j.input->>'title',''),j.input->>'templateId')),160),left(btrim(coalesce(nullif(j.input->>'productType',''),'unknown')),120),left(btrim(coalesce(nullif(j.input->>'sourceType',''),nullif(j.input->>'source',''),'template')),120),nullif(coalesce(j.input->>'previewUrl',j.input->>'sourceImageUrl'),''),j.input_fingerprint,false,j.created_at
 from ai_generation_jobs j where nullif(btrim(j.input->>'templateId'),'') is not null on conflict do nothing;
create or replace function validate_ai_template_usage_event() returns trigger language plpgsql as $$begin
 if not new.counts_toward_projection then raise exception 'AI_TEMPLATE_USAGE_EVENT_COUNT_INVALID' using errcode='23514';end if;
 if new.event_type='generation_admitted' then
  if new.generation_id is distinct from new.event_id or not exists(select 1 from ai_generation_jobs j where j.id=new.generation_id and j.user_id=new.user_id and j.input_fingerprint=new.request_fingerprint and btrim(j.input->>'templateId')=new.template_key) then raise exception 'AI_TEMPLATE_USAGE_GENERATION_EVENT_INVALID' using errcode='23514';end if;
 elsif new.generation_id is not null then raise exception 'AI_TEMPLATE_USAGE_EXPLICIT_EVENT_INVALID' using errcode='23514';
 end if;return new;
end$$;
create trigger ai_template_usage_event_exact before insert on ai_template_usage_events for each row execute function validate_ai_template_usage_event();
create trigger ai_template_usage_event_immutable before update or delete on ai_template_usage_events for each row execute function prevent_ai_evidence_delete();
create or replace function guard_ai_template_usage_baseline() returns trigger language plpgsql as $$begin
 if tg_op='DELETE' then raise exception 'AI_TEMPLATE_USAGE_PROJECTION_DELETE_FORBIDDEN' using errcode='23514';end if;
 if tg_op='INSERT' and (new.baseline_use_count<>0 or new.baseline_template_title is not null or new.baseline_product_type is not null or new.baseline_source_type is not null or new.baseline_preview_url is not null or new.baseline_last_used_at is not null or new.last_event_sequence=0) then raise exception 'AI_TEMPLATE_USAGE_BASELINE_INVALID' using errcode='23514';end if;
 if tg_op='UPDATE' and (new.baseline_use_count,new.baseline_template_title,new.baseline_product_type,new.baseline_source_type,new.baseline_preview_url,new.baseline_last_used_at) is distinct from (old.baseline_use_count,old.baseline_template_title,old.baseline_product_type,old.baseline_source_type,old.baseline_preview_url,old.baseline_last_used_at) then raise exception 'AI_TEMPLATE_USAGE_BASELINE_IMMUTABLE' using errcode='23514';end if;
 return new;
end$$;
create trigger ai_template_usage_baseline_guard before insert or update or delete on ai_template_usage for each row execute function guard_ai_template_usage_baseline();
create or replace function validate_ai_template_usage_projection() returns trigger language plpgsql as $$declare event_count integer;latest ai_template_usage_events%rowtype;begin
 select count(*)::int into event_count from ai_template_usage_events e where e.user_id=new.user_id and e.template_key=new.template_key and e.counts_toward_projection;
 if new.use_count<>new.baseline_use_count+event_count then raise exception 'AI_TEMPLATE_USAGE_COUNT_EVIDENCE_REQUIRED' using errcode='23514';end if;
 select * into latest from ai_template_usage_events e where e.user_id=new.user_id and e.template_key=new.template_key and e.counts_toward_projection order by e.event_sequence desc limit 1;
 if event_count>0 and (new.template_title,new.product_type,new.source_type,new.preview_url,new.last_used_at,new.last_event_sequence) is distinct from (latest.template_title,latest.product_type,latest.source_type,latest.preview_url,latest.created_at,latest.event_sequence) then raise exception 'AI_TEMPLATE_USAGE_PROJECTION_MISMATCH' using errcode='23514';end if;
 if event_count=0 and (new.template_title,new.product_type,new.source_type,new.preview_url,new.last_used_at,new.last_event_sequence) is distinct from (new.baseline_template_title,new.baseline_product_type,new.baseline_source_type,new.baseline_preview_url,new.baseline_last_used_at,0::bigint) then raise exception 'AI_TEMPLATE_USAGE_BASELINE_MISMATCH' using errcode='23514';end if;
 return new;
end$$;
create constraint trigger ai_template_usage_projection_exact after insert or update on ai_template_usage deferrable initially deferred for each row execute function validate_ai_template_usage_projection();
alter table ai_template_usage_events enable row level security;
create policy ai_template_usage_events_owner on ai_template_usage_events using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
`;
const aiTemplateUsageAuthorityMigration:PostgresMigration={id:"0072_ai_template_usage_authority",checksum:createHash("sha256").update(aiTemplateUsageAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiTemplateUsageAuthoritySql);}};

const aiDisplayCancelAuthoritySql=`
alter table ai_display_sessions add column version integer not null default 1;
alter table ai_display_sessions add constraint ai_display_session_version_positive check(version>=1);
create table ai_display_session_cancel_receipts(
 idempotency_key uuid not null,
 user_id uuid not null references profiles(id) on delete restrict,
 session_id uuid not null references ai_display_sessions(id) on delete restrict,
 expected_session_version integer not null check(expected_session_version>=1),
 result_session_version integer not null check(result_session_version=expected_session_version+1),
 generation_ids jsonb not null check(jsonb_typeof(generation_ids)='object' and pg_column_size(generation_ids)<=1024),
 result_job_statuses jsonb not null check(jsonb_typeof(result_job_statuses)='object' and pg_column_size(result_job_statuses)<=1024),
 request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),
 created_at timestamptz not null default now(),
 primary key(user_id,idempotency_key),
 unique(session_id,expected_session_version)
);
create index ai_display_session_cancel_receipt_user_idx on ai_display_session_cancel_receipts(user_id,created_at desc,idempotency_key);
create or replace function validate_ai_display_session_cancel_receipt() returns trigger language plpgsql as $$declare binding record;authoritative_status text;begin
 if not exists(select 1 from ai_display_sessions s where s.id=new.session_id and s.user_id=new.user_id and s.status='cancelled' and s.version=new.result_session_version and s.generation_ids=new.generation_ids) then raise exception 'AI_DISPLAY_CANCEL_RECEIPT_SESSION_INVALID' using errcode='23514';end if;
 if exists(select key from jsonb_object_keys(new.generation_ids) key except select key from jsonb_object_keys(new.result_job_statuses) key) or exists(select key from jsonb_object_keys(new.result_job_statuses) key except select key from jsonb_object_keys(new.generation_ids) key) then raise exception 'AI_DISPLAY_CANCEL_RECEIPT_STATUS_SHAPE_INVALID' using errcode='23514';end if;
 for binding in select key,value from jsonb_each_text(new.generation_ids) loop
  authoritative_status=new.result_job_statuses->>binding.key;
  if authoritative_status not in('completed','failed','cancel_requested','cancelled') or not exists(select 1 from ai_generation_jobs j where j.id=binding.value::uuid and j.user_id=new.user_id and j.kind='scene' and j.status=authoritative_status) then raise exception 'AI_DISPLAY_CANCEL_RECEIPT_JOB_INVALID' using errcode='23514';end if;
  if authoritative_status='cancel_requested' and not exists(select 1 from ai_credit_reservations r join ai_generation_jobs j on j.id=r.generation_id where r.generation_id=binding.value::uuid and r.user_id=new.user_id and r.attempt_count=j.attempt_count and r.status='reserved') then raise exception 'AI_DISPLAY_CANCEL_RECEIPT_RESERVATION_INVALID' using errcode='23514';end if;
  if authoritative_status<>'cancel_requested' and exists(select 1 from ai_credit_reservations r where r.generation_id=binding.value::uuid and r.user_id=new.user_id and r.status='reserved') then raise exception 'AI_DISPLAY_CANCEL_RECEIPT_RESERVATION_INVALID' using errcode='23514';end if;
 end loop;
 return new;
end$$;
create trigger ai_display_session_cancel_receipt_exact before insert on ai_display_session_cancel_receipts for each row execute function validate_ai_display_session_cancel_receipt();
create trigger ai_display_session_cancel_receipt_immutable before update or delete on ai_display_session_cancel_receipts for each row execute function prevent_ai_evidence_delete();
create or replace function validate_ai_display_session_cancel_transition() returns trigger language plpgsql as $$begin
 if old.status<>'cancelled' and new.status='cancelled' and (new.version<>old.version+1 or not exists(select 1 from ai_display_session_cancel_receipts r where r.user_id=new.user_id and r.session_id=new.id and r.expected_session_version=old.version and r.result_session_version=new.version and r.generation_ids=new.generation_ids)) then raise exception 'AI_DISPLAY_CANCEL_RECEIPT_REQUIRED' using errcode='23514';end if;
 if old.status='cancelled' and new.status<>'cancelled' then raise exception 'AI_DISPLAY_CANCEL_TERMINAL' using errcode='23514';end if;
 return new;
end$$;
create constraint trigger ai_display_session_cancel_exact after update of status,version on ai_display_sessions deferrable initially deferred for each row execute function validate_ai_display_session_cancel_transition();
alter table ai_display_session_cancel_receipts enable row level security;
create policy ai_display_session_cancel_receipts_owner on ai_display_session_cancel_receipts using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
`;
const aiDisplayCancelAuthorityMigration:PostgresMigration={id:"0073_ai_display_cancel_authority",checksum:createHash("sha256").update(aiDisplayCancelAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiDisplayCancelAuthoritySql);}};

const aiGenerationCancelAuthoritySql=`
create table ai_generation_cancel_receipts(
 idempotency_key uuid not null,
 user_id uuid not null references profiles(id) on delete restrict,
 generation_id uuid not null references ai_generation_jobs(id) on delete restrict,
 expected_status text not null check(expected_status in('queued','processing')),
 expected_attempt_count integer not null check(expected_attempt_count between 0 and 3),
 result_status text not null check(result_status in('cancel_requested','cancelled')),
 request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),
 created_at timestamptz not null default now(),
 primary key(user_id,idempotency_key),
 unique(generation_id,expected_status,expected_attempt_count),
 check((expected_status='queued' and result_status='cancelled') or (expected_status='processing' and result_status='cancel_requested'))
);
create index ai_generation_cancel_receipt_user_idx on ai_generation_cancel_receipts(user_id,created_at desc,idempotency_key);
create or replace function validate_ai_generation_cancel_receipt() returns trigger language plpgsql as $$begin
 if exists(select 1 from ai_design_generation_receipts r where r.user_id=new.user_id and r.idempotency_key=new.generation_id) or exists(select 1 from ai_display_sessions s cross join lateral jsonb_each_text(s.generation_ids) binding where s.user_id=new.user_id and binding.value=new.generation_id::text) then raise exception 'AI_GENERATION_CANCEL_SESSION_BOUND' using errcode='23514';end if;
 if not exists(select 1 from ai_generation_jobs j where j.id=new.generation_id and j.user_id=new.user_id and j.attempt_count=new.expected_attempt_count and j.status=new.result_status and j.cancel_requested_at is not null and case when new.result_status='cancelled' then j.completed_at is not null and not j.retryable else j.completed_at is null end) then raise exception 'AI_GENERATION_CANCEL_RECEIPT_JOB_INVALID' using errcode='23514';end if;
 if new.result_status='cancel_requested' and not exists(select 1 from ai_credit_reservations r where r.generation_id=new.generation_id and r.user_id=new.user_id and r.attempt_count=new.expected_attempt_count and r.status='reserved') then raise exception 'AI_GENERATION_CANCEL_RECEIPT_RESERVATION_INVALID' using errcode='23514';end if;
 if new.result_status='cancelled' and exists(select 1 from ai_credit_reservations r where r.generation_id=new.generation_id and r.user_id=new.user_id and r.status='reserved') then raise exception 'AI_GENERATION_CANCEL_RECEIPT_RESERVATION_INVALID' using errcode='23514';end if;
 return new;
end$$;
create trigger ai_generation_cancel_receipt_exact before insert on ai_generation_cancel_receipts for each row execute function validate_ai_generation_cancel_receipt();
create trigger ai_generation_cancel_receipt_immutable before update or delete on ai_generation_cancel_receipts for each row execute function prevent_ai_evidence_delete();
create or replace function validate_ai_generation_cancel_transition() returns trigger language plpgsql as $$begin
 if (old.status='queued' and new.status='cancelled') or (old.status='processing' and new.status='cancel_requested') then
  if not exists(select 1 from ai_generation_cancel_receipts r where r.user_id=new.user_id and r.generation_id=new.id and r.expected_status=old.status and r.expected_attempt_count=old.attempt_count and r.result_status=new.status)
   and not exists(select 1 from ai_design_generation_cancel_receipts r where r.user_id=new.user_id and r.generation_id=new.id and r.result_generation_status=new.status)
   and not exists(select 1 from ai_display_session_cancel_receipts r cross join lateral jsonb_each_text(r.generation_ids) binding where r.user_id=new.user_id and binding.value=new.id::text and r.result_job_statuses->>binding.key=new.status)
  then raise exception 'AI_GENERATION_CANCEL_RECEIPT_REQUIRED' using errcode='23514';end if;
 end if;
 return new;
end$$;
create constraint trigger ai_generation_cancel_exact after update of status on ai_generation_jobs deferrable initially deferred for each row execute function validate_ai_generation_cancel_transition();
alter table ai_generation_cancel_receipts enable row level security;
create policy ai_generation_cancel_receipts_owner on ai_generation_cancel_receipts using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
`;
const aiGenerationCancelAuthorityMigration:PostgresMigration={id:"0074_ai_generation_cancel_authority",checksum:createHash("sha256").update(aiGenerationCancelAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiGenerationCancelAuthoritySql);}};

const aiManualTaskOperationAuthoritySql=`
alter table ai_manual_tasks add column version integer not null default 1;
alter table ai_manual_tasks add constraint ai_manual_task_version_positive check(version>=1);
alter table ai_manual_task_events add column expected_task_version integer;
alter table ai_manual_task_events add column result_task_version integer;
alter table ai_manual_task_events add column expected_generation_status text;
alter table ai_manual_task_events add column expected_generation_attempt_count integer;
alter table ai_manual_task_events add column result_generation_status text;
alter table ai_manual_task_events add column request_fingerprint text;
alter table ai_manual_task_events add constraint ai_manual_task_event_authority_shape check(
 (request_fingerprint is null and expected_task_version is null and result_task_version is null and expected_generation_status is null and expected_generation_attempt_count is null and result_generation_status is null)
 or (request_fingerprint~'^[0-9a-f]{64}$' and actor_id is not null and expected_task_version>=1 and result_task_version=expected_task_version+1 and ((action='retry_generation' and expected_generation_status='failed' and expected_generation_attempt_count between 1 and 3 and result_generation_status='queued') or (action<>'retry_generation' and expected_generation_status is null and expected_generation_attempt_count is null and result_generation_status is null)))
);
create unique index ai_manual_task_event_actor_idempotency_idx on ai_manual_task_events(actor_id,idempotency_key) where request_fingerprint is not null;
create or replace function validate_ai_manual_task_operation_event() returns trigger language plpgsql as $$begin
 if new.request_fingerprint is null then return new;end if;
 if not exists(select 1 from ai_manual_tasks t where t.id=new.task_id and t.version=new.result_task_version and t.status=new.to_status and ((new.action='claim' and new.from_status='open' and new.to_status='in_progress' and t.assigned_to=new.actor_id) or (new.action in('resolve','dismiss') and new.from_status='in_progress' and new.to_status=case when new.action='resolve' then 'resolved' else 'dismissed' end and t.assigned_to=new.actor_id) or (new.action='retry_generation' and new.from_status='in_progress' and new.to_status='in_progress' and t.assigned_to=new.actor_id))) then raise exception 'AI_MANUAL_TASK_EVENT_TASK_INVALID' using errcode='23514';end if;
 if new.action='retry_generation' and not exists(select 1 from ai_manual_tasks t join ai_generation_jobs j on j.id=t.generation_id where t.id=new.task_id and j.status='queued' and j.attempt_count=new.expected_generation_attempt_count and j.retryable and exists(select 1 from ai_credit_reservations r where r.generation_id=j.id and r.user_id=j.user_id and r.attempt_count=new.expected_generation_attempt_count+1 and r.status='reserved')) then raise exception 'AI_MANUAL_TASK_EVENT_GENERATION_INVALID' using errcode='23514';end if;
 return new;
end$$;
create trigger ai_manual_task_operation_event_exact before insert on ai_manual_task_events for each row execute function validate_ai_manual_task_operation_event();
create or replace function validate_ai_manual_task_operation_transition() returns trigger language plpgsql as $$begin
 if new.version<>old.version or (new.status,new.assigned_to,new.resolution,new.resolved_at) is distinct from (old.status,old.assigned_to,old.resolution,old.resolved_at) then
  if new.version<>old.version+1 or not exists(select 1 from ai_manual_task_events e where e.task_id=new.id and e.expected_task_version=old.version and e.result_task_version=new.version and e.from_status=old.status and e.to_status=new.status and e.request_fingerprint is not null) then raise exception 'AI_MANUAL_TASK_OPERATION_EVENT_REQUIRED' using errcode='23514';end if;
 end if;
 return new;
end$$;
create constraint trigger ai_manual_task_operation_transition_exact after update of version,status,assigned_to,resolution,resolved_at on ai_manual_tasks deferrable initially deferred for each row execute function validate_ai_manual_task_operation_transition();
`;
const aiManualTaskOperationAuthorityMigration:PostgresMigration={id:"0075_ai_manual_task_operation_authority",checksum:createHash("sha256").update(aiManualTaskOperationAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiManualTaskOperationAuthoritySql);}};

const aiManualTaskReadPaginationSql=`
create index ai_manual_tasks_operations_page_idx on ai_manual_tasks((case priority when 'critical' then 1 when 'high' then 2 when 'medium' then 3 else 4 end),created_at,id);
create index ai_manual_tasks_status_operations_page_idx on ai_manual_tasks(status,(case priority when 'critical' then 1 when 'high' then 2 when 'medium' then 3 else 4 end),created_at,id);
`;
const aiManualTaskReadPaginationMigration:PostgresMigration={id:"0076_ai_manual_task_read_pagination",checksum:createHash("sha256").update(aiManualTaskReadPaginationSql).digest("hex"),async up(transaction){await transaction.query(aiManualTaskReadPaginationSql);}};

const aiManualTaskEventReadPaginationSql=`
create index ai_manual_task_events_task_created_page_idx on ai_manual_task_events(task_id,created_at desc,id desc);
`;
const aiManualTaskEventReadPaginationMigration:PostgresMigration={id:"0077_ai_manual_task_event_read_pagination",checksum:createHash("sha256").update(aiManualTaskEventReadPaginationSql).digest("hex"),async up(transaction){await transaction.query(aiManualTaskEventReadPaginationSql);}};

const aiGenerationOperationsReadPaginationSql=`
create index ai_generation_jobs_operations_page_idx on ai_generation_jobs(created_at desc,id desc);
create index ai_generation_jobs_status_operations_page_idx on ai_generation_jobs(status,created_at desc,id desc);
`;
const aiGenerationOperationsReadPaginationMigration:PostgresMigration={id:"0078_ai_generation_operations_read_pagination",checksum:createHash("sha256").update(aiGenerationOperationsReadPaginationSql).digest("hex"),async up(transaction){await transaction.query(aiGenerationOperationsReadPaginationSql);}};

const aiGenerationEvidenceReadSql=`
update ai_generation_cost_events c set status=case when j.status='completed' then 'completed' when j.status='cancelled' then 'cancelled' else 'failed' end,provider_invoked=(c.provider_invoked or j.provider_invoked),error_code=coalesce(c.error_code,j.error_code),finished_at=coalesce(c.finished_at,j.completed_at,j.updated_at,c.started_at) from ai_generation_jobs j where c.generation_id=j.id and c.attempt_count=j.attempt_count and c.status='started' and j.status in('completed','failed','cancelled');
do $$begin
 if exists(select 1 from ai_generation_cost_events c left join ai_generation_jobs j on j.id=c.generation_id where j.id is null or c.user_id<>j.user_id or c.attempt_count not between 1 and j.attempt_count or (c.status='started' and (c.attempt_count<>j.attempt_count or j.status not in('processing','cancel_requested') or c.finished_at is not null or c.provider_request_id is not null or c.error_code is not null)) or (c.status<>'started' and (c.finished_at is null or c.finished_at<c.started_at))) then raise exception 'AI_GENERATION_COST_EVIDENCE_BACKFILL_INVALID' using errcode='23514';end if;
end$$;
alter table ai_generation_cost_events add constraint ai_generation_cost_evidence_shape check(attempt_count between 1 and 3 and ((status='started' and finished_at is null and provider_request_id is null and error_code is null) or (status<>'started' and finished_at is not null and finished_at>=started_at)));
create index ai_generation_cost_events_generation_started_page_idx on ai_generation_cost_events(generation_id,started_at desc,id desc);
create index ai_generation_safety_events_generation_created_page_idx on ai_generation_safety_events(generation_id,created_at desc,id desc);
create or replace function guard_ai_generation_cost_evidence() returns trigger language plpgsql as $$declare job_status text;job_attempt integer;job_user uuid;begin
 if tg_op='DELETE' then raise exception 'AI_GENERATION_COST_EVIDENCE_IMMUTABLE' using errcode='23514';end if;
 select status,attempt_count,user_id into job_status,job_attempt,job_user from ai_generation_jobs where id=new.generation_id;
 if tg_op='INSERT' then
  if new.status<>'started' or job_status not in('processing','cancel_requested') or job_attempt is distinct from new.attempt_count or job_user is distinct from new.user_id then raise exception 'AI_GENERATION_COST_EVIDENCE_INSERT_INVALID' using errcode='23514';end if;
  return new;
 end if;
 if old.status<>'started' then raise exception 'AI_GENERATION_COST_EVIDENCE_IMMUTABLE' using errcode='23514';end if;
 if (new.id,new.generation_id,new.user_id,new.attempt_count,new.provider,new.model,new.estimated_cost_micros,new.started_at) is distinct from (old.id,old.generation_id,old.user_id,old.attempt_count,old.provider,old.model,old.estimated_cost_micros,old.started_at) or (old.provider_invoked and not new.provider_invoked) then raise exception 'AI_GENERATION_COST_EVIDENCE_IDENTITY_INVALID' using errcode='23514';end if;
 if new.status='started' then return new;end if;
 if job_user is distinct from new.user_id or job_attempt is distinct from new.attempt_count or (new.status='completed' and job_status<>'completed') or (new.status='cancelled' and job_status<>'cancelled') or (new.status in('failed','timeout') and job_status<>'failed') then raise exception 'AI_GENERATION_COST_EVIDENCE_TERMINAL_INVALID' using errcode='23514';end if;
 return new;
end$$;
create trigger ai_generation_cost_evidence_guard before insert or update or delete on ai_generation_cost_events for each row execute function guard_ai_generation_cost_evidence();
`;
const aiGenerationEvidenceReadMigration:PostgresMigration={id:"0079_ai_generation_evidence_read_authority",checksum:createHash("sha256").update(aiGenerationEvidenceReadSql).digest("hex"),async up(transaction){await transaction.query(aiGenerationEvidenceReadSql);}};

const aiGenerationLeaseFencingSql=`
do $$begin
 if exists(select 1 from ai_generation_jobs where ((status in('processing','cancel_requested')) is distinct from (lease_owner is not null and lease_until is not null)) or (status in('processing','cancel_requested') and (attempt_count not between 1 and max_attempts or length(lease_owner) not between 1 and 512))) then raise exception 'AI_GENERATION_LEASE_SHAPE_BACKFILL_INVALID' using errcode='23514';end if;
end$$;
alter table ai_generation_jobs add constraint ai_generation_job_lease_shape check(
 (status in('processing','cancel_requested') and attempt_count between 1 and max_attempts and lease_owner is not null and length(lease_owner) between 1 and 512 and lease_until is not null)
 or (status not in('processing','cancel_requested') and lease_until is null)
);
create index ai_generation_jobs_expired_lease_idx on ai_generation_jobs(lease_until,id) where status in('processing','cancel_requested');
`;
const aiGenerationLeaseFencingMigration:PostgresMigration={id:"0080_ai_generation_lease_fencing",checksum:createHash("sha256").update(aiGenerationLeaseFencingSql).digest("hex"),async up(transaction){await transaction.query(aiGenerationLeaseFencingSql);}};

const aiGuideCommandAuthoritySql=`
create table ai_guide_commands(
 idempotency_key uuid not null,
 user_id uuid not null references profiles(id) on delete restrict,
 request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),
 status text not null default 'processing' check(status in('processing','completed','failed')),
 provider text not null check(length(btrim(provider)) between 1 and 100),
 model text not null check(length(btrim(model)) between 1 and 200),
 provider_invoked boolean not null default false,
 result jsonb,
 failure_code text,
 created_at timestamptz not null default now(),
 completed_at timestamptz,
 updated_at timestamptz not null default now(),
 primary key(user_id,idempotency_key),
 check(updated_at>=created_at and (completed_at is null or completed_at>=created_at)),
 check(
  (status='processing' and result is null and failure_code is null and completed_at is null)
  or (status='completed' and jsonb_typeof(result)='object' and octet_length(result::text)<=262144 and result->>'mode'=case when provider='demo' then 'demo' else 'live' end and (provider='demo' or provider_invoked) and failure_code is null and completed_at is not null)
  or (status='failed' and result is null and failure_code~'^[A-Z0-9_]{1,100}$' and completed_at is not null)
 )
);
create index ai_guide_commands_user_created_idx on ai_guide_commands(user_id,created_at desc,idempotency_key desc);
create or replace function guard_ai_guide_command() returns trigger language plpgsql as $$begin
 if tg_op='DELETE' then raise exception 'AI_GUIDE_COMMAND_IMMUTABLE' using errcode='23514';end if;
 if (new.idempotency_key,new.user_id,new.request_fingerprint,new.provider,new.model,new.created_at) is distinct from (old.idempotency_key,old.user_id,old.request_fingerprint,old.provider,old.model,old.created_at) or (old.provider_invoked and not new.provider_invoked) or new.updated_at<old.updated_at then raise exception 'AI_GUIDE_COMMAND_IDENTITY_INVALID' using errcode='23514';end if;
 if old.status<>'processing' then raise exception 'AI_GUIDE_COMMAND_TERMINAL_IMMUTABLE' using errcode='23514';end if;
 if new.status not in('processing','completed','failed') then raise exception 'AI_GUIDE_COMMAND_TRANSITION_INVALID' using errcode='23514';end if;
 return new;
end$$;
create trigger ai_guide_command_guard before update or delete on ai_guide_commands for each row execute function guard_ai_guide_command();
alter table ai_guide_commands enable row level security;
create policy ai_guide_commands_owner_policy on ai_guide_commands using(user_id=current_setting('app.user_id',true)::uuid) with check(user_id=current_setting('app.user_id',true)::uuid);
`;
const aiGuideCommandAuthorityMigration:PostgresMigration={id:"0081_ai_guide_command_authority",checksum:createHash("sha256").update(aiGuideCommandAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiGuideCommandAuthoritySql);}};

const aiGuideOperationAuthoritySql=`
do $$declare item record;begin
 for item in select conname from pg_constraint where conrelid='ai_guide_commands'::regclass and contype='c' loop execute format('alter table ai_guide_commands drop constraint %I',item.conname);end loop;
end$$;
alter table ai_guide_commands
 add constraint ai_guide_request_fingerprint_shape check(request_fingerprint~'^[0-9a-f]{64}$'),
 add constraint ai_guide_status_shape check(status in('processing','completed','failed','outcome_unknown')),
 add constraint ai_guide_provider_shape check(length(btrim(provider)) between 1 and 100),
 add constraint ai_guide_model_shape check(length(btrim(model)) between 1 and 200),
 add constraint ai_guide_time_shape check(updated_at>=created_at and (completed_at is null or completed_at>=created_at)),
 add constraint ai_guide_terminal_shape check(
  (status='processing' and result is null and failure_code is null and completed_at is null)
  or (status='completed' and jsonb_typeof(result)='object' and octet_length(result::text)<=262144 and result->>'mode'=case when provider='demo' then 'demo' else 'live' end and (provider='demo' or provider_invoked) and failure_code is null and completed_at is not null)
  or (status='failed' and result is null and failure_code~'^[A-Z0-9_]{1,100}$' and completed_at is not null)
  or (status='outcome_unknown' and provider_invoked and result is null and failure_code='AI_GUIDE_OUTCOME_UNKNOWN' and completed_at is not null)
 );
create index ai_guide_commands_created_idx on ai_guide_commands(created_at desc,user_id desc,idempotency_key desc);
create index ai_guide_commands_status_created_idx on ai_guide_commands(status,created_at desc,user_id desc,idempotency_key desc);
create index ai_guide_commands_stale_processing_idx on ai_guide_commands(updated_at,user_id,idempotency_key) where status='processing';
create or replace function guard_ai_guide_command() returns trigger language plpgsql as $$begin
 if tg_op='DELETE' then raise exception 'AI_GUIDE_COMMAND_IMMUTABLE' using errcode='23514';end if;
 if (new.idempotency_key,new.user_id,new.request_fingerprint,new.provider,new.model,new.created_at) is distinct from (old.idempotency_key,old.user_id,old.request_fingerprint,old.provider,old.model,old.created_at) or (old.provider_invoked and not new.provider_invoked) or new.updated_at<old.updated_at then raise exception 'AI_GUIDE_COMMAND_IDENTITY_INVALID' using errcode='23514';end if;
 if old.status<>'processing' then raise exception 'AI_GUIDE_COMMAND_TERMINAL_IMMUTABLE' using errcode='23514';end if;
 if new.status not in('processing','completed','failed','outcome_unknown') then raise exception 'AI_GUIDE_COMMAND_TRANSITION_INVALID' using errcode='23514';end if;
 return new;
end$$;
`;
const aiGuideOperationAuthorityMigration:PostgresMigration={id:"0082_ai_guide_operation_authority",checksum:createHash("sha256").update(aiGuideOperationAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiGuideOperationAuthoritySql);}};

const aiGuideIncidentTaskAuthoritySql=`
do $$declare item record;begin
 for item in select conname from pg_constraint where conrelid='ai_manual_tasks'::regclass and contype='c' and pg_get_constraintdef(oid) like '%task_type%' loop execute format('alter table ai_manual_tasks drop constraint %I',item.conname);end loop;
end$$;
alter table ai_manual_tasks add constraint ai_manual_task_type_shape check(task_type in('generation_failure','safety_review','cost_anomaly','worker_incident','quota_review','guide_outcome_unknown'));
create index ai_manual_tasks_guide_active_idx on ai_manual_tasks(status,created_at,id) where task_type='guide_outcome_unknown' and status in('open','in_progress');
create or replace function guard_ai_guide_incident_task() returns trigger language plpgsql as $$begin
 if tg_op='DELETE' then
  if old.task_type='guide_outcome_unknown' then raise exception 'AI_GUIDE_INCIDENT_TASK_IMMUTABLE' using errcode='23514';end if;
  return old;
 end if;
 if tg_op='UPDATE' and (old.task_type='guide_outcome_unknown' or new.task_type='guide_outcome_unknown') and (new.generation_id,new.user_id,new.task_type,new.source_type,new.source_id,new.title,new.priority,new.reason,new.created_at) is distinct from (old.generation_id,old.user_id,old.task_type,old.source_type,old.source_id,old.title,old.priority,old.reason,old.created_at) then raise exception 'AI_GUIDE_INCIDENT_TASK_IDENTITY_INVALID' using errcode='23514';end if;
 if new.task_type='guide_outcome_unknown' then
  if new.generation_id is not null or new.source_type<>'ai_guide_command' or new.source_id<>new.user_id::text||':'||(split_part(new.source_id,':',2)::uuid)::text or new.title<>'AI 引导结果需要外部核验' or new.priority<>'high' or new.reason<>'AI_GUIDE_OUTCOME_UNKNOWN' or not exists(select 1 from ai_guide_commands c where c.user_id=new.user_id and c.idempotency_key=(split_part(new.source_id,':',2))::uuid and c.status='outcome_unknown' and c.provider_invoked and c.failure_code='AI_GUIDE_OUTCOME_UNKNOWN') then raise exception 'AI_GUIDE_INCIDENT_TASK_LINK_INVALID' using errcode='23514';end if;
 end if;
 return new;
exception when invalid_text_representation then raise exception 'AI_GUIDE_INCIDENT_TASK_LINK_INVALID' using errcode='23514';
end$$;
create trigger ai_guide_incident_task_guard before insert or update or delete on ai_manual_tasks for each row execute function guard_ai_guide_incident_task();
insert into ai_manual_tasks(generation_id,user_id,task_type,source_type,source_id,title,priority,reason)
 select null,c.user_id,'guide_outcome_unknown','ai_guide_command',c.user_id::text||':'||c.idempotency_key::text,'AI 引导结果需要外部核验','high','AI_GUIDE_OUTCOME_UNKNOWN'
 from ai_guide_commands c where c.status='outcome_unknown'
 on conflict(task_type,source_type,source_id) do nothing;
`;
const aiGuideIncidentTaskAuthorityMigration:PostgresMigration={id:"0083_ai_guide_incident_task_authority",checksum:createHash("sha256").update(aiGuideIncidentTaskAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiGuideIncidentTaskAuthoritySql);}};

const aiManualTaskTypePaginationSql=`
create index ai_manual_tasks_type_operations_page_idx on ai_manual_tasks(task_type,(case priority when 'critical' then 1 when 'high' then 2 when 'medium' then 3 else 4 end),created_at,id);
create index ai_manual_tasks_status_type_operations_page_idx on ai_manual_tasks(status,task_type,(case priority when 'critical' then 1 when 'high' then 2 when 'medium' then 3 else 4 end),created_at,id);
`;
const aiManualTaskTypePaginationMigration:PostgresMigration={id:"0084_ai_manual_task_type_pagination",checksum:createHash("sha256").update(aiManualTaskTypePaginationSql).digest("hex"),async up(transaction){await transaction.query(aiManualTaskTypePaginationSql);}};

const aiManualTaskOperationsSlaSql=`
create index ai_manual_tasks_active_type_sla_idx on ai_manual_tasks(task_type,status,created_at) where status in('open','in_progress');
`;
const aiManualTaskOperationsSlaMigration:PostgresMigration={id:"0085_ai_manual_task_operations_sla",checksum:createHash("sha256").update(aiManualTaskOperationsSlaSql).digest("hex"),async up(transaction){await transaction.query(aiManualTaskOperationsSlaSql);}};

const aiManualTaskSourceAuthoritySql=`
update ai_manual_tasks set source_id=user_id::text||':'||source_id where task_type='safety_review' and source_type='safety_event' and source_id not like user_id::text||':%';
do $$begin
 if exists(select 1 from ai_manual_tasks t left join ai_generation_jobs j on j.id=t.generation_id where t.task_type='generation_failure' and (t.generation_id is null or t.source_type<>'generation_job' or t.source_id<>t.generation_id::text or j.id is null or j.user_id<>t.user_id)) then raise exception 'AI_MANUAL_TASK_GENERATION_SOURCE_BACKFILL_INVALID' using errcode='23514';end if;
 if exists(select 1 from ai_manual_tasks t where t.task_type='safety_review' and (t.generation_id is not null or t.source_type<>'safety_event' or t.title<>'AI 生成请求需要人工安全复核' or t.priority<>'high' or not exists(select 1 from ai_generation_safety_events e where e.user_id=t.user_id and e.decision='review' and t.source_id=t.user_id::text||':'||e.input_fingerprint))) then raise exception 'AI_MANUAL_TASK_SAFETY_SOURCE_BACKFILL_INVALID' using errcode='23514';end if;
end$$;
create or replace function guard_ai_manual_task_source_authority() returns trigger language plpgsql as $$declare identity_changed boolean;begin
 if tg_op='DELETE' then raise exception 'AI_MANUAL_TASK_SOURCE_IMMUTABLE' using errcode='23514';end if;
 if tg_op='INSERT' then identity_changed:=true;else identity_changed:=(new.generation_id,new.user_id,new.task_type,new.source_type,new.source_id,new.title,new.created_at) is distinct from (old.generation_id,old.user_id,old.task_type,old.source_type,old.source_id,old.title,old.created_at);end if;
 if new.task_type in('cost_anomaly','worker_incident','quota_review') then
  if tg_op='INSERT' then raise exception 'AI_MANUAL_TASK_PRODUCER_UNAVAILABLE' using errcode='23514';end if;
  if identity_changed or (new.priority,new.reason) is distinct from (old.priority,old.reason) then raise exception 'AI_MANUAL_TASK_LEGACY_SOURCE_IMMUTABLE' using errcode='23514';end if;
  return new;
 end if;
 if identity_changed and new.task_type='generation_failure' and (new.generation_id is null or new.source_type<>'generation_job' or new.source_id<>new.generation_id::text or new.title<>'AI 生成任务失败' or not exists(select 1 from ai_generation_jobs j where j.id=new.generation_id and j.user_id=new.user_id and j.status='failed')) then raise exception 'AI_MANUAL_TASK_GENERATION_SOURCE_INVALID' using errcode='23514';end if;
 if identity_changed and new.task_type='safety_review' and (new.generation_id is not null or new.source_type<>'safety_event' or new.title<>'AI 生成请求需要人工安全复核' or new.priority<>'high' or not exists(select 1 from ai_generation_safety_events e where e.user_id=new.user_id and e.decision='review' and new.source_id=new.user_id::text||':'||e.input_fingerprint)) then raise exception 'AI_MANUAL_TASK_SAFETY_SOURCE_INVALID' using errcode='23514';end if;
 return new;
end$$;
create trigger ai_manual_task_source_authority_guard before insert or update or delete on ai_manual_tasks for each row execute function guard_ai_manual_task_source_authority();
`;
const aiManualTaskSourceAuthorityMigration:PostgresMigration={id:"0086_ai_manual_task_source_authority",checksum:createHash("sha256").update(aiManualTaskSourceAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiManualTaskSourceAuthoritySql);}};

const aiGenerationFailureAttemptAuthoritySql=`
drop trigger ai_manual_task_source_authority_guard on ai_manual_tasks;
update ai_manual_tasks t set source_type='generation_attempt',source_id=t.generation_id::text||':'||coalesce((select c.attempt_count from ai_generation_cost_events c where c.generation_id=t.generation_id and c.status='failed' order by abs(extract(epoch from(coalesce(c.finished_at,c.started_at)-t.created_at))),c.attempt_count limit 1),1)::text where t.task_type='generation_failure';
do $$begin
 if exists(select 1 from ai_manual_tasks t left join ai_generation_jobs j on j.id=t.generation_id where t.task_type='generation_failure' and (t.generation_id is null or t.source_type<>'generation_attempt' or j.id is null or j.user_id<>t.user_id or not exists(select 1 from ai_generation_cost_events c where c.generation_id=t.generation_id and c.user_id=t.user_id and c.status='failed' and t.source_id=t.generation_id::text||':'||c.attempt_count::text))) then raise exception 'AI_MANUAL_TASK_GENERATION_ATTEMPT_BACKFILL_INVALID' using errcode='23514';end if;
end$$;
create or replace function guard_ai_manual_task_source_authority() returns trigger language plpgsql as $$declare identity_changed boolean;begin
 if tg_op='DELETE' then raise exception 'AI_MANUAL_TASK_SOURCE_IMMUTABLE' using errcode='23514';end if;
 if tg_op='INSERT' then identity_changed:=true;else identity_changed:=(new.generation_id,new.user_id,new.task_type,new.source_type,new.source_id,new.title,new.created_at) is distinct from (old.generation_id,old.user_id,old.task_type,old.source_type,old.source_id,old.title,old.created_at);end if;
 if new.task_type in('cost_anomaly','worker_incident','quota_review') then
  if tg_op='INSERT' then raise exception 'AI_MANUAL_TASK_PRODUCER_UNAVAILABLE' using errcode='23514';end if;
  if identity_changed or (new.priority,new.reason) is distinct from (old.priority,old.reason) then raise exception 'AI_MANUAL_TASK_LEGACY_SOURCE_IMMUTABLE' using errcode='23514';end if;
  return new;
 end if;
 if identity_changed and new.task_type='generation_failure' and not exists(select 1 from ai_generation_jobs j join ai_generation_cost_events c on c.generation_id=j.id and c.user_id=j.user_id and c.attempt_count=j.attempt_count and c.status='failed' where j.id=new.generation_id and j.user_id=new.user_id and j.status='failed' and new.source_type='generation_attempt' and new.source_id=j.id::text||':'||j.attempt_count::text and new.title='AI 生成任务失败' and new.priority=case when j.retryable then 'medium' else 'high' end and new.reason=coalesce(j.error_message,j.error_code,'AI_GENERATION_FAILED') and new.status='open' and new.version=1 and new.assigned_to is null and new.resolution is null and new.resolved_at is null) then raise exception 'AI_MANUAL_TASK_GENERATION_SOURCE_INVALID' using errcode='23514';end if;
 if identity_changed and new.task_type='safety_review' and (new.generation_id is not null or new.source_type<>'safety_event' or new.title<>'AI 生成请求需要人工安全复核' or new.priority<>'high' or not exists(select 1 from ai_generation_safety_events e where e.user_id=new.user_id and e.decision='review' and new.source_id=new.user_id::text||':'||e.input_fingerprint)) then raise exception 'AI_MANUAL_TASK_SAFETY_SOURCE_INVALID' using errcode='23514';end if;
 return new;
end$$;
create trigger ai_manual_task_source_authority_guard before insert or update or delete on ai_manual_tasks for each row execute function guard_ai_manual_task_source_authority();
insert into ai_manual_tasks(generation_id,user_id,task_type,source_type,source_id,title,priority,reason)
select j.id,j.user_id,'generation_failure','generation_attempt',j.id::text||':'||j.attempt_count::text,'AI 生成任务失败',case when j.retryable then 'medium' else 'high' end,coalesce(j.error_message,j.error_code,'AI_GENERATION_FAILED') from ai_generation_jobs j join ai_generation_cost_events c on c.generation_id=j.id and c.user_id=j.user_id and c.attempt_count=j.attempt_count and c.status='failed' where j.status='failed' on conflict(task_type,source_type,source_id) do nothing;
create or replace function validate_ai_manual_task_operation_event() returns trigger language plpgsql as $$begin
 if new.request_fingerprint is null then return new;end if;
 if not exists(select 1 from ai_manual_tasks t where t.id=new.task_id and t.version=new.result_task_version and t.status=new.to_status and ((new.action='claim' and new.from_status='open' and new.to_status='in_progress' and t.assigned_to=new.actor_id) or (new.action in('resolve','dismiss') and new.from_status='in_progress' and new.to_status=case when new.action='resolve' then 'resolved' else 'dismissed' end and t.assigned_to=new.actor_id) or (new.action='retry_generation' and new.from_status='in_progress' and new.to_status='resolved' and t.assigned_to=new.actor_id))) then raise exception 'AI_MANUAL_TASK_EVENT_TASK_INVALID' using errcode='23514';end if;
 if new.action='retry_generation' and not exists(select 1 from ai_manual_tasks t join ai_generation_jobs j on j.id=t.generation_id where t.id=new.task_id and t.task_type='generation_failure' and t.source_type='generation_attempt' and t.source_id=j.id::text||':'||new.expected_generation_attempt_count::text and j.status='queued' and j.attempt_count=new.expected_generation_attempt_count and j.retryable and exists(select 1 from ai_credit_reservations r where r.generation_id=j.id and r.user_id=j.user_id and r.attempt_count=new.expected_generation_attempt_count+1 and r.status='reserved')) then raise exception 'AI_MANUAL_TASK_EVENT_GENERATION_INVALID' using errcode='23514';end if;
 return new;
end$$;
`;
const aiGenerationFailureAttemptAuthorityMigration:PostgresMigration={id:"0087_ai_generation_failure_attempt_authority",checksum:createHash("sha256").update(aiGenerationFailureAttemptAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiGenerationFailureAttemptAuthoritySql);}};

const aiDisplaySessionCreateReceiptAuthoritySql=`
create table ai_display_session_create_receipts(
 idempotency_key uuid not null,
 user_id uuid not null references profiles(id) on delete restrict,
 session_id uuid not null references ai_display_sessions(id) on delete restrict,
 generation_id uuid not null references ai_generation_jobs(id) on delete restrict,
 result_session_version integer not null check(result_session_version=1),
 request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),
 generation_input_fingerprint text not null check(generation_input_fingerprint~'^[0-9a-f]{64}$'),
 billing_price_version text not null check(length(btrim(billing_price_version)) between 1 and 120),
 created_at timestamptz not null default now(),
 primary key(user_id,idempotency_key),
 unique(user_id,session_id),
 unique(user_id,generation_id)
);
do $$begin
 if exists(select 1 from ai_display_sessions s where nullif(s.generation_ids->>'front','') is null or s.generation_ids->>'front'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' or not exists(select 1 from ai_generation_jobs j where j.id=(s.generation_ids->>'front')::uuid and j.user_id=s.user_id and j.kind='scene')) then raise exception 'AI_DISPLAY_SESSION_CREATE_RECEIPT_BACKFILL_INVALID' using errcode='23514';end if;
end$$;
insert into ai_display_session_create_receipts(idempotency_key,user_id,session_id,generation_id,result_session_version,request_fingerprint,generation_input_fingerprint,billing_price_version,created_at)
select s.idempotency_key,s.user_id,s.id,(s.generation_ids->>'front')::uuid,1,s.request_fingerprint,j.input_fingerprint,j.billing_price_version,s.created_at from ai_display_sessions s join ai_generation_jobs j on j.id=(s.generation_ids->>'front')::uuid and j.user_id=s.user_id;
create index ai_display_session_create_receipt_user_idx on ai_display_session_create_receipts(user_id,created_at desc,idempotency_key);
create or replace function validate_ai_display_session_create_receipt() returns trigger language plpgsql as $$begin
 if not exists(select 1 from ai_display_sessions s join ai_generation_jobs j on j.id=new.generation_id and j.user_id=new.user_id join ai_credit_reservations r on r.generation_id=j.id and r.user_id=j.user_id and r.attempt_count=1 where s.id=new.session_id and s.user_id=new.user_id and s.idempotency_key=new.idempotency_key and s.request_fingerprint=new.request_fingerprint and s.status='active' and s.version=new.result_session_version and s.completed_at is null and s.expires_at>now() and s.generation_ids=jsonb_build_object('front',new.generation_id::text) and j.kind='scene' and j.status='queued' and j.attempt_count=0 and not j.provider_invoked and j.lease_owner is null and j.input_fingerprint=new.generation_input_fingerprint and j.billing_price_version=new.billing_price_version and r.status='reserved' and r.price_version=new.billing_price_version) then raise exception 'AI_DISPLAY_SESSION_CREATE_RECEIPT_INVALID' using errcode='23514';end if;
 return new;
end$$;
create trigger ai_display_session_create_receipt_exact before insert on ai_display_session_create_receipts for each row execute function validate_ai_display_session_create_receipt();
create trigger ai_display_session_create_receipt_immutable before update or delete on ai_display_session_create_receipts for each row execute function prevent_ai_evidence_delete();
create or replace function require_ai_display_session_create_receipt() returns trigger language plpgsql as $$begin
 if not exists(select 1 from ai_display_session_create_receipts r where r.user_id=new.user_id and r.session_id=new.id and r.idempotency_key=new.idempotency_key and r.generation_id=(new.generation_ids->>'front')::uuid and r.result_session_version=new.version and r.request_fingerprint=new.request_fingerprint) then raise exception 'AI_DISPLAY_SESSION_CREATE_RECEIPT_REQUIRED' using errcode='23514';end if;
 return new;
end$$;
create constraint trigger ai_display_session_create_receipt_required after insert on ai_display_sessions deferrable initially deferred for each row execute function require_ai_display_session_create_receipt();
create or replace function guard_ai_display_session_identity() returns trigger language plpgsql as $$begin
 if (new.user_id,new.work_key,new.title,new.product_type,new.subject_kind,new.scene_preset,new.generation_input,new.idempotency_key,new.request_fingerprint,new.created_at,new.expires_at) is distinct from (old.user_id,old.work_key,old.title,old.product_type,old.subject_kind,old.scene_preset,old.generation_input,old.idempotency_key,old.request_fingerprint,old.created_at,old.expires_at) then raise exception 'AI_DISPLAY_SESSION_IDENTITY_IMMUTABLE' using errcode='23514';end if;
 return new;
end$$;
create trigger ai_display_session_identity_immutable before update on ai_display_sessions for each row execute function guard_ai_display_session_identity();
alter table ai_display_session_create_receipts enable row level security;
create policy ai_display_session_create_receipts_owner on ai_display_session_create_receipts using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
`;
const aiDisplaySessionCreateReceiptAuthorityMigration:PostgresMigration={id:"0088_ai_display_session_create_receipt_authority",checksum:createHash("sha256").update(aiDisplaySessionCreateReceiptAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiDisplaySessionCreateReceiptAuthoritySql);}};

const aiDisplayAngleAdmissionReceiptAuthoritySql=`
create table ai_display_angle_admission_receipts(
 idempotency_key uuid not null,
 user_id uuid not null references profiles(id) on delete restrict,
 session_id uuid not null references ai_display_sessions(id) on delete restrict,
 angle text not null check(angle in('front','side','back')),
 generation_id uuid not null references ai_generation_jobs(id) on delete restrict,
 expected_session_version integer not null check(expected_session_version>=1),
 result_session_version integer not null check(result_session_version=expected_session_version+1),
 result_generation_ids jsonb not null check(jsonb_typeof(result_generation_ids)='object' and pg_column_size(result_generation_ids)<=1024),
 request_fingerprint text not null check(request_fingerprint~'^[0-9a-f]{64}$'),
 generation_input_fingerprint text not null check(generation_input_fingerprint~'^[0-9a-f]{64}$'),
 billing_price_version text not null check(length(btrim(billing_price_version)) between 1 and 120),
 receipt_version smallint not null default 2 check(receipt_version in(1,2)),
 created_at timestamptz not null default now(),
 primary key(user_id,idempotency_key),
 unique(user_id,session_id,angle),
 unique(user_id,generation_id),
 check(result_generation_ids?angle and result_generation_ids->>angle=generation_id::text),
 check(receipt_version=1 or angle in('side','back'))
);
do $$begin
 if exists(select 1 from ai_display_sessions s cross join lateral jsonb_each_text(s.generation_ids) binding where binding.key<>'front' and s.version<2) then raise exception 'AI_DISPLAY_ANGLE_RECEIPT_BACKFILL_VERSION_INVALID' using errcode='23514';end if;
end$$;
insert into ai_display_angle_admission_receipts(idempotency_key,user_id,session_id,angle,generation_id,expected_session_version,result_session_version,result_generation_ids,request_fingerprint,generation_input_fingerprint,billing_price_version,receipt_version,created_at)
select binding.value::uuid,s.user_id,s.id,binding.key,binding.value::uuid,s.version-1,s.version,s.generation_ids,repeat('0',64),j.input_fingerprint,j.billing_price_version,1,j.created_at
from ai_display_sessions s cross join lateral jsonb_each_text(s.generation_ids) binding join ai_generation_jobs j on j.id=binding.value::uuid and j.user_id=s.user_id and j.kind='scene' where binding.key<>'front';
create index ai_display_angle_admission_receipt_user_idx on ai_display_angle_admission_receipts(user_id,created_at desc,idempotency_key);
create or replace function validate_ai_display_angle_admission_receipt() returns trigger language plpgsql as $$begin
 if new.receipt_version=1 then
  if not exists(select 1 from ai_display_sessions s join ai_generation_jobs j on j.id=new.generation_id and j.user_id=new.user_id where s.id=new.session_id and s.user_id=new.user_id and s.generation_ids->>new.angle=new.generation_id::text and s.generation_ids=new.result_generation_ids and s.version=new.result_session_version and j.kind='scene' and j.input_fingerprint=new.generation_input_fingerprint and j.billing_price_version=new.billing_price_version) then raise exception 'AI_DISPLAY_ANGLE_LEGACY_RECEIPT_INVALID' using errcode='23514';end if;
  return new;
 end if;
 if not exists(select 1 from ai_display_sessions s join ai_generation_jobs j on j.id=new.generation_id and j.user_id=new.user_id join ai_credit_reservations r on r.generation_id=j.id and r.user_id=j.user_id and r.attempt_count=1 where s.id=new.session_id and s.user_id=new.user_id and s.status='active' and s.version=new.result_session_version and s.completed_at is null and s.expires_at>now() and s.generation_ids=new.result_generation_ids and s.generation_ids->>new.angle=new.generation_id::text and j.kind='scene' and j.status='queued' and j.attempt_count=0 and not j.provider_invoked and j.lease_owner is null and j.input_fingerprint=new.generation_input_fingerprint and j.billing_price_version=new.billing_price_version and r.status='reserved' and r.price_version=new.billing_price_version) then raise exception 'AI_DISPLAY_ANGLE_RECEIPT_INVALID' using errcode='23514';end if;
 return new;
end$$;
create trigger ai_display_angle_admission_receipt_exact before insert on ai_display_angle_admission_receipts for each row execute function validate_ai_display_angle_admission_receipt();
create trigger ai_display_angle_admission_receipt_immutable before update or delete on ai_display_angle_admission_receipts for each row execute function prevent_ai_evidence_delete();
create or replace function require_ai_display_angle_admission_receipt() returns trigger language plpgsql as $$declare old_count integer;new_count integer;added record;begin
 if new.generation_ids is not distinct from old.generation_ids then return new;end if;
 select count(*) into old_count from jsonb_each_text(old.generation_ids);
 select count(*) into new_count from jsonb_each_text(new.generation_ids);
 if new_count<>old_count+1 or new.version<>old.version+1 or exists(select 1 from jsonb_each_text(old.generation_ids) binding where new.generation_ids->>binding.key is distinct from binding.value) then raise exception 'AI_DISPLAY_ANGLE_BINDING_TRANSITION_INVALID' using errcode='23514';end if;
 select key,value into added from jsonb_each_text(new.generation_ids) binding where not (old.generation_ids?binding.key);
 if added.key is null or not exists(select 1 from ai_display_angle_admission_receipts r where r.receipt_version=2 and r.user_id=new.user_id and r.session_id=new.id and r.angle=added.key and r.generation_id=added.value::uuid and r.expected_session_version=old.version and r.result_session_version=new.version and r.result_generation_ids=new.generation_ids) then raise exception 'AI_DISPLAY_ANGLE_RECEIPT_REQUIRED' using errcode='23514';end if;
 return new;
end$$;
create constraint trigger ai_display_angle_admission_receipt_required after update of generation_ids on ai_display_sessions deferrable initially deferred for each row execute function require_ai_display_angle_admission_receipt();
alter table ai_display_angle_admission_receipts enable row level security;
create policy ai_display_angle_admission_receipts_owner on ai_display_angle_admission_receipts using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
`;
const aiDisplayAngleAdmissionReceiptAuthorityMigration:PostgresMigration={id:"0089_ai_display_angle_admission_receipt_authority",checksum:createHash("sha256").update(aiDisplayAngleAdmissionReceiptAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiDisplayAngleAdmissionReceiptAuthoritySql);}};

const aiTemplateUsageEventResultAuthoritySql=`
alter table ai_template_usage_events add column result_use_count integer;
alter table ai_template_usage_events add column result_last_used_at timestamptz;
do $$begin
 if exists(select 1 from ai_template_usage_events e where e.counts_toward_projection and not exists(select 1 from ai_template_usage u where u.user_id=e.user_id and u.template_key=e.template_key)) then raise exception 'AI_TEMPLATE_USAGE_RESULT_BACKFILL_PROJECTION_MISSING' using errcode='23514';end if;
end$$;
drop trigger ai_template_usage_event_immutable on ai_template_usage_events;
update ai_template_usage_events e set result_use_count=u.baseline_use_count+(select count(*)::int from ai_template_usage_events counted where counted.user_id=e.user_id and counted.template_key=e.template_key and counted.counts_toward_projection and counted.event_sequence<=e.event_sequence),result_last_used_at=e.created_at from ai_template_usage u where e.counts_toward_projection and u.user_id=e.user_id and u.template_key=e.template_key;
create trigger ai_template_usage_event_immutable before update or delete on ai_template_usage_events for each row execute function prevent_ai_evidence_delete();
do $$begin
 if exists(select 1 from ai_template_usage_events e where (e.counts_toward_projection and (e.result_use_count is null or e.result_use_count<1 or e.result_last_used_at is distinct from e.created_at)) or (not e.counts_toward_projection and (e.result_use_count is not null or e.result_last_used_at is not null))) then raise exception 'AI_TEMPLATE_USAGE_RESULT_BACKFILL_INVALID' using errcode='23514';end if;
end$$;
alter table ai_template_usage_events add constraint ai_template_usage_event_result_shape check((counts_toward_projection and result_use_count is not null and result_use_count>=1 and result_last_used_at is not null and result_last_used_at=created_at) or (not counts_toward_projection and result_use_count is null and result_last_used_at is null));
create or replace function validate_ai_template_usage_event() returns trigger language plpgsql as $$declare prior_count integer;begin
 if not new.counts_toward_projection then raise exception 'AI_TEMPLATE_USAGE_EVENT_COUNT_INVALID' using errcode='23514';end if;
 if new.event_type='generation_admitted' then
  if new.generation_id is distinct from new.event_id or not exists(select 1 from ai_generation_jobs j where j.id=new.generation_id and j.user_id=new.user_id and j.input_fingerprint=new.request_fingerprint and btrim(j.input->>'templateId')=new.template_key) then raise exception 'AI_TEMPLATE_USAGE_GENERATION_EVENT_INVALID' using errcode='23514';end if;
 elsif new.generation_id is not null then raise exception 'AI_TEMPLATE_USAGE_EXPLICIT_EVENT_INVALID' using errcode='23514';
 end if;
 select u.use_count into prior_count from ai_template_usage u where u.user_id=new.user_id and u.template_key=new.template_key;
 if new.result_use_count is null or new.result_last_used_at is null or new.result_use_count<>coalesce(prior_count,0)+1 or new.result_last_used_at is distinct from new.created_at then raise exception 'AI_TEMPLATE_USAGE_EVENT_RESULT_INVALID' using errcode='23514';end if;
 return new;
end$$;
`;
const aiTemplateUsageEventResultAuthorityMigration:PostgresMigration={id:"0090_ai_template_usage_event_result_authority",checksum:createHash("sha256").update(aiTemplateUsageEventResultAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiTemplateUsageEventResultAuthoritySql);}};

const aiManualTaskOperationReceiptAuthoritySql=`
alter table ai_manual_task_events add column receipt_version smallint not null default 1;
alter table ai_manual_task_events add column result_generation_attempt_count integer;
alter table ai_manual_task_events add column result_generation_updated_at timestamptz;
alter table ai_manual_task_events drop constraint ai_manual_task_event_authority_shape;
alter table ai_manual_task_events add constraint ai_manual_task_event_authority_shape check(
 (request_fingerprint is null and receipt_version=1 and expected_task_version is null and result_task_version is null and expected_generation_status is null and expected_generation_attempt_count is null and result_generation_status is null and result_generation_attempt_count is null and result_generation_updated_at is null)
 or (request_fingerprint~'^[0-9a-f]{64}$' and actor_id is not null and receipt_version in(1,2) and expected_task_version>=1 and result_task_version=expected_task_version+1
  and ((action='retry_generation' and expected_generation_status='failed' and expected_generation_attempt_count between 1 and 3 and result_generation_status='queued') or (action<>'retry_generation' and expected_generation_status is null and expected_generation_attempt_count is null))
  and ((receipt_version=1 and result_generation_attempt_count is null and result_generation_updated_at is null) or (receipt_version=2 and ((result_generation_status is null and result_generation_attempt_count is null and result_generation_updated_at is null) or (result_generation_status in('queued','processing','cancel_requested','completed','failed','cancelled') and result_generation_attempt_count between 0 and 3 and result_generation_updated_at is not null)))))
);
create or replace function validate_ai_manual_task_operation_event() returns trigger language plpgsql as $$begin
 if new.request_fingerprint is null then return new;end if;
 if new.receipt_version<>2 then raise exception 'AI_MANUAL_TASK_RECEIPT_VERSION_INVALID' using errcode='23514';end if;
 if not exists(select 1 from ai_manual_tasks t where t.id=new.task_id and t.version=new.result_task_version and t.status=new.to_status and t.updated_at is not distinct from new.created_at and ((new.action='claim' and new.from_status='open' and new.to_status='in_progress' and t.assigned_to=new.actor_id and t.resolution is null and t.resolved_at is null) or (new.action in('resolve','dismiss') and new.from_status='in_progress' and new.to_status=case when new.action='resolve' then 'resolved' else 'dismissed' end and t.assigned_to=new.actor_id and t.resolution=new.reason and t.resolved_at is not distinct from new.created_at) or (new.action='retry_generation' and new.from_status='in_progress' and new.to_status='resolved' and t.assigned_to=new.actor_id and t.resolution=new.reason and t.resolved_at is not distinct from new.created_at))) then raise exception 'AI_MANUAL_TASK_EVENT_TASK_INVALID' using errcode='23514';end if;
 if new.result_generation_status is null then
  if exists(select 1 from ai_manual_tasks t where t.id=new.task_id and t.generation_id is not null) then raise exception 'AI_MANUAL_TASK_EVENT_GENERATION_SNAPSHOT_INVALID' using errcode='23514';end if;
 elsif not exists(select 1 from ai_manual_tasks t join ai_generation_jobs j on j.id=t.generation_id where t.id=new.task_id and j.status=new.result_generation_status and j.attempt_count=new.result_generation_attempt_count and j.updated_at is not distinct from new.result_generation_updated_at) then raise exception 'AI_MANUAL_TASK_EVENT_GENERATION_SNAPSHOT_INVALID' using errcode='23514';
 end if;
 if new.action='retry_generation' and not exists(select 1 from ai_manual_tasks t join ai_generation_jobs j on j.id=t.generation_id where t.id=new.task_id and t.task_type='generation_failure' and t.source_type='generation_attempt' and t.source_id=j.id::text||':'||new.expected_generation_attempt_count::text and j.status='queued' and j.attempt_count=new.expected_generation_attempt_count and j.retryable and exists(select 1 from ai_credit_reservations r where r.generation_id=j.id and r.user_id=j.user_id and r.attempt_count=new.expected_generation_attempt_count+1 and r.status='reserved')) then raise exception 'AI_MANUAL_TASK_EVENT_GENERATION_INVALID' using errcode='23514';end if;
 return new;
end$$;
`;
const aiManualTaskOperationReceiptAuthorityMigration:PostgresMigration={id:"0091_ai_manual_task_operation_receipt_authority",checksum:createHash("sha256").update(aiManualTaskOperationReceiptAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiManualTaskOperationReceiptAuthoritySql);}};

const aiGenerationFailureReasonAuthoritySql=`
create or replace function ai_generation_failure_reason(value text) returns text language sql immutable as $$
 select case
  when upper(btrim(coalesce(value,'')))='TIMEOUTERROR' then 'AI_PROVIDER_TIMEOUT'
  when upper(btrim(coalesce(value,''))) in('','ERROR') then 'AI_PROVIDER_FAILURE'
  when upper(btrim(value))~'^[A-Z][A-Z0-9_]{2,79}$' then upper(btrim(value))
  else 'AI_PROVIDER_FAILURE'
 end
$$;
update ai_manual_tasks t set reason=ai_generation_failure_reason(c.error_code)
from ai_generation_cost_events c
where t.task_type='generation_failure'
 and t.generation_id=c.generation_id
 and t.user_id=c.user_id
 and t.source_type='generation_attempt'
 and t.source_id=c.generation_id::text||':'||c.attempt_count::text
 and c.status='failed'
 and t.reason is distinct from ai_generation_failure_reason(c.error_code);
do $$begin
 if exists(
  select 1 from ai_manual_tasks t
  where t.task_type='generation_failure' and not exists(
   select 1 from ai_generation_cost_events c
   where c.generation_id=t.generation_id and c.user_id=t.user_id and c.status='failed'
    and t.source_type='generation_attempt'
    and t.source_id=c.generation_id::text||':'||c.attempt_count::text
    and t.reason=ai_generation_failure_reason(c.error_code)
  )
 ) then raise exception 'AI_MANUAL_TASK_GENERATION_REASON_BACKFILL_INVALID' using errcode='23514';end if;
end$$;
alter table ai_manual_tasks add constraint ai_manual_task_generation_failure_reason_shape check(task_type<>'generation_failure' or reason~'^[A-Z][A-Z0-9_]{2,79}$');
create or replace function guard_ai_manual_task_source_authority() returns trigger language plpgsql as $$declare identity_changed boolean;begin
 if tg_op='DELETE' then raise exception 'AI_MANUAL_TASK_SOURCE_IMMUTABLE' using errcode='23514';end if;
 if tg_op='INSERT' then identity_changed:=true;else identity_changed:=(new.generation_id,new.user_id,new.task_type,new.source_type,new.source_id,new.title,new.created_at) is distinct from (old.generation_id,old.user_id,old.task_type,old.source_type,old.source_id,old.title,old.created_at);end if;
 if new.task_type in('cost_anomaly','worker_incident','quota_review') then
  if tg_op='INSERT' then raise exception 'AI_MANUAL_TASK_PRODUCER_UNAVAILABLE' using errcode='23514';end if;
  if identity_changed or (new.priority,new.reason) is distinct from (old.priority,old.reason) then raise exception 'AI_MANUAL_TASK_LEGACY_SOURCE_IMMUTABLE' using errcode='23514';end if;
  return new;
 end if;
 if new.task_type='generation_failure' then
  if tg_op='UPDATE' and (identity_changed or (new.priority,new.reason) is distinct from (old.priority,old.reason)) then raise exception 'AI_MANUAL_TASK_GENERATION_SOURCE_IMMUTABLE' using errcode='23514';end if;
  if identity_changed and not exists(
   select 1 from ai_generation_jobs j
   join ai_generation_cost_events c on c.generation_id=j.id and c.user_id=j.user_id and c.attempt_count=j.attempt_count and c.status='failed'
   where j.id=new.generation_id and j.user_id=new.user_id and j.status='failed'
    and new.source_type='generation_attempt' and new.source_id=j.id::text||':'||c.attempt_count::text
    and new.title='AI 生成任务失败' and new.priority=case when j.retryable then 'medium' else 'high' end
    and new.reason=ai_generation_failure_reason(c.error_code)
    and new.status='open' and new.version=1 and new.assigned_to is null and new.resolution is null and new.resolved_at is null
  ) then raise exception 'AI_MANUAL_TASK_GENERATION_SOURCE_INVALID' using errcode='23514';end if;
  return new;
 end if;
 if identity_changed and new.task_type='safety_review' and (new.generation_id is not null or new.source_type<>'safety_event' or new.title<>'AI 生成请求需要人工安全复核' or new.priority<>'high' or not exists(select 1 from ai_generation_safety_events e where e.user_id=new.user_id and e.decision='review' and new.source_id=new.user_id::text||':'||e.input_fingerprint)) then raise exception 'AI_MANUAL_TASK_SAFETY_SOURCE_INVALID' using errcode='23514';end if;
 return new;
end$$;
`;
const aiGenerationFailureReasonAuthorityMigration:PostgresMigration={id:"0092_ai_generation_failure_reason_authority",checksum:createHash("sha256").update(aiGenerationFailureReasonAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiGenerationFailureReasonAuthoritySql);}};

const aiGenerationJobStateAuthoritySql=`
do $$begin
 if exists(select 1 from ai_generation_jobs where not(
  (status='queued' and lease_owner is null and lease_until is null and image_url is null and storage_path is null and error_code is null and error_message is null and retryable and cancel_requested_at is null and completed_at is null)
  or (status='processing' and lease_owner is not null and lease_until is not null and started_at is not null and image_url is null and storage_path is null and error_code is null and error_message is null and retryable and cancel_requested_at is null and completed_at is null)
  or (status='cancel_requested' and lease_owner is not null and lease_until is not null and started_at is not null and image_url is null and storage_path is null and error_code is null and error_message is null and retryable and cancel_requested_at is not null and completed_at is null)
  or (status='completed' and lease_owner is null and lease_until is null and nullif(btrim(image_url),'') is not null and error_code is null and error_message is null and not retryable and cancel_requested_at is null and completed_at is not null)
  or (status='failed' and lease_owner is null and lease_until is null and image_url is null and storage_path is null and nullif(btrim(error_code),'') is not null and nullif(btrim(error_message),'') is not null and cancel_requested_at is null and completed_at is not null)
  or (status='cancelled' and lease_owner is null and lease_until is null and image_url is null and storage_path is null and not retryable and cancel_requested_at is not null and completed_at is not null)
 )) then raise exception 'AI_GENERATION_JOB_STATE_BACKFILL_INVALID' using errcode='23514';end if;
end$$;
alter table ai_generation_jobs add constraint ai_generation_job_state_authority check(
 (status='queued' and lease_owner is null and lease_until is null and image_url is null and storage_path is null and error_code is null and error_message is null and retryable and cancel_requested_at is null and completed_at is null)
 or (status='processing' and lease_owner is not null and lease_until is not null and started_at is not null and image_url is null and storage_path is null and error_code is null and error_message is null and retryable and cancel_requested_at is null and completed_at is null)
 or (status='cancel_requested' and lease_owner is not null and lease_until is not null and started_at is not null and image_url is null and storage_path is null and error_code is null and error_message is null and retryable and cancel_requested_at is not null and completed_at is null)
 or (status='completed' and lease_owner is null and lease_until is null and nullif(btrim(image_url),'') is not null and error_code is null and error_message is null and not retryable and cancel_requested_at is null and completed_at is not null)
 or (status='failed' and lease_owner is null and lease_until is null and image_url is null and storage_path is null and nullif(btrim(error_code),'') is not null and nullif(btrim(error_message),'') is not null and cancel_requested_at is null and completed_at is not null)
 or (status='cancelled' and lease_owner is null and lease_until is null and image_url is null and storage_path is null and not retryable and cancel_requested_at is not null and completed_at is not null)
);
`;
const aiGenerationJobStateAuthorityMigration:PostgresMigration={id:"0093_ai_generation_job_state_authority",checksum:createHash("sha256").update(aiGenerationJobStateAuthoritySql).digest("hex"),async up(transaction){await transaction.query(aiGenerationJobStateAuthoritySql);}};

const afterSaleEvidenceSql=`
create table if not exists after_sale_evidence(
 id uuid primary key default gen_random_uuid(),request_id uuid not null references after_sale_requests(id) on delete restrict,
 owner_id uuid not null references profiles(id) on delete restrict,file_name text not null,
 content_type text not null check(content_type in('image/jpeg','image/png','image/webp')),
 byte_length integer not null check(byte_length between 16 and 8388608),sha256 text not null check(sha256~'^[0-9a-f]{64}$'),
 bytes bytea not null check(octet_length(bytes)=byte_length),source_event_key text not null unique,created_at timestamptz not null default now(),
 unique(request_id,sha256)
);
create index if not exists after_sale_evidence_request_idx on after_sale_evidence(request_id,created_at asc,id asc);
alter table after_sale_evidence enable row level security;
do $$ begin
 if not exists(select 1 from pg_policies where schemaname=current_schema() and tablename='after_sale_evidence' and policyname='after_sale_evidence_owner') then
  create policy after_sale_evidence_owner on after_sale_evidence using(owner_id=nullif(current_setting('app.account_id',true),'')::uuid or exists(select 1 from after_sale_requests r where r.id=request_id and r.user_id=nullif(current_setting('app.account_id',true),'')::uuid));
 end if;
end $$;
`;
const afterSaleEvidenceMigration:PostgresMigration={id:"0094_after_sale_evidence",checksum:createHash("sha256").update(afterSaleEvidenceSql).digest("hex"),async up(transaction){await transaction.query(afterSaleEvidenceSql);}};

export const postgresSchemaMigrations: readonly PostgresMigration[] = [
  publicReadModelsMigration,
  accountIdentityMigration,
  merchantCatalogMigration,
  productGovernanceMigration,
  aiGenerationMigration,
  commerceOrdersMigration,
  contentCommunityMigration,
  afterSalesSettlementMigration,
  platformGovernanceMigration,
  observabilityReleaseMigration,
  legacyDataContinuityMigration,
  checkoutAuthorityMigration,
  contentPublicationAuthorityMigration,
  paymentAuthorityMigration,
  paymentAnomalyObservabilityMigration,
  paymentAnomalyAlertOutboxMigration,
  paymentOperationsObservabilityMigration,
  paymentQuerySchedulerMigration,
  checkoutSubmissionRecoveryMigration,
  afterSalesReadPaginationMigration,
  settlementBatchReadPaginationMigration,
  settlementReconciliationReadPaginationMigration,
  settlementAdjustmentReadPaginationMigration,
  settlementReconciliationExportAuditMigration,
  settlementReconciliationImportBatchingMigration,
  merchantSettlementReportPaginationMigration,
  settlementBatchCreationHardeningMigration,
  settlementBatchActionHardeningMigration,
  settlementAdjustmentActionHardeningMigration,
  settlementAdjustmentCreationHardeningMigration,
  refundCommandRecoveryMigration,
  refundInventoryAuthorityMigration,
  refundInventoryOperationsReadMigration,
  refundInventoryItemAuthorityMigration,
  refundInventoryCompensationMigration,
  refundInventoryRemediationAlertSchedulerMigration,
  alertDeliveryLeaseFencingMigration,
  alertRequeueReceiptsMigration,
  observabilityIngestReceiptsMigration,
  experienceMetricMinuteRollupsMigration,
  conversionFunnelDailyRollupsMigration,
  merchantPolicyOptionPaginationMigration,
  productPolicyBindingAuthorityMigration,
  merchantProductReadPaginationMigration,
  productReviewQueuePaginationMigration,
  contentSafetyReadPaginationMigration,
  contentSafetyAuthorizationAuditMigration,
  productReviewAuthorizationAuditMigration,
  merchantStoreAuthorizationAuditMigration,
  merchantStoreGovernancePaginationMigration,
  merchantProductVariantHardeningMigration,
  productCategoryAuthorityMigration,
  merchantCatalogTaskReadAuthorityMigration,
  merchantInventoryReadPaginationMigration,
  orderOperationsReadPaginationMigration,
  orderOperationsMutationReceiptMigration,
  notificationAuthorityMigration,
  notificationOutboxDeliveryMigration,
  ownedCollectionsAuthorityMigration,
  checkoutCollectionsAuthorityMigration,
  afterSalesIdempotencyAuthorityMigration,
  afterSaleMessageReadAuthorityMigration,
  aiDisplayAdmissionAuthorityMigration,
  aiDesignGenerationAuthorityMigration,
  aiDesignRetryAuthorityMigration,
  aiDesignApplyAuthorityMigration,
  aiDesignCancelAuthorityMigration,
  aiDesignResetAuthorityMigration,
  aiDesignIntentAuthorityMigration,
  aiDesignStrategiesAuthorityMigration,
  aiDesignSessionCreateAuthorityMigration,
  aiTemplateUsageAuthorityMigration,
  aiDisplayCancelAuthorityMigration,
  aiGenerationCancelAuthorityMigration,
  aiManualTaskOperationAuthorityMigration,
  aiManualTaskReadPaginationMigration,
  aiManualTaskEventReadPaginationMigration,
  aiGenerationOperationsReadPaginationMigration,
  aiGenerationEvidenceReadMigration,
  aiGenerationLeaseFencingMigration,
  aiGuideCommandAuthorityMigration,
  aiGuideOperationAuthorityMigration,
  aiGuideIncidentTaskAuthorityMigration,
  aiManualTaskTypePaginationMigration,
  aiManualTaskOperationsSlaMigration,
  aiManualTaskSourceAuthorityMigration,
  aiGenerationFailureAttemptAuthorityMigration,
  aiDisplaySessionCreateReceiptAuthorityMigration,
  aiDisplayAngleAdmissionReceiptAuthorityMigration,
  aiTemplateUsageEventResultAuthorityMigration,
  aiManualTaskOperationReceiptAuthorityMigration,
  aiGenerationFailureReasonAuthorityMigration,
  aiGenerationJobStateAuthorityMigration,
  afterSaleEvidenceMigration,
];
