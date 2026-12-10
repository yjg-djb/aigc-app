import { restrictedConsumerWrites } from "./web-consumer-write-paths.ts";
import type { QueryExecutor } from "../../core/database.ts";
import { encodeMarketFollowingCursor, MARKET_FOLLOWING_NEW_DAYS, MARKET_FOLLOWING_SUGGESTIONS, type MarketFollowingQuery } from "../../context/market-following.ts";
import { productHasSellableVariantPredicate, productPolicyAuthorityPredicate } from "./catalog-read-repository.ts";
import { storeCreatorLinksSql } from "./public-content-entity-repository.ts";

/** A store is followable only through exactly one linked creator, the same rule as its public page's follow target. */
const followTargets = `${storeCreatorLinksSql}, store_creators as (
  select store_id,min(creator_id::text)::uuid creator_id,count(*) links from all_active_links group by store_id
), single_owner as (
  select store_id,creator_id from store_creators where links=1
), visible as (
  select product.id,product.store_id,product.created_at from products product join stores store on store.id=product.store_id
  where product.status='active' and product.brand_rights_current and product.ip_rights_current and store.status='active'
    and store.qualification_expires_at>statement_timestamp()
    ${productPolicyAuthorityPredicate}
    ${productHasSellableVariantPredicate}
)`;
const storeCard = `jsonb_build_object('id',store.id,'creator_id',owner.creator_id,'name',store.name,'logo_url',store.logo_url,
  'products',(select count(*) from visible where visible.store_id=store.id),
  'new_products',(select count(*) from visible where visible.store_id=store.id and visible.created_at>statement_timestamp()-make_interval(days=>$2::int)))`;

export async function listMarketFollowingStores(tx: QueryExecutor, userId: string) {
  const items = (await tx.query<{ item: Readonly<Record<string, unknown>> }>((restrictedConsumerWrites() ? "select * from ido_consumer_writes.followed_stores($1,$2)" : `with ${followTargets}
    select ${storeCard}||jsonb_build_object('followed_at',follow.created_at) item
    from single_owner owner join content_follows follow on follow.creator_id=owner.creator_id and follow.follower_id=$1::uuid
    join stores store on store.id=owner.store_id
    order by follow.created_at desc,store.id limit 100`), [userId, MARKET_FOLLOWING_NEW_DAYS])).rows.map(row => row.item);
  // Suggestions only help an empty list: open stores with products on sale that the caller does not run.
  const suggestions = items.length ? [] : (await tx.query<{ item: Readonly<Record<string, unknown>> }>((restrictedConsumerWrites() ? "select * from ido_consumer_writes.suggested_stores($1,$2,$3)" : `with ${followTargets}
    select ${storeCard} item from single_owner owner join stores store on store.id=owner.store_id
    where owner.creator_id<>$1::uuid and exists(select 1 from visible where visible.store_id=store.id)
    order by (select count(*) from visible where visible.store_id=store.id) desc,store.name,store.id limit $3`),
  [userId, MARKET_FOLLOWING_NEW_DAYS, MARKET_FOLLOWING_SUGGESTIONS])).rows.map(row => row.item);
  return { items, suggestions };
}

const productCard = `jsonb_build_object('id',product.id,'name',product.name,'cover_url',product.cover_url,'category',product.category,
  'base_price',product.base_price,'currency',product.currency,'customizable',product.customizable,
  'store',jsonb_build_object('id',store.id,'name',store.name),
  'is_new',product.created_at>statement_timestamp()-make_interval(days=>$2::int))`;

/** On-sale products only: newest from followed stores, or most recently saved. Off-sale saves stay in the profile list. */
export async function listMarketFollowingProducts(tx: QueryExecutor, userId: string, query: MarketFollowingQuery) {
  const params = [userId, MARKET_FOLLOWING_NEW_DAYS, query.cursor?.at ?? null, query.cursor?.id ?? null, query.limit + 1];
  const rows = (await tx.query<{ item: Readonly<Record<string, unknown>>; at: string; id: string }>(query.source === "stores"
    ? (restrictedConsumerWrites() ? "select * from ido_consumer_writes.followed_products($1,$2,$3,$4,$5)" : `with ${followTargets}
      select ${productCard} item,product.created_at::text at,product.id::text id
      from visible join products product on product.id=visible.id join stores store on store.id=product.store_id
      where product.store_id in(select owner.store_id from single_owner owner join content_follows follow
          on follow.creator_id=owner.creator_id and follow.follower_id=$1::uuid)
        and ($3::timestamptz is null or (product.created_at,product.id)<($3::timestamptz,$4::uuid))
      order by product.created_at desc,product.id desc limit $5`)
    : (restrictedConsumerWrites() ? "select * from ido_consumer_writes.favorite_products($1,$2,$3,$4,$5)" : `with ${followTargets}
      select ${productCard} item,saved.created_at::text at,product.id::text id
      from product_favorites saved join visible on visible.id=saved.product_id
      join products product on product.id=saved.product_id join stores store on store.id=product.store_id
      where saved.user_id=$1::uuid and ($3::timestamptz is null or (saved.created_at,product.id)<($3::timestamptz,$4::uuid))
      order by saved.created_at desc,product.id desc limit $5`), params)).rows;
  const page = rows.slice(0, query.limit), last = page.at(-1);
  return { items: page.map(row => row.item), nextCursor: rows.length > query.limit && last ? encodeMarketFollowingCursor(last.at, last.id, userId, query.source) : null };
}
