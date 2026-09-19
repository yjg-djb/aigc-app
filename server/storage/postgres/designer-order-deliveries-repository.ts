import { createHash } from "node:crypto";
import { isUint8Array } from "node:util/types";
import type { Database } from "../../core/database.ts";
import { privateResultId, type PrivateResultReader } from "../../context/ai-private-result.ts";
import { assertPrivateStorageIdentity } from "../../context/ai-private-storage-identity.ts";
import { captureDesignerDeliveryCopy } from "../../context/designer-delivery-copy.ts";
import { designerError } from "../../context/designer-session.ts";
import { createDesignerPurchaseCheckoutRepository, type DesignerCheckoutLine } from "./designer-purchase-checkout.ts";
import { createDesignerPurchaseVersionRepository } from "./designer-purchase-version-repository.ts";

export interface DesignerOrderDeliveryLine extends DesignerCheckoutLine { readonly orderItemId: string; }
const conflict = () => designerError("ORDER_DELIVERY_BINDING_CONFLICT", 409);
const hash = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
type Item = { id: string; product_id: string; variant_id: string | null; store_id: string; quantity: number; unit_minor: string;
  subtotal_minor: string; price_version: string; customization: unknown; fulfillment_id: string };

/** Internal candidate for a NEW pending order assembly, BEFORE stock deduction.
 * Caller must bind the same Database transaction across prepare/order creation/
 * this binding and final inventory writes. Existing legacy checkout has already
 * deducted stock and cannot adopt this by simply calling it after checkout.
 * Performs bounded object reads while holding locks; no production registration.
 */
