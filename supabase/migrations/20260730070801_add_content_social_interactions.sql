-- Account-scoped social interactions for public creations. Browser clients
-- never write these tables directly; the application server owns validation,
-- idempotency and response field whitelisting.

create table if not exists public.content_follows (
  follower_id uuid not null references public.profiles(id) on delete cascade,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (follower_id,creator_id),
  check (follower_id <> creator_id)
);

create table if not exists public.content_reactions (
  user_id uuid not null references public.profiles(id) on delete cascade,
  creation_id uuid not null references public.creation_projects(id) on delete cascade,
  reaction_kind text not null check (reaction_kind in ('like','save')),
  created_at timestamptz not null default now(),
  primary key (user_id,creation_id,reaction_kind)
);

create table if not exists public.content_share_events (
  id uuid primary key default gen_random_uuid(),
  creation_id uuid not null references public.creation_projects(id) on delete restrict,
  user_id uuid references public.profiles(id) on delete set null,
  channel text not null check (channel in ('wechat','poster','link','download')),
  request_fingerprint text not null check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  source_event_key text not null unique check (char_length(source_event_key) between 8 and 200),
  created_at timestamptz not null default now()
);

create table if not exists public.content_interaction_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  creation_id uuid references public.creation_projects(id) on delete restrict,
  target_user_id uuid references public.profiles(id) on delete set null,
  action text not null check (action in ('follow','unfollow','like','unlike','save','unsave','comment','share')),
  request_fingerprint text not null check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  source_event_key text not null unique check (char_length(source_event_key) between 8 and 200),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (creation_id is not null or target_user_id is not null)
);

alter table public.content_comments
  add column if not exists parent_id uuid references public.content_comments(id) on delete restrict,
  add column if not exists source_event_key text,
  add column if not exists deleted_at timestamptz;
create unique index if not exists content_comments_source_event_key_idx
  on public.content_comments(source_event_key)
  where source_event_key is not null;

create index if not exists content_follows_creator_idx
  on public.content_follows(creator_id,created_at desc);
create index if not exists content_reactions_creation_kind_idx
  on public.content_reactions(creation_id,reaction_kind);
create index if not exists content_share_events_creation_idx
  on public.content_share_events(creation_id,created_at desc,id desc);
create index if not exists content_comments_public_created_idx
  on public.content_comments(creation_id,created_at desc,id desc)
  where status='published' and moderation_status='active';
create index if not exists content_interaction_events_user_idx
  on public.content_interaction_events(user_id,created_at desc,id desc);

alter table public.content_follows enable row level security;
alter table public.content_reactions enable row level security;
alter table public.content_share_events enable row level security;
alter table public.content_interaction_events enable row level security;

revoke all on public.content_follows,public.content_reactions,
  public.content_share_events,public.content_interaction_events
from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.content_follows,public.content_reactions to service_role;
grant select,insert on public.content_share_events,public.content_interaction_events to service_role;

drop trigger if exists content_share_events_immutable_trigger on public.content_share_events;
create trigger content_share_events_immutable_trigger
before update or delete on public.content_share_events
for each row execute function public.prevent_platform_audit_mutation();
drop trigger if exists content_interaction_events_immutable_trigger on public.content_interaction_events;
create trigger content_interaction_events_immutable_trigger
before update or delete on public.content_interaction_events
for each row execute function public.prevent_platform_audit_mutation();

create or replace function public.set_content_follow_idempotent(
  p_follower_id uuid,
  p_creator_id uuid,
  p_active boolean,
  p_request_fingerprint text,
  p_source_event_key text
) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  v_existing public.content_interaction_events%rowtype;
begin
  if p_follower_id is null or p_creator_id is null or p_follower_id=p_creator_id
    or p_active is null or p_request_fingerprint !~ '^[0-9a-f]{64}$'
    or char_length(btrim(coalesce(p_source_event_key,''))) not between 8 and 200 then
    raise exception using errcode='22023',message='CONTENT_FOLLOW_INVALID';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.content_interaction_events where source_event_key=p_source_event_key;
  if found then
    if v_existing.user_id is distinct from p_follower_id
      or v_existing.target_user_id is distinct from p_creator_id
      or v_existing.action is distinct from (case when p_active then 'follow' else 'unfollow' end)
      or v_existing.request_fingerprint is distinct from p_request_fingerprint then
      raise exception using errcode='P0001',message='CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT';
    end if;
    return p_active;
  end if;
  if not exists(select 1 from public.profiles where id=p_creator_id) then
    raise exception using errcode='P0001',message='CONTENT_CREATOR_NOT_FOUND';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('content-follow:' || p_follower_id::text || ':' || p_creator_id::text,0));
  if p_active then
    insert into public.content_follows(follower_id,creator_id)
    values(p_follower_id,p_creator_id) on conflict(follower_id,creator_id) do update set updated_at=pg_catalog.now();
  else
    delete from public.content_follows where follower_id=p_follower_id and creator_id=p_creator_id;
  end if;
  insert into public.content_interaction_events(
    user_id,target_user_id,action,request_fingerprint,source_event_key,metadata
  ) values(
    p_follower_id,p_creator_id,case when p_active then 'follow' else 'unfollow' end,
    p_request_fingerprint,p_source_event_key,jsonb_build_object('active',p_active)
  );
  return p_active;
