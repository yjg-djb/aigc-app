import type { Database } from "../../core/database.ts";
import { publicWorkTitle } from "../../context/content-community.ts";
import { encodePublicContentEntityCursor, encodePublicContentEntityOffsetCursor, type PublicContentEntityPage, type PublicContentEntityProfile, type PublicContentEntityQuery, type PublicContentEntityType } from "../../context/public-content-entity.ts";
import { productHasSellableVariantPredicate, productPolicyAuthorityPredicate } from "./catalog-read-repository.ts";

interface EntityRow {
  readonly profile: PublicContentEntityProfile;
  readonly items: readonly { readonly at: string; readonly item: Readonly<Record<string, unknown>> }[];
}

/** Store links come from ownership or the exact system-authored experience import,
 * never from an editable draft payload, display-name search or related-product mention.
 * Defines all_links and all_active_links (no parameters); shared with the market following reads. */
export const storeCreatorLinksSql = `all_links as (
  select store.owner_id creator_id,store.id store_id from stores store
  where store.owner_id is not null
  union
  select creation.user_id,product.store_id
  from content_publication_events event
  join creation_projects creation on creation.id=event.creation_id
  join products product on product.id=creation.product_id
  join stores bound_store on bound_store.id=product.store_id
  where (bound_store.owner_id is null or bound_store.owner_id=creation.user_id)
    and event.actor_role='system' and event.actor_id is null and event.action='staging_fixture_import'
    and event.source_event_key='experience-sharing-20260916-v1:'||creation.id::text
    and event.metadata->>'source'='experience-sharing-20260916-v1'
    and event.metadata->>'publisher_profile_id'=creation.user_id::text
    and event.metadata->>'store_id'=product.store_id::text
    and event.metadata->>'product_id'=product.id::text
), all_active_links as (
  select all_links.* from all_links join stores store on store.id=all_links.store_id
  where store.status='active' and store.qualification_expires_at>statement_timestamp()
)`;

const entitySql = `
with ${storeCreatorLinksSql}, active_links as (
  select * from all_active_links where ($1='creator' and creator_id=$2::uuid) or ($1='store' and store_id=$2::uuid)
), creators as (
  select id from profiles where $1='creator' and id=$2::uuid
  union select creator_id from active_links where $1='store'
), entity_stores as (
  select id from stores where $1='store' and id=$2::uuid and status='active' and qualification_expires_at>statement_timestamp()
  union select store_id from active_links where $1='creator'
), works as (
  select creation.id,creation.public_title,creation.title,creation.public_body,creation.cover_asset_ref,creation.content_kind,creation.published_at
  from creation_projects creation
  where creation.user_id in(select id from creators) and creation.publication_status='published'
    and creation.moderation_status='active' and creation.visibility='public' and creation.published_at is not null
    and ($1='creator'
      or exists(select 1 from products linked_product where linked_product.id=creation.product_id and linked_product.store_id=$2::uuid)
      -- Unlinked videos belong only to a publisher's one authoritative active store.
      -- A payload store ID or an author shared by several stores cannot assign them.
      or (creation.product_id is null and creation.content_kind='video'
        and exists(select 1 from profiles publisher where publisher.id=creation.user_id and to_jsonb(publisher)->>'account_domain'='store' and publisher.identity_issuer is null and publisher.identity_subject is null)
        and (select count(*) from all_active_links publisher_store where publisher_store.creator_id=creation.user_id)=1
        and exists(select 1 from active_links publisher_store where publisher_store.creator_id=creation.user_id and publisher_store.store_id=$2::uuid)))
), visible_products as (
  select product.id,product.name,product.description,product.cover_url,product.category,product.base_price,product.currency,product.customizable,product.created_at
  from products product join stores store on store.id=product.store_id
  where product.store_id in(select id from entity_stores) and product.status='active'
    and product.brand_rights_current and product.ip_rights_current and store.status='active'
    and store.qualification_expires_at>statement_timestamp()
${productPolicyAuthorityPredicate}
${productHasSellableVariantPredicate}
), identity as (
  select profile.id,coalesce(nullif(profile.display_name,''),'具象创作者') title,coalesce(profile.bio,'') subtitle,profile.avatar_url image_url,'创作者' badge
  from profiles profile where $1='creator' and profile.id=$2::uuid
    and (exists(select 1 from works) or exists(select 1 from entity_stores))
  union all
  select store.id,store.name,coalesce(store.description,''),store.logo_url,store.store_type
  from stores store where $1='store' and store.id=$2::uuid and store.id in(select id from entity_stores)
), follow_target as (
  select case when count(*)=1 then min(id::text)::uuid else null end id from creators
), results as (
  select work.id,work.published_at at,jsonb_build_object('type','content','id',work.id,
    'title',work.public_title,'subtitle',coalesce(work.public_body,''),
    'image_url',work.cover_asset_ref,'badge',work.content_kind,'score',0,'target',jsonb_build_object('type','content','resource_id',work.id)) item,
    null::numeric price,null::bigint popularity
  from works work where $4='content'
  union all
  select product.id,product.created_at,jsonb_build_object('type','product','id',product.id,'title',product.name,
    'subtitle',coalesce(product.description,''),'image_url',product.cover_url,'badge',product.category,'score',0,
    'target',jsonb_build_object('type','product','resource_id',product.id),
    'product',jsonb_build_object('category',product.category,'base_price',product.base_price,'currency',product.currency,'customizable',product.customizable)) item,
    product.base_price,(select count(*) from product_favorites saved where saved.product_id=product.id)
  from visible_products product where $4='product'
    -- In-store search: plain substring, so no LIKE wildcard in the keyword can widen it.
    and ($9::text is null or strpos(lower(product.name||' '||coalesce(product.description,'')),lower($9::text))>0)
), page as (
  select results.*,row_number() over(order by
      case when $8='price_asc' then price end asc nulls last,case when $8='price_desc' then price end desc nulls last,
      case when $8='popular' then popularity end desc nulls last,at desc,id desc) ord
  from results where $5::timestamptz is null or (at,id)<($5::timestamptz,$6::uuid)
  order by ord limit $7 offset $10
)
select jsonb_build_object('type',$1::text,'id',identity.id,'title',identity.title,'subtitle',identity.subtitle,
  'image_url',identity.image_url,'badge',identity.badge,'creator_id',follow_target.id,
  'store_id',(select case when count(*)=1 then min(id::text)::uuid else null end from entity_stores),
  'counts',jsonb_build_object('works',(select count(*) from works),'products',(select count(*) from visible_products),
    'followers',case when follow_target.id is null then null else (select count(*) from content_follows where creator_id=follow_target.id) end),
  'viewer',jsonb_build_object('following',exists(select 1 from content_follows where creator_id=follow_target.id and follower_id=$3::uuid))) profile,
  coalesce((select jsonb_agg(jsonb_build_object('at',page.at::text,'item',page.item) order by page.ord) from page),'[]'::jsonb) items
from identity cross join follow_target
`;

