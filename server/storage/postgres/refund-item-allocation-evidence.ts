import type { QueryExecutor } from "../../core/database.ts";
import { allocationError, allocationFingerprint, assertAllocationLines, type RefundItemAllocationLine, type RefundItemAllocationSource } from "../../context/refund-item-allocation.ts";
import { refundInventoryAuthorityFingerprint, refundInventoryAuthorityItem } from "./refund-inventory-authority.ts";
import { refundItemAllocationSchemaAvailable } from "./refund-item-allocation-schema.ts";

type Row = Record<string, unknown>;
export interface VerifiedRefundItemAmount { readonly refund_id: string; readonly order_item_id: string; readonly amount: number; readonly line_total: number }
function minor(value: unknown): number {
  const number = Number(value), result = Math.round(number * 100);
  if (value == null || !Number.isFinite(number) || !Number.isSafeInteger(result) || result < 0 || result / 100 !== number) throw allocationError("退款原始金额记录无效", "REFUND_ALLOCATION_SOURCE_INVALID");
  return result;
}
export async function loadRefundAllocationSource(tx: QueryExecutor, refundId: string, lock = false): Promise<RefundItemAllocationSource> {
  if (lock) {
    // Same fulfillment lock as refund authorization. Do not lock refunds after fulfillment: provider projection locks in the opposite order.
    const f = (await tx.query<Row>("select a.fulfillment_id from payment_refunds r join after_sale_requests a on a.id=r.after_sale_id where r.id=$1", [refundId])).rows[0];
    if (f) await tx.query("select id from order_fulfillments where id=$1 for update", [f.fulfillment_id]);
  }
  const r = (await tx.query<Row>(`select r.*,a.fulfillment_id,a.order_id ticket_order_id,f.order_id fulfillment_order_id,f.store_id,f.subtotal,
    o.currency order_currency,p.order_id payment_order_id,p.currency payment_currency,p.amount payment_amount,
    (select count(*)::int from order_items i where i.fulfillment_id=f.id) current_count
    from payment_refunds r join after_sale_requests a on a.id=r.after_sale_id
    join order_fulfillments f on f.id=a.fulfillment_id join orders o on o.id=r.order_id join payments p on p.id=r.payment_id where r.id=$1`, [refundId])).rows[0];
  if (!r) throw allocationError("退款记录不存在", "REFUND_ALLOCATION_NOT_FOUND", 404);
  if (r.status !== "succeeded" || r.inventory_scope_kind !== "fulfillment" || Number(r.inventory_expected_item_count) < 2 || Number(r.inventory_expected_item_count) > 100) throw allocationError("仅已成功且有完整多商品范围的履约退款可分配金额", "REFUND_ALLOCATION_SOURCE_INELIGIBLE");
  const rows = (await tx.query<Row>(`select s.*,i.order_id current_order_id,i.fulfillment_id current_fulfillment_id,i.store_id current_store_id,
    i.quantity current_quantity,i.line_total current_line_total,i.product_id current_product_id,i.variant_id current_variant_id
    from payment_refund_inventory_scope_items s left join order_items i on i.id=s.order_item_id where s.refund_id=$1 order by s.scope_ordinal`, [refundId])).rows;
  const evidence = rows.map((row, index) => refundInventoryAuthorityItem(row, index + 1));
  if (r.ticket_order_id !== r.order_id || r.fulfillment_order_id !== r.order_id || r.payment_order_id !== r.order_id || r.currency !== r.order_currency || r.currency !== r.payment_currency
    || rows.length !== Number(r.inventory_expected_item_count) || rows.length !== r.current_count || refundInventoryAuthorityFingerprint(evidence) !== r.inventory_scope_fingerprint
    || rows.some(row => row.fulfillment_id !== r.fulfillment_id || row.store_id !== r.store_id || row.current_order_id !== r.order_id
      || row.current_fulfillment_id !== r.fulfillment_id || row.current_store_id !== r.store_id || row.product_id !== row.current_product_id || row.variant_id !== row.current_variant_id
      || row.quantity !== row.current_quantity || minor(row.line_total) !== minor(row.current_line_total))
    || evidence.reduce((total, item) => total + minor(item.lineTotal), 0) !== minor(r.inventory_scope_amount)
    || minor(r.inventory_scope_amount) !== minor(r.subtotal) || minor(r.amount) <= 0 || minor(r.amount) > minor(r.inventory_scope_amount) || minor(r.amount) > minor(r.payment_amount)) {
    throw allocationError("退款与原订单项快照不一致，请先核对，不可更改分配扩大额度", "REFUND_ALLOCATION_SOURCE_INVALID");
  }
  return { refundId, afterSaleId: String(r.after_sale_id), orderId: String(r.order_id), fulfillmentId: String(r.fulfillment_id), paymentId: String(r.payment_id),
    currency: String(r.currency), provider: String(r.provider), paymentAmountMinor: minor(r.payment_amount), amountMinor: minor(r.amount), inventoryFingerprint: String(r.inventory_scope_fingerprint),
    items: evidence.map(item => ({ orderItemId: item.orderItemId, lineTotalMinor: minor(item.lineTotal) })).sort((a, b) => a.orderItemId.localeCompare(b.orderItemId)) };
}
export function allocationAmounts(source: RefundItemAllocationSource, items: readonly RefundItemAllocationLine[]): VerifiedRefundItemAmount[] {
  assertAllocationLines(source, items);
  return items.map(item => ({ refund_id: source.refundId, order_item_id: item.orderItemId, amount: item.amountMinor / 100,
    line_total: source.items.find(row => row.orderItemId === item.orderItemId)!.lineTotalMinor / 100 }));
}
/** Only independently approved, immutable, currently matching evidence contributes to item capacity. */
export async function approvedRefundItemAmounts(tx: QueryExecutor, fulfillmentId: string): Promise<VerifiedRefundItemAmount[]> {
  if (!await refundItemAllocationSchemaAvailable(tx)) return [];
  const approved = (await tx.query<{ refund_id: string; source: RefundItemAllocationSource; source_fingerprint: string; items: RefundItemAllocationLine[]; requested_by: string; reviewed_by: string }>(`
    select p.refund_id,p.source,p.source_fingerprint,p.items,p.requested_by,v.reviewed_by
    from refund_item_allocation.proposals p join refund_item_allocation.reviews v on v.proposal_id=p.id and v.refund_id=p.refund_id
    where p.fulfillment_id=$1 and v.decision='approve'`, [fulfillmentId])).rows;
  const result: VerifiedRefundItemAmount[] = [];
  for (const row of approved) {
    const current = await loadRefundAllocationSource(tx, row.refund_id);
    if (row.requested_by === row.reviewed_by || current.fulfillmentId !== fulfillmentId || allocationFingerprint(current) !== row.source_fingerprint
      || allocationFingerprint(row.source) !== row.source_fingerprint) throw allocationError("已核准分配与当前退款范围不一致", "REFUND_ALLOCATION_SOURCE_CHANGED");
    result.push(...allocationAmounts(current, row.items));
  }
  return result;
}
