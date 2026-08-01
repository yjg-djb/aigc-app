-- Account-scoped notification delivery and transactional abuse limits for
-- public-content interactions. Browser clients never receive source keys,
-- actor identifiers, raw comment bodies, or arbitrary navigation URLs.

alter table public.notifications
  add column if not exists category text not null default 'system',
  add column if not exists source_event_key text,
  add column if not exists read_at timestamptz;

update public.notifications
set category=case
  when type in ('order','order_status','after_sale') then 'order'
  when type in ('content_publication','content_moderation') then 'work'
  when type in ('content_follow','content_like','content_save','content_comment','content_reply') then 'interaction'
  when type='support' then 'support'
  else 'system'
end,
title=left(title,120),
body=left(body,500),
data=case when jsonb_typeof(data)='object' then data else '{}'::jsonb end;

alter table public.notifications
  drop constraint if exists notifications_category_check;
alter table public.notifications
  add constraint notifications_category_check
  check (category in ('order','work','interaction','system','support'));
alter table public.notifications
  drop constraint if exists notifications_title_length_check;
alter table public.notifications
  add constraint notifications_title_length_check check (char_length(title) between 1 and 120);
alter table public.notifications
  drop constraint if exists notifications_body_length_check;
alter table public.notifications
  add constraint notifications_body_length_check check (char_length(body) <= 500);
alter table public.notifications
  drop constraint if exists notifications_data_object_check;
alter table public.notifications
  add constraint notifications_data_object_check check (jsonb_typeof(data)='object');
alter table public.notifications
  drop constraint if exists notifications_source_event_key_length_check;
alter table public.notifications
  add constraint notifications_source_event_key_length_check
  check (source_event_key is null or char_length(source_event_key) between 8 and 96);

create unique index if not exists notifications_source_event_key_idx
  on public.notifications(source_event_key) where source_event_key is not null;
create index if not exists notifications_user_category_created_idx
  on public.notifications(user_id,category,created_at desc,id desc);

create table if not exists public.notification_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  follow_enabled boolean not null default true,
  interaction_enabled boolean not null default true,
  include_message_preview boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.notification_preferences enable row level security;
revoke all on public.notifications,public.notification_preferences
from public,anon,authenticated,service_role;
grant select,insert,update on public.notifications to service_role;
grant select,insert,update on public.notification_preferences to service_role;

