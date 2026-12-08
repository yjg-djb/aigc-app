import { createHash } from "node:crypto";

import type { IdentityPrincipal } from "./account.ts";
import type { NotificationOutboxDispatcher } from "./notification-outbox.ts";

export type OrderStatus="pending_payment"|"paid"|"processing"|"shipped"|"completed"|"cancelled"|"refunded";
export type PaymentStatus="unpaid"|"paid"|"refunding"|"refunded"|"failed";
/** Fulfillment progress excludes closed sibling stores. Money authority alone
 * decides whether the whole order is refunded; closed goods may retain shipping. */
export function rollupOrderFulfillments(statuses: readonly OrderStatus[], fallback: OrderStatus): OrderStatus {
  if (fallback === "refunded" || fallback === "cancelled" || statuses.length === 0) return fallback;
  const active = statuses.filter(status => status !== "refunded" && status !== "cancelled");
  if (active.every(status => status === "completed")) return "completed";
  if (active.every(status => status === "shipped" || status === "completed")) return "shipped";
  if (active.some(status => status === "processing" || status === "shipped" || status === "completed")) return "processing";
  return active.some(status => status === "paid") ? "paid" : fallback;
}
export const COMMERCE_ADDRESS_LIMIT=20;
export const COMMERCE_CART_ITEM_LIMIT=50;

export interface AddressRecord { readonly id:string;readonly user_id:string;readonly recipient:string;readonly phone:string;readonly province:string;readonly city:string;readonly district:string;readonly detail:string;readonly is_default:boolean;readonly created_at:string;readonly updated_at:string; }
export type CartAvailabilityReason = "product_or_store_unavailable" | "variant_required" | "variant_unavailable" | "out_of_stock" | "insufficient_stock";
export interface CartProductProjection { readonly id:string;readonly name:string;readonly cover_url:string|null;readonly base_price:number;readonly currency:string;readonly price_version:string;readonly variant_name?:string|null;readonly store_id?:string|null;readonly store_name?:string|null;readonly shipping_fee?:number|null;readonly after_sales_summary?:string|null;readonly customizable?:boolean;readonly available?:boolean;readonly stock?:number|null;readonly availability_reason?:CartAvailabilityReason|null; }
export interface CartRecord { readonly id:string;readonly user_id:string;readonly product_id:string;readonly variant_id:string|null;readonly quantity:number;readonly customization:Readonly<Record<string,unknown>>;readonly products?:CartProductProjection;readonly created_at:string;readonly updated_at:string; }
export interface CartSnapshot { readonly items:readonly CartRecord[];readonly version:string; }
export interface OrderRecord extends Readonly<Record<string,unknown>> { readonly id:string;readonly order_no:string;readonly status:OrderStatus;readonly payment_status:PaymentStatus;readonly order_items:readonly Readonly<Record<string,unknown>>[];readonly order_fulfillments:readonly Readonly<Record<string,unknown>>[]; }
export interface OrderSummaryRecord { readonly id:string;readonly order_no:string;readonly status:OrderStatus;readonly payment_status:PaymentStatus;readonly total:number;readonly currency:string;readonly item_count:number;readonly first_item:{readonly product_name:string;readonly product_image:string|null}|null;readonly created_at:string;readonly updated_at:string; }
export interface OrderCursor { readonly at:string;readonly id:string;readonly userId:string; }
export interface OrderPage { readonly items:readonly OrderSummaryRecord[];readonly nextCursor:string|null;readonly counts?:Readonly<Record<OrderBucket,number>>; }
/** Buyer order-list buckets; the APP's matchesCommerceOrderFilter uses the same grouping. */
export type OrderBucket="all"|"pending_payment"|"pending_shipment"|"pending_receipt"|"completed";
export const ORDER_BUCKET_STATUSES:Readonly<Record<Exclude<OrderBucket,"all">,readonly OrderStatus[]>>={pending_payment:["pending_payment"],pending_shipment:["paid","processing"],pending_receipt:["shipped"],completed:["completed"]};
export interface OrderListFilter { readonly bucket:OrderBucket;readonly query:string; }
export function normalizeOrderListFilter(value:{readonly status?:unknown;readonly q?:unknown}):OrderListFilter{const raw=value.status===null||value.status===undefined||value.status===""?"all":String(value.status);if(raw!=="all"&&!(raw in ORDER_BUCKET_STATUSES))throw commerceError("订单筛选无效",400,"ORDER_FILTER_INVALID");const query=value.q===null||value.q===undefined?"":String(value.q).normalize("NFKC").trim().toLocaleLowerCase("zh-CN");if(query.length>80)throw commerceError("订单搜索词过长",400,"ORDER_QUERY_INVALID");return{bucket:raw as OrderBucket,query};}
export interface FulfillmentRecord extends Readonly<Record<string,unknown>> { readonly id:string;readonly order_id:string;readonly store_id:string;readonly status:OrderStatus; }
export interface AdminOrderQueueCursor { readonly at:string;readonly id:string }
// query: an order-number substring (plain strpos, lower-cased), so support can find the number a buyer reads out from the APP.
export interface AdminOrderQueueQuery { readonly status:OrderStatus|"all";readonly query?:string;readonly cursor:AdminOrderQueueCursor|null;readonly limit:number }
export interface AdminOrderQueueItem { readonly id:string;readonly order_no:string;readonly status:OrderStatus;readonly payment_status:PaymentStatus;readonly total:number;readonly currency:string;readonly item_count:number;readonly fulfillment_count:number;readonly created_at:string;readonly updated_at:string;readonly first_item_name?:string|null;readonly store_names?:string|null;readonly buyer_name?:string|null;readonly has_customization?:boolean;readonly tracking_carrier?:string|null;readonly tracking_no?:string|null;readonly open_after_sale_status?:string|null }
// counts: every order per status across the platform (independent of the page and the search).
export interface AdminOrderQueuePage { readonly items:readonly AdminOrderQueueItem[];readonly nextCursor:string|null;readonly counts?:Readonly<Record<string,number>> }
export interface MerchantFulfillmentQueueCursor { readonly at:string;readonly id:string;readonly storeId:string }
export interface MerchantFulfillmentQueueQuery { readonly status:OrderStatus|"all";readonly cursor:MerchantFulfillmentQueueCursor|null;readonly limit:number }
export interface MerchantFulfillmentQueueItem {
  readonly id:string;readonly order_id:string;readonly order_no:string;readonly status:OrderStatus;readonly subtotal:number;readonly currency:string;readonly item_count:number;readonly order_created_at:string;readonly created_at:string;readonly updated_at:string;
  readonly first_product_name?:string|null;readonly first_product_image?:string|null;readonly has_customization?:boolean;readonly buyer_name?:string|null;
  readonly tracking_carrier?:string|null;readonly tracking_no?:string|null;readonly shipped_at?:string|null;
  readonly open_after_sale_id?:string|null;readonly open_after_sale_status?:string|null;readonly open_after_sale_type?:string|null;
}
export interface MerchantFulfillmentQueuePage { readonly items:readonly MerchantFulfillmentQueueItem[];readonly nextCursor:string|null }
export interface NotificationCursor { readonly at:string;readonly id:string;readonly userId:string }
export interface NotificationPageQuery { readonly cursor:NotificationCursor|null;readonly limit:number }
export interface NotificationQueueItem { readonly id:string;readonly type:string;readonly title:string;readonly body:string;readonly is_read:boolean;readonly created_at:string }
export interface NotificationPage { readonly items:readonly NotificationQueueItem[];readonly nextCursor:string|null;readonly unreadCount:number }
export interface NotificationReadInput { readonly ids:readonly string[];readonly idempotencyKey:string }
export interface NotificationReadResult { readonly ok:true;readonly updated_count:number;readonly notification_ids:readonly string[] }
export interface NotificationPreferencesRecord { readonly follow_enabled:boolean;readonly interaction_enabled:boolean;readonly include_message_preview:boolean;readonly version:number;readonly updated_at:string|null }
export interface NotificationPreferencesInput extends Omit<NotificationPreferencesRecord,"version"|"updated_at"> { readonly expectedVersion:number;readonly idempotencyKey:string }
export type OrderSubmissionIntentStatus="prepared"|"submitted"|"resolved"|"consumed"|"expired"|"failed";
export interface OrderSubmissionIntentRecord { readonly user_id:string;readonly idempotency_key:string;readonly session_binding_id:string;readonly status:OrderSubmissionIntentStatus;readonly checkout:CheckoutInput|null;readonly request_fingerprint:string;readonly order_id:string|null;readonly failure_code:string|null;readonly expires_at:string;readonly created_at:string;readonly updated_at:string; }

