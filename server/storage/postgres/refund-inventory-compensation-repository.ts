import { randomUUID } from "node:crypto";

import { afterSaleError,REFUND_INVENTORY_MAX_ITEMS,type AfterSalesRepository,type RefundInventoryAuthorityEvidenceItem,type RefundInventoryCompensation,type RefundInventoryCompensationActionInput,type RefundInventoryCompensationEvent,type RefundInventoryCompensationInput } from "../../context/after-sales.ts";
import type { Database,QueryExecutor } from "../../core/database.ts";
import { refundInventoryAuthorityFingerprint,refundInventoryAuthorityItem } from "./refund-inventory-authority.ts";

type Row=Record<string,unknown>;
const MAX_COMPENSATION_ATTEMPTS=20;
export const REFUND_INVENTORY_COMPENSATABLE_REASONS=[
  "inventory_scope_count_mismatch","inventory_scope_item_mismatch","inventory_variant_unavailable",
  "inventory_partially_restored","inventory_partially_restored_at_preparation","inventory_restore_incomplete",
] as const;
const COMPENSATABLE_REASONS=new Set<string>(REFUND_INVENTORY_COMPENSATABLE_REASONS);

function first<T extends object>(value:{readonly rows:readonly T[]}):T|null{return value.rows[0]??null;}
function number(value:unknown):number{return Number(value??0);}
function iso(value:unknown):string{return value instanceof Date?value.toISOString():new Date(String(value)).toISOString();}
function nullableIso(value:unknown):string|null{return value?iso(value):null;}
function object(value:unknown):Readonly<Record<string,unknown>>{return value&&typeof value==="object"&&!Array.isArray(value)?value as Readonly<Record<string,unknown>>:{};}
function databaseConstraint(error:unknown):string|null{return error&&typeof error==="object"&&"constraint" in error?String(error.constraint):null;}

function compensationEvent(row:Readonly<Record<string,unknown>>):RefundInventoryCompensationEvent{return{id:String(row.id),actorId:String(row.actor_id),action:row.action as RefundInventoryCompensationEvent["action"],fromStatus:row.from_status?row.from_status as RefundInventoryCompensationEvent["fromStatus"]:null,toStatus:row.to_status as RefundInventoryCompensationEvent["toStatus"],note:String(row.note),createdAt:iso(row.created_at)};}
export function refundInventoryCompensation(value:Readonly<Record<string,unknown>>):RefundInventoryCompensation{
  const items=(Array.isArray(value.items)?value.items:[]).map((item,index)=>refundInventoryAuthorityItem(object(item),number(object(item).scope_ordinal)||index+1));
  const events=(Array.isArray(value.events)?value.events:[]).map(item=>compensationEvent(object(item)));
  return{id:String(value.id),refundId:String(value.refund_id),status:value.status as RefundInventoryCompensation["status"],reason:String(value.reason),inventoryScopeFingerprint:String(value.inventory_scope_fingerprint),selectionFingerprint:String(value.selection_fingerprint),expectedItemCount:number(value.expected_item_count),totalQuantity:number(value.total_quantity),requestedBy:String(value.requested_by),reviewedBy:value.reviewed_by?String(value.reviewed_by):null,reviewNote:value.review_note?String(value.review_note):null,createdAt:iso(value.created_at),updatedAt:iso(value.updated_at),reviewedAt:nullableIso(value.reviewed_at),items,events};
}
export function refundInventoryCompensations(value:unknown):readonly RefundInventoryCompensation[]{return(Array.isArray(value)?value:[]).map(item=>refundInventoryCompensation(object(item)));}