create or replace function public.enqueue_interaction_notification(
  p_recipient_id uuid,
  p_actor_id uuid,
  p_kind text,
  p_creation_id uuid,
  p_comment_id uuid,
  p_source_event_key text
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_notification_id uuid;
  v_follow_enabled boolean := true;
  v_interaction_enabled boolean := true;
  v_title text;
  v_body text;
  v_type text;
begin
  if p_recipient_id is null or p_actor_id is null or p_recipient_id=p_actor_id
    or p_kind not in ('follow','like','save','comment','reply')
    or char_length(btrim(coalesce(p_source_event_key,''))) not between 8 and 96 then
    return null;
  end if;
  select preference.follow_enabled,preference.interaction_enabled
  into v_follow_enabled,v_interaction_enabled
  from public.notification_preferences preference where preference.user_id=p_recipient_id;
  v_follow_enabled := coalesce(v_follow_enabled,true);
  v_interaction_enabled := coalesce(v_interaction_enabled,true);
  if (p_kind='follow' and not v_follow_enabled)
    or (p_kind<>'follow' and not v_interaction_enabled) then
    return null;
  end if;
  v_type := 'content_' || p_kind;
  v_title := case p_kind
    when 'follow' then '你有一位新关注者'
    when 'like' then '有人喜欢了你的作品'
    when 'save' then '有人收藏了你的作品'
    when 'reply' then '有人回复了你的评论'
    else '你的作品收到一条新评论'
  end;
  v_body := case p_kind
    when 'follow' then '打开消息中心查看最新互动。'
    when 'reply' then '打开作品查看回复；评论正文不会进入通知元数据。'
    else '打开作品查看详情；互动正文不会进入通知元数据。'
  end;
  insert into public.notifications(
    id,user_id,type,category,title,body,data,is_read,source_event_key
  ) values(
    gen_random_uuid(),p_recipient_id,v_type,'interaction',v_title,v_body,
    jsonb_strip_nulls(jsonb_build_object(
      'target_type',case when p_creation_id is null then null else 'content' end,
      'creation_id',p_creation_id,
      'comment_id',p_comment_id
    )),false,p_source_event_key
  )
  on conflict(source_event_key) where source_event_key is not null do nothing
  returning id into v_notification_id;
  return v_notification_id;
end;
$$;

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
  v_action text;
begin
  if p_follower_id is null or p_creator_id is null or p_follower_id=p_creator_id
    or p_active is null or p_request_fingerprint !~ '^[0-9a-f]{64}$'
    or char_length(btrim(coalesce(p_source_event_key,''))) not between 8 and 200 then
    raise exception using errcode='22023',message='CONTENT_FOLLOW_INVALID';
  end if;
  v_action := case when p_active then 'follow' else 'unfollow' end;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_event_key,0));
  select * into v_existing from public.content_interaction_events where source_event_key=p_source_event_key;
  if found then
    if v_existing.user_id is distinct from p_follower_id
      or v_existing.target_user_id is distinct from p_creator_id
      or v_existing.action is distinct from v_action
      or v_existing.request_fingerprint is distinct from p_request_fingerprint then
      raise exception using errcode='P0001',message='CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT';
    end if;
    return p_active;
  end if;
  if not exists(select 1 from public.profiles where id=p_creator_id) then
    raise exception using errcode='P0001',message='CONTENT_CREATOR_NOT_FOUND';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('content-follow-rate:' || p_follower_id::text,0));
  if p_active and (
    select count(*) >= 30 from public.content_interaction_events event
    where event.user_id=p_follower_id and event.action='follow'
      and event.created_at >= pg_catalog.now() - interval '1 hour'
  ) then
    raise exception using errcode='P0001',message='CONTENT_FOLLOW_RATE_LIMITED';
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
    p_follower_id,p_creator_id,v_action,p_request_fingerprint,p_source_event_key,jsonb_build_object('active',p_active)
  );
  if p_active then
    perform public.enqueue_interaction_notification(
      p_creator_id,p_follower_id,'follow',null,null,
      'notify:' || encode(extensions.digest(p_source_event_key,'sha256'),'hex')
    );
  end if;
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
  select * into v_creation from public.creation_projects where id=p_creation_id for key share;
  if not found then
    raise exception using errcode='P0001',message='CONTENT_PUBLICATION_NOT_FOUND';
  end if;
  if p_active and (v_creation.publication_status <> 'published' or v_creation.moderation_status <> 'active') then
    raise exception using errcode='P0001',message='CONTENT_INTERACTION_NOT_AVAILABLE';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('content-reaction-rate:' || p_user_id::text,0));
  if p_active and (
    select count(*) >= 120 from public.content_interaction_events event
    where event.user_id=p_user_id and event.action in ('like','save')
      and event.created_at >= pg_catalog.now() - interval '1 hour'
  ) then
    raise exception using errcode='P0001',message='CONTENT_REACTION_RATE_LIMITED';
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
  if p_active then
    perform public.enqueue_interaction_notification(
      v_creation.user_id,p_user_id,p_reaction_kind,p_creation_id,null,
      'notify:' || encode(extensions.digest(p_source_event_key,'sha256'),'hex')
    );
  end if;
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
  v_parent public.content_comments%rowtype;
  v_recipient_id uuid;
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
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('content-comment-rate:' || p_user_id::text,0));
  if (
    select count(*) >= 12 from public.content_interaction_events event
    where event.user_id=p_user_id and event.action='comment'
      and event.created_at >= pg_catalog.now() - interval '1 minute'
  ) then
    raise exception using errcode='P0001',message='CONTENT_COMMENT_RATE_LIMITED';
  end if;
  select * into v_creation from public.creation_projects where id=p_creation_id for key share;
  if not found or v_creation.publication_status <> 'published' or v_creation.moderation_status <> 'active' then
    raise exception using errcode='P0001',message='CONTENT_INTERACTION_NOT_AVAILABLE';
  end if;
  if p_parent_id is not null then
    select * into v_parent from public.content_comments
    where id=p_parent_id and creation_id=p_creation_id and status='published' and moderation_status='active';
    if not found then
      raise exception using errcode='P0001',message='CONTENT_COMMENT_PARENT_NOT_FOUND';
    end if;
  end if;
  insert into public.content_comments(id,creation_id,user_id,parent_id,body,moderation_status,source_event_key)
  values(v_comment_id,p_creation_id,p_user_id,p_parent_id,v_body,p_moderation_status,p_source_event_key);
  insert into public.content_interaction_events(
    user_id,creation_id,action,request_fingerprint,source_event_key,metadata
  ) values(
    p_user_id,p_creation_id,'comment',p_request_fingerprint,p_source_event_key,
    jsonb_build_object('comment_id',v_comment_id,'parent_id',p_parent_id,'moderation_status',p_moderation_status)
  );
  if p_moderation_status='active' then
    v_recipient_id := coalesce(v_parent.user_id,v_creation.user_id);
    perform public.enqueue_interaction_notification(
      v_recipient_id,p_user_id,case when p_parent_id is null then 'comment' else 'reply' end,
      p_creation_id,v_comment_id,
      'notify:' || encode(extensions.digest(p_source_event_key,'sha256'),'hex')
    );
  end if;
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
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('content-share-rate:' || p_user_id::text,0));
  if (
    select count(*) >= 60 from public.content_share_events share_event
    where share_event.user_id=p_user_id
      and share_event.created_at >= pg_catalog.now() - interval '1 hour'
  ) then
    raise exception using errcode='P0001',message='CONTENT_SHARE_RATE_LIMITED';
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