export interface CheckoutLine { readonly product_id:string;readonly variant_id:string|null;readonly quantity:number;readonly expected_price_version:string|null;readonly customization:Readonly<Record<string,unknown>>; }
export interface CheckoutInput { readonly items:readonly CheckoutLine[];readonly addressId:string|null;readonly expectedCartVersion:string|null;readonly source?:"direct";readonly note:string; }
export interface CartInput { readonly productId:string;readonly variantId:string|null;readonly quantity:number;readonly customization:Readonly<Record<string,unknown>>;readonly expectedUpdatedAt:string|null; }
export interface AddressInput { readonly recipient:string;readonly phone:string;readonly province:string;readonly city:string;readonly district:string;readonly detail:string;readonly isDefault:boolean; }
export interface OrderAction { readonly action:"start_processing"|"ship"|"update_tracking"|"complete"|"cancel"|"refund"|"confirm_payment";readonly note:string;readonly trackingCarrier:string|null;readonly trackingNo:string|null;readonly idempotencyKey:string; }
export interface FulfillmentBatchInput { readonly action:"start_processing"|"ship"|"complete";readonly note:string;readonly items:readonly {readonly fulfillment_id:string;readonly tracking_carrier:string|null;readonly tracking_no:string|null}[]; }
export interface CommerceResult<T> { readonly status:200|201;readonly item:T;readonly replayed:boolean; }
export interface CommerceMutationResult { readonly ok:true; }