const compensationItemsJson=`coalesce((select jsonb_agg(jsonb_build_object('scope_ordinal',s.scope_ordinal,'order_item_id',s.order_item_id,'fulfillment_id',s.fulfillment_id,'store_id',s.store_id,'product_id',s.product_id,'variant_id',s.variant_id,'quantity',s.quantity,'line_total',s.line_total,'was_inventory_restored',s.was_inventory_restored) order by s.scope_ordinal) from refund_inventory_compensation_items ci join payment_refund_inventory_scope_items s on s.refund_id=ci.refund_id and s.order_item_id=ci.order_item_id where ci.compensation_id=c.id),'[]'::jsonb)`;
const compensationEventsJson=`coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'actor_id',e.actor_id,'action',e.action,'from_status',e.from_status,'to_status',e.to_status,'note',e.note,'created_at',e.created_at) order by e.created_at,e.id) from refund_inventory_compensation_events e where e.compensation_id=c.id),'[]'::jsonb)`;
const compensationReadProjection=`select c.*,${compensationItemsJson} as items,${compensationEventsJson} as events from refund_inventory_compensations c`;
export const refundInventoryCompensationsJson=`coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'refund_id',c.refund_id,'status',c.status,'reason',c.reason,'inventory_scope_fingerprint',c.inventory_scope_fingerprint,'selection_fingerprint',c.selection_fingerprint,'expected_item_count',c.expected_item_count,'total_quantity',c.total_quantity,'requested_by',c.requested_by,'reviewed_by',c.reviewed_by,'review_note',c.review_note,'created_at',c.created_at,'updated_at',c.updated_at,'reviewed_at',c.reviewed_at,'items',${compensationItemsJson},'events',${compensationEventsJson}) order by c.created_at desc,c.id desc) from (select * from refund_inventory_compensations where refund_id=base.refund_id order by created_at desc,id desc limit ${MAX_COMPENSATION_ATTEMPTS}) c),'[]'::jsonb)`;

export async function loadCompensation(tx:QueryExecutor,id:string):Promise<RefundInventoryCompensation>{const row=first(await tx.query<Row>(`${compensationReadProjection} where c.id=$1::uuid`,[id]));if(!row)throw afterSaleError("退款库存补偿申请不存在",404,"REFUND_INVENTORY_COMPENSATION_NOT_FOUND");return refundInventoryCompensation(row);}
async function receipt(tx:QueryExecutor,actorId:string,key:string):Promise<Row|null>{return first(await tx.query<Row>(`select e.action,e.request_fingerprint,c.id,c.refund_id from refund_inventory_compensation_events e join refund_inventory_compensations c on c.id=e.compensation_id where e.actor_id=$1::uuid and e.idempotency_key=$2::uuid`,[actorId,key]));}
async function authorityItems(tx:QueryExecutor,refundId:string,orderItemIds:readonly string[],compensationId?:string):Promise<readonly RefundInventoryAuthorityEvidenceItem[]>{
  const rows=(await tx.query<Row>(compensationId?`select s.* from refund_inventory_compensation_items ci join payment_refund_inventory_scope_items s on s.refund_id=ci.refund_id and s.order_item_id=ci.order_item_id where ci.compensation_id=$1::uuid order by s.scope_ordinal limit ${REFUND_INVENTORY_MAX_ITEMS+1}`:`select s.* from payment_refund_inventory_scope_items s where s.refund_id=$1::uuid and s.order_item_id=any($2::uuid[]) order by s.scope_ordinal limit ${REFUND_INVENTORY_MAX_ITEMS+1}`,compensationId?[compensationId]:[refundId,orderItemIds])).rows;
  return rows.map(row=>refundInventoryAuthorityItem(row,number(row.scope_ordinal)));
}
function validateItems(items:readonly RefundInventoryAuthorityEvidenceItem[],expectedCount:number):void{
  if(items.length!==expectedCount||items.some(item=>item.wasInventoryRestored||!item.productId||!item.variantId))throw afterSaleError("所选订单项缺少可补偿的逐项库存权威，或准备退款时已经恢复",409,"REFUND_INVENTORY_COMPENSATION_ITEM_INELIGIBLE");
}
async function validateCurrentMarkers(tx:QueryExecutor,items:readonly RefundInventoryAuthorityEvidenceItem[]):Promise<void>{const rows=(await tx.query<Row>("select id,inventory_restored_at from order_items where id=any($1::uuid[]) order by id for update",[items.map(item=>item.orderItemId)])).rows;if(rows.length!==items.length||rows.some(row=>Boolean(row.inventory_restored_at)))throw afterSaleError("所选订单项在补偿批准前已经被其他权威流程标记恢复",409,"REFUND_INVENTORY_COMPENSATION_ITEM_ALREADY_RESTORED");}