create or replace function public.list_account_notifications(
  p_user_id uuid,
  p_category text,
  p_before_at timestamptz,
  p_before_id uuid,
  p_limit integer
) returns table(
  id uuid,
  type text,
  category text,
  title text,
  body text,
  is_read boolean,
  created_at timestamptz,
  target_type text,
  target_resource_id text,
  target_comment_id text
)
language sql stable security invoker set search_path = '' as $$
  select notification.id,notification.type,notification.category,
    notification.title,notification.body,notification.is_read,notification.created_at,
    case
      when notification.data ? 'order_id' then 'order'
      when notification.category='interaction' and notification.data ? 'creation_id' then 'content'
      when notification.data ? 'creation_id' then 'creation'
      when notification.data ? 'product_id' then 'product'
      else null
    end,
    coalesce(notification.data->>'order_id',notification.data->>'creation_id',notification.data->>'product_id'),
    notification.data->>'comment_id'
  from public.notifications notification
  where notification.user_id=p_user_id
    and (p_category is null or notification.category=p_category)
    and (
      p_before_at is null
      or (notification.created_at,notification.id) < (
        p_before_at,coalesce(p_before_id,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)
      )
    )
  order by notification.created_at desc,notification.id desc
  limit least(greatest(coalesce(p_limit,20),1),50);
$$;

create or replace function public.count_unread_notifications(p_user_id uuid)
returns bigint language sql stable security invoker set search_path = '' as $$
  select count(*)::bigint from public.notifications
  where user_id=p_user_id and not is_read;
$$;

create or replace function public.mark_account_notifications_read(
  p_user_id uuid,
  p_ids uuid[]
) returns integer
language plpgsql security invoker set search_path = '' as $$
declare v_count integer;
begin
  if p_user_id is null or coalesce(cardinality(p_ids),0) > 100 then
    raise exception using errcode='22023',message='NOTIFICATION_READ_INPUT_INVALID';
  end if;
  update public.notifications
  set is_read=true,read_at=coalesce(read_at,pg_catalog.now())
  where user_id=p_user_id and not is_read
    and (coalesce(cardinality(p_ids),0)=0 or id=any(p_ids));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.get_notification_preferences(p_user_id uuid)