export interface CommerceRepository extends NotificationOutboxDispatcher {
  ensurePrincipal(principal:IdentityPrincipal):Promise<void>;
  listAddresses(userId:string):Promise<readonly AddressRecord[]>;
  getAddress(userId:string,addressId:string):Promise<AddressRecord|null>;
  createAddress(userId:string,input:AddressInput,idempotencyKey:string,fingerprint:string):Promise<CommerceResult<AddressRecord>>;
  updateAddress(userId:string,addressId:string,input:AddressInput,expectedUpdatedAt:string,idempotencyKey:string,fingerprint:string):Promise<CommerceResult<AddressRecord>>;
  deleteAddress(userId:string,addressId:string,expectedUpdatedAt:string,idempotencyKey:string,fingerprint:string):Promise<CommerceResult<CommerceMutationResult>>;
  listCart(userId:string):Promise<CartSnapshot>;
  getCartItem(userId:string,itemId:string):Promise<CartRecord|null>;
  addCart(userId:string,input:CartInput,idempotencyKey:string,fingerprint:string):Promise<CommerceResult<CartRecord>>;
  updateCart(userId:string,itemId:string,input:Pick<CartInput,"quantity"|"customization">,expectedUpdatedAt:string,idempotencyKey:string,fingerprint:string):Promise<CommerceResult<CartRecord>>;
  removeCart(userId:string,itemId:string,expectedUpdatedAt:string,idempotencyKey:string,fingerprint:string):Promise<CommerceResult<CommerceMutationResult>>;
  removeCartProduct(userId:string,productId:string,idempotencyKey:string,fingerprint:string):Promise<CommerceResult<CommerceMutationResult>>;
  preflight(userId:string,input:CheckoutInput):Promise<Readonly<Record<string,unknown>>>;
  prepareOrderSubmissionIntent(userId:string,sessionBindingId:string,input:CheckoutInput,idempotencyKey:string,fingerprint:string):Promise<CommerceResult<OrderSubmissionIntentRecord>>;
  getCurrentOrderSubmissionIntent(userId:string,sessionBindingId:string):Promise<OrderSubmissionIntentRecord|null>;
  beginOrderSubmissionIntent(userId:string,sessionBindingId:string,idempotencyKey:string):Promise<OrderSubmissionIntentRecord>;
  resolveOrderSubmissionIntent(userId:string,sessionBindingId:string,idempotencyKey:string,orderId:string):Promise<OrderSubmissionIntentRecord>;
  failOrderSubmissionIntent(userId:string,sessionBindingId:string,idempotencyKey:string,failureCode:string):Promise<OrderSubmissionIntentRecord>;
  consumeOrderSubmissionIntent(userId:string,sessionBindingId:string,idempotencyKey:string):Promise<CommerceResult<CommerceMutationResult>>;
  createOrder(userId:string,input:CheckoutInput,idempotencyKey:string,fingerprint:string):Promise<CommerceResult<OrderRecord>>;
  getOrderByIdempotencyKey(userId:string,idempotencyKey:string):Promise<OrderRecord|null>;
  expirePendingOrders(limit:number,userId?:string,isolatedAccounting?:boolean):Promise<number>;
  listOrders(userId:string,cursor:OrderCursor|null,limit:number,filter?:OrderListFilter):Promise<OrderPage>;
  getOrder(userId:string,orderId:string):Promise<OrderRecord|null>;
  cancelPendingOrder(userId:string,orderId:string,input:OrderCancelInput,fingerprint:string):Promise<CommerceResult<OrderRecord>>;
  listAdminOrders(actorId:string,query:AdminOrderQueueQuery):Promise<AdminOrderQueuePage>;
  getAdminOrder(orderId:string):Promise<OrderRecord|null>;
  transitionAdmin(actorId:string,orderId:string,input:OrderAction,fingerprint:string):Promise<CommerceResult<OrderRecord>>;
  listMerchantFulfillments(actorId:string,query:MerchantFulfillmentQueueQuery):Promise<MerchantFulfillmentQueuePage>;
  getMerchantFulfillment(actorId:string,fulfillmentId:string):Promise<FulfillmentRecord|null>;
  findMerchantFulfillments(actorId:string,fulfillmentIds:readonly string[]):Promise<readonly FulfillmentRecord[]>;
  transitionMerchant(actorId:string,fulfillmentId:string,input:OrderAction,fingerprint:string):Promise<CommerceResult<FulfillmentRecord>>;
  confirmReceipt(userId:string,fulfillmentId:string,input:ReceiptConfirmationInput,fingerprint:string):Promise<CommerceResult<FulfillmentRecord>>;
  autoConfirmReceipts(limit:number,days:number):Promise<number>;
  /** Undelivered notices older than `maxAgeHours` are closed as dead letters instead of being delivered late.
   * Live had 97 undelivered notices dating back two months when delivery was first enabled (2026-11-13). */
  retireStaleNotifications(maxAgeHours:number,workerId:string):Promise<number>;
  /** One notice per shipped fulfilment, `leadDays` before its automatic confirmation; none while an after-sale is open. */
  remindUpcomingReceipts(limit:number,days:number,leadDays:number):Promise<number>;
  listNotifications(userId:string,query:NotificationPageQuery):Promise<NotificationPage>;
  markNotificationsRead(userId:string,input:NotificationReadInput,fingerprint:string):Promise<CommerceResult<NotificationReadResult>>;
  getNotificationPreferences(userId:string):Promise<NotificationPreferencesRecord>;
  setNotificationPreferences(userId:string,input:NotificationPreferencesInput,fingerprint:string):Promise<CommerceResult<NotificationPreferencesRecord>>;
}