async function createCompensation(tx:QueryExecutor,actorId:string,refundId:string,input:RefundInventoryCompensationInput,fingerprint:string):Promise<string>{
  const effect=first(await tx.query<Row>(`select e.*,r.inventory_scope_fingerprint as parent_scope_fingerprint from payment_refund_inventory_effects e join payment_refunds r on r.id=e.refund_id where e.refund_id=$1::uuid for update of e`,[refundId]));
  if(!effect)throw afterSaleError("退款库存效果不存在",404,"REFUND_INVENTORY_EFFECT_NOT_FOUND");
  if(!COMPENSATABLE_REASONS.has(String(effect.decision_reason))||effect.inventory_action==="none")throw afterSaleError("该退款库存效果不属于可补偿的技术性失败，禁止绕过原业务资格",409,"REFUND_INVENTORY_COMPENSATION_EFFECT_INELIGIBLE");
  const inventoryScopeFingerprint=String(effect.inventory_scope_fingerprint??""),parentScopeFingerprint=String(effect.parent_scope_fingerprint??"");
  if(!/^[0-9a-f]{64}$/u.test(inventoryScopeFingerprint)||inventoryScopeFingerprint!==parentScopeFingerprint)throw afterSaleError("退款逐项权限摘要缺失或与不可变效果不一致",409,"REFUND_INVENTORY_COMPENSATION_AUTHORITY_INVALID");
  const counts=first(await tx.query<Row>("select count(*)::integer as attempts,count(*) filter(where status in('pending','approved'))::integer as active from refund_inventory_compensations where refund_id=$1::uuid",[refundId]));
  if(number(counts?.attempts)>=MAX_COMPENSATION_ATTEMPTS)throw afterSaleError("该退款库存补偿尝试已达到 20 次上限",409,"REFUND_INVENTORY_COMPENSATION_ATTEMPT_LIMIT");
  if(number(counts?.active)>0)throw afterSaleError("该退款已有待复核或已批准的库存补偿",409,"REFUND_INVENTORY_COMPENSATION_ALREADY_ACTIVE");
  const items=await authorityItems(tx,refundId,input.orderItemIds);
  validateItems(items,input.orderItemIds.length);await validateCurrentMarkers(tx,items);
  const selectionFingerprint=refundInventoryAuthorityFingerprint(items),totalQuantity=items.reduce((sum,item)=>sum+item.quantity,0),id=randomUUID();
  try{
    await tx.query(`insert into refund_inventory_compensations(id,refund_id,inventory_scope_fingerprint,selection_fingerprint,expected_item_count,total_quantity,reason,requested_by,idempotency_key,request_fingerprint) values($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8::uuid,$9::uuid,$10)`,[id,refundId,inventoryScopeFingerprint,selectionFingerprint,items.length,totalQuantity,input.reason,actorId,input.idempotencyKey,fingerprint]);
    const inserted=(await tx.query<Row>(`insert into refund_inventory_compensation_items(compensation_id,refund_id,order_item_id) select $1::uuid,$2::uuid,x.order_item_id from unnest($3::uuid[]) with ordinality x(order_item_id,position) order by x.position returning order_item_id`,[id,refundId,items.map(item=>item.orderItemId)])).rows;
    if(inserted.length!==items.length)throw afterSaleError("退款库存补偿逐项证据写入不完整",409,"REFUND_INVENTORY_COMPENSATION_WRITE_FAILED");
    await tx.query("insert into refund_inventory_compensation_events(compensation_id,actor_id,action,from_status,to_status,note,source_event_key,idempotency_key,request_fingerprint) values($1::uuid,$2::uuid,'create',null,'pending',$3,$4,$5::uuid,$6)",[id,actorId,input.reason,`refund-inventory-compensation:create:${actorId}:${input.idempotencyKey}`,input.idempotencyKey,fingerprint]);
  }catch(error){const constraint=databaseConstraint(error);if(constraint==="refund_inventory_compensations_active_refund_idx")throw afterSaleError("该退款已有待复核或已批准的库存补偿",409,"REFUND_INVENTORY_COMPENSATION_ALREADY_ACTIVE");if(["ric_requests_actor_key","ric_events_actor_key","ric_events_source_key"].includes(constraint??""))throw afterSaleError("同一库存补偿幂等键不能用于其他退款、订单项或内容",409,"REFUND_INVENTORY_COMPENSATION_IDEMPOTENCY_CONFLICT");if(error&&typeof error==="object"&&"statusCode" in error)throw error;throw Object.assign(afterSaleError("库存补偿申请、逐项证据或创建事件写入失败",409,"REFUND_INVENTORY_COMPENSATION_WRITE_FAILED"),{cause:error});}
  return id;
}