// This fixed specialization is also checked byte-for-byte against the operator's function in the real database test.
export function publicCreatorStatement(): string {
  const binding = ["", "'creator'::text", "$1", "nullif(current_setting('app.account_id',true),'')::uuid", "$2", "$3", "$4", "$5", "$6", "$7", "$8"];
  return entitySql.replace(/\$(\d+)/gu, (_match, index: string) => binding[Number(index)]!).trim();
}

async function hasApprovedCreatorCertification(database: Database, userId: string): Promise<boolean> {
  try {
    const fn = (await database.query<{ ok: boolean }>(
      "select to_regprocedure('ido_trust.public_creator_badge(uuid)') is not null and has_function_privilege(current_user,'ido_trust.public_creator_badge(uuid)','EXECUTE') ok",
    )).rows[0]?.ok;
    if (fn) {
      const badge = (await database.query<{ info: { certified?: boolean } | null }>(
        "select ido_trust.public_creator_badge($1::uuid) info",
        [userId],
      )).rows[0]?.info;
      return badge?.certified === true;
    }
    const table = (await database.query<{ ok: boolean }>(
      "select to_regclass('public.creator_certifications') is not null and has_table_privilege(current_user,'public.creator_certifications','SELECT') ok",
    )).rows[0]?.ok;
    if (!table) return false;
    const row = (await database.query<{ certified: boolean }>(
      "select exists(select 1 from public.creator_certifications where user_id=$1::uuid and status='approved') certified",
      [userId],
    )).rows[0];
    return row?.certified === true;
  } catch {
    return false;
  }
}

export async function readPublicContentEntity(database: Database, viewerId: string | null, type: PublicContentEntityType, id: string, query: PublicContentEntityQuery): Promise<PublicContentEntityPage | null> {
  // Counts and page contents share one PostgreSQL statement snapshot.
  const pageArgs = [query.tab, query.cursor?.at ?? null, query.cursor?.id ?? null, query.limit + 1, query.sort, query.q, query.offset];
  const restricted = process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1";
  const reader = type === "store" ? "ido_consumer_writes.store_page" : "ido_crowdfunding_consumer.creator_page";
  const result = restricted && (type === "store" || process.env.CROWDFUNDING_ENABLED === "true")
    ? await database.run(async tx => {
        await tx.query("select set_config('app.account_id',$1,true)", [viewerId ?? ""]);
        return tx.query<EntityRow>(`select profile,items from ${reader}($1,$2,$3,$4,$5,$6,$7,$8)`, [id,...pageArgs]);
      })
    : await database.query<EntityRow>(entitySql, [type, id, viewerId,...pageArgs]);
  const row = result.rows[0];
  if (!row) return null;
  let profile = row.profile;
  if (type === "creator") {
    const certified = await hasApprovedCreatorCertification(database, id);
    profile = {
      ...profile,
      ...(profile.title === "IDO 创作者" ? { title: "具象创作者" } : {}),
      ...(certified ? { badge: "认证创作者" } : {}),
    };
  }
  const page = row.items.slice(0, query.limit), last = page.at(-1), more = row.items.length > query.limit && last;
  const ordered = query.sort !== "newest" || query.q !== null;
  const items = page.map(({item}) => item.type === "content"
    ? { ...item, title: publicWorkTitle(item.title, item.subtitle) } : item);
  return { profile, items, next_cursor: !more ? null : ordered
    ? encodePublicContentEntityOffsetCursor(query.offset + query.limit, viewerId, type, id, query.sort, query.q)
    : encodePublicContentEntityCursor(last.at, String(last.item.id), viewerId, type, id, query.tab) };
}