/** Public checkout contract advertised only when the commerce routes are assembled. */
export const COMMERCE_CHECKOUT_CAPABILITIES = Object.freeze({ contract: "commerce-checkout-v2", direct: true, cart: true, submissionIntents: true });

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function text(value:unknown,max:number):string { const result=String(value??"").trim();if(result.length>max)throw commerceError("输入内容过长",400,"COMMERCE_INPUT_INVALID");return result; }
function object(value:unknown):Readonly<Record<string,unknown>> { return value&&typeof value==="object"&&!Array.isArray(value)?value as Readonly<Record<string,unknown>>:{}; }
export function commerceError(message:string,statusCode=400,code="COMMERCE_INPUT_INVALID"):Error { return Object.assign(new Error(message),{statusCode,code,expose:true}); }
export function requireCommerceUuid(value:unknown,label="资源"):string { const id=String(value||"").trim().toLowerCase();if(!UUID.test(id))throw commerceError(`${label}标识无效`,400,"INVALID_RESOURCE_ID");return id; }
export function normalizeQuantity(value:unknown):number { const quantity=Number(value??1);if(!Number.isInteger(quantity)||quantity<1||quantity>99)throw commerceError("商品数量必须在 1 到 99 之间",400,"CHECKOUT_QUANTITY_INVALID");return quantity; }
function normalizeCartCustomization(value:unknown):Readonly<Record<string,unknown>> { const customization=object(value);if(JSON.stringify(customization).length>12000)throw commerceError("单件商品的定制信息过长",400,"CHECKOUT_CUSTOMIZATION_TOO_LARGE");return customization; }
export function normalizeCartInput(value:unknown):CartInput { const body=object(value);return{productId:requireCommerceUuid(body.productId,"商品"),variantId:body.variantId?requireCommerceUuid(body.variantId,"规格"):null,quantity:normalizeQuantity(body.quantity),customization:normalizeCartCustomization(body.customization),expectedUpdatedAt:normalizeExpectedUpdatedAt(body)}; }
export function normalizeCartUpdate(value:unknown):Pick<CartInput,"quantity"|"customization"> { const body=object(value);return{quantity:normalizeQuantity(body.quantity),customization:normalizeCartCustomization(body.customization)}; }
export function normalizeAddressInput(value:unknown):AddressInput { const body=object(value),recipient=text(body.recipient,80),rawPhone=text(body.phone,40).normalize("NFKC"),phone=rawPhone.replace(/[\s-]/gu,""),detail=text(body.detail,300);if(!recipient||!phone||!detail)throw commerceError("请完整填写收货人、手机号和详细地址",400,"ADDRESS_INPUT_INVALID");if(!/^\+?\d{7,20}$/u.test(phone))throw commerceError("请输入有效的联系电话",400,"ADDRESS_PHONE_INVALID");return{recipient,phone,province:text(body.province,80),city:text(body.city,80),district:text(body.district,80),detail,isDefault:Boolean(body.isDefault??body.is_default)}; }
export function normalizeExpectedUpdatedAt(value:unknown,required:true):string;
export function normalizeExpectedUpdatedAt(value:unknown,required?:false):string|null;
export function normalizeExpectedUpdatedAt(value:unknown,required=false):string|null { const body=object(value),raw=body.expectedUpdatedAt??body.expected_updated_at;if(raw==null||raw===""){if(required)throw commerceError("该写操作缺少服务端资源版本，请重新读取后再提交",400,"COMMERCE_VERSION_REQUIRED");return null;}const parsed=new Date(String(raw));if(!Number.isFinite(parsed.getTime()))throw commerceError("资源版本时间无效",400,"COMMERCE_VERSION_INVALID");return parsed.toISOString(); }
export function normalizeNotificationRead(value:unknown,keyHeader:unknown):NotificationReadInput{const body=object(value);if(!Array.isArray(body.ids)||body.ids.length<1||body.ids.length>50)throw commerceError("请选择 1 到 50 条通知标记为已读",400,"NOTIFICATION_READ_IDS_INVALID");const ids=body.ids.map(item=>requireCommerceUuid(item,"通知"));if(new Set(ids).size!==ids.length)throw commerceError("标记已读不能包含重复通知",400,"NOTIFICATION_READ_IDS_DUPLICATE");const bodyKey=requireIdempotencyKey(body.idempotency_key),headerKey=requireIdempotencyKey(keyHeader);if(bodyKey!==headerKey)throw commerceError("通知已读请求头与请求体的幂等键不一致",400,"NOTIFICATION_READ_IDEMPOTENCY_KEY_MISMATCH");return{ids,idempotencyKey:bodyKey};}
export function normalizeNotificationPreferences(value:unknown,keyHeader:unknown):NotificationPreferencesInput{const body=object(value);for(const key of ["follow_enabled","interaction_enabled","include_message_preview"]){if(typeof body[key]!=="boolean")throw commerceError("通知偏好设置无效",400,"NOTIFICATION_PREFERENCES_INVALID");}const expectedVersion=Number(body.expected_version);if(!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw commerceError("通知偏好版本无效，请重新读取后再保存",400,"NOTIFICATION_PREFERENCES_VERSION_INVALID");const bodyKey=requireIdempotencyKey(body.idempotency_key),headerKey=requireIdempotencyKey(keyHeader);if(bodyKey!==headerKey)throw commerceError("通知偏好请求头与请求体的幂等键不一致",400,"NOTIFICATION_PREFERENCES_IDEMPOTENCY_KEY_MISMATCH");return{follow_enabled:Boolean(body.follow_enabled),interaction_enabled:Boolean(body.interaction_enabled),include_message_preview:Boolean(body.include_message_preview),expectedVersion,idempotencyKey:bodyKey};}
/** Direct checkout never reads, consumes or rewrites the buyer's saved cart. */
export function isDirectCheckout(input: CheckoutInput): boolean {
  if (input.source !== "direct") return false;
  if (input.expectedCartVersion !== null || input.items.length !== 1 || !input.addressId
    || Object.keys(input.items[0]!.customization).length !== 0 || !input.items[0]!.expected_price_version) {
    throw commerceError("立即购买信息无效，请重新选择商品", 400, "DIRECT_CHECKOUT_INVALID");
  }
  return true;
}
export function normalizeCheckoutInput(value: unknown): CheckoutInput {
  const body = object(value);
  if (body.source !== undefined && body.source !== "direct") throw commerceError("结算来源无效", 400, "CHECKOUT_SOURCE_INVALID");
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 50) throw commerceError("结算商品数量无效", 400, "CHECKOUT_ITEMS_INVALID");
  const seen = new Set<string>();
  const items = body.items.map(item => {
    const line = object(item), productId = requireCommerceUuid(line.product_id, "商品"), variantId = line.variant_id ? requireCommerceUuid(line.variant_id, "规格") : null;
    const key = `${productId}:${variantId ?? "base"}`, customization = object(line.customization);
    if (seen.has(key)) throw commerceError("同一商品规格不能重复提交", 400, "CHECKOUT_DUPLICATE_LINE");
    seen.add(key);
    if (JSON.stringify(customization).length > 12000) throw commerceError("单件商品的定制信息过长", 400, "CHECKOUT_CUSTOMIZATION_TOO_LARGE");
    return { product_id: productId, variant_id: variantId, quantity: normalizeQuantity(line.quantity), expected_price_version: requireCommerceUuid(line.expected_price_version, "价格版本"), customization };
  });
  const direct = body.source === "direct";
  if (direct && (body.expectedCartVersion != null || body.expected_cart_version != null)) throw commerceError("立即购买不能绑定购物车", 400, "DIRECT_CHECKOUT_INVALID");
  const input: CheckoutInput = { items,
    addressId: body.addressId ? requireCommerceUuid(body.addressId, "地址") : body.address_id ? requireCommerceUuid(body.address_id, "地址") : null,
    expectedCartVersion: direct ? null : requireCommerceUuid(body.expectedCartVersion ?? body.expected_cart_version, "购物车版本"),
    ...(direct ? { source: "direct" as const } : {}), note: text(body.note, 500) };
  isDirectCheckout(input);
  return input;
}

