import { presentationStoreSql } from "./presentation-store-sql.ts";

const eligible = "c.publication_status='published' and c.moderation_status='active' and c.visibility='public'";
const visible = "not exists(select 1 from exclusions e where e.creation_id=c.id or e.author_id=c.user_id)";

// Identity is set by the authenticated server within this transaction. SQL callers cannot
// supply a second viewer ID to read another account's snapshot, exclusions or preferences.
const ddl = (name: string, args: string, signature: string, result: string, body: string, language = "sql") => `
create or replace function public.rec_${name}(${args}) returns ${result}
language ${language} security definer set search_path=pg_catalog,pg_temp set row_security=off
as $rec$${body}$rec$;
revoke all on function public.rec_${name}(${signature}) from public;`;

// Exclusions is internal to the other functions. Ordinary roles never need EXECUTE on it.
export const recommendationRuntimeFunctions = [
  "rec_context()", "rec_candidates()", "rec_interests()", "rec_snapshot(uuid)",
  "rec_create(jsonb)", "rec_page(uuid,integer,integer)", "rec_record(uuid,uuid,integer,boolean)", "rec_dismiss(uuid)",
] as const;

export const recommendationAccessSql = [
  ddl("context", "", "", "table(viewer_id uuid,personalized boolean,analytics boolean,preference_version bigint)", `
declare
  actor uuid := nullif(current_setting('app.account_id',true),'')::uuid;
begin
  if actor is null then
    return query select null::uuid,false,false,0::bigint;
    return;
  end if;
  -- Lock in the same order as account preference updates.
  perform 1 from public.profiles p where p.id=actor and p.account_status='active' for share;
  if not found then return; end if;
  return query select actor,a.personalized_recommendations,a.analytics_consent,a.version::bigint
    from public.account_preferences a where a.user_id=actor for share;
  if not found then return query select actor,true,false,0::bigint; end if;
end;`, "plpgsql"),

  ddl("exclusions", "", "", "table(author_id uuid,creation_id uuid)", `
declare
  actor uuid := nullif(current_setting('app.account_id',true),'')::uuid;
begin
  if actor is null then return; end if;
  return query select null::uuid,d.creation_id from public.content_recommendation_dismissals d where d.user_id=actor;
  if to_regclass('public.content_blocked_authors') is not null then
    return query select b.author_id,null::uuid from public.content_blocked_authors b where b.user_id=actor;
  end if;
  if to_regclass('public.content_hidden_creations') is not null then
    return query select null::uuid,h.creation_id from public.content_hidden_creations h where h.user_id=actor;
  end if;
end;`, "plpgsql"),

  ddl("candidates", "", "", "setof jsonb", `
with ctx as materialized (select * from public.rec_context()),
 exclusions as materialized (select * from public.rec_exclusions()),
 pool as (
 (select c.id from public.creation_projects c where ${eligible} order by c.published_at desc,c.id desc limit 300)
 union (select c.id from public.creation_projects c where ${eligible} order by c.like_count+c.share_count desc,c.id limit 100)
 union (select c.id from public.creation_projects c where ${eligible} and (select personalized from ctx) and exists(select 1 from public.content_follows f where f.creator_id=c.user_id and f.follower_id=(select viewer_id from ctx)) order by c.published_at desc,c.id desc limit 100)
 ), views as (select i.creation_id,s.viewer_id,max(i.watch_ms) watched,bool_or(i.product_opened) product_opened
 from public.content_recommendation_items i join public.content_recommendation_sessions s on s.id=i.session_id
 join pool on pool.id=i.creation_id join public.account_preferences a on a.user_id=s.viewer_id and a.analytics_consent and a.personalized_recommendations
 where s.created_at>now()-interval '30 days' and s.analytics and s.personalized group by i.creation_id,s.viewer_id)
 , candidates as (select c.id,c.user_id,c.related_product_ids,c.published_at,c.publication_version,
 array(select distinct p.category_id::text from public.products p where p.id=any(c.related_product_ids) and p.category_id is not null and p.status='active') categories,
 (select count(*) from views v where v.creation_id=c.id and v.viewer_id<>c.user_id and v.watched>=2000) views,
 (select count(*) from views v where v.creation_id=c.id and v.viewer_id<>c.user_id and (v.watched>=10000 or v.product_opened)) engaged,
 (select count(*) from public.content_reactions r where r.creation_id=c.id and r.user_id<>c.user_id and r.reaction_kind='like') likes,
 (select count(*) from public.content_reactions r where r.creation_id=c.id and r.user_id<>c.user_id and r.reaction_kind='save') saves,
 (select count(distinct e.user_id) from public.content_share_events e where e.creation_id=c.id and e.user_id<>c.user_id) shares,
 exists(select 1 from views v where v.creation_id=c.id and v.viewer_id=(select viewer_id from ctx) and v.watched>=2000) and (select personalized from ctx) seen,
 exists(select 1 from public.content_follows f where f.creator_id=c.user_id and f.follower_id=(select viewer_id from ctx)) and (select personalized from ctx) following
 from pool join public.creation_projects c on c.id=pool.id where ${eligible}
 and ${visible} and exists(select 1 from ctx))
select to_jsonb(candidates) from candidates`),

  ddl("interests", "", "", "table(category text,weight integer)", `
with ctx as materialized (select * from public.rec_context() where personalized and viewer_id is not null),
 exclusions as materialized (select * from public.rec_exclusions()),
 signals as (
 select r.creation_id,case when r.reaction_kind='save' then 2 else 1 end weight from public.content_reactions r where r.user_id=(select viewer_id from ctx)
 union all select i.creation_id,case when bool_or(i.product_opened) then 2 else 1 end weight
 from public.content_recommendation_items i join public.content_recommendation_sessions s on s.id=i.session_id
 join public.account_preferences a on a.user_id=s.viewer_id and a.analytics_consent and a.personalized_recommendations
 where s.viewer_id=(select viewer_id from ctx) and s.created_at>now()-interval '30 days' and (i.watch_ms>=10000 or i.product_opened) group by i.creation_id
 ), engagement as (select p.category_id::text category,least(sum(signals.weight),4)::integer weight from signals
 join public.creation_projects c on c.id=signals.creation_id and ${eligible}
 join public.products p on p.id=any(c.related_product_ids) and p.status='active' and p.category_id is not null
 where ${visible}
 group by p.category_id),
 intent as (
 (select product_id,2 weight from public.creation_projects where user_id=(select viewer_id from ctx) and product_id is not null order by created_at desc limit 100)
 union all (select product_id,2 weight from public.product_favorites where user_id=(select viewer_id from ctx) order by created_at desc limit 100)
 ), owned as (select p.category_id::text category,least(sum(intent.weight),4)::integer weight from intent join public.products p on p.id=intent.product_id
 where p.status='active' and p.category_id is not null group by p.category_id)
select weights.category,least(4,sum(weights.weight))::integer
from (select * from engagement union all select * from owned) weights group by weights.category`),
  ddl("snapshot", "p_session uuid", "uuid", "uuid", `
select s.id from public.content_recommendation_sessions s
join public.rec_context() a on s.viewer_id is not distinct from a.viewer_id
  and s.preference_version=a.preference_version and s.personalized=a.personalized and s.analytics=a.analytics
where s.expires_at>now() and (s.id=p_session or (
  p_session is null and a.viewer_id is null and s.created_at>now()-interval '5 minutes'
  and (exists(select 1 from public.content_recommendation_items i join public.creation_projects c
    on c.id=i.creation_id and c.publication_version=i.publication_version
    where i.session_id=s.id and ${eligible}) or not exists(select 1 from public.creation_projects c where ${eligible}))))
order by s.created_at desc limit 1`),

  ddl("create", "p_ranked jsonb", "jsonb", "uuid", `
declare
  ctx record;
  snapshot uuid;
begin
  select * into ctx from public.rec_context();
  if not found then return null; end if;
  if p_ranked is null or jsonb_typeof(p_ranked)<>'array' or jsonb_array_length(p_ranked)>100 then
    raise exception 'Invalid recommendation window' using errcode='22023';
  end if;
  if ctx.viewer_id is null then
    perform pg_advisory_xact_lock(hashtextextended('recommendation-anonymous-snapshot',0));
    snapshot := public.rec_snapshot(null);
    if snapshot is not null then return snapshot; end if;
  else
    perform pg_advisory_xact_lock(hashtextextended('recommendation-session:'||ctx.viewer_id::text,0));
    if (select count(*) from public.content_recommendation_sessions s
        where s.viewer_id=ctx.viewer_id and s.created_at>now()-interval '1 hour')>=120 then return null; end if;
  end if;
  snapshot := gen_random_uuid();
  insert into public.content_recommendation_sessions(id,viewer_id,personalized,analytics,preference_version)
    values(snapshot,ctx.viewer_id,ctx.personalized,ctx.analytics,ctx.preference_version);
  with exclusions as materialized (select * from public.rec_exclusions())
  insert into public.content_recommendation_items(session_id,creation_id,publication_version,position)
    select snapshot,c.id,c.publication_version,r.position::integer
    from jsonb_array_elements(p_ranked) with ordinality r(item,position)
    join public.creation_projects c on c.id=(r.item->>'id')::uuid and c.publication_version=(r.item->>'version')::bigint
    where ${eligible} and ${visible};
  return snapshot;
end;`, "plpgsql"),

  ddl("page", "p_session uuid,p_after integer,p_limit integer", "uuid,integer,integer", "setof jsonb", `
with snapshot as materialized (select public.rec_snapshot(p_session) id where p_session is not null),
 exclusions as materialized (select * from public.rec_exclusions()),
 page as materialized (
  select c.id,c.user_id,c.content_kind,coalesce(nullif(c.public_title,''),c.title) public_title,c.public_body,
    c.cover_asset_ref,c.video_asset_ref,c.related_product_ids,c.publication_version,c.published_at,
    c.like_count,c.comment_count,c.share_count,p.display_name author_name,p.avatar_url author_avatar_url,
    ${presentationStoreSql("p", true)} author_store_id,i.position,
    (select count(*) from public.content_reactions r where r.creation_id=c.id and r.reaction_kind='save') save_count,
    exists(select 1 from public.content_reactions r where r.creation_id=c.id and r.user_id=s.viewer_id and r.reaction_kind='like') viewer_liked,
    exists(select 1 from public.content_reactions r where r.creation_id=c.id and r.user_id=s.viewer_id and r.reaction_kind='save') viewer_saved,
    exists(select 1 from public.content_follows f where f.creator_id=c.user_id and f.follower_id=s.viewer_id) viewer_following
  from snapshot join public.content_recommendation_sessions s on s.id=snapshot.id
  join public.content_recommendation_items i on i.session_id=s.id
  join public.creation_projects c on c.id=i.creation_id and c.publication_version=i.publication_version
  left join public.profiles p on p.id=c.user_id
  where i.position>greatest(p_after,0) and ${eligible} and ${visible}
  order by i.position limit least(greatest(p_limit,1),100)+1
 ), served as (
   update public.content_recommendation_items i set served_at=now()
   where i.session_id=p_session and i.served_at is null and i.creation_id in
     (select id from page order by position limit least(greatest(p_limit,1),100))
 )
select to_jsonb(page) from page order by page.position`),

  ddl("record", "p_session uuid,p_work uuid,p_watch integer,p_open boolean", "uuid,uuid,integer,boolean", "boolean", `
with ctx as materialized (select * from public.rec_context() where viewer_id is not null and personalized and analytics),
 exclusions as materialized (select * from public.rec_exclusions()),
 updated as (
   update public.content_recommendation_items i set watch_ms=greatest(i.watch_ms,least(p_watch,120000,
      greatest(0,floor(extract(epoch from(now()-i.served_at))*1000))::integer)),product_opened=i.product_opened or p_open
   from public.content_recommendation_sessions s, public.creation_projects c, ctx
   where i.session_id=p_session and i.creation_id=p_work and i.served_at is not null
     and s.id=i.session_id and s.viewer_id=ctx.viewer_id and s.expires_at>now() and s.personalized and s.analytics
     and s.preference_version=ctx.preference_version and c.id=i.creation_id and c.publication_version=i.publication_version
     and ${eligible} and ${visible} and (not p_open or cardinality(c.related_product_ids)>0)
     and p_watch between 0 and 120000 and p_open is not null
   returning i.creation_id
 ) select exists(select 1 from updated)`),

  ddl("dismiss", "p_work uuid", "uuid", "boolean", `
declare
  actor uuid;
begin
  select viewer_id into actor from public.rec_context();
  if actor is null then return false; end if;
  insert into public.content_recommendation_dismissals(user_id,creation_id)
    select actor,c.id from public.creation_projects c where c.id=p_work and ${eligible} on conflict do nothing;
  return exists(select 1 from public.content_recommendation_dismissals d where d.user_id=actor and d.creation_id=p_work);
end;`, "plpgsql"),
].join("\n");
