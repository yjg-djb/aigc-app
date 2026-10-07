-- Additive candidate schema. Apply through the existing migration runner before enabling CREATIVE_MATERIALS_ENABLED.
begin;
create table creative_materials (
 id uuid primary key, owner_id uuid not null references profiles(id) on delete restrict,
 name text not null check(length(name) between 1 and 120),
 content_type text not null check(content_type in ('image/jpeg','image/png','image/webp','video/mp4','video/quicktime')),
 byte_length integer not null check(byte_length between 16 and 52428800),
 md5 text not null check(md5 ~ '^[a-f0-9]{32}$'), sha256 text check(sha256 ~ '^[a-f0-9]{64}$'),
 object_key text not null unique, public_url text not null unique check(public_url ~ '^https://'), state text not null default 'reserved' check(state in ('reserved','ready','revoked')),
 idempotency_key uuid not null, fingerprint text not null, created_at timestamptz not null default clock_timestamp(),
 unique(owner_id,idempotency_key), check((state='ready')=(sha256 is not null) or state='revoked'),
 check(content_type like 'video/%' or byte_length<=8388608)
);
create index creative_materials_owner on creative_materials(owner_id,created_at);
create table platform_ip_materials (
 material_id uuid primary key references creative_materials(id) on delete restrict,
 title text not null check(length(title) between 1 and 120), category text not null default '',
 rights_ref text not null check(length(rights_ref) between 1 and 500),
 rights_expires_at timestamptz not null, enabled boolean not null default false
);
-- Only the platform operator may curate IP rights. There is no consumer write endpoint.
create table creative_material_previews (
 token_sha256 text primary key check(token_sha256 ~ '^[a-f0-9]{64}$'),
 owner_id uuid not null references profiles(id),material_id uuid not null references creative_materials(id),
 expires_at timestamptz not null
);
create index creative_material_previews_expiry on creative_material_previews(expires_at);
alter table creative_materials enable row level security;
create policy creative_material_owner on creative_materials using(owner_id=nullif(current_setting('app.account_id',true),'')::uuid);
alter table platform_ip_materials enable row level security;
alter table creative_material_previews enable row level security;
create policy creative_material_preview_owner on creative_material_previews using(owner_id=nullif(current_setting('app.account_id',true),'')::uuid);
commit;
