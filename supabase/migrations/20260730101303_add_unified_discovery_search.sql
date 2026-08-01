-- Unified discovery search. Raw account history remains private and bounded;
-- aggregate events never store the original query text.

create extension if not exists pg_trgm;

create table if not exists public.account_search_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  query_text text not null,
  query_fingerprint text not null,
  resource_type text not null default 'all',
  filters jsonb not null default '{}'::jsonb,
  searched_at timestamptz not null default now(),
  constraint account_search_history_query_check check (
    char_length(btrim(query_text)) between 1 and 80
    and query_fingerprint ~ '^[0-9a-f]{64}$'
  ),
  constraint account_search_history_resource_check check (
    resource_type in ('all','content','product','store','creator')
  ),
  constraint account_search_history_filters_check check (
    jsonb_typeof(filters) = 'object' and pg_column_size(filters) <= 2048
  ),
  unique(user_id,query_fingerprint,resource_type)
);

create table if not exists public.discovery_search_events (
  id uuid primary key default gen_random_uuid(),
  query_fingerprint text not null,
  query_length smallint not null,
  resource_type text not null,
  result_count integer not null,
  outcome text not null,
  latency_bucket text not null,
  created_at timestamptz not null default now(),
  constraint discovery_search_events_fingerprint_check check (query_fingerprint ~ '^[0-9a-f]{64}$'),
  constraint discovery_search_events_length_check check (query_length between 1 and 80),
  constraint discovery_search_events_resource_check check (resource_type in ('all','content','product','store','creator')),
  constraint discovery_search_events_result_check check (result_count between 0 and 1000),
  constraint discovery_search_events_outcome_check check (outcome in ('results','empty','error')),
  constraint discovery_search_events_latency_check check (latency_bucket in ('lt_100ms','lt_300ms','lt_1s','gte_1s'))
);

create index if not exists account_search_history_user_time_idx
  on public.account_search_history(user_id,searched_at desc,id desc);
create index if not exists discovery_search_events_created_idx
  on public.discovery_search_events(created_at desc);

create index if not exists creation_projects_search_title_trgm_idx
  on public.creation_projects using gin (lower(public_title) gin_trgm_ops)
  where publication_status='published' and moderation_status='active' and visibility='public';
create index if not exists creation_projects_search_body_trgm_idx
  on public.creation_projects using gin (lower(public_body) gin_trgm_ops)
  where publication_status='published' and moderation_status='active' and visibility='public';
create index if not exists products_search_name_trgm_idx
  on public.products using gin (lower(name) gin_trgm_ops)
  where status='active';
create index if not exists products_search_description_trgm_idx
  on public.products using gin (lower(description) gin_trgm_ops)
  where status='active';
create index if not exists stores_search_name_trgm_idx
  on public.stores using gin (lower(name) gin_trgm_ops)
  where status='active';
create index if not exists profiles_search_name_trgm_idx
  on public.profiles using gin (lower(display_name) gin_trgm_ops);

alter table public.account_search_history enable row level security;
alter table public.discovery_search_events enable row level security;

revoke all on public.account_search_history,public.discovery_search_events
from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.account_search_history to service_role;
grant select,insert on public.discovery_search_events to service_role;

drop trigger if exists discovery_search_events_immutable_trigger on public.discovery_search_events;
create trigger discovery_search_events_immutable_trigger
before update or delete on public.discovery_search_events
for each row execute function public.prevent_platform_audit_mutation();

create or replace function public.search_discovery(
  p_query text,
  p_resource_type text,
  p_before_score double precision,
  p_before_at timestamptz,
  p_before_type text,
  p_before_id text,
  p_limit integer
) returns table(
  resource_type text,
  resource_id text,
  title text,
  subtitle text,
  image_ref text,
  badge text,
  score double precision,
  sort_at timestamptz,
  metadata jsonb
)
language plpgsql stable security invoker set search_path = '' as $$
declare
  v_query text := lower(btrim(regexp_replace(normalize(coalesce(p_query,''),NFKC),'\s+',' ','g')));
  v_type text := lower(btrim(coalesce(p_resource_type,'all')));
  v_pattern text;
