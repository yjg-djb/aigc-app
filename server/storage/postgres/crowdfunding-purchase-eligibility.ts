import type { QueryExecutor } from "../../core/database.ts";
import { commerceError } from "../../context/commerce.ts";

/** Price publication and purchase admission share this fence. Acquire the whole
 * product set before catalog/variant locks, in a stable order for mixed carts.
 * Merely browsing or adding an item to a cart does not reserve purchase rights. */
export async function lockCrowdfundingPurchaseProducts(tx: QueryExecutor, productIds: readonly string[]): Promise<void> {
  for (const productId of [...new Set(productIds)].sort()) {
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`crowdfunding-purchase:${productId}`]);
  }
}

/** Reservation grants early access, not a new quantity/variant purchase limit.
 * A product can be linked to more than one campaign: a reservation in any active
 * priority window suffices. After the last such window, normal checkout applies.
 * Crowdfunding is an optional side schema, so legacy installations without both
 * tables keep normal commerce; a partially missing schema is an actual failure. */
export async function assertCrowdfundingPurchaseEligibility(tx: QueryExecutor, userId: string, productIds: readonly string[]): Promise<void> {
  const products = [...new Set(productIds)].sort();
  if (products.length === 0) return;
  await lockCrowdfundingPurchaseProducts(tx, products);
  const schema = (await tx.query<{ campaigns: boolean; reservations: boolean }>(`select
    to_regclass('public.crowdfunding_campaigns') is not null campaigns,
    to_regclass('public.crowdfunding_reservations') is not null reservations`)).rows[0];
  if (schema?.campaigns === false && schema.reservations === false) return;
  if (schema?.campaigns !== true || schema.reservations !== true) {
    throw commerceError("众筹购买资格暂时无法核对，请稍后重试", 503, "CROWDFUNDING_PURCHASE_SCHEMA_UNAVAILABLE");
  }
  // This statement starts after every fence has been acquired. Do not use the
  // transaction's now(): a request may have waited across publication/expiry.
  const blocked = (await tx.query<{ product_id: string }>(`with active as materialized (
    select id,product_id from public.crowdfunding_campaigns
    where product_id=any($1::uuid[]) and status='priced' and priority_until>statement_timestamp()
  ) select distinct campaign.product_id from active campaign
    where not exists(select 1 from active eligible
      join public.crowdfunding_reservations reservation on reservation.campaign_id=eligible.id
      where eligible.product_id=campaign.product_id and reservation.user_id=$2::uuid and reservation.quantity>0)
    order by campaign.product_id limit 1`, [products, userId])).rows[0];
  if (blocked) throw commerceError("该众筹商品仍在预约用户优先购买期，请在优先期结束后再购买", 409, "CROWDFUNDING_PRIORITY_REQUIRED");
}

/** Used only when admitting a new payment intent. Existing intent replays and
 * provider facts must remain authoritative; they may already represent money. */
export async function assertCrowdfundingOrderPaymentEligibility(tx: QueryExecutor, userId: string, orderId: string): Promise<void> {
  const items = (await tx.query<{ product_id: string }>(`select distinct product_id from public.order_items
    where order_id=$1::uuid and product_id is not null order by product_id`, [orderId])).rows;
  await assertCrowdfundingPurchaseEligibility(tx, userId, items.map(item => item.product_id));
}
