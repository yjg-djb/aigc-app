import { publicCreation, withOnSaleRelatedProducts } from "./content-community-repository.ts";
import { contentViewerBlocksAvailable } from "./content-viewer-blocks-schema.ts";
import { presentationStoreSql } from "./presentation-store-sql.ts";
import { randomUUID } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { contentError } from "../../context/content-community.ts";
import { parseRecommendationCursor, rankRecommendations, recommendationCursor, type RecommendationCandidate, type RecommendationSignal } from "../../context/content-recommendation.ts";

type Row = Record<string, unknown>;
const eligible = "c.publication_status='published' and c.moderation_status='active' and c.visibility='public'";
async function preferences(tx: QueryExecutor, viewer: string | null) {
 if (!viewer) return { personalized: false, analytics: false, version: 0 };
 // Match account preference mutations: lock the profile before its preferences.
 const profile=(await tx.query<Row>("select account_status from profiles where id=$1::uuid for share",[viewer])).rows[0];
 if(!profile||profile.account_status!=="active")throw contentError("账号不可用",403,"CONTENT_ACCOUNT_INACTIVE");
 const row=(await tx.query<Row>("select personalized_recommendations personalized,analytics_consent analytics,version from account_preferences where user_id=$1::uuid for share",[viewer])).rows[0];
 return {personalized:row?row.personalized===true:true,analytics:row?.analytics===true,version:row?Number(row.version):0};
}
async function candidates(tx: QueryExecutor, viewer: string | null, personalized: boolean, hasBlocks: boolean): Promise<RecommendationCandidate[]> {
 const blocksSql = hasBlocks
  ? " and not exists(select 1 from public.content_blocked_authors b where b.user_id=$1::uuid and b.author_id=c.user_id) and not exists(select 1 from public.content_hidden_creations h where h.user_id=$1::uuid and h.creation_id=c.id)"
  : "";
 const rows = (await tx.query<Row>(`with pool as (
 (select c.id from creation_projects c where ${eligible} order by c.published_at desc,c.id desc limit 300)
 union (select c.id from creation_projects c where ${eligible} order by c.like_count+c.share_count desc,c.id limit 100)
 union (select c.id from creation_projects c where ${eligible} and $2::boolean and exists(select 1 from content_follows f where f.creator_id=c.user_id and f.follower_id=$1::uuid) order by c.published_at desc,c.id desc limit 100)
 ), views as (select i.creation_id,s.viewer_id,max(i.watch_ms) watched,bool_or(i.product_opened) product_opened
 from content_recommendation_items i join content_recommendation_sessions s on s.id=i.session_id
 join pool on pool.id=i.creation_id join account_preferences a on a.user_id=s.viewer_id and a.analytics_consent and a.personalized_recommendations
 where s.created_at>now()-interval '30 days' and s.analytics and s.personalized group by i.creation_id,s.viewer_id)
 select c.id,c.user_id,c.related_product_ids,c.published_at,c.publication_version,
 array(select distinct p.category_id::text from products p where p.id=any(c.related_product_ids) and p.category_id is not null and p.status='active') categories,
 (select count(*) from views v where v.creation_id=c.id and v.viewer_id<>c.user_id and v.watched>=2000) views,
 (select count(*) from views v where v.creation_id=c.id and v.viewer_id<>c.user_id and (v.watched>=10000 or v.product_opened)) engaged,
 (select count(*) from content_reactions r where r.creation_id=c.id and r.user_id<>c.user_id and r.reaction_kind='like') likes,
 (select count(*) from content_reactions r where r.creation_id=c.id and r.user_id<>c.user_id and r.reaction_kind='save') saves,
 (select count(distinct e.user_id) from content_share_events e where e.creation_id=c.id and e.user_id<>c.user_id) shares,
 exists(select 1 from views v where v.creation_id=c.id and v.viewer_id=$1::uuid and v.watched>=2000) seen,
 exists(select 1 from content_follows f where f.creator_id=c.user_id and f.follower_id=$1::uuid) following
 from pool join creation_projects c on c.id=pool.id where ${eligible}
 and not exists(select 1 from content_recommendation_dismissals d where d.user_id=$1::uuid and d.creation_id=c.id)${blocksSql}`, [viewer,personalized])).rows;
 return rows.map(r => ({ id:String(r.id),authorId:String(r.user_id),products:r.related_product_ids as string[],categories:r.categories as string[],publishedAt:new Date(String(r.published_at)).toISOString(),version:Number(r.publication_version),views:Number(r.views),engaged:Number(r.engaged),likes:Number(r.likes),saves:Number(r.saves),shares:Number(r.shares),seen:r.seen===true,following:r.following===true }));
}
async function interests(tx: QueryExecutor, viewer: string | null, enabled: boolean, hasBlocks: boolean): Promise<Record<string, number>> {
 if (!viewer || !enabled) return {};
 const blocksSql = hasBlocks
  ? " and not exists(select 1 from public.content_blocked_authors b where b.user_id=$1::uuid and b.author_id=c.user_id) and not exists(select 1 from public.content_hidden_creations h where h.user_id=$1::uuid and h.creation_id=c.id)"
  : "";
 const rows = (await tx.query<{ category: string; weight: string }>(`with signals as (
 select r.creation_id,case when r.reaction_kind='save' then 2 else 1 end weight from content_reactions r where r.user_id=$1::uuid
 union all select i.creation_id,case when bool_or(i.product_opened) then 2 else 1 end weight
 from content_recommendation_items i join content_recommendation_sessions s on s.id=i.session_id
 join account_preferences a on a.user_id=s.viewer_id and a.analytics_consent and a.personalized_recommendations
 where s.viewer_id=$1::uuid and s.created_at>now()-interval '30 days' and (i.watch_ms>=10000 or i.product_opened) group by i.creation_id
 ) select p.category_id::text category,least(sum(signals.weight),4)::text weight from signals
 join creation_projects c on c.id=signals.creation_id and ${eligible}
 join products p on p.id=any(c.related_product_ids) and p.status='active' and p.category_id is not null
 where not exists(select 1 from content_recommendation_dismissals d where d.user_id=$1::uuid and d.creation_id=c.id)${blocksSql}
 group by p.category_id`,[viewer])).rows;
 const owned = (await tx.query<{category:string;weight:string}>(`with intent as (
 (select product_id,2 weight from creation_projects where user_id=$1::uuid and product_id is not null order by created_at desc limit 100)
 union all (select product_id,2 weight from product_favorites where user_id=$1::uuid order by created_at desc limit 100)
 ) select p.category_id::text category,least(sum(intent.weight),4)::text weight from intent join products p on p.id=intent.product_id
 where p.status='active' and p.category_id is not null group by p.category_id`,[viewer])).rows;
 const weights:Record<string,number>={};for(const row of [...rows,...owned])weights[row.category]=Math.min(4,(weights[row.category]??0)+Number(row.weight));return weights;
}
export function createContentRecommendationRepository(database: Database) {
 return {
  async list(viewer: string | null, cursor: unknown, limit: number) {
   const decoded = parseRecommendationCursor(cursor);
   return database.run(async tx => {
    if (viewer) await tx.query("select set_config('app.account_id',$1,true)", [viewer]);
    const hasBlocks = viewer ? await contentViewerBlocksAvailable(tx) : false;
    const pref = await preferences(tx,viewer);
    let session = decoded?.session;
    if (!session && !viewer) {
     await tx.query("select pg_advisory_xact_lock(hashtextextended('recommendation-anonymous-snapshot',0))");
     const shared=(await tx.query<{id:string}>(`select s.id from content_recommendation_sessions s where s.viewer_id is null and s.created_at>now()-interval '5 minutes' and s.expires_at>now()
 and (exists(select 1 from content_recommendation_items i join creation_projects c on c.id=i.creation_id and c.publication_version=i.publication_version where i.session_id=s.id and ${eligible})
 or not exists(select 1 from creation_projects c where ${eligible})) order by s.created_at desc limit 1`)).rows[0];
     session=shared?.id;
    }
    if (!session) {
     // Serializes creation limits for one account; anonymous sessions remain bounded by expiry and gateway rate limits.
     if (viewer) {
      await tx.query("select pg_advisory_xact_lock(hashtextextended('recommendation-session:'||$1,0))",[viewer]);
      const recent = (await tx.query<{ count:string }>("select count(*) from content_recommendation_sessions where viewer_id=$1::uuid and created_at>now()-interval '1 hour'",[viewer])).rows[0];
      if (Number(recent?.count)>=120) throw contentError("刷新过于频繁",429,"CONTENT_RECOMMENDATION_RATE_LIMITED");
     }
     const ranked = rankRecommendations(await candidates(tx,viewer,pref.personalized,hasBlocks),await interests(tx,viewer,pref.personalized,hasBlocks),Date.now(),pref.personalized);
     session = randomUUID();
     await tx.query("insert into content_recommendation_sessions(id,viewer_id,personalized,analytics,preference_version) values($1::uuid,$2::uuid,$3,$4,$5)",[session,viewer,pref.personalized,pref.analytics,pref.version]);
     if (ranked.length) await tx.query(`insert into content_recommendation_items(session_id,creation_id,publication_version,position)
 select $1::uuid,x.id::uuid,x.version,x.position from jsonb_to_recordset($2::jsonb) x(id text,version bigint,position integer)`,[session,JSON.stringify(ranked.map((c,n)=>({id:c.id,version:c.version,position:n+1})))]);
    }
    const snapshot=(await tx.query<Row>(`select id from content_recommendation_sessions where id=$1::uuid and viewer_id is not distinct from $2::uuid
 and expires_at>now() and personalized=$3 and analytics=$4 and preference_version=$5`,[session,viewer,pref.personalized,pref.analytics,pref.version])).rows[0];
    if (!snapshot) throw contentError("推荐已更新，请刷新",409,"CONTENT_RECOMMENDATION_REFRESH_REQUIRED");
    const blocksSql = hasBlocks
     ? " and not exists(select 1 from public.content_blocked_authors b where b.user_id=$2::uuid and b.author_id=c.user_id) and not exists(select 1 from public.content_hidden_creations h where h.user_id=$2::uuid and h.creation_id=c.id)"
     : "";
    const rows=(await tx.query<Row>(`select c.*,p.display_name author_name,p.avatar_url author_avatar_url,${presentationStoreSql("p")} author_store_id,i.position,
 (select count(*) from content_reactions r where r.creation_id=c.id and r.reaction_kind='save') save_count,
 exists(select 1 from content_reactions r where r.creation_id=c.id and r.user_id=$2::uuid and r.reaction_kind='like') viewer_liked,
 exists(select 1 from content_reactions r where r.creation_id=c.id and r.user_id=$2::uuid and r.reaction_kind='save') viewer_saved,
 exists(select 1 from content_follows f where f.creator_id=c.user_id and f.follower_id=$2::uuid) viewer_following
 from content_recommendation_items i join creation_projects c on c.id=i.creation_id and c.publication_version=i.publication_version
 left join profiles p on p.id=c.user_id where i.session_id=$1::uuid and i.position>$3 and ${eligible}
 and not exists(select 1 from content_recommendation_dismissals d where d.user_id=$2::uuid and d.creation_id=c.id)${blocksSql}
 order by i.position limit $4`,[session,viewer,decoded?.position??0,limit+1])).rows;
    const page=rows.slice(0,limit);
    await tx.query("update content_recommendation_items set served_at=coalesce(served_at,now()) where session_id=$1::uuid and creation_id=any($2::uuid[])",[session,page.map(r=>r.id)]);
    return { items:(await withOnSaleRelatedProducts(tx,page)).map(row=>({...publicCreation(row),recommendation:{session_id:session,tracking:!!viewer && pref.analytics && pref.personalized}})),
     nextCursor:rows.length>limit ? recommendationCursor(session,Number(page.at(-1)!.position)):null };
   });
  },
  async record(viewer:string, signal:RecommendationSignal) {
   return database.run(async tx=>{
    const pref=await preferences(tx,viewer);
    if(!pref.analytics||!pref.personalized) return {recorded:false,reason:"consent-disabled"};
    const result=await tx.query(`update content_recommendation_items i set watch_ms=greatest(i.watch_ms,least($4::integer,120000,greatest(0,floor(extract(epoch from(now()-i.served_at))*1000))::integer)),product_opened=i.product_opened or $5::boolean
 from content_recommendation_sessions s,creation_projects c where i.session_id=$1::uuid and i.creation_id=$2::uuid
 and s.id=i.session_id and s.viewer_id=$3::uuid and s.expires_at>now() and s.analytics and s.personalized and s.preference_version=$6
 and i.served_at is not null and c.id=i.creation_id and c.publication_version=i.publication_version and ${eligible}
 and (not $5::boolean or cardinality(c.related_product_ids)>0)`,[signal.sessionId,signal.contentId,viewer,signal.watchMs,signal.productOpened,pref.version]);
    if(!result.rowCount)throw contentError("推荐反馈已过期",409,"CONTENT_RECOMMENDATION_EVENT_EXPIRED");
    return {recorded:true};
   });
  },
  async dismiss(viewer:string,id:string) {
   return database.run(async tx=>{
    await preferences(tx,viewer);
    // An existing dismissal is safe to retry even after the work is withdrawn.
    const existing=await tx.query("select 1 from content_recommendation_dismissals where user_id=$1::uuid and creation_id=$2::uuid",[viewer,id]);
    if(existing.rowCount)return {dismissed:true,content_id:id};
    const result=await tx.query(`insert into content_recommendation_dismissals(user_id,creation_id)
 select $1::uuid,c.id from creation_projects c where c.id=$2::uuid and ${eligible} on conflict do nothing returning creation_id`,[viewer,id]);
    if(!result.rowCount){
     const retry=await tx.query("select 1 from content_recommendation_dismissals where user_id=$1::uuid and creation_id=$2::uuid",[viewer,id]);
     if(!retry.rowCount)throw contentError("作品已不可用",404,"PUBLIC_CONTENT_NOT_FOUND");
    }
    return {dismissed:true,content_id:id};
   });
  },
 };
}
