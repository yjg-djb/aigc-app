-- Versioned marketplace presentation data. Public clients never read these
-- tables directly; the application server projects the active release and
-- filters stores by their current qualification state.

create table if not exists public.market_experience_versions (
  id uuid primary key default gen_random_uuid(),
  version_no bigint generated always as identity unique,
  label text not null check (char_length(label) between 1 and 80),
  status text not null default 'draft'
    check (status in ('draft','published','withdrawn','archived')),
  cache_version uuid not null default gen_random_uuid(),
  layout jsonb not null default '{}'::jsonb
    check (jsonb_typeof(layout) = 'object'),
  effective_from timestamptz not null default now(),
  effective_until timestamptz,
  source_version_id uuid references public.market_experience_versions(id) on delete restrict,
  created_by uuid references public.profiles(id) on delete set null,
  published_by uuid references public.profiles(id) on delete set null,
  published_at timestamptz,
  withdrawn_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint market_experience_effective_window_check
    check (effective_until is null or effective_until > effective_from)
);

create table if not exists public.market_experience_items (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.market_experience_versions(id) on delete cascade,
  item_key text not null check (item_key ~ '^[a-z0-9][a-z0-9_-]{0,79}$'),
  item_type text not null check (item_type in ('brand_intro','store','topic','section')),
  sort_order integer not null default 0 check (sort_order between 0 and 100000),
  store_id uuid references public.stores(id) on delete restrict,
  title text not null check (char_length(title) between 1 and 120),
  subtitle text not null default '' check (char_length(subtitle) <= 300),
  asset_url text check (asset_url is null or char_length(asset_url) <= 500),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  is_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (version_id, item_key),
  constraint market_experience_store_binding_check
    check (item_type <> 'store' or store_id is not null)
);

create unique index if not exists market_experience_single_published_idx
  on public.market_experience_versions(status)
  where status = 'published';
create index if not exists market_experience_versions_status_effective_idx
  on public.market_experience_versions(status, effective_from desc, version_no desc);
create index if not exists market_experience_versions_source_idx
  on public.market_experience_versions(source_version_id)
  where source_version_id is not null;
create index if not exists market_experience_items_release_order_idx
  on public.market_experience_items(version_id, sort_order, id)
  where is_enabled;
create index if not exists market_experience_items_store_idx
  on public.market_experience_items(store_id)
  where store_id is not null;

alter table public.market_experience_versions enable row level security;
alter table public.market_experience_items enable row level security;

revoke all on public.market_experience_versions, public.market_experience_items
  from public, anon, authenticated, service_role;
grant select, insert, update on public.market_experience_versions to service_role;
grant select, insert, update, delete on public.market_experience_items to service_role;
grant usage, select on sequence public.market_experience_versions_version_no_seq to service_role;