begin
  if char_length(v_query) not between 1 and 80 or v_query ~ '[[:cntrl:]]' then
    raise exception 'DISCOVERY_SEARCH_QUERY_INVALID';
  end if;
  if v_type not in ('all','content','product','store','creator') then
    raise exception 'DISCOVERY_SEARCH_TYPE_INVALID';
  end if;
  v_pattern := '%' || replace(replace(replace(v_query,'!','!!'),'%','!%'),'_','!_') || '%';

  return query
  with candidates as (
    select
      'content'::text as resource_type,
      creation.id::text as resource_id,
      creation.public_title::text as title,
      coalesce(nullif(profile.display_name,''),'IDO 创作者')::text as subtitle,
      creation.cover_asset_ref::text as image_ref,
      case creation.content_kind when 'video' then '视频作品' when 'scene' then '场景作品' else '设计作品' end::text as badge,
      (
        case when lower(creation.public_title)=v_query then 12 else 0 end
        + case when lower(creation.public_title) like v_query || '%' then 5 else 0 end
        + similarity(lower(coalesce(creation.public_title,'')),v_query) * 4
        + similarity(lower(coalesce(creation.public_body,'')),v_query) * 1.5
        + similarity(lower(coalesce(profile.display_name,'')),v_query) * 2
      )::double precision as score,
      creation.published_at as sort_at,
      jsonb_build_object(
        'content_kind',creation.content_kind,
        'author_id',creation.user_id,
        'author_name',coalesce(nullif(profile.display_name,''),'IDO 创作者'),
        'author_avatar_url',profile.avatar_url
      ) as metadata
    from public.creation_projects creation
    left join public.profiles profile on profile.id=creation.user_id
    where v_type in ('all','content')
      and creation.publication_status='published'
      and creation.moderation_status='active'
      and creation.visibility='public'
      and creation.published_at is not null
      and (
        lower(coalesce(creation.public_title,'')) like v_pattern escape '!'
        or lower(coalesce(creation.public_body,'')) like v_pattern escape '!'
        or lower(coalesce(profile.display_name,'')) like v_pattern escape '!'
        or lower(coalesce(creation.public_title,'')) % v_query
      )

    union all

    select
      'product',product.id::text,product.name,
      coalesce(nullif(store.name,''),'IDO 市场'),product.cover_url,product.category,
      (
        case when lower(product.name)=v_query then 11 else 0 end
        + case when lower(product.name) like v_query || '%' then 5 else 0 end
        + similarity(lower(product.name),v_query) * 4
        + similarity(lower(coalesce(product.description,'')),v_query) * 1.5
        + similarity(lower(coalesce(product.category,'')),v_query) * 2
      )::double precision,
      product.updated_at,
      jsonb_build_object(
        'store_id',store.id,
        'store_name',store.name,
        'category',product.category,
        'base_price',product.base_price,
        'currency',product.currency,
        'customizable',product.customizable
      )
    from public.products product
    left join public.stores store on store.id=product.store_id
    where v_type in ('all','product')
      and product.status='active'
      and (product.store_id is null or (
        store.status='active'
        and store.qualification_expires_at is not null
        and store.qualification_expires_at > now()
      ))
      and (
        lower(product.name) like v_pattern escape '!'
        or lower(coalesce(product.description,'')) like v_pattern escape '!'
        or lower(product.category) like v_pattern escape '!'
        or lower(coalesce(store.name,'')) like v_pattern escape '!'
        or lower(product.name) % v_query
      )

    union all

    select
      'store',store.id::text,store.name,
      coalesce(nullif(store.description,''),'已认证 IDO 店铺'),store.logo_url,
      case store.store_type when 'brand' then '品牌店铺' when 'creator' then '创作者店铺' else '认证商家' end,
      (
        case when lower(store.name)=v_query then 10 else 0 end
        + case when lower(store.name) like v_query || '%' then 5 else 0 end
        + similarity(lower(store.name),v_query) * 4
        + similarity(lower(coalesce(store.description,'')),v_query)
      )::double precision,
      store.updated_at,
      jsonb_build_object('slug',store.slug,'store_type',store.store_type)
    from public.stores store
    where v_type in ('all','store')
      and store.status='active'
      and store.qualification_expires_at is not null
      and store.qualification_expires_at > now()
      and (
        lower(store.name) like v_pattern escape '!'
        or lower(coalesce(store.description,'')) like v_pattern escape '!'
        or lower(store.name) % v_query
      )

    union all

    select
      'creator',profile.id::text,
      coalesce(nullif(profile.display_name,''),'IDO 创作者'),
      coalesce(nullif(profile.bio,''),'在 IDO 发布公开作品'),profile.avatar_url,'创作者',
      (
        case when lower(profile.display_name)=v_query then 10 else 0 end
        + case when lower(profile.display_name) like v_query || '%' then 5 else 0 end
        + similarity(lower(profile.display_name),v_query) * 4
        + similarity(lower(coalesce(profile.bio,'')),v_query)
      )::double precision,
      profile.updated_at,
      jsonb_build_object('content_id',latest.creation_id)
    from public.profiles profile
    join lateral (
      select creation.id as creation_id
      from public.creation_projects creation
      where creation.user_id=profile.id
        and creation.publication_status='published'
        and creation.moderation_status='active'
        and creation.visibility='public'
      order by creation.published_at desc,creation.id desc
      limit 1
    ) latest on true
    where v_type in ('all','creator')
      and (
        lower(profile.display_name) like v_pattern escape '!'
        or lower(coalesce(profile.bio,'')) like v_pattern escape '!'
        or lower(profile.display_name) % v_query
      )
  ), ranked as (
    select candidate.*
    from candidates candidate
    where p_before_score is null
      or candidate.score < p_before_score
      or (candidate.score = p_before_score and candidate.sort_at < p_before_at)
      or (candidate.score = p_before_score and candidate.sort_at = p_before_at and candidate.resource_type > p_before_type)
      or (candidate.score = p_before_score and candidate.sort_at = p_before_at and candidate.resource_type = p_before_type and candidate.resource_id > p_before_id)
  )
  select ranked.resource_type,ranked.resource_id,ranked.title,ranked.subtitle,
    ranked.image_ref,ranked.badge,ranked.score,ranked.sort_at,ranked.metadata
  from ranked
  order by ranked.score desc,ranked.sort_at desc,ranked.resource_type,ranked.resource_id
  limit least(greatest(coalesce(p_limit,12),1),30);