async function transitionCompensation(tx:QueryExecutor,actorId:string,id:string,input:RefundInventoryCompensationActionInput,fingerprint:string):Promise<void>{
  const current=first(await tx.query<Row>("select * from refund_inventory_compensations where id=$1::uuid for update",[id]));
  if(!current)throw afterSaleError("退款库存补偿申请不存在",404,"REFUND_INVENTORY_COMPENSATION_NOT_FOUND");
  if(current.status!=="pending")throw afterSaleError("库存补偿状态已变化，请重读权威状态",409,"REFUND_INVENTORY_COMPENSATION_STATE_CONFLICT");
  if(String(current.requested_by)===actorId)throw afterSaleError("库存补偿申请人不能复核自己的申请",409,"REFUND_INVENTORY_COMPENSATION_SELF_APPROVAL_FORBIDDEN");
  const refundId=String(current.refund_id),effect=first(await tx.query<Row>(`select e.inventory_scope_fingerprint,r.inventory_scope_fingerprint as parent_scope_fingerprint from payment_refund_inventory_effects e join payment_refunds r on r.id=e.refund_id where e.refund_id=$1::uuid`,[refundId]));
  if(!effect||String(effect.inventory_scope_fingerprint)!==String(current.inventory_scope_fingerprint)||String(effect.parent_scope_fingerprint)!==String(current.inventory_scope_fingerprint))throw afterSaleError("补偿申请与原退款效果或逐项权限摘要不一致",409,"REFUND_INVENTORY_COMPENSATION_AUTHORITY_INVALID");
  const items=await authorityItems(tx,refundId,[],id);validateItems(items,number(current.expected_item_count));
  if(refundInventoryAuthorityFingerprint(items)!==String(current.selection_fingerprint)||items.reduce((sum,item)=>sum+item.quantity,0)!==number(current.total_quantity))throw afterSaleError("补偿逐项选择证据不完整或摘要不一致",409,"REFUND_INVENTORY_COMPENSATION_AUTHORITY_INVALID");
  if(input.action==="approve")await validateCurrentMarkers(tx,items);
  const sourceEventKey=`refund-inventory-compensation:action:${actorId}:${input.idempotencyKey}`,nextStatus=input.action==="approve"?"approved":"rejected";
  try{
    if(input.action==="reject"){
      const result=first(await tx.query<Row>(`with updated as(update refund_inventory_compensations set status='rejected',reviewed_by=$2::uuid,review_note=$3,reviewed_at=now(),updated_at=now() where id=$1::uuid and status='pending' returning id),event_record as(insert into refund_inventory_compensation_events(compensation_id,actor_id,action,from_status,to_status,note,source_event_key,idempotency_key,request_fingerprint) select id,$2::uuid,'reject','pending','rejected',$3,$4,$5::uuid,$6 from updated returning id) select (select count(*)::integer from updated) as updated_count,(select count(*)::integer from event_record) as event_count`,[id,actorId,input.note,sourceEventKey,input.idempotencyKey,fingerprint]));
      if(number(result?.updated_count)!==1||number(result?.event_count)!==1)throw afterSaleError("库存补偿拒绝状态或审计事件写入不完整",409,"REFUND_INVENTORY_COMPENSATION_ACTION_WRITE_FAILED");
      return;
    }
    const variantGroups=new Set(items.map(item=>item.variantId)).size,result=first(await tx.query<Row>(`with updated as(
 update refund_inventory_compensations set status='approved',reviewed_by=$2::uuid,review_note=$3,reviewed_at=now(),updated_at=now() where id=$1::uuid and status='pending' returning *
),deltas as materialized(
 select s.store_id,s.product_id,s.variant_id,sum(s.quantity)::integer as delta,count(*)::integer as item_count,jsonb_agg(s.order_item_id order by s.scope_ordinal) as order_item_ids
 from updated u join refund_inventory_compensation_items ci on ci.compensation_id=u.id join payment_refund_inventory_scope_items s on s.refund_id=ci.refund_id and s.order_item_id=ci.order_item_id
 group by s.store_id,s.product_id,s.variant_id
),updated_variants as(
 update product_variants variant set stock=variant.stock+d.delta,updated_at=now() from deltas d where variant.id=d.variant_id and variant.product_id=d.product_id
 returning variant.id,d.store_id,d.product_id,d.delta,d.item_count,d.order_item_ids,variant.stock-d.delta as previous_stock,variant.stock as new_stock
),marked_items as(
 update order_items item set inventory_restored_at=now(),inventory_restore_reason='refund_inventory_compensation'
 from updated u join refund_inventory_compensation_items ci on ci.compensation_id=u.id
 where item.id=ci.order_item_id and item.inventory_restored_at is null returning item.id
),movements as(
 insert into inventory_movements(store_id,product_id,variant_id,event_type,previous_stock,new_stock,delta,source,reason,reference_type,reference_id,created_by,source_event_key,metadata)
 select v.store_id,v.product_id,v.id,'increase',v.previous_stock,v.new_stock,v.delta,'refund_inventory_compensation','退款库存双人复核补偿','refund_inventory_compensation',u.id::text,$2::uuid,'refund-inventory-compensation:'||u.id::text||':'||v.id::text,
 jsonb_build_object('compensation_id',u.id::text,'refund_id',u.refund_id::text,'inventory_scope_fingerprint',u.inventory_scope_fingerprint,'selection_fingerprint',u.selection_fingerprint,'item_count',v.item_count,'order_item_ids',v.order_item_ids)
 from updated_variants v cross join updated u returning id
),event_record as(
 insert into refund_inventory_compensation_events(compensation_id,actor_id,action,from_status,to_status,note,source_event_key,idempotency_key,request_fingerprint)
 select id,$2::uuid,'approve','pending','approved',$3,$4,$5::uuid,$6 from updated returning id
)
select (select count(*)::integer from updated) as updated_count,(select count(*)::integer from updated_variants) as variant_count,(select count(*)::integer from marked_items) as marked_item_count,(select count(*)::integer from movements) as movement_count,(select count(*)::integer from event_record) as event_count`,[id,actorId,input.note,sourceEventKey,input.idempotencyKey,fingerprint]));
    if(number(result?.updated_count)!==1||number(result?.variant_count)!==variantGroups||number(result?.marked_item_count)!==items.length||number(result?.movement_count)!==variantGroups||number(result?.event_count)!==1)throw afterSaleError("库存余额、订单项标记、补偿流水或复核事件写入不完整",409,"REFUND_INVENTORY_COMPENSATION_ACTION_WRITE_FAILED");
  }catch(error){const constraint=databaseConstraint(error);if(["ric_events_actor_key","ric_events_source_key"].includes(constraint??""))throw afterSaleError("同一库存补偿复核幂等键不能用于其他操作或内容",409,"REFUND_INVENTORY_COMPENSATION_IDEMPOTENCY_CONFLICT");if(error&&typeof error==="object"&&"statusCode" in error)throw error;throw Object.assign(afterSaleError(`库存补偿${nextStatus==="approved"?"批准":"拒绝"}写入失败，库存与权威状态均未改变`,409,"REFUND_INVENTORY_COMPENSATION_ACTION_WRITE_FAILED"),{cause:error});}
}