export function normalizeOrderSubmissionIntent(value:unknown,keyHeader:unknown):{readonly sessionBindingId:string;readonly checkout:CheckoutInput;readonly idempotencyKey:string}{const body=object(value),bodyKey=requireIdempotencyKey(body.idempotency_key),headerKey=requireIdempotencyKey(keyHeader);if(bodyKey!==headerKey)throw commerceError("结算提交请求头与请求体的幂等键不一致",400,"CHECKOUT_SUBMISSION_INTENT_IDEMPOTENCY_KEY_MISMATCH");return{sessionBindingId:requireCommerceUuid(body.session_binding_id??body.sessionBindingId,"结算恢复会话"),checkout:normalizeCheckoutInput(body.checkout),idempotencyKey:bodyKey};}
export function requireOrderSubmissionSession(value:unknown):string{return requireCommerceUuid(value,"结算恢复会话");}
export function requireIdempotencyKey(value:unknown):string { const key=requireCommerceUuid(value,"幂等键");return key; }
function canonical(value:unknown):unknown { if(Array.isArray(value))return value.map(canonical);if(!value||typeof value!=="object")return value;return Object.fromEntries(Object.entries(value).filter(([,item])=>item!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,canonical(item)])); }
export function commerceFingerprint(value:unknown):string { return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex"); }
export function normalizeOrderAction(value:unknown,keyHeader:unknown):OrderAction { const body=object(value),action=String(body.action||"") as OrderAction["action"];if(action==="confirm_payment")throw commerceError("支付渠道未启用，不能由运营端确认收款",503,"PAYMENT_NOT_CONFIGURED");if(action==="refund")throw commerceError("退款必须由售后与支付渠道权威流程完成",503,"ORDER_REFUND_PROVIDER_REQUIRED");if(!["start_processing","ship","update_tracking","complete","cancel"].includes(action))throw commerceError("订单处理动作不正确",400,"ORDER_ACTION_INVALID");const bodyKey=requireIdempotencyKey(body.idempotency_key),headerKey=requireIdempotencyKey(keyHeader);if(bodyKey!==headerKey)throw commerceError("订单操作请求头与请求体的幂等键不一致",400,"ORDER_ACTION_IDEMPOTENCY_KEY_MISMATCH");const trackingCarrier=text(body.tracking_carrier,100)||null,trackingNo=text(body.tracking_no,120)||null;if((action==="ship"||action==="update_tracking")&&(!trackingCarrier||!trackingNo||trackingNo.length<5))throw commerceError("发货或修改运单时请填写物流公司和有效运单号",400,"ORDER_TRACKING_REQUIRED");return{action,note:text(body.note,500),trackingCarrier,trackingNo,idempotencyKey:bodyKey}; }
export function normalizeFulfillmentBatch(value:unknown):FulfillmentBatchInput{const body=object(value),action=String(body.action||"") as FulfillmentBatchInput["action"];if(!["start_processing","ship"].includes(action)||!Array.isArray(body.items)||body.items.length<1||body.items.length>100)throw commerceError("批量履约请求无效",400,"FULFILLMENT_BATCH_INVALID");const seen=new Set<string>();const items=body.items.map(item=>{const row=object(item),id=requireCommerceUuid(row.fulfillment_id,"履约单");if(seen.has(id))throw commerceError("批量履约不能包含重复条目",400,"FULFILLMENT_BATCH_DUPLICATE");seen.add(id);const carrier=text(row.tracking_carrier,100)||null,no=text(row.tracking_no,120)||null;if(action==="ship"&&(!carrier||!no||no.length<5))throw commerceError("批量发货需要填写物流公司和有效运单号",400,"ORDER_TRACKING_REQUIRED");return{fulfillment_id:id,tracking_carrier:carrier,tracking_no:no};});return{action,note:text(body.note??body.consumer_note,500),items};}
export function requireOrderStatus(value:unknown,merchant=false):OrderStatus|"all" { const status=String(value||"all") as OrderStatus|"all";const allowed=merchant?["all","paid","processing","shipped","completed","cancelled","refunded"]:["all","pending_payment","paid","processing","shipped","completed","cancelled","refunded"];if(!allowed.includes(status))throw commerceError("订单筛选状态不正确",400,"ORDER_STATUS_INVALID");return status; }
export function parseOrderCursor(value:unknown,userId:string):OrderCursor|null { if(!value)return null;try{const raw=String(value);if(raw.length>1000)throw new Error();const parsed=JSON.parse(Buffer.from(raw,"base64url").toString("utf8")) as Record<string,unknown>,at=String(parsed.at),date=new Date(at),id=requireCommerceUuid(parsed.id,"订单游标"),owner=requireCommerceUuid(parsed.user_id,"订单游标账号"),accountId=requireCommerceUuid(userId,"账号");if(parsed.v!==1||at.length>80||!Number.isFinite(date.getTime()))throw new Error();if(owner!==accountId)throw commerceError("分页游标不属于当前账号",400,"ORDER_CURSOR_ACCOUNT_MISMATCH");return{at,id,userId:owner};}catch(error){if(error&&typeof error==="object"&&"code" in error&&(error as {code?:unknown}).code==="ORDER_CURSOR_ACCOUNT_MISMATCH")throw error;throw commerceError("订单分页游标无效",400,"ORDER_CURSOR_INVALID");} }
export function encodeOrderCursor(at:unknown,id:unknown,userId:string):string { const timestamp=at instanceof Date?at.toISOString():String(at);if(timestamp.length>80||!Number.isFinite(new Date(timestamp).getTime()))throw commerceError("订单分页时间无效",500,"ORDER_CURSOR_TIMESTAMP_INVALID");return Buffer.from(JSON.stringify({v:1,at:timestamp,id:requireCommerceUuid(id,"订单"),user_id:requireCommerceUuid(userId,"账号")}),"utf8").toString("base64url"); }
export function normalizeOrderPage(value:{readonly cursor?:unknown;readonly limit?:unknown},userId:string):{readonly cursor:OrderCursor|null;readonly limit:number} { const empty=value.limit===null||value.limit===undefined||value.limit==="",numeric=empty?20:Number(value.limit);if(!Number.isInteger(numeric)||numeric<1||numeric>50)throw commerceError("订单分页大小必须在 1 到 50 之间",400,"ORDER_PAGE_LIMIT_INVALID");return{cursor:parseOrderCursor(value.cursor,userId),limit:numeric}; }
const MICROSECOND_TIMESTAMP=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u;
export function encodeNotificationCursor(at:unknown,id:unknown,userId:string):string{const timestamp=String(at);if(!MICROSECOND_TIMESTAMP.test(timestamp)||!Number.isFinite(new Date(timestamp).getTime()))throw commerceError("通知分页时间无效",500,"NOTIFICATION_CURSOR_TIMESTAMP_INVALID");return Buffer.from(JSON.stringify({v:1,scope:"notifications",at:timestamp,id:requireCommerceUuid(id,"通知"),user_id:requireCommerceUuid(userId,"账号")}),"utf8").toString("base64url");}
export function decodeNotificationCursor(value:unknown,userId:string):NotificationCursor|null{if(!value)return null;try{const raw=String(value);if(raw.length>1500)throw new Error();const parsed=JSON.parse(Buffer.from(raw,"base64url").toString("utf8")) as Record<string,unknown>,at=String(parsed.at),id=requireCommerceUuid(parsed.id,"通知"),owner=requireCommerceUuid(parsed.user_id,"通知账号"),accountId=requireCommerceUuid(userId,"账号");if(parsed.v!==1||parsed.scope!=="notifications"||!MICROSECOND_TIMESTAMP.test(at)||!Number.isFinite(new Date(at).getTime())||owner!==accountId)throw new Error();return{at,id,userId:owner};}catch{throw commerceError("通知分页游标无效",400,"NOTIFICATION_CURSOR_INVALID");}}
export function normalizeNotificationPage(value:{readonly cursor?:unknown;readonly limit?:unknown},userId:string):NotificationPageQuery{const empty=value.limit===null||value.limit===undefined||value.limit==="",limit=empty?20:Number(value.limit);if(!Number.isInteger(limit)||limit<1||limit>50)throw commerceError("通知分页大小必须在 1 到 50 之间",400,"NOTIFICATION_PAGE_LIMIT_INVALID");return{cursor:decodeNotificationCursor(value.cursor,userId),limit};}
function queueLimit(value:unknown,code:string):number{const empty=value===null||value===undefined||value==="",numeric=empty?20:Number(value);if(!Number.isInteger(numeric)||numeric<1||numeric>50)throw commerceError("订单队列分页大小必须在 1 到 50 之间",400,code);return numeric;}
function decodeQueueCursor(value:unknown,actorId:string,status:OrderStatus|"all",scope:"admin"|"merchant"):{at:string;id:string;storeId:string|null}|null{if(!value)return null;try{const raw=String(value);if(raw.length>1500)throw new Error();const parsed=JSON.parse(Buffer.from(raw,"base64url").toString("utf8")) as Record<string,unknown>,at=String(parsed.at??""),id=requireCommerceUuid(parsed.id,"订单队列游标"),actor=requireCommerceUuid(parsed.actor_id,"订单队列账号"),cursorStatus=String(parsed.status),storeId=parsed.store_id?requireCommerceUuid(parsed.store_id,"订单队列店铺"):null;if(parsed.v!==1||parsed.scope!==scope||actor!==requireCommerceUuid(actorId,"账号")||cursorStatus!==status||!MICROSECOND_TIMESTAMP.test(at)||!Number.isFinite(new Date(at).getTime())||(scope==="merchant")!==Boolean(storeId))throw new Error();return{at,id,storeId};}catch{throw commerceError("订单队列分页游标无效或不属于当前筛选",400,scope==="admin"?"ADMIN_ORDER_CURSOR_INVALID":"MERCHANT_FULFILLMENT_CURSOR_INVALID");}}
function encodeQueueCursor(scope:"admin"|"merchant",at:unknown,id:unknown,actorId:string,status:OrderStatus|"all",storeId?:string):string{const timestamp=String(at??"");if(!MICROSECOND_TIMESTAMP.test(timestamp))throw commerceError("订单队列分页时间精度无效",500,scope==="admin"?"ADMIN_ORDER_CURSOR_TIMESTAMP_INVALID":"MERCHANT_FULFILLMENT_CURSOR_TIMESTAMP_INVALID");return Buffer.from(JSON.stringify({v:1,scope,at:timestamp,id:requireCommerceUuid(id,"订单队列"),actor_id:requireCommerceUuid(actorId,"账号"),status,...(scope==="merchant"?{store_id:requireCommerceUuid(storeId,"店铺")}:{})}),"utf8").toString("base64url");}
export function normalizeAdminOrderQueueQuery(value:{readonly status?:unknown;readonly q?:unknown;readonly cursor?:unknown;readonly limit?:unknown},actorId:string):AdminOrderQueueQuery{const status=requireOrderStatus(value.status),cursor=decodeQueueCursor(value.cursor,actorId,status,"admin"),query=value.q==null?"":String(value.q).normalize("NFKC").trim().toLowerCase();if(query.length>80)throw commerceError("订单搜索词过长",400,"ADMIN_ORDER_QUERY_INVALID");return{status,...(query?{query}:{}),cursor:cursor?{at:cursor.at,id:cursor.id}:null,limit:queueLimit(value.limit,"ADMIN_ORDER_PAGE_LIMIT_INVALID")};}
export function encodeAdminOrderQueueCursor(at:unknown,id:unknown,actorId:string,status:OrderStatus|"all"):string{return encodeQueueCursor("admin",at,id,actorId,status);}
export function decodeAdminOrderQueueCursor(value:unknown,actorId:string,status:OrderStatus|"all"):AdminOrderQueueCursor|null{const cursor=decodeQueueCursor(value,actorId,status,"admin");return cursor?{at:cursor.at,id:cursor.id}:null;}
export function normalizeMerchantFulfillmentQueueQuery(value:{readonly status?:unknown;readonly cursor?:unknown;readonly limit?:unknown},actorId:string):MerchantFulfillmentQueueQuery{const status=requireOrderStatus(value.status,true),cursor=decodeQueueCursor(value.cursor,actorId,status,"merchant");return{status,cursor:cursor&&cursor.storeId?{at:cursor.at,id:cursor.id,storeId:cursor.storeId}:null,limit:queueLimit(value.limit,"MERCHANT_FULFILLMENT_PAGE_LIMIT_INVALID")};}
export function encodeMerchantFulfillmentQueueCursor(at:unknown,id:unknown,actorId:string,storeId:string,status:OrderStatus|"all"):string{return encodeQueueCursor("merchant",at,id,actorId,status,storeId);}
export function decodeMerchantFulfillmentQueueCursor(value:unknown,actorId:string,status:OrderStatus|"all",storeId?:string):MerchantFulfillmentQueueCursor|null{const cursor=decodeQueueCursor(value,actorId,status,"merchant");if(cursor&&storeId&&cursor.storeId!==requireCommerceUuid(storeId,"店铺"))throw commerceError("履约队列分页游标不属于当前店铺",400,"MERCHANT_FULFILLMENT_CURSOR_INVALID");return cursor&&cursor.storeId?{at:cursor.at,id:cursor.id,storeId:cursor.storeId}:null;}
export function assertAdminAction(current:OrderStatus,action:OrderAction["action"]):OrderStatus { if(action==="confirm_payment")throw commerceError("支付渠道未启用，不能由运营端确认收款",503,"PAYMENT_NOT_CONFIGURED");if(action==="refund")throw commerceError("退款必须由售后与支付渠道权威流程完成",503,"ORDER_REFUND_PROVIDER_REQUIRED");const rules:Readonly<Record<string,{readonly from:readonly OrderStatus[];readonly to:OrderStatus}>>={start_processing:{from:["paid"],to:"processing"},ship:{from:["processing"],to:"shipped"},complete:{from:["shipped"],to:"completed"},cancel:{from:["pending_payment"],to:"cancelled"}};const rule=rules[action];if(!rule||!rule.from.includes(current))throw commerceError("订单状态已经变化，请刷新后重试",409,"ORDER_ACTION_STATE_CONFLICT");return rule.to; }
/** Shipped goods are completed by the buyer (receipt confirmation) or automatically after ORDER_AUTO_RECEIPT_DAYS, never by the store. */
export const ORDER_AUTO_RECEIPT_DAYS=7;
/** Buyers are reminded this many days before the automatic confirmation. */
export const ORDER_AUTO_RECEIPT_REMINDER_LEAD_DAYS=2;
/** Deployment override (ORDER_AUTO_RECEIPT_DAYS, 7-30). Buyer-facing copy in the APP states the default; change both together. */
export function resolveOrderAutoReceiptDays(value:unknown):number{if(value===undefined||value===null||value==="")return ORDER_AUTO_RECEIPT_DAYS;const days=Number(value);if(!Number.isInteger(days)||days<7||days>30)throw commerceError("自动确认收货天数必须为 7 至 30 的整数",500,"ORDER_AUTO_RECEIPT_DAYS_INVALID");return days;}
/** After-sale statuses that keep a fulfilment open: automatic receipt confirmation waits for them. */
export const OPEN_AFTER_SALE_STATUSES=Object.freeze(["pending_merchant","awaiting_consumer","merchant_rejected","pending_platform","awaiting_consumer_return","return_in_transit","inspecting_return","approved_pending_refund","replacement_pending","replacement_shipped","refund_processing","refund_failed"] as const);
export interface ReceiptConfirmationInput { readonly idempotencyKey:string; }
export function normalizeReceiptConfirmation(value:unknown,keyHeader:unknown):ReceiptConfirmationInput { const body=object(value),bodyKey=requireIdempotencyKey(body.idempotency_key),headerKey=requireIdempotencyKey(keyHeader);if(bodyKey!==headerKey)throw commerceError("确认收货请求头与请求体的幂等键不一致",400,"ORDER_RECEIPT_IDEMPOTENCY_KEY_MISMATCH");return{idempotencyKey:bodyKey}; }
export interface OrderCancelInput { readonly idempotencyKey:string;readonly reason:string; }
export function normalizeOrderCancel(value:unknown,keyHeader:unknown):OrderCancelInput { const body=object(value),headerKey=requireIdempotencyKey(keyHeader),bodyKey=body.idempotency_key===undefined?headerKey:requireIdempotencyKey(body.idempotency_key);if(bodyKey!==headerKey)throw commerceError("取消订单请求头与请求体的幂等键不一致",400,"ORDER_CANCEL_IDEMPOTENCY_KEY_MISMATCH");return{idempotencyKey:headerKey,reason:text(body.reason,200)}; }
export const ORDER_TRACKING_UPDATE_WINDOW_HOURS=24;
export function assertMerchantAction(current:OrderStatus,action:OrderAction["action"]):OrderStatus { if(action==="complete")throw commerceError(`订单需由买家确认收货，或发货 ${ORDER_AUTO_RECEIPT_DAYS} 天后自动完成`,409,"ORDER_COMPLETION_BY_BUYER");const rules:Readonly<Record<string,{readonly from:OrderStatus;readonly to:OrderStatus}>>={start_processing:{from:"paid",to:"processing"},ship:{from:"processing",to:"shipped"},update_tracking:{from:"shipped",to:"shipped"}};const rule=rules[action];if(!rule)throw commerceError("商家订单处理动作不正确",400,"ORDER_ACTION_INVALID");if(current!==rule.from)throw commerceError("订单状态已经变化，请刷新后重试",409,"ORDER_ACTION_STATE_CONFLICT");return rule.to; }
