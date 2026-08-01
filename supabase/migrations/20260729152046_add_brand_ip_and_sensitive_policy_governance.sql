-- Brand, IP-license and sensitive-term governance are server-only control data.
-- Evidence files are referenced by private object paths only; no public URL is stored.

create table if not exists public.brand_registry (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  normalized_name text not null unique check (char_length(normalized_name) between 1 and 120),
  aliases text[] not null default '{}',
  logo_url text,
  owner_entity_name text not null check (char_length(btrim(owner_entity_name)) between 2 and 200),
  owner_store_id uuid not null references public.stores(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending','active','suspended','rejected')),
  verification_note text,
  created_by uuid references public.profiles(id) on delete set null,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ip_license_grants (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid references public.brand_registry(id) on delete restrict,
  ip_name text not null check (char_length(btrim(ip_name)) between 1 and 160),
  licensor_name text not null check (char_length(btrim(licensor_name)) between 2 and 200),
  licensee_store_id uuid not null references public.stores(id) on delete restrict,
  territories text[] not null default '{}',
  channels text[] not null default '{}',
  category_ids uuid[] not null default '{}',
  starts_at timestamptz not null,
  expires_at timestamptz not null,
  status text not null default 'pending' check (status in ('draft','pending','active','expired','revoked','rejected')),
  evidence_object_path text,
  license_reference text not null check (char_length(btrim(license_reference)) between 2 and 120),
  review_note text,
  created_by uuid references public.profiles(id) on delete set null,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (expires_at > starts_at),
  check (evidence_object_path is null or evidence_object_path ~* '^ip-license-evidence/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}(/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}){0,4}$')
);

create table if not exists public.sensitive_term_rules (
  id uuid primary key default gen_random_uuid(),
  term text not null check (char_length(btrim(term)) between 1 and 120),
  normalized_term text not null check (char_length(normalized_term) between 1 and 120),
  match_mode text not null default 'contains' check (match_mode in ('exact','contains')),
  scopes text[] not null check (cardinality(scopes) between 1 and 3 and scopes <@ array['product','content','ai']::text[]),
  decision text not null check (decision in ('monitor','review','block')),
  status text not null default 'active' check (status in ('active','disabled')),
  note text,
  version integer not null default 1 check (version > 0),
  created_by uuid references public.profiles(id) on delete set null,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(normalized_term, match_mode)
);

create table if not exists public.policy_governance_events (
  id uuid primary key default gen_random_uuid(),
  resource_type text not null check (resource_type in ('brand','ip_license','sensitive_term')),
  resource_id uuid not null,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  from_status text,
  to_status text,
  reason text not null check (char_length(btrim(reason)) between 4 and 500),
  source_event_key text not null unique,
  before_state jsonb not null default '{}'::jsonb,
  after_state jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.products
  add column if not exists brand_id uuid references public.brand_registry(id) on delete restrict,
  add column if not exists ip_license_id uuid references public.ip_license_grants(id) on delete restrict,
  add column if not exists policy_decision text not null default 'allow' check (policy_decision in ('allow','monitor','review','block')),
  add column if not exists policy_rule_ids uuid[] not null default '{}';

create index if not exists brand_registry_status_updated_idx on public.brand_registry(status, updated_at desc);
create index if not exists ip_license_store_status_expiry_idx on public.ip_license_grants(licensee_store_id, status, expires_at);
create index if not exists ip_license_brand_idx on public.ip_license_grants(brand_id) where brand_id is not null;
create index if not exists sensitive_term_scope_status_idx on public.sensitive_term_rules using gin(scopes) where status = 'active';
create index if not exists policy_governance_events_resource_idx on public.policy_governance_events(resource_type, resource_id, created_at desc);
create index if not exists products_brand_idx on public.products(brand_id) where brand_id is not null;
create index if not exists products_ip_license_idx on public.products(ip_license_id) where ip_license_id is not null;

alter table public.brand_registry enable row level security;
alter table public.ip_license_grants enable row level security;
alter table public.sensitive_term_rules enable row level security;
alter table public.policy_governance_events enable row level security;

revoke all on public.brand_registry, public.ip_license_grants,
  public.sensitive_term_rules, public.policy_governance_events
from public, anon, authenticated, service_role;
grant select, insert, update on public.brand_registry, public.ip_license_grants, public.sensitive_term_rules to service_role;
grant select, insert on public.policy_governance_events to service_role;

drop trigger if exists policy_governance_events_immutable_trigger on public.policy_governance_events;
create trigger policy_governance_events_immutable_trigger
before update or delete on public.policy_governance_events
for each row execute function public.prevent_platform_audit_mutation();

create or replace function public.create_policy_resource_idempotent(
  p_resource_type text,
  p_resource_id uuid,
  p_actor_id uuid,
  p_payload jsonb,
  p_reason text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_existing public.policy_governance_events%rowtype;
  v_reason text := left(btrim(coalesce(p_reason,'')),500);
  v_status text;
begin
  if p_resource_id is null or p_actor_id is null or p_source_event_key is null
    or char_length(btrim(p_source_event_key)) not between 8 and 200
    or p_resource_type not in ('brand','ip_license','sensitive_term') or char_length(v_reason) < 4 then
    raise exception 'POLICY_GOVERNANCE_INPUT_INVALID';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.policy_governance_events where source_event_key=p_source_event_key;
  if found then
    if v_existing.resource_type<>p_resource_type or v_existing.resource_id<>p_resource_id then
      raise exception using errcode='P0001', message='POLICY_GOVERNANCE_IDEMPOTENCY_CONFLICT';
    end if;
    return p_resource_id;
  end if;

  if p_resource_type='brand' then
    v_status := coalesce(p_payload->>'status','pending');
    insert into public.brand_registry(id,name,normalized_name,aliases,logo_url,owner_entity_name,owner_store_id,status,verification_note,created_by)
    values(p_resource_id,p_payload->>'name',p_payload->>'normalized_name',
      coalesce(array(select jsonb_array_elements_text(coalesce(p_payload->'aliases','[]'::jsonb))),'{}'),
      nullif(p_payload->>'logo_url',''),p_payload->>'owner_entity_name',(p_payload->>'owner_store_id')::uuid,v_status,v_reason,p_actor_id);
  elsif p_resource_type='ip_license' then
    v_status := coalesce(p_payload->>'status','pending');
    insert into public.ip_license_grants(id,brand_id,ip_name,licensor_name,licensee_store_id,territories,channels,category_ids,starts_at,expires_at,status,evidence_object_path,license_reference,review_note,created_by)
    values(p_resource_id,nullif(p_payload->>'brand_id','')::uuid,p_payload->>'ip_name',p_payload->>'licensor_name',(p_payload->>'licensee_store_id')::uuid,
      coalesce(array(select jsonb_array_elements_text(coalesce(p_payload->'territories','[]'::jsonb))),'{}'),
      coalesce(array(select jsonb_array_elements_text(coalesce(p_payload->'channels','[]'::jsonb))),'{}'),
      coalesce(array(select item::uuid from jsonb_array_elements_text(coalesce(p_payload->'category_ids','[]'::jsonb)) as items(item)),'{}'),
      (p_payload->>'starts_at')::timestamptz,(p_payload->>'expires_at')::timestamptz,v_status,
      nullif(p_payload->>'evidence_object_path',''),p_payload->>'license_reference',v_reason,p_actor_id);
  else
    v_status := coalesce(p_payload->>'status','active');
    insert into public.sensitive_term_rules(id,term,normalized_term,match_mode,scopes,decision,status,note,created_by)
    values(p_resource_id,p_payload->>'term',p_payload->>'normalized_term',coalesce(p_payload->>'match_mode','contains'),
      coalesce(array(select jsonb_array_elements_text(coalesce(p_payload->'scopes','[]'::jsonb))),'{}'),
      p_payload->>'decision',v_status,v_reason,p_actor_id);
  end if;

  insert into public.policy_governance_events(resource_type,resource_id,actor_id,action,from_status,to_status,reason,source_event_key,after_state)
  values(p_resource_type,p_resource_id,p_actor_id,'create',null,v_status,v_reason,p_source_event_key,jsonb_build_object('status',v_status));
  insert into public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,after_state)
  values(p_actor_id,'platform.policy.manage',p_resource_type || '.create',p_resource_type,p_resource_id::text,p_source_event_key || ':audit',v_reason,jsonb_build_object('status',v_status));
  return p_resource_id;
end;
$$;

create or replace function public.transition_policy_resource_idempotent(
  p_resource_type text,
  p_resource_id uuid,
  p_actor_id uuid,
  p_to_status text,
  p_reason text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_existing public.policy_governance_events%rowtype;
  v_from_status text;
  v_reason text := left(btrim(coalesce(p_reason,'')),500);
  v_before jsonb;
begin
  if p_resource_id is null or p_actor_id is null or p_source_event_key is null
    or char_length(btrim(p_source_event_key)) not between 8 and 200
    or p_resource_type not in ('brand','ip_license','sensitive_term') or char_length(v_reason) < 4 then
    raise exception 'POLICY_GOVERNANCE_INPUT_INVALID';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.policy_governance_events where source_event_key=p_source_event_key;
  if found then
    if v_existing.resource_type<>p_resource_type or v_existing.resource_id<>p_resource_id or v_existing.to_status is distinct from p_to_status then
      raise exception using errcode='P0001', message='POLICY_GOVERNANCE_IDEMPOTENCY_CONFLICT';
    end if;
    return p_resource_id;
  end if;

  if p_resource_type='brand' then
    if p_to_status not in ('pending','active','suspended','rejected') then raise exception 'POLICY_STATUS_INVALID'; end if;
    select status,to_jsonb(b) into v_from_status,v_before from public.brand_registry b where id=p_resource_id for update;
    if not found then raise exception 'POLICY_RESOURCE_NOT_FOUND'; end if;
    update public.brand_registry set status=p_to_status,verification_note=v_reason,reviewed_by=p_actor_id,reviewed_at=now(),updated_at=now() where id=p_resource_id;
  elsif p_resource_type='ip_license' then
    if p_to_status not in ('draft','pending','active','expired','revoked','rejected') then raise exception 'POLICY_STATUS_INVALID'; end if;
    select status,to_jsonb(l) into v_from_status,v_before from public.ip_license_grants l where id=p_resource_id for update;
    if not found then raise exception 'POLICY_RESOURCE_NOT_FOUND'; end if;
    if p_to_status='active' and exists(select 1 from public.ip_license_grants where id=p_resource_id and (starts_at>now() or expires_at<=now() or evidence_object_path is null)) then raise exception 'IP_LICENSE_NOT_EFFECTIVE_OR_EVIDENCE_MISSING'; end if;
    update public.ip_license_grants set status=p_to_status,review_note=v_reason,reviewed_by=p_actor_id,reviewed_at=now(),updated_at=now() where id=p_resource_id;
  else
    if p_to_status not in ('active','disabled') then raise exception 'POLICY_STATUS_INVALID'; end if;
    select status,to_jsonb(r) into v_from_status,v_before from public.sensitive_term_rules r where id=p_resource_id for update;
    if not found then raise exception 'POLICY_RESOURCE_NOT_FOUND'; end if;
    update public.sensitive_term_rules set status=p_to_status,reviewed_by=p_actor_id,reviewed_at=now(),updated_at=now(),version=version+1 where id=p_resource_id;
  end if;

  insert into public.policy_governance_events(resource_type,resource_id,actor_id,action,from_status,to_status,reason,source_event_key,before_state,after_state)
  values(p_resource_type,p_resource_id,p_actor_id,'status_transition',v_from_status,p_to_status,v_reason,p_source_event_key,
    jsonb_build_object('status',v_from_status),jsonb_build_object('status',p_to_status));
  insert into public.platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state)
  values(p_actor_id,'platform.policy.manage',p_resource_type || '.status_transition',p_resource_type,p_resource_id::text,p_source_event_key || ':audit',v_reason,
    jsonb_build_object('status',v_from_status),jsonb_build_object('status',p_to_status));
  return p_resource_id;
end;
$$;

revoke all on function public.create_policy_resource_idempotent(text,uuid,uuid,jsonb,text,text),
  public.transition_policy_resource_idempotent(text,uuid,uuid,text,text,text)
from public, anon, authenticated, service_role;
grant execute on function public.create_policy_resource_idempotent(text,uuid,uuid,jsonb,text,text),
  public.transition_policy_resource_idempotent(text,uuid,uuid,text,text,text)
to service_role;

create or replace function public.enforce_product_rights_activation()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_brand public.brand_registry%rowtype;
  v_license public.ip_license_grants%rowtype;
begin
  if new.status <> 'active' then return new; end if;
  if new.policy_decision = 'block' then raise exception using errcode='23514', message='PRODUCT_POLICY_BLOCKED'; end if;
  if new.brand_id is not null then
    select * into v_brand from public.brand_registry where id=new.brand_id;
    if not found or v_brand.status <> 'active' then raise exception using errcode='23514', message='PRODUCT_BRAND_NOT_ACTIVE'; end if;
    if v_brand.owner_store_id <> new.store_id and new.ip_license_id is null then raise exception using errcode='23514', message='PRODUCT_BRAND_LICENSE_REQUIRED'; end if;
  end if;
  if new.ip_license_id is not null then
    select * into v_license from public.ip_license_grants where id=new.ip_license_id;
    if not found or v_license.status <> 'active' or v_license.evidence_object_path is null or v_license.licensee_store_id <> new.store_id
      or v_license.starts_at > now() or v_license.expires_at <= now()
      or (new.brand_id is not null and v_license.brand_id is not null and v_license.brand_id <> new.brand_id)
      or (cardinality(v_license.category_ids) > 0 and (new.category_id is null or not new.category_id = any(v_license.category_ids))) then
      raise exception using errcode='23514', message='PRODUCT_IP_LICENSE_NOT_EFFECTIVE';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_product_rights_activation() from public, anon, authenticated, service_role;
drop trigger if exists products_rights_activation_guard on public.products;
create trigger products_rights_activation_guard
before insert or update of status,brand_id,ip_license_id,category_id,policy_decision on public.products
for each row execute function public.enforce_product_rights_activation();

comment on table public.brand_registry is 'Server-only verified brand registry; aliases support consistent product and AI matching.';
comment on table public.ip_license_grants is 'Server-only IP license grants. evidence_object_path always points to a private object.';
comment on table public.sensitive_term_rules is 'Versioned exact/contains rules shared by product, content and AI policy evaluation; arbitrary regex is intentionally unsupported.';
comment on table public.policy_governance_events is 'Append-only audit history for brand, IP-license and sensitive-term governance.';