create or replace function public.save_market_experience_draft(
  p_actor_id uuid,
  p_version_id uuid,
  p_label text,
  p_layout jsonb,
  p_effective_from timestamptz,
  p_effective_until timestamptz,
  p_items jsonb,
  p_reason text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_version public.market_experience_versions%rowtype;
  v_existing public.platform_admin_audit_events%rowtype;
  v_item jsonb;
  v_reason text := left(btrim(coalesce(p_reason,'')),500);
  v_label text := left(btrim(coalesce(p_label,'')),80);
  v_items jsonb := coalesce(p_items,'[]'::jsonb);
  v_action text;
begin
  if char_length(v_label) < 1 then raise exception '市场版本名称不能为空'; end if;
  if char_length(v_reason) < 4 then raise exception '请填写至少 4 个字符的操作原因'; end if;
  if jsonb_typeof(coalesce(p_layout,'{}'::jsonb)) <> 'object' then raise exception '市场布局必须是对象'; end if;
  if jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) > 80 then raise exception '市场编排条目必须为不超过 80 项的数组'; end if;
  if p_effective_until is not null and p_effective_until <= coalesce(p_effective_from,now()) then raise exception '市场版本结束时间必须晚于开始时间'; end if;
  if char_length(btrim(coalesce(p_source_event_key,''))) < 8 then raise exception '幂等键不正确'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.platform_admin_audit_events where source_event_key=p_source_event_key;
  if found then
    if v_existing.resource_type <> 'market_experience' then raise exception using errcode='P0001',message='MARKET_EXPERIENCE_IDEMPOTENCY_CONFLICT'; end if;
    return v_existing.resource_id::uuid;
  end if;

  if p_version_id is null then
    insert into public.market_experience_versions(label,layout,effective_from,effective_until,created_by)
    values(v_label,coalesce(p_layout,'{}'::jsonb),coalesce(p_effective_from,now()),p_effective_until,p_actor_id)
    returning * into v_version;
    v_action := 'market_experience.create';
  else
    select * into v_version from public.market_experience_versions where id=p_version_id for update;
    if not found then raise exception using errcode='P0001',message='MARKET_EXPERIENCE_NOT_FOUND'; end if;
    if v_version.status <> 'draft' then raise exception using errcode='P0001',message='MARKET_EXPERIENCE_STATE_CONFLICT'; end if;
    update public.market_experience_versions set
      label=v_label,layout=coalesce(p_layout,'{}'::jsonb),effective_from=coalesce(p_effective_from,now()),
      effective_until=p_effective_until,cache_version=gen_random_uuid(),updated_at=now()
    where id=v_version.id returning * into v_version;
    delete from public.market_experience_items where version_id=v_version.id;
    v_action := 'market_experience.update';
  end if;

  for v_item in select value from jsonb_array_elements(v_items)
  loop
    if jsonb_typeof(v_item) <> 'object'
      or coalesce(v_item->>'item_type','') not in ('brand_intro','store','topic','section')
      or coalesce(v_item->>'item_key','') !~ '^[a-z0-9][a-z0-9_-]{0,79}$'
      or char_length(btrim(coalesce(v_item->>'title',''))) not between 1 and 120
      or (v_item->>'item_type'='store' and nullif(v_item->>'store_id','') is null)
      or jsonb_typeof(coalesce(v_item->'payload','{}'::jsonb)) <> 'object'
    then raise exception '市场编排条目不正确'; end if;

    insert into public.market_experience_items(
      version_id,item_key,item_type,sort_order,store_id,title,subtitle,asset_url,payload,is_enabled
    ) values(
      v_version.id,v_item->>'item_key',v_item->>'item_type',
      least(100000,greatest(0,coalesce((v_item->>'sort_order')::integer,0))),
      nullif(v_item->>'store_id','')::uuid,btrim(v_item->>'title'),
      left(coalesce(v_item->>'subtitle',''),300),nullif(left(coalesce(v_item->>'asset_url',''),500),''),
      coalesce(v_item->'payload','{}'::jsonb),coalesce((v_item->>'is_enabled')::boolean,true)
    );
  end loop;

  insert into public.platform_admin_audit_events(
    actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata
  ) values(
    p_actor_id,'platform.market.manage',v_action,'market_experience',v_version.id::text,p_source_event_key,v_reason,
    case when p_version_id is null then '{}'::jsonb else jsonb_build_object('status','draft') end,
    jsonb_build_object('status','draft','label',v_version.label,'cache_version',v_version.cache_version),
    jsonb_build_object('item_count',jsonb_array_length(v_items),'version_no',v_version.version_no)
  );
  return v_version.id;
end;
$$;

create or replace function public.publish_market_experience_version(
  p_actor_id uuid,
  p_version_id uuid,
  p_reason text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_version public.market_experience_versions%rowtype;
  v_existing public.platform_admin_audit_events%rowtype;
  v_reason text := left(btrim(coalesce(p_reason,'')),500);
  v_previous_ids jsonb;
begin
  if char_length(v_reason) < 4 then raise exception '请填写至少 4 个字符的发布原因'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('market_experience_publish',0));
  select * into v_existing from public.platform_admin_audit_events where source_event_key=p_source_event_key;
  if found then return v_existing.resource_id::uuid; end if;
  select * into v_version from public.market_experience_versions where id=p_version_id for update;
  if not found then raise exception using errcode='P0001',message='MARKET_EXPERIENCE_NOT_FOUND'; end if;
  if v_version.status <> 'draft' then raise exception using errcode='P0001',message='MARKET_EXPERIENCE_STATE_CONFLICT'; end if;
  if not exists(select 1 from public.market_experience_items where version_id=p_version_id and is_enabled) then raise exception '市场版本至少需要一个启用条目'; end if;
  if exists(
    select 1 from public.market_experience_items item
    left join public.stores store on store.id=item.store_id
    where item.version_id=p_version_id and item.is_enabled and item.item_type='store'
      and (store.id is null or store.status <> 'active' or store.qualification_expires_at is null or store.qualification_expires_at <= now())
  ) then raise exception using errcode='P0001',message='MARKET_EXPERIENCE_STORE_UNAVAILABLE'; end if;

  select coalesce(jsonb_agg(id),'[]'::jsonb) into v_previous_ids
  from public.market_experience_versions where status='published' and id<>p_version_id;
  update public.market_experience_versions set status='archived',updated_at=now()
    where status='published' and id<>p_version_id;
  update public.market_experience_versions set
    status='published',published_by=p_actor_id,published_at=now(),withdrawn_at=null,
    cache_version=gen_random_uuid(),updated_at=now()
  where id=p_version_id returning * into v_version;
  insert into public.platform_admin_audit_events(
    actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata
  ) values(
    p_actor_id,'platform.market.publish','market_experience.publish','market_experience',p_version_id::text,p_source_event_key,v_reason,
    jsonb_build_object('status','draft'),jsonb_build_object('status','published','cache_version',v_version.cache_version),
    jsonb_build_object('archived_version_ids',v_previous_ids,'version_no',v_version.version_no)
  );
  return p_version_id;