end;
$$;

create or replace function public.set_content_reaction_idempotent(
  p_creation_id uuid,
  p_user_id uuid,
  p_reaction_kind text,
  p_active boolean,
  p_request_fingerprint text,
  p_source_event_key text
) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  v_existing public.content_interaction_events%rowtype;
  v_creation public.creation_projects%rowtype;
  v_action text;
begin
  if p_creation_id is null or p_user_id is null or p_reaction_kind not in ('like','save')
    or p_active is null or p_request_fingerprint !~ '^[0-9a-f]{64}$'
    or char_length(btrim(coalesce(p_source_event_key,''))) not between 8 and 200 then
    raise exception using errcode='22023',message='CONTENT_REACTION_INVALID';
  end if;
  v_action := case
    when p_reaction_kind='like' and p_active then 'like'
    when p_reaction_kind='like' then 'unlike'
    when p_active then 'save'
    else 'unsave'
  end;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.content_interaction_events where source_event_key=p_source_event_key;
  if found then
    if v_existing.user_id is distinct from p_user_id
      or v_existing.creation_id is distinct from p_creation_id
      or v_existing.action is distinct from v_action
      or v_existing.request_fingerprint is distinct from p_request_fingerprint then
      raise exception using errcode='P0001',message='CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT';
    end if;
    return p_active;
  end if;
  select * into v_creation from public.creation_projects where id=p_creation_id;
  if not found then
    raise exception using errcode='P0001',message='CONTENT_PUBLICATION_NOT_FOUND';
  end if;
  if p_active and (v_creation.publication_status <> 'published' or v_creation.moderation_status <> 'active') then
    raise exception using errcode='P0001',message='CONTENT_INTERACTION_NOT_AVAILABLE';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('content-reaction:' || p_user_id::text || ':' || p_creation_id::text || ':' || p_reaction_kind,0));
  if p_active then
    insert into public.content_reactions(user_id,creation_id,reaction_kind)
    values(p_user_id,p_creation_id,p_reaction_kind) on conflict(user_id,creation_id,reaction_kind) do nothing;
  else
    delete from public.content_reactions where user_id=p_user_id and creation_id=p_creation_id and reaction_kind=p_reaction_kind;
  end if;
  insert into public.content_interaction_events(
    user_id,creation_id,action,request_fingerprint,source_event_key,metadata
  ) values(
    p_user_id,p_creation_id,v_action,p_request_fingerprint,p_source_event_key,
    jsonb_build_object('reaction_kind',p_reaction_kind,'active',p_active)
  );
  return p_active;
end;
$$;