export function createDesignerOrderDeliveriesRepository(database: Database, reader: PrivateResultReader) {
  return {
    bind(user: string, order: string, input: readonly DesignerOrderDeliveryLine[], external: AbortSignal) {
      const userId = privateResultId(user), orderId = privateResultId(order);
      if (!Array.isArray(input) || input.length < 1 || input.length > 50) throw conflict();
      const lines = input.map(line => Object.freeze({ orderItemId: privateResultId(line.orderItemId), designVersionId: line.designVersionId,
        variantId: line.variantId, quantity: line.quantity, expectedQuoteVersion: line.expectedQuoteVersion }));
      if (new Set(lines.map(line => line.orderItemId)).size !== lines.length) throw conflict();
      const signal = AbortSignal.any([external, AbortSignal.timeout(15000)]);
      return database.run(async tx => {
        signal.throwIfAborted();
        const bound: Database = { query: (sql, params) => tx.query(sql, params), run: work => work(tx), health: () => database.health(), close: async () => { throw Error("CALLER_OWNS_TRANSACTION"); } };
        const prepared = await createDesignerPurchaseCheckoutRepository(bound).prepare(userId, lines);
        const jobs = (await tx.query<{ design_version_id: string; copy_json: string; state: string }>(
          "select design_version_id,copy_json,state from designer_delivery_jobs where user_id=$1 and design_version_id=any($2::uuid[]) order by design_version_id for share",
          [userId,[...new Set(lines.map(line => line.designVersionId))]])).rows;
        const header = (await tx.query<{ subtotal_minor: string; shipping_minor: string; total_minor: string; discount_minor: string }>(`select (subtotal*100)::bigint::text subtotal_minor,
          (shipping_fee*100)::bigint::text shipping_minor,(total*100)::bigint::text total_minor,(discount*100)::bigint::text discount_minor
          from orders where id=$1 and user_id=$2 and status='pending_payment' and payment_status='unpaid' and currency='CNY' for update`, [orderId,userId])).rows[0];
        if (!header || header.subtotal_minor !== String(prepared.subtotalMinor) || header.shipping_minor !== String(prepared.shippingFeeMinor) ||
          header.total_minor !== String(prepared.totalMinor) || header.discount_minor !== "0") throw conflict();
        const fulfillments = (await tx.query<{ id: string; store_id: string; subtotal_minor: string; status: string }>(
          "select id,store_id,(subtotal*100)::bigint::text subtotal_minor,status from order_fulfillments where order_id=$1 order by id for share", [orderId])).rows;
        const items = (await tx.query<Item>(`select id,product_id,variant_id,store_id,quantity,(unit_price*100)::bigint::text unit_minor,
          (line_total*100)::bigint::text subtotal_minor,price_version,customization,fulfillment_id from order_items
          where order_id=$1 or fulfillment_id=any($2::uuid[]) order by id for share`, [orderId,fulfillments.map(f => f.id)])).rows;
        if (items.length !== lines.length || items.some(item => !lines.some(line => line.orderItemId === item.id))) throw conflict();
        const expectedStores = new Map<string, number>();
        for (const quote of prepared.lines) expectedStores.set(quote.storeId,(expectedStores.get(quote.storeId) ?? 0)+quote.subtotalMinor);
        if (fulfillments.length !== expectedStores.size || fulfillments.some(item => item.status !== "pending_payment" || item.subtotal_minor !== String(expectedStores.get(item.store_id)))) throw conflict();
        const receipts = [];
        for (const quote of prepared.lines) {
          signal.throwIfAborted();
          const line = lines.find(line => line.designVersionId === quote.designVersionId && line.variantId === quote.variantId)!, item = items.find(item => item.id === line.orderItemId)!;
          const expectedCustomization = { designer_purchase: { designVersionId: quote.designVersionId, quoteVersion: quote.quoteVersion } };
          const customization = item.customization as { designer_purchase?: { designVersionId?: unknown; quoteVersion?: unknown } } | null;
          if (item.product_id !== quote.productId || item.variant_id !== quote.variantId || item.store_id !== quote.storeId || item.quantity !== quote.quantity ||
            item.unit_minor !== String(quote.unitPriceMinor) || item.subtotal_minor !== String(quote.subtotalMinor) || item.price_version !== quote.catalogPriceVersion ||
            !fulfillments.some(f => f.id === item.fulfillment_id && f.store_id === item.store_id) || !customization ||
            Object.keys(customization).length !== 1 || !customization.designer_purchase || Object.keys(customization.designer_purchase).length !== 2 ||
            customization.designer_purchase.designVersionId !== quote.designVersionId || customization.designer_purchase.quoteVersion !== quote.quoteVersion) throw conflict();
          const source = (await createDesignerPurchaseVersionRepository(bound).resolve(userId,quote.designVersionId)).source;
          const copy = captureDesignerDeliveryCopy({ userId, designVersionId: quote.designVersionId, sourceSha256: quote.sourceSha256,
            storageIdentity: source.asset.storageIdentity!, sha256: source.asset.sha256, byteLength: source.asset.byteLength, contentType: source.asset.contentType });
          const job = jobs.find(job => job.design_version_id === quote.designVersionId);
          if (!job || job.state !== "staged" || job.copy_json !== JSON.stringify(copy)) throw conflict();
          assertPrivateStorageIdentity(copy.storageIdentity,reader.storageIdentity);
          const bytes = await reader.read(copy.objectKey,{ signal,maxBytes: copy.byteLength,storageIdentity: copy.storageIdentity });
          signal.throwIfAborted();
          if (!isUint8Array(bytes) || bytes.byteLength !== copy.byteLength || hash(bytes) !== copy.sha256) throw conflict();
          const snapshot = JSON.stringify({ orderId, orderItemId: item.id, source, copy, quote, customization: expectedCustomization });
          const digest = hash(snapshot);
          const prior = (await tx.query<{ snapshot_sha256: string; snapshot_json: string }>("select snapshot_sha256,snapshot_json from designer_order_deliveries where order_item_id=$1",[item.id])).rows[0];
          if (prior) { if (prior.snapshot_sha256 !== digest || prior.snapshot_json !== snapshot) throw conflict(); }
          else await tx.query("insert into designer_order_deliveries(order_item_id,order_id,user_id,design_version_id,snapshot_json,snapshot_sha256) values($1,$2,$3,$4,$5,$6)",
            [item.id,orderId,userId,quote.designVersionId,snapshot,digest]);
          receipts.push(Object.freeze({ orderItemId: item.id, designVersionId: quote.designVersionId, snapshotSha256: digest, replayed: Boolean(prior) }));
        }
        // Object IO may consume source/license validity. Recheck after all reads;
        // any failure rolls back every snapshot inserted by this attempt.
        const final = await createDesignerPurchaseCheckoutRepository(bound).prepare(userId, lines);
        if (final.checkoutVersion !== prepared.checkoutVersion) throw conflict();
        signal.throwIfAborted();
        return Object.freeze({ orderId, items: Object.freeze(receipts) });
      });
    },
  };
}