end;
$$;

create or replace function public.withdraw_market_experience_version(
  p_actor_id uuid,
  p_version_id uuid,
  p_reason text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_version public.market_experience_versions%rowtype;
  v_existing public.platform_admin_audit_events%rowtype;
  v_reason text := left(btrim(coalesce(p_reason,'')),500);
begin
  if char_length(v_reason) < 4 then raise exception '请填写至少 4 个字符的撤回原因'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('market_experience_publish',0));
  select * into v_existing from public.platform_admin_audit_events where source_event_key=p_source_event_key;
  if found then return v_existing.resource_id::uuid; end if;
  select * into v_version from public.market_experience_versions where id=p_version_id for update;
  if not found then raise exception using errcode='P0001',message='MARKET_EXPERIENCE_NOT_FOUND'; end if;
  if v_version.status <> 'published' then raise exception using errcode='P0001',message='MARKET_EXPERIENCE_STATE_CONFLICT'; end if;
  update public.market_experience_versions set status='withdrawn',withdrawn_at=now(),cache_version=gen_random_uuid(),updated_at=now()
    where id=p_version_id returning * into v_version;
  insert into public.platform_admin_audit_events(
    actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata
  ) values(
    p_actor_id,'platform.market.publish','market_experience.withdraw','market_experience',p_version_id::text,p_source_event_key,v_reason,
    jsonb_build_object('status','published'),jsonb_build_object('status','withdrawn','cache_version',v_version.cache_version),'{}'::jsonb
  );
  return p_version_id;
end;
$$;

create or replace function public.restore_market_experience_version(
  p_actor_id uuid,
  p_source_version_id uuid,
  p_reason text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_source public.market_experience_versions%rowtype;
  v_existing public.platform_admin_audit_events%rowtype;
  v_new_id uuid;
  v_reason text := left(btrim(coalesce(p_reason,'')),500);
begin
  if char_length(v_reason) < 4 then raise exception '请填写至少 4 个字符的恢复原因'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.platform_admin_audit_events where source_event_key=p_source_event_key;
  if found then return v_existing.resource_id::uuid; end if;
  select * into v_source from public.market_experience_versions where id=p_source_version_id;
  if not found or v_source.status='draft' then raise exception using errcode='P0001',message='MARKET_EXPERIENCE_RESTORE_SOURCE_INVALID'; end if;
  insert into public.market_experience_versions(label,status,layout,effective_from,effective_until,source_version_id,created_by)
  values(
    left(v_source.label || ' · 恢复',80),
    'draft',
    v_source.layout,
    now(),
    case
      when v_source.effective_until is not null and v_source.effective_until > now()
        then v_source.effective_until
      else null
    end,
    p_source_version_id,
    p_actor_id
  )
  returning id into v_new_id;
  insert into public.market_experience_items(version_id,item_key,item_type,sort_order,store_id,title,subtitle,asset_url,payload,is_enabled)
  select v_new_id,item_key,item_type,sort_order,store_id,title,subtitle,asset_url,payload,is_enabled
  from public.market_experience_items where version_id=p_source_version_id;
  insert into public.platform_admin_audit_events(
    actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata
  ) values(
    p_actor_id,'platform.market.manage','market_experience.restore','market_experience',v_new_id::text,p_source_event_key,v_reason,
    jsonb_build_object('source_version_id',p_source_version_id,'source_status',v_source.status),jsonb_build_object('status','draft'),
    jsonb_build_object('source_version_no',v_source.version_no)
  );
  return v_new_id;
end;
$$;

revoke all on function public.save_market_experience_draft(uuid,uuid,text,jsonb,timestamptz,timestamptz,jsonb,text,text),
  public.publish_market_experience_version(uuid,uuid,text,text),
  public.withdraw_market_experience_version(uuid,uuid,text,text),
  public.restore_market_experience_version(uuid,uuid,text,text)
from public, anon, authenticated, service_role;
grant execute on function public.save_market_experience_draft(uuid,uuid,text,jsonb,timestamptz,timestamptz,jsonb,text,text),
  public.publish_market_experience_version(uuid,uuid,text,text),
  public.withdraw_market_experience_version(uuid,uuid,text,text),
  public.restore_market_experience_version(uuid,uuid,text,text)
to service_role;

comment on table public.market_experience_versions is 'Versioned platform-owned marketplace presentation releases.';
comment on table public.market_experience_items is 'Ordered stores, IP topics, brand introductions and section configuration for one marketplace release.';
comment on function public.restore_market_experience_version(uuid,uuid,text,text) is 'Copies a historical release into a new draft; published history is never overwritten.';
