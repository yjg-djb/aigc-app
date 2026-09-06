import { afterSaleError,decideRefundInventoryPolicy,REFUND_INVENTORY_MAX_ITEMS,type AfterSaleRequest,type RefundInventoryAction,type RefundInventoryAuthorityEvidenceItem } from "../../context/after-sales.ts";
import type { QueryExecutor } from "../../core/database.ts";
import { refundInventoryAuthorityFingerprint,refundInventoryAuthorityItem } from "./refund-inventory-authority.ts";
type Row=Record<string,unknown>;
function first<T extends object>(value:{readonly rows:readonly T[]}):T|null{return value.rows[0]??null;}
function number(value:unknown):number{return Number(value??0);}
interface RefundInventoryAuthority{readonly action:RefundInventoryAction;readonly scopeKind:"fulfillment"|"order_item";readonly orderItemId:string|null;readonly scopeAmount:number;readonly expectedItemCount:number;readonly reason:string;readonly fulfillmentRefundComplete:boolean;readonly fingerprint:string;readonly items:readonly RefundInventoryAuthorityEvidenceItem[];}
export async function insertRefundInventoryAuthorityItems(tx:QueryExecutor,refundId:string,authority:RefundInventoryAuthority):Promise<void>{
  const payload=authority.items.map(item=>({scope_ordinal:item.ordinal,order_item_id:item.orderItemId,fulfillment_id:item.fulfillmentId,store_id:item.storeId,product_id:item.productId,variant_id:item.variantId,quantity:item.quantity,line_total:item.lineTotal,was_inventory_restored:item.wasInventoryRestored})),inserted=(await tx.query<Row>(`insert into payment_refund_inventory_scope_items(refund_id,scope_ordinal,order_item_id,fulfillment_id,store_id,product_id,variant_id,quantity,line_total,was_inventory_restored) select $1::uuid,s.scope_ordinal,s.order_item_id,s.fulfillment_id,s.store_id,s.product_id,s.variant_id,s.quantity,s.line_total,s.was_inventory_restored from jsonb_to_recordset($2::jsonb) as s(scope_ordinal integer,order_item_id uuid,fulfillment_id uuid,store_id uuid,product_id uuid,variant_id uuid,quantity integer,line_total numeric(12,2),was_inventory_restored boolean) order by s.scope_ordinal returning order_item_id`,[refundId,JSON.stringify(payload)])).rows;
  if(inserted.length!==authority.expectedItemCount)throw afterSaleError("退款逐项库存权限证据写入不完整",409,"REFUND_INVENTORY_ITEM_AUTHORITY_WRITE_FAILED");
}
export async function loadRefundInventoryAuthority(tx:QueryExecutor,current:Row,refund:Row):Promise<RefundInventoryAuthority>{
  const fingerprint=refund.inventory_scope_fingerprint?String(refund.inventory_scope_fingerprint):"";
  if(!/^[a-f0-9]{64}$/u.test(fingerprint))throw afterSaleError("原退款缺少逐项库存权限证据，禁止自动重绑或重试",409,"REFUND_INVENTORY_ITEM_AUTHORITY_MISSING");
  const rows=(await tx.query<Row>(`select scope_ordinal,order_item_id,fulfillment_id,store_id,product_id,variant_id,quantity,line_total,was_inventory_restored from payment_refund_inventory_scope_items where refund_id=$1::uuid order by scope_ordinal limit ${REFUND_INVENTORY_MAX_ITEMS+1}`,[refund.id])).rows,items=rows.map(row=>refundInventoryAuthorityItem(row,number(row.scope_ordinal))),expectedItemCount=number(refund.inventory_expected_item_count),scopeKind=String(refund.inventory_scope_kind);
  if(items.length!==expectedItemCount||refundInventoryAuthorityFingerprint(items)!==fingerprint||items.some(item=>item.fulfillmentId!==String(current.fulfillment_id))||(scopeKind==="order_item"&&(items.length!==1||items[0]?.orderItemId!==String(refund.inventory_scope_order_item_id))))throw afterSaleError("原退款逐项库存权限证据不完整或绑定不一致，禁止自动重试",409,"REFUND_INVENTORY_ITEM_AUTHORITY_INVALID");
  if(scopeKind!=="fulfillment"&&scopeKind!=="order_item")throw afterSaleError("原退款库存范围类型无效，禁止自动重试",409,"REFUND_INVENTORY_ITEM_AUTHORITY_INVALID");
  return{action:refund.inventory_action as RefundInventoryAction,scopeKind,orderItemId:refund.inventory_scope_order_item_id?String(refund.inventory_scope_order_item_id):null,scopeAmount:number(refund.inventory_scope_amount),expectedItemCount,reason:String(refund.inventory_decision_reason),fulfillmentRefundComplete:refund.fulfillment_refund_complete===true,fingerprint,items};
}
export async function bindRefundInventoryAuthority(tx:QueryExecutor,current:Row,amount:number):Promise<RefundInventoryAuthority>{
  const fulfillment=first(await tx.query<Row>("select id,status,subtotal,shipped_at from order_fulfillments where id=$1::uuid and order_id=$2::uuid for update",[current.fulfillment_id,current.order_id]));
  if(!fulfillment)throw afterSaleError("退款关联履约单不存在",409,"REFUND_FULFILLMENT_NOT_FOUND");
  const orderItemId=current.order_item_id?String(current.order_item_id):null,rows=(await tx.query<Row>(`select id,fulfillment_id,store_id,product_id,variant_id,quantity,line_total,inventory_restored_at from order_items where fulfillment_id=$1::uuid and ($2::uuid is null or id=$2::uuid) order by id limit ${REFUND_INVENTORY_MAX_ITEMS+1} for update`,[current.fulfillment_id,orderItemId])).rows,items=rows.map((row,index)=>refundInventoryAuthorityItem(row,index+1));
  const scopeKind=orderItemId?"order_item":"fulfillment",scopeAmount=number(orderItemId?rows[0]?.line_total:fulfillment.subtotal),policy=decideRefundInventoryPolicy({requestType:current.request_type as AfterSaleRequest["request_type"],amount,scopeAmount,scopeKind,itemCount:items.length,fulfillmentStatus:String(fulfillment.status),fulfillmentShipped:Boolean(fulfillment.shipped_at),returnReceived:Boolean(current.return_received_at),inspected:Boolean(current.inspected_at)});
  return{...policy,scopeKind,orderItemId,scopeAmount,expectedItemCount:items.length,fingerprint:refundInventoryAuthorityFingerprint(items),items};
}
export async function applyRefundInventoryEffect(tx:QueryExecutor,refundRow:Row,requestRow:Row,result:{readonly providerEventId:string}):Promise<Row>{
  const scopeFingerprint=refundRow.inventory_scope_fingerprint?String(refundRow.inventory_scope_fingerprint):"";
  if(!/^[a-f0-9]{64}$/u.test(scopeFingerprint))throw afterSaleError("退款缺少逐项库存权限证据，禁止确认本地库存与财务效果",409,"REFUND_INVENTORY_ITEM_AUTHORITY_MISSING");
  const effect=first(await tx.query<Row>(`
with fulfillment as materialized(
 select status,shipped_at from order_fulfillments where id=$3::uuid for update
),authority_items as materialized(
 select scope_ordinal,order_item_id,fulfillment_id,store_id,product_id,variant_id,quantity,line_total,was_inventory_restored
 from payment_refund_inventory_scope_items where refund_id=$1::uuid order by scope_ordinal
),current_items as materialized(
 select i.id,i.fulfillment_id,i.store_id,i.product_id,i.variant_id,i.quantity,i.line_total,i.inventory_restored_at
 from order_items i join authority_items a on a.order_item_id=i.id order by a.scope_ordinal for update of i
),matched_items as materialized(
 select c.* from current_items c join authority_items a on a.order_item_id=c.id
 where c.fulfillment_id=a.fulfillment_id and c.store_id=a.store_id and c.product_id is not distinct from a.product_id
 and c.variant_id is not distinct from a.variant_id and c.quantity=a.quantity and c.line_total=a.line_total
),stats as(
 select f.status as fulfillment_status,f.shipped_at,
 (select count(*)::integer from authority_items) as authority_item_count,(select count(*)::integer from current_items) as target_item_count,
 (select count(*)::integer from matched_items) as exact_item_count,(select count(variant_id)::integer from matched_items) as variant_item_count,
 (select count(*)::integer from authority_items where was_inventory_restored) as prepared_restored_item_count,
 (select count(*)::integer from matched_items where inventory_restored_at is null) as unrestored_item_count
 from fulfillment f
),eligible as(
 select s.* from matched_items s cross join stats x
 where $6<>'none' and x.authority_item_count=$5 and x.target_item_count=$5 and x.exact_item_count=$5 and x.variant_item_count=$5 and x.prepared_restored_item_count=0 and x.unrestored_item_count=$5
 and ($6<>'restore_if_unshipped' or (x.fulfillment_status in('paid','processing') and x.shipped_at is null))
),restored_items as(
 update order_items target set inventory_restored_at=now(),inventory_restore_reason='after_sale_refund:'||$1::text
 from eligible source where target.id=source.id and target.inventory_restored_at is null
 returning source.store_id,source.product_id,source.variant_id,target.quantity
),deltas as(
 select store_id,product_id,variant_id,sum(quantity)::integer as delta,count(*)::integer as item_count
 from restored_items group by store_id,product_id,variant_id
),updated_variants as(
 update product_variants variant set stock=variant.stock+d.delta,updated_at=now()
 from deltas d where variant.id=d.variant_id
 returning variant.id,d.store_id,d.product_id,d.delta,d.item_count,variant.stock-d.delta as previous_stock,variant.stock as new_stock
),movements as(
 insert into inventory_movements(store_id,product_id,variant_id,event_type,previous_stock,new_stock,delta,source,reason,reference_type,reference_id,metadata)
 select store_id,product_id,id,'increase',previous_stock,new_stock,delta,'after_sale_refund','退款成功后的权威库存恢复','after_sale',$2::uuid,
 jsonb_build_object('refund_id',$1::text,'provider_event_id',$9::text,'item_count',item_count,'inventory_scope_fingerprint',$10::text)
 from updated_variants returning id
),restored_stats as(
 select count(*)::integer as restored_item_count,coalesce(sum(quantity),0)::integer as restored_quantity from restored_items
),movement_stats as(select count(*)::integer as movement_count from movements),inserted as(
 insert into payment_refund_inventory_effects(refund_id,after_sale_id,fulfillment_id,order_item_id,request_type,inventory_action,decision_reason,expected_item_count,target_item_count,restored_item_count,restored_quantity,movement_count,provider_event_id,inventory_scope_fingerprint)
 select $1::uuid,$2::uuid,$3::uuid,$4::uuid,$8,$6,
 case when $6='none' then $7 when x.target_item_count<>$5 then 'inventory_scope_count_mismatch'
 when x.exact_item_count<>$5 then 'inventory_scope_item_mismatch' when x.variant_item_count<>$5 then 'inventory_variant_unavailable'
 when x.prepared_restored_item_count=$5 then 'inventory_already_restored_at_preparation' when x.prepared_restored_item_count>0 then 'inventory_partially_restored_at_preparation'
 when x.unrestored_item_count=0 then 'inventory_already_restored'
 when x.unrestored_item_count<>$5 then 'inventory_partially_restored' when $6='restore_if_unshipped' and (x.fulfillment_status not in('paid','processing') or x.shipped_at is not null) then 'cancel_refund_fulfillment_advanced'
 when r.restored_item_count=$5 then 'inventory_restored' else 'inventory_restore_incomplete' end,
 $5,x.target_item_count,r.restored_item_count,r.restored_quantity,m.movement_count,$9,$10
 from stats x cross join restored_stats r cross join movement_stats m where x.authority_item_count=$5 returning *
)
select * from inserted`,[refundRow.id,refundRow.after_sale_id,requestRow.fulfillment_id,refundRow.inventory_scope_order_item_id??null,refundRow.inventory_expected_item_count,refundRow.inventory_action,refundRow.inventory_decision_reason,requestRow.request_type,result.providerEventId,scopeFingerprint]));
  if(!effect)throw afterSaleError("退款逐项库存权限证据缺失或效果写入失败",409,"REFUND_INVENTORY_EFFECT_WRITE_FAILED");
  return effect;
}
