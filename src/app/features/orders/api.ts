import { apiRequest, apiRequestWithMetadata } from "../../services/httpClient";
import type {
  AdminOrderAction,
  AdminOrderStatus,
  AdminOrderQueueItem,
  ApiOrder,
  ApiOrderSummary,
  ApiOrderFulfillment,
  CreateOrderCommand,
  CheckoutPreflight,
  MerchantOrderAction,
  MerchantOrderStatus,
  MerchantFulfillmentQueueItem,
  OrderSubmissionIntent,
  OrderQueuePage,
} from "./types";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const ORDER_STATUSES=new Set(["pending_payment","paid","processing","shipped","completed","cancelled","refunded"]);
const PAYMENT_STATUSES=new Set(["unpaid","paid","refunding","refunded","failed"]);
function record(value:unknown,label="订单"):Readonly<Record<string,unknown>>{if(!value||typeof value!=="object"||Array.isArray(value))throw new Error(`${label}服务返回了无效数据`);return value as Readonly<Record<string,unknown>>;}
function date(value:unknown,label:string):string{const result=String(value??"");if(!Number.isFinite(new Date(result).getTime()))throw new Error(`${label}无效`);return result;}
function finite(value:unknown,label:string):number{const result=Number(value);if(!Number.isFinite(result)||result<0)throw new Error(`${label}无效`);return result;}
function orderStatus(value:unknown):ApiOrder["status"]{const result=String(value);if(!ORDER_STATUSES.has(result))throw new Error("订单状态回执无效");return result as ApiOrder["status"];}
function paymentStatus(value:unknown):ApiOrder["payment_status"]{const result=String(value);if(!PAYMENT_STATUSES.has(result))throw new Error("支付状态回执无效");return result as ApiOrder["payment_status"];}
function orderSummary(value:unknown):ApiOrderSummary{const source=record(value,"订单摘要"),id=String(source.id??"").toLowerCase(),itemCount=Number(source.item_count),first=source.first_item===null?null:record(source.first_item,"订单首项");if(!UUID.test(id)||!String(source.order_no??"")||!String(source.currency??"")||!Number.isInteger(itemCount)||itemCount<0||(first&&!String(first.product_name??"")))throw new Error("订单摘要回执无效");return{id,order_no:String(source.order_no),status:orderStatus(source.status),payment_status:paymentStatus(source.payment_status),total:finite(source.total,"订单总额"),currency:String(source.currency),item_count:itemCount,first_item:first?{product_name:String(first.product_name),product_image:first.product_image==null?null:String(first.product_image)}:null,created_at:date(source.created_at,"订单创建时间"),updated_at:date(source.updated_at,"订单更新时间")};}
function optionalText(value:unknown):string|null{return value==null?null:String(value);}
function optionalDate(value:unknown,label:string):string|null{return value==null?null:date(value,label);}
function orderItem(value:unknown):ApiOrder["order_items"][number]{const source=record(value,"订单商品"),id=String(source.id??"").toLowerCase(),quantity=Number(source.quantity);if(!UUID.test(id)||!String(source.product_name??"")||!Number.isInteger(quantity)||quantity<1)throw new Error("订单商品回执无效");return{id,product_id:optionalText(source.product_id),variant_id:optionalText(source.variant_id),store_id:optionalText(source.store_id),fulfillment_id:optionalText(source.fulfillment_id),product_name:String(source.product_name),product_image:optionalText(source.product_image),sku:optionalText(source.sku),unit_price:finite(source.unit_price,"订单商品单价"),quantity,customization:{...record(source.customization,"订单商品定制信息")},line_total:finite(source.line_total,"订单商品小计"),price_version:source.price_version==null?null:checkedUuid(source.price_version,"订单商品价格版本"),inventory_restored_at:optionalDate(source.inventory_restored_at,"订单商品库存恢复时间")};}
function fulfillment(value:unknown):ApiOrderFulfillment{const source=record(value,"订单履约"),id=String(source.id??"").toLowerCase(),orderId=String(source.order_id??"").toLowerCase(),storeId=String(source.store_id??"").toLowerCase();if(!UUID.test(id)||!UUID.test(orderId)||!UUID.test(storeId)||!String(source.store_name??""))throw new Error("订单履约回执无效");return{id,order_id:orderId,store_id:storeId,store_name:String(source.store_name),status:orderStatus(source.status),subtotal:finite(source.subtotal,"订单履约小计"),tracking_carrier:optionalText(source.tracking_carrier),tracking_no:optionalText(source.tracking_no),processing_at:optionalDate(source.processing_at,"订单履约处理时间"),shipped_at:optionalDate(source.shipped_at,"订单履约发货时间"),completed_at:optionalDate(source.completed_at,"订单履约完成时间"),cancelled_at:optionalDate(source.cancelled_at,"订单履约取消时间"),refunded_at:optionalDate(source.refunded_at,"订单履约退款时间"),created_at:date(source.created_at,"订单履约创建时间"),updated_at:date(source.updated_at,"订单履约更新时间")};}
function orderDetail(value:unknown):ApiOrder{const source=record(value,"订单详情"),id=String(source.id??"").toLowerCase(),items=source.order_items,fulfillments=source.order_fulfillments;if(!UUID.test(id)||!String(source.order_no??"")||!String(source.currency??"")||!Array.isArray(items)||items.length>50||!Array.isArray(fulfillments)||fulfillments.length>50)throw new Error("订单详情回执无效");const address=source.addresses==null?null:record(source.addresses,"订单地址");return{id,order_no:String(source.order_no),status:orderStatus(source.status),payment_status:paymentStatus(source.payment_status),subtotal:finite(source.subtotal,"订单商品金额"),shipping_fee:finite(source.shipping_fee,"订单运费"),discount:finite(source.discount,"订单优惠"),total:finite(source.total,"订单总额"),currency:String(source.currency),note:String(source.note??""),created_at:date(source.created_at,"订单创建时间"),updated_at:date(source.updated_at,"订单更新时间"),paid_at:optionalDate(source.paid_at,"订单支付时间"),processing_at:optionalDate(source.processing_at,"订单处理时间"),shipped_at:optionalDate(source.shipped_at,"订单发货时间"),completed_at:optionalDate(source.completed_at,"订单完成时间"),cancelled_at:optionalDate(source.cancelled_at,"订单取消时间"),refunded_at:optionalDate(source.refunded_at,"订单退款时间"),tracking_carrier:optionalText(source.tracking_carrier),tracking_no:optionalText(source.tracking_no),addresses:address?{recipient:String(address.recipient??""),phone:String(address.phone??""),province:String(address.province??""),city:String(address.city??""),district:String(address.district??""),detail:String(address.detail??"")}:null,order_items:items.map(orderItem),order_fulfillments:fulfillments.map(fulfillment)};}
function checkedUuid(value:unknown,label:string):string{const result=String(value??"").trim().toLowerCase();if(!UUID.test(result))throw new Error(`${label}无效`);return result;}
function submissionIntent(value:unknown):OrderSubmissionIntent{const source=record(value,"结算恢复记录"),status=String(source.status) as OrderSubmissionIntent["status"];if(!["prepared","submitted","resolved","consumed","expired","failed"].includes(status))throw new Error("结算恢复状态回执无效");return{idempotency_key:checkedUuid(source.idempotency_key,"结算提交标识"),session_binding_id:checkedUuid(source.session_binding_id,"结算恢复会话"),status,order_id:source.order_id==null?null:checkedUuid(source.order_id,"恢复订单标识"),failure_code:source.failure_code==null?null:String(source.failure_code),expires_at:date(source.expires_at,"结算恢复过期时间"),created_at:date(source.created_at,"结算恢复创建时间"),updated_at:date(source.updated_at,"结算恢复更新时间")};}
function checkoutPreflight(value:unknown):CheckoutPreflight{const source=record(value,"结算预检"),lines=source.lines;if(typeof source.ready!=="boolean"||!Array.isArray(lines)||lines.length<1||lines.length>50||!String(source.currency??""))throw new Error("结算预检回执无效");return{ready:source.ready,checked_at:date(source.checked_at,"结算预检时间"),cart_version:checkedUuid(source.cart_version,"结算购物车版本"),currency:String(source.currency),subtotal:finite(source.subtotal,"结算商品金额"),shipping_fee:finite(source.shipping_fee,"结算运费"),total:finite(source.total,"结算总额"),lines:lines.map((value,index)=>{const line=record(value,`结算预检第 ${index+1} 行`),status=String(line.status);if(!["ready","blocked"].includes(status)||!String(line.line_key??"")||!Number.isInteger(Number(line.quantity))||Number(line.quantity)<1)throw new Error("结算预检行回执无效");return{line_key:String(line.line_key),product_id:checkedUuid(line.product_id,"结算商品标识"),variant_id:line.variant_id==null?null:checkedUuid(line.variant_id,"结算规格标识"),status:status as "ready"|"blocked",code:optionalText(line.code),message:optionalText(line.message),quantity:Number(line.quantity),unit_price:line.unit_price==null?null:finite(line.unit_price,"结算单价"),line_total:line.line_total==null?null:finite(line.line_total,"结算行金额"),price_version:line.price_version==null?null:checkedUuid(line.price_version,"结算价格版本")};})};}
async function verifiedOrderMutation(path:string,init:RequestInit,key:string):Promise<ApiOrder>{const result=await apiRequestWithMetadata<unknown>(path,init);if(result.idempotencyKey!==key||result.idempotencyReplayed===null)throw new Error("订单提交缺少可验证的幂等回执，请使用同一提交标识重试");return orderDetail(result.data);}
async function verifiedIntentMutation(path:string,init:RequestInit,key:string):Promise<OrderSubmissionIntent>{const result=await apiRequestWithMetadata<unknown>(path,init);if(result.idempotencyKey!==key||result.idempotencyReplayed===null)throw new Error("结算恢复写入缺少可验证的幂等回执，请使用同一提交标识重试");const intent=submissionIntent(result.data);if(intent.idempotency_key!==key)throw new Error("结算恢复回执与提交标识不一致，请停止重试并重新读取");return intent;}

