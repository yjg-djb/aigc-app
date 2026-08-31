import { createHash } from "node:crypto";

import type { RefundInventoryAuthorityEvidenceItem } from "../../context/after-sales.ts";

type Row=Readonly<Record<string,unknown>>;

function number(value:unknown):number{return Number(value??0);}

export function refundInventoryAuthorityItem(row:Row,ordinal:number):RefundInventoryAuthorityEvidenceItem{
  return{
    ordinal,
    orderItemId:String(row.order_item_id??row.id),
    fulfillmentId:String(row.fulfillment_id),
    storeId:String(row.store_id),
    productId:row.product_id?String(row.product_id):null,
    variantId:row.variant_id?String(row.variant_id):null,
    quantity:number(row.quantity),
    lineTotal:number(row.line_total),
    wasInventoryRestored:row.was_inventory_restored===true||Boolean(row.inventory_restored_at),
  };
}

export function refundInventoryAuthorityFingerprint(items:readonly RefundInventoryAuthorityEvidenceItem[]):string{
  return createHash("sha256").update(JSON.stringify(items.map(item=>[
    item.ordinal,item.orderItemId,item.fulfillmentId,item.storeId,item.productId,item.variantId,
    item.quantity,item.lineTotal.toFixed(2),item.wasInventoryRestored,
  ]))).digest("hex");
}
