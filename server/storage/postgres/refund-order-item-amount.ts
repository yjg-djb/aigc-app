import { afterSaleError } from "../../context/after-sales.ts";
import type { QueryExecutor } from "../../core/database.ts";
import { approvedRefundItemAmounts, type VerifiedRefundItemAmount } from "./refund-item-allocation-evidence.ts";

/** Caller holds the fulfillment lock. Inventory snapshots identify scope; they do not allocate a multi-item refund. */
export async function assertRefundOrderItemAmount(tx: QueryExecutor, sale: Readonly<Record<string, unknown>>, amount: number): Promise<void> {
  if (!sale.order_item_id) return;
  const allocations = await approvedRefundItemAmounts(tx, String(sale.fulfillment_id));
  const budget = await refundOrderItemBudget(tx, sale, amount, allocations);
  if (!budget.allocated) throw afterSaleError("历史履约退款缺少逐商品金额分配依据，请先核对后再申请单件退款", 409, "REFUND_ITEM_ALLOCATION_REQUIRED");
  if (!budget.consistent) throw afterSaleError("订单项金额与原退款范围不一致，请先核对", 409, "REFUND_ORDER_ITEM_AMOUNT_CHANGED");
  if (!budget.available) throw afterSaleError("退款金额超过该订单项的剩余可退金额", 409, "REFUND_AMOUNT_EXCEEDS_ORDER_ITEM_AVAILABLE");
}

/** Used by allocation review to check known money without pretending other unresolved refunds are allocated. */
export async function refundOrderItemBudget(tx: QueryExecutor, sale: Readonly<Record<string, unknown>>, amount: number, allocations: readonly VerifiedRefundItemAmount[]) {
  const item = (await tx.query<{ line_total: string }>(`select i.line_total from order_items i
    join order_fulfillments f on f.id=i.fulfillment_id and f.order_id=i.order_id and f.store_id=i.store_id
    where i.id=$1::uuid and i.order_id=$2::uuid and i.fulfillment_id=$3::uuid for update of i`,
  [sale.order_item_id, sale.order_id, sale.fulfillment_id])).rows[0];
  if (!item) throw afterSaleError("退款指定订单项不属于当前履约单", 409, "REFUND_INVENTORY_ITEM_SCOPE_INVALID");
  const lineTotal = Number(item.line_total), minor = Math.round(lineTotal * 100);
  if (!Number.isFinite(lineTotal) || lineTotal < 0 || !Number.isSafeInteger(minor) || minor / 100 !== lineTotal) {
    throw afterSaleError("订单项金额异常，请先核对权威订单", 409, "REFUND_ORDER_ITEM_AMOUNT_INVALID");
  }
  const budget = (await tx.query<{ allocated: boolean; consistent: boolean; available: boolean }>(`with history as (
      select coalesce(allocation.amount,r.amount) amount,coalesce(allocation.line_total,r.inventory_scope_amount) inventory_scope_amount,
        case when allocation.order_item_id is not null then allocation.order_item_id::text
          when r.inventory_scope_kind='order_item' then r.inventory_scope_order_item_id::text
          when r.inventory_expected_item_count=1 and r.inventory_scope_fingerprint is not null
            and bound.count=1 and bound.fulfillment_id=$3::text and bound.line_total=r.inventory_scope_amount
          then bound.item_id else null end allocated_item_id
      from payment_refunds r join after_sale_requests a on a.id=r.after_sale_id
      left join jsonb_to_recordset($6::jsonb) as allocation(refund_id uuid,order_item_id uuid,amount numeric,line_total numeric) on allocation.refund_id=r.id
      left join lateral (select count(*) count,min(s.order_item_id::text) item_id,
        min(s.fulfillment_id::text) fulfillment_id,min(s.line_total) line_total
        from payment_refund_inventory_scope_items s where s.refund_id=r.id) bound on true
      where a.fulfillment_id=$3::uuid and a.order_id=$2::uuid and r.status in('pending','processing','succeeded')
    ) select coalesce(bool_and(allocated_item_id is not null),true) allocated,
      coalesce(bool_and(allocated_item_id<>$1::text or inventory_scope_amount=$5::numeric),true) consistent,
      coalesce(sum(amount) filter(where allocated_item_id=$1::text),0)+$4::numeric <= $5::numeric available
    from history`, [sale.order_item_id, sale.order_id, sale.fulfillment_id, amount, item.line_total, JSON.stringify(allocations)])).rows[0];
  if (!budget) throw afterSaleError("商品退款余额读取失败", 503, "REFUND_ITEM_BUDGET_UNAVAILABLE");
  return budget;
}