export async function listOrders(options:{cursor?:string|null;limit?:number}={}): Promise<OrderQueuePage<ApiOrderSummary>> {
  const limit=options.limit??20;if(!Number.isInteger(limit)||limit<1||limit>50)throw new Error("订单分页大小无效");
  const query=new URLSearchParams({limit:String(limit)});if(options.cursor){if(options.cursor.length>1_000)throw new Error("订单分页游标无效");query.set("cursor",options.cursor);}
  const source=record(await apiRequest<unknown>(`/api/orders?${query.toString()}`),"订单列表");
  if(!Array.isArray(source.items)||source.items.length>limit||typeof source.has_more!=="boolean"||(source.next_cursor!==null&&typeof source.next_cursor!=="string")||source.has_more!==Boolean(source.next_cursor))throw new Error("订单列表回执无效");
  return{items:source.items.map(orderSummary),next_cursor:source.next_cursor as string|null,has_more:source.has_more};
}

export async function createOrder(input: CreateOrderCommand, idempotencyKey: string): Promise<ApiOrder> {
  const key=checkedUuid(idempotencyKey,"订单提交标识");return verifiedOrderMutation("/api/orders", {
    method: "POST",
    headers: { "Idempotency-Key": key },
    body: JSON.stringify(input),
  },key);
}