end;
$$;

create or replace function public.list_account_search_history(
  p_user_id uuid,
  p_limit integer
) returns table(id uuid,query_text text,resource_type text,filters jsonb,searched_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select history.id,history.query_text,history.resource_type,history.filters,history.searched_at
  from public.account_search_history history
  where history.user_id=p_user_id
  order by history.searched_at desc,history.id desc
  limit least(greatest(coalesce(p_limit,10),1),20);
$$;

create or replace function public.record_account_search(
  p_user_id uuid,
  p_query text,
  p_query_fingerprint text,
  p_resource_type text,
  p_filters jsonb,
  p_result_count integer,
  p_latency_bucket text,
  p_outcome text
) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  v_query text := btrim(regexp_replace(normalize(coalesce(p_query,''),NFKC),'\s+',' ','g'));
begin
  if char_length(v_query) not between 1 and 80 or v_query ~ '[[:cntrl:]]'
    or coalesce(p_query_fingerprint,'') !~ '^[0-9a-f]{64}$'
    or p_resource_type not in ('all','content','product','store','creator')
    or jsonb_typeof(coalesce(p_filters,'{}'::jsonb)) <> 'object'
    or pg_column_size(coalesce(p_filters,'{}'::jsonb)) > 2048 then
    raise exception 'DISCOVERY_SEARCH_HISTORY_INVALID';
  end if;

  if p_user_id is not null then
    insert into public.account_search_history(
      user_id,query_text,query_fingerprint,resource_type,filters,searched_at
    ) values (
      p_user_id,v_query,p_query_fingerprint,p_resource_type,coalesce(p_filters,'{}'::jsonb),now()
    )
    on conflict(user_id,query_fingerprint,resource_type) do update set
      query_text=excluded.query_text,filters=excluded.filters,searched_at=excluded.searched_at;

    delete from public.account_search_history history
    where history.user_id=p_user_id and history.id in (
      select stale.id from public.account_search_history stale
      where stale.user_id=p_user_id
      order by stale.searched_at desc,stale.id desc
      offset 20
    );
  end if;

  insert into public.discovery_search_events(
    query_fingerprint,query_length,resource_type,result_count,outcome,latency_bucket
  ) values (
    p_query_fingerprint,char_length(v_query),p_resource_type,
    least(greatest(coalesce(p_result_count,0),0),1000),p_outcome,p_latency_bucket
  );
end;
$$;

create or replace function public.clear_account_search_history(p_user_id uuid)
returns integer
language plpgsql security invoker set search_path = '' as $$
declare v_count integer;
begin
  delete from public.account_search_history where user_id=p_user_id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.search_discovery(text,text,double precision,timestamptz,text,text,integer),
  public.list_account_search_history(uuid,integer),
  public.record_account_search(uuid,text,text,text,jsonb,integer,text,text),
  public.clear_account_search_history(uuid)
from public,anon,authenticated,service_role;

grant execute on function public.search_discovery(text,text,double precision,timestamptz,text,text,integer),
  public.list_account_search_history(uuid,integer),
  public.record_account_search(uuid,text,text,text,jsonb,integer,text,text),
  public.clear_account_search_history(uuid)
to service_role;

comment on table public.account_search_history is 'Private, account-scoped and bounded search history. Anonymous searches are never persisted here.';
comment on table public.discovery_search_events is 'Append-only aggregate search telemetry without raw query text or account identifiers.';