create or replace function public.create_content_comment_idempotent(
  p_creation_id uuid,
  p_user_id uuid,
  p_parent_id uuid,
  p_body text,
  p_moderation_status text,
  p_request_fingerprint text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_existing public.content_interaction_events%rowtype;
  v_creation public.creation_projects%rowtype;
  v_comment_id uuid := gen_random_uuid();
  v_body text := left(btrim(coalesce(p_body,'')),1000);
begin
  if p_creation_id is null or p_user_id is null or char_length(v_body) not between 1 and 1000
    or p_moderation_status not in ('active','reviewing')
    or p_request_fingerprint !~ '^[0-9a-f]{64}$'
    or char_length(btrim(coalesce(p_source_event_key,''))) not between 8 and 200 then
    raise exception using errcode='22023',message='CONTENT_COMMENT_INVALID';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.content_interaction_events where source_event_key=p_source_event_key;
  if found then
    if v_existing.user_id is distinct from p_user_id
      or v_existing.creation_id is distinct from p_creation_id
      or v_existing.action <> 'comment'
      or v_existing.request_fingerprint is distinct from p_request_fingerprint then
      raise exception using errcode='P0001',message='CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT';
    end if;
    return (v_existing.metadata->>'comment_id')::uuid;
  end if;
  select * into v_creation from public.creation_projects where id=p_creation_id for key share;
  if not found or v_creation.publication_status <> 'published' or v_creation.moderation_status <> 'active' then
    raise exception using errcode='P0001',message='CONTENT_INTERACTION_NOT_AVAILABLE';
  end if;
  if p_parent_id is not null and not exists(
    select 1 from public.content_comments
    where id=p_parent_id and creation_id=p_creation_id and status='published' and moderation_status='active'
  ) then
    raise exception using errcode='P0001',message='CONTENT_COMMENT_PARENT_NOT_FOUND';
  end if;
  insert into public.content_comments(id,creation_id,user_id,parent_id,body,moderation_status,source_event_key)
  values(v_comment_id,p_creation_id,p_user_id,p_parent_id,v_body,p_moderation_status,p_source_event_key);
  insert into public.content_interaction_events(
    user_id,creation_id,action,request_fingerprint,source_event_key,metadata
  ) values(
    p_user_id,p_creation_id,'comment',p_request_fingerprint,p_source_event_key,
    jsonb_build_object('comment_id',v_comment_id,'parent_id',p_parent_id,'moderation_status',p_moderation_status)
  );
  return v_comment_id;
end;
$$;

create or replace function public.record_content_share_idempotent(
  p_creation_id uuid,
  p_user_id uuid,
  p_channel text,
  p_request_fingerprint text,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_existing public.content_share_events%rowtype;
  v_creation public.creation_projects%rowtype;
  v_share_id uuid := gen_random_uuid();
begin
  if p_creation_id is null or p_user_id is null or p_channel not in ('wechat','poster','link','download')
    or p_request_fingerprint !~ '^[0-9a-f]{64}$'
    or char_length(btrim(coalesce(p_source_event_key,''))) not between 8 and 180 then
    raise exception using errcode='22023',message='CONTENT_SHARE_INVALID';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.content_share_events where source_event_key=p_source_event_key;
  if found then
    if v_existing.user_id is distinct from p_user_id
      or v_existing.creation_id is distinct from p_creation_id
      or v_existing.channel is distinct from p_channel
      or v_existing.request_fingerprint is distinct from p_request_fingerprint then
      raise exception using errcode='P0001',message='CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.id;
  end if;
  select * into v_creation from public.creation_projects where id=p_creation_id for key share;
  if not found or v_creation.publication_status <> 'published' or v_creation.moderation_status <> 'active' then
    raise exception using errcode='P0001',message='CONTENT_INTERACTION_NOT_AVAILABLE';
  end if;
  insert into public.content_share_events(
    id,creation_id,user_id,channel,request_fingerprint,source_event_key
  ) values(v_share_id,p_creation_id,p_user_id,p_channel,p_request_fingerprint,p_source_event_key);
  insert into public.content_interaction_events(
    user_id,creation_id,action,request_fingerprint,source_event_key,metadata
  ) values(
    p_user_id,p_creation_id,'share',p_request_fingerprint,p_source_event_key || ':interaction',
    jsonb_build_object('share_id',v_share_id,'channel',p_channel)
  );
  return v_share_id;
end;
$$;

create or replace function public.list_public_content_feed_v2(
  p_viewer_id uuid,
  p_following_only boolean,
  p_before_at timestamptz,
  p_before_id uuid,
  p_limit integer
) returns table(
  id uuid,
  author_id uuid,
  author_name text,
  author_avatar_url text,
  content_kind text,
  title text,
  body text,
  cover_asset_ref text,
  video_asset_ref text,
  related_product_ids uuid[],
  publication_version integer,
  published_at timestamptz,
  product jsonb,
  like_count bigint,
  comment_count bigint,
  share_count bigint,
  viewer_liked boolean,
  viewer_saved boolean,
  viewer_following boolean
)
language sql stable security invoker set search_path = '' as $$
  select
    creation.id,
    creation.user_id,
    coalesce(nullif(profile.display_name,''),'IDO 创作者'),
    profile.avatar_url,
    creation.content_kind,
    creation.public_title,
    creation.public_body,
    creation.cover_asset_ref,
    creation.video_asset_ref,
    creation.related_product_ids,
    creation.publication_version,
    creation.published_at,
    case when product.id is null then null else jsonb_build_object(
      'id',product.id,'name',product.name,'category',product.category,
      'cover_url',product.cover_url,'base_price',product.base_price,
      'currency',product.currency,'customizable',product.customizable
    ) end,
    coalesce(reactions.like_count,0),
    coalesce(comments.comment_count,0),
    coalesce(shares.share_count,0),
    coalesce(reactions.viewer_liked,false),
    coalesce(reactions.viewer_saved,false),
    (viewer_follow.creator_id is not null)
  from public.creation_projects creation
  left join public.profiles profile on profile.id=creation.user_id
  left join public.products product on product.id=creation.product_id and product.status='active'
  left join public.content_follows viewer_follow
    on viewer_follow.creator_id=creation.user_id and viewer_follow.follower_id=p_viewer_id
  left join lateral (
    select
      count(*) filter(where reaction_kind='like')::bigint as like_count,
      coalesce(bool_or(reaction_kind='like' and user_id=p_viewer_id),false) as viewer_liked,
      coalesce(bool_or(reaction_kind='save' and user_id=p_viewer_id),false) as viewer_saved
    from public.content_reactions reaction where reaction.creation_id=creation.id
  ) reactions on true
  left join lateral (
    select count(*)::bigint as comment_count from public.content_comments comment
    where comment.creation_id=creation.id and comment.status='published' and comment.moderation_status='active'
  ) comments on true
  left join lateral (
    select count(*)::bigint as share_count from public.content_share_events share_event
    where share_event.creation_id=creation.id and share_event.channel <> 'download'
  ) shares on true
  where creation.publication_status='published'
    and creation.moderation_status='active'
    and creation.visibility='public'
    and creation.published_at is not null
    and (not coalesce(p_following_only,false) or viewer_follow.creator_id is not null)
    and (
      p_before_at is null
      or (creation.published_at,creation.id) < (p_before_at,coalesce(p_before_id,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
    )
  order by creation.published_at desc,creation.id desc
  limit least(greatest(coalesce(p_limit,20),1),50);
$$;

create or replace function public.list_public_content_comments(
  p_creation_id uuid,
  p_before_at timestamptz,
  p_before_id uuid,
  p_limit integer
) returns table(
  id uuid,
  creation_id uuid,
  parent_id uuid,
  author_id uuid,
  author_name text,
  author_avatar_url text,
  body text,
  created_at timestamptz
)
language sql stable security invoker set search_path = '' as $$
  select
    comment.id,comment.creation_id,comment.parent_id,comment.user_id,
    coalesce(nullif(profile.display_name,''),'IDO 用户'),profile.avatar_url,
    comment.body,comment.created_at
  from public.content_comments comment
  join public.creation_projects creation on creation.id=comment.creation_id
  left join public.profiles profile on profile.id=comment.user_id
  where comment.creation_id=p_creation_id
    and comment.status='published' and comment.moderation_status='active'
    and creation.publication_status='published' and creation.moderation_status='active'
    and (
      p_before_at is null
      or (comment.created_at,comment.id) < (p_before_at,coalesce(p_before_id,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
    )
  order by comment.created_at desc,comment.id desc
  limit least(greatest(coalesce(p_limit,20),1),50);
$$;

revoke all on function public.set_content_follow_idempotent(uuid,uuid,boolean,text,text),
  public.set_content_reaction_idempotent(uuid,uuid,text,boolean,text,text),
  public.create_content_comment_idempotent(uuid,uuid,uuid,text,text,text,text),
  public.record_content_share_idempotent(uuid,uuid,text,text,text),
  public.list_public_content_feed_v2(uuid,boolean,timestamptz,uuid,integer),
  public.list_public_content_comments(uuid,timestamptz,uuid,integer)
from public,anon,authenticated,service_role;
grant execute on function public.set_content_follow_idempotent(uuid,uuid,boolean,text,text),
  public.set_content_reaction_idempotent(uuid,uuid,text,boolean,text,text),
  public.create_content_comment_idempotent(uuid,uuid,uuid,text,text,text,text),
  public.record_content_share_idempotent(uuid,uuid,text,text,text),
  public.list_public_content_feed_v2(uuid,boolean,timestamptz,uuid,integer),
  public.list_public_content_comments(uuid,timestamptz,uuid,integer)
to service_role;

comment on table public.content_interaction_events is
  'Append-only idempotency and operations trail for public-content interactions; raw comment bodies are excluded from metadata.';