export async function preflightOrder(input: CreateOrderCommand): Promise<CheckoutPreflight> {
  return checkoutPreflight(await apiRequest<unknown>("/api/orders/preflight", { method: "POST", body: JSON.stringify(input) }));
}

export async function prepareOrderSubmissionIntent(input:CreateOrderCommand,sessionBindingId:string,idempotencyKey:string):Promise<OrderSubmissionIntent>{const key=checkedUuid(idempotencyKey,"订单提交标识"),session=checkedUuid(sessionBindingId,"结算恢复会话");return verifiedIntentMutation("/api/orders/submission-intents",{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({idempotency_key:key,session_binding_id:session,checkout:input})},key);}

export async function getCurrentOrderSubmissionIntent(sessionBindingId:string):Promise<OrderSubmissionIntent|null>{const session=checkedUuid(sessionBindingId,"结算恢复会话"),source=record(await apiRequest<unknown>(`/api/orders/submission-intents/current?session_binding_id=${encodeURIComponent(session)}`),"当前结算恢复记录");return source.intent==null?null:submissionIntent(source.intent);}

export async function commitOrderSubmissionIntent(idempotencyKey:string,sessionBindingId:string):Promise<ApiOrder>{const key=checkedUuid(idempotencyKey,"订单提交标识"),session=checkedUuid(sessionBindingId,"结算恢复会话");return verifiedOrderMutation(`/api/orders/submission-intents/${encodeURIComponent(key)}/commit`,{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({session_binding_id:session})},key);}

