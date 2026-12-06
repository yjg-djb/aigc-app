import type { QueryExecutor } from "../../core/database.ts";

export function restrictedConsumerWrites(): boolean {
  return process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1";
}

export function reviewItems() { return restrictedConsumerWrites() ? "ido_consumer_writes.review_items" : "public.order_items"; }
export function reviewFulfillments() { return restrictedConsumerWrites() ? "ido_consumer_writes.review_fulfillments" : "public.order_fulfillments"; }
export function visibleReviews() { return restrictedConsumerWrites() ? "ido_consumer_writes.visible_reviews" : "public.product_reviews"; }

export async function lockConsumerProfile(tx: QueryExecutor, userId: string) {
  const query = restrictedConsumerWrites()
    ? "select display_name,account_status from ido_consumer_writes.lock_profile() where $1::uuid=nullif(current_setting('app.account_id',true),'')::uuid"
    : "select display_name,account_status from public.profiles where id=$1::uuid for share";
  return (await tx.query<{ display_name:string | null; account_status:string }>(query,[userId])).rows[0];
}