export function createPostgresRefundInventoryCompensationRepository(database:Database):Pick<AfterSalesRepository,"createRefundInventoryCompensation"|"transitionRefundInventoryCompensation"|"getRefundInventoryCompensationReceipt">{
  return{
    getRefundInventoryCompensationReceipt(actorId,refundId,key){return database.run(async tx=>{
      const rows=(await tx.query<Row>(`select c.refund_id,c.id as compensation_id,e.id as event_id,e.action,e.idempotency_key,e.request_fingerprint,e.created_at
        from refund_inventory_compensation_events e join refund_inventory_compensations c on c.id=e.compensation_id
        where e.actor_id=$1::uuid and c.refund_id=$2::uuid and e.idempotency_key=$3::uuid
          and e.source_event_key=any(array[$4,$5,'refund-inventory-compensation:'||case when e.action='create' then 'create:' else 'action:' end||e.actor_id::text||':'||e.idempotency_key::text])
          and ((e.action='create' and c.requested_by=e.actor_id and c.idempotency_key=e.idempotency_key
            and c.request_fingerprint=e.request_fingerprint and c.reason=e.note)
          or (e.action in('approve','reject') and c.reviewed_by=e.actor_id and c.status=e.to_status
            and c.review_note=e.note and c.reviewed_at=e.created_at))
        limit 2`,[actorId,refundId,key,`refund-inventory-compensation:create:${actorId}:${key}`,`refund-inventory-compensation:action:${actorId}:${key}`])).rows;
      if(rows.length!==1)return null;const row=rows[0]!;
      return{refundId:String(row.refund_id),compensationId:String(row.compensation_id),eventId:String(row.event_id),
        action:row.action as "create"|"approve"|"reject",idempotencyKey:String(row.idempotency_key),requestFingerprint:String(row.request_fingerprint),createdAt:iso(row.created_at)};
    });},
    createRefundInventoryCompensation(actorId,refundId,input,fingerprint){return database.run(async tx=>{await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`refund-inventory-compensation:${actorId}:${input.idempotencyKey}`]);const replay=await receipt(tx,actorId,input.idempotencyKey);if(replay){if(replay.action!=="create"||String(replay.refund_id)!==refundId||String(replay.request_fingerprint)!==fingerprint)throw afterSaleError("同一库存补偿幂等键不能用于其他退款、订单项或内容",409,"REFUND_INVENTORY_COMPENSATION_IDEMPOTENCY_CONFLICT");return loadCompensation(tx,String(replay.id));}const id=await createCompensation(tx,actorId,refundId,input,fingerprint);return loadCompensation(tx,id);});},
    transitionRefundInventoryCompensation(actorId,id,input,fingerprint){return database.run(async tx=>{await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[`refund-inventory-compensation:${actorId}:${input.idempotencyKey}`]);const replay=await receipt(tx,actorId,input.idempotencyKey);if(replay){if(replay.action!==input.action||String(replay.id)!==id||String(replay.request_fingerprint)!==fingerprint)throw afterSaleError("同一库存补偿复核幂等键不能用于其他申请、动作或内容",409,"REFUND_INVENTORY_COMPENSATION_IDEMPOTENCY_CONFLICT");return loadCompensation(tx,id);}await transitionCompensation(tx,actorId,id,input,fingerprint);return loadCompensation(tx,id);});},
  };
}