returns table(follow_enabled boolean,interaction_enabled boolean,include_message_preview boolean)
language sql stable security invoker set search_path = '' as $$
  select coalesce(preference.follow_enabled,true),
    coalesce(preference.interaction_enabled,true),
    coalesce(preference.include_message_preview,false)
  from (select 1) seed
  left join public.notification_preferences preference on preference.user_id=p_user_id;
$$;

create or replace function public.set_notification_preferences(
  p_user_id uuid,
  p_follow_enabled boolean,
  p_interaction_enabled boolean,
  p_include_message_preview boolean
) returns boolean
language plpgsql security invoker set search_path = '' as $$
begin
  if p_user_id is null or p_follow_enabled is null or p_interaction_enabled is null
    or p_include_message_preview is null then
    raise exception using errcode='22023',message='NOTIFICATION_PREFERENCES_INVALID';
  end if;
  insert into public.notification_preferences(
    user_id,follow_enabled,interaction_enabled,include_message_preview
  ) values(
    p_user_id,p_follow_enabled,p_interaction_enabled,p_include_message_preview
  ) on conflict(user_id) do update set
    follow_enabled=excluded.follow_enabled,
    interaction_enabled=excluded.interaction_enabled,
    include_message_preview=excluded.include_message_preview,
    updated_at=pg_catalog.now();
  return true;
end;
$$;

revoke all on function public.enqueue_interaction_notification(uuid,uuid,text,uuid,uuid,text),
  public.list_account_notifications(uuid,text,timestamptz,uuid,integer),
  public.count_unread_notifications(uuid),
  public.mark_account_notifications_read(uuid,uuid[]),
  public.get_notification_preferences(uuid),
  public.set_notification_preferences(uuid,boolean,boolean,boolean)
from public,anon,authenticated,service_role;
grant execute on function public.enqueue_interaction_notification(uuid,uuid,text,uuid,uuid,text),
  public.list_account_notifications(uuid,text,timestamptz,uuid,integer),
  public.count_unread_notifications(uuid),
  public.mark_account_notifications_read(uuid,uuid[]),
  public.get_notification_preferences(uuid),
  public.set_notification_preferences(uuid,boolean,boolean,boolean)
to service_role;

comment on table public.notification_preferences is
  'Account-owned notification choices; message previews default off so sensitive text is never copied into push summaries.';

create or replace function public.get_public_content_v2(
  p_creation_id uuid,
  p_viewer_id uuid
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
  select creation.id,creation.user_id,
    coalesce(nullif(profile.display_name,''),'IDO 创作者'),profile.avatar_url,
    creation.content_kind,creation.public_title,creation.public_body,
    creation.cover_asset_ref,creation.video_asset_ref,creation.related_product_ids,
    creation.publication_version,creation.published_at,
    case when product.id is null then null else jsonb_build_object(
      'id',product.id,'name',product.name,'category',product.category,
      'cover_url',product.cover_url,'base_price',product.base_price,
      'currency',product.currency,'customizable',product.customizable
    ) end,
    coalesce(reactions.like_count,0),coalesce(comments.comment_count,0),
    coalesce(shares.share_count,0),coalesce(reactions.viewer_liked,false),
    coalesce(reactions.viewer_saved,false),(viewer_follow.creator_id is not null)
  from public.creation_projects creation
  left join public.profiles profile on profile.id=creation.user_id
  left join public.products product on product.id=creation.product_id and product.status='active'
  left join public.content_follows viewer_follow
    on viewer_follow.creator_id=creation.user_id and viewer_follow.follower_id=p_viewer_id
  left join lateral (
    select count(*) filter(where reaction_kind='like')::bigint as like_count,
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
  where creation.id=p_creation_id and creation.publication_status='published'
    and creation.moderation_status='active' and creation.visibility='public'
    and creation.published_at is not null;
$$;

revoke all on function public.get_public_content_v2(uuid,uuid)
from public,anon,authenticated,service_role;
grant execute on function public.get_public_content_v2(uuid,uuid) to service_role;