export async function consumeOrderSubmissionIntent(idempotencyKey:string,sessionBindingId:string):Promise<void>{const key=checkedUuid(idempotencyKey,"订单提交标识"),session=checkedUuid(sessionBindingId,"结算恢复会话"),result=await apiRequestWithMetadata<unknown>(`/api/orders/submission-intents/${encodeURIComponent(key)}/consume`,{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({session_binding_id:session})});if(result.idempotencyKey!==key||result.idempotencyReplayed===null||record(result.data,"结算恢复清理回执").ok!==true)throw new Error("结算恢复清理缺少可验证的幂等回执，请使用同一提交标识重试");}

export async function getOrderByIdempotencyKey(idempotencyKey:string):Promise<ApiOrder>{const key=checkedUuid(idempotencyKey,"订单提交标识");return orderDetail(await apiRequest<unknown>(`/api/orders/by-idempotency/${encodeURIComponent(key)}`));}

export async function getOrder(orderId: string): Promise<ApiOrder> {
  const id=orderId.trim().toLowerCase();if(!UUID.test(id))throw new Error("订单标识无效");
  return orderDetail(await apiRequest<unknown>(`/api/orders/${encodeURIComponent(id)}`));
}

export async function listAdminOrders(status: AdminOrderStatus = "all", options: { cursor?: string | null; limit?: number } = {}): Promise<OrderQueuePage<AdminOrderQueueItem>> {
  const query = new URLSearchParams({ status, limit:String(options.limit ?? 20) });
  if (options.cursor) query.set("cursor", options.cursor);
  return apiRequest<OrderQueuePage<AdminOrderQueueItem>>(`/api/admin/orders?${query.toString()}`);
}

export async function getAdminOrder(orderId: string): Promise<ApiOrder> {
  return apiRequest<ApiOrder>(`/api/admin/orders/${encodeURIComponent(orderId)}`);
}

export async function updateAdminOrder(orderId: string, input: {
  action: AdminOrderAction;
  note?: string;
  tracking_carrier?: string;
  tracking_no?: string;
}, idempotencyKey: string): Promise<ApiOrder> {
  const result = await apiRequestWithMetadata<ApiOrder>(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
    method: "PATCH",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ ...input, idempotency_key: idempotencyKey }),
  });
  if (result.idempotencyKey !== idempotencyKey || result.idempotencyReplayed === null) throw new Error("平台订单操作回执无效，请使用同一意图重试");
  return result.data;
}

export async function listMerchantOrders(status: MerchantOrderStatus = "all", options: { cursor?: string | null; limit?: number } = {}): Promise<OrderQueuePage<MerchantFulfillmentQueueItem>> {
  const query = new URLSearchParams({ status, limit:String(options.limit ?? 20) });
  if (options.cursor) query.set("cursor", options.cursor);
  return apiRequest<OrderQueuePage<MerchantFulfillmentQueueItem>>(`/api/merchant/orders?${query.toString()}`);
}

export async function getMerchantOrder(fulfillmentId: string): Promise<ApiOrderFulfillment> {
  return apiRequest<ApiOrderFulfillment>(`/api/merchant/orders/${encodeURIComponent(fulfillmentId)}`);
}

export async function updateMerchantOrder(fulfillmentId: string, input: {
  action: MerchantOrderAction;
  note?: string;
  tracking_carrier?: string;
  tracking_no?: string;
}, idempotencyKey: string): Promise<ApiOrderFulfillment> {
  const result = await apiRequestWithMetadata<ApiOrderFulfillment>(`/api/merchant/orders/${encodeURIComponent(fulfillmentId)}`, {
    method: "PATCH",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ ...input, idempotency_key: idempotencyKey }),
  });
  if (result.idempotencyKey !== idempotencyKey || result.idempotencyReplayed === null) throw new Error("店铺履约操作回执无效，请使用同一意图重试");
  return result.data;
}
