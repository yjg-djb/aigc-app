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
function orderItem(value:unknown):ApiOrder["order_items"][number]{const source=record(value,"订单商品"),id=String(source.id??"").toLowerCase(),quantity=Number(source.quantity);if(!UUID.test(id)||!String(source.product_name??"")||!Number.isInteger(quantity)||quantity<1)throw new Error("订单商品回执无效");return{id,product_id:optionalText(source.product_id),variant_id:optionalText(source.variant_id),store_id:optionalText(source.store_id),fulfillment_id:optionalText(source.fulfillment_id),product_name:String(source.product_name),product_image:optionalText(source.product_image),sku:optionalText(source.sku),unit_price:finite(source.unit_price,"订单商品单价"),quantity,customization:{...record(source.customization,"订单商品定制信息")},line_total:finite(source.line_total,"订单商品小计"),inventory_restored_at:optionalDate(source.inventory_restored_at,"订单商品库存恢复时间")};}
function fulfillment(value:unknown):ApiOrderFulfillment{const source=record(value,"订单履约"),id=String(source.id??"").toLowerCase(),orderId=String(source.order_id??"").toLowerCase(),storeId=String(source.store_id??"").toLowerCase();if(!UUID.test(id)||!UUID.test(orderId)||!UUID.test(storeId)||!String(source.store_name??""))throw new Error("订单履约回执无效");return{id,order_id:orderId,store_id:storeId,store_name:String(source.store_name),status:orderStatus(source.status),subtotal:finite(source.subtotal,"订单履约小计"),tracking_carrier:optionalText(source.tracking_carrier),tracking_no:optionalText(source.tracking_no),processing_at:optionalDate(source.processing_at,"订单履约处理时间"),shipped_at:optionalDate(source.shipped_at,"订单履约发货时间"),completed_at:optionalDate(source.completed_at,"订单履约完成时间"),cancelled_at:optionalDate(source.cancelled_at,"订单履约取消时间"),refunded_at:optionalDate(source.refunded_at,"订单履约退款时间"),created_at:date(source.created_at,"订单履约创建时间"),updated_at:date(source.updated_at,"订单履约更新时间")};}
function orderDetail(value:unknown):ApiOrder{const source=record(value,"订单详情"),id=String(source.id??"").toLowerCase(),items=source.order_items,fulfillments=source.order_fulfillments;if(!UUID.test(id)||!String(source.order_no??"")||!String(source.currency??"")||!Array.isArray(items)||items.length>50||!Array.isArray(fulfillments)||fulfillments.length>50)throw new Error("订单详情回执无效");const address=source.addresses==null?null:record(source.addresses,"订单地址");return{id,order_no:String(source.order_no),status:orderStatus(source.status),payment_status:paymentStatus(source.payment_status),subtotal:finite(source.subtotal,"订单商品金额"),shipping_fee:finite(source.shipping_fee,"订单运费"),discount:finite(source.discount,"订单优惠"),total:finite(source.total,"订单总额"),currency:String(source.currency),note:String(source.note??""),created_at:date(source.created_at,"订单创建时间"),updated_at:date(source.updated_at,"订单更新时间"),paid_at:optionalDate(source.paid_at,"订单支付时间"),processing_at:optionalDate(source.processing_at,"订单处理时间"),shipped_at:optionalDate(source.shipped_at,"订单发货时间"),completed_at:optionalDate(source.completed_at,"订单完成时间"),cancelled_at:optionalDate(source.cancelled_at,"订单取消时间"),refunded_at:optionalDate(source.refunded_at,"订单退款时间"),tracking_carrier:optionalText(source.tracking_carrier),tracking_no:optionalText(source.tracking_no),addresses:address?{recipient:String(address.recipient??""),phone:String(address.phone??""),province:String(address.province??""),city:String(address.city??""),district:String(address.district??""),detail:String(address.detail??"")}:null,order_items:items.map(orderItem),order_fulfillments:fulfillments.map(fulfillment)};}

export async function listOrders(options:{cursor?:string|null;limit?:number}={}): Promise<OrderQueuePage<ApiOrderSummary>> {
  const limit=options.limit??20;if(!Number.isInteger(limit)||limit<1||limit>50)throw new Error("订单分页大小无效");
  const query=new URLSearchParams({limit:String(limit)});if(options.cursor){if(options.cursor.length>1_000)throw new Error("订单分页游标无效");query.set("cursor",options.cursor);}
  const source=record(await apiRequest<unknown>(`/api/orders?${query.toString()}`),"订单列表");
  if(!Array.isArray(source.items)||source.items.length>limit||typeof source.has_more!=="boolean"||(source.next_cursor!==null&&typeof source.next_cursor!=="string")||source.has_more!==Boolean(source.next_cursor))throw new Error("订单列表回执无效");
  return{items:source.items.map(orderSummary),next_cursor:source.next_cursor as string|null,has_more:source.has_more};
}

export async function createOrder(input: CreateOrderCommand, idempotencyKey: string): Promise<ApiOrder> {
  return apiRequest<ApiOrder>("/api/orders", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(input),
  });
}

export async function preflightOrder(input: CreateOrderCommand): Promise<CheckoutPreflight> {
  return apiRequest<CheckoutPreflight>("/api/orders/preflight", { method: "POST", body: JSON.stringify(input) });
}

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
