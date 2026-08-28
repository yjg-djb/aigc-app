import { createHash } from "node:crypto";

import type { IdentityPrincipal } from "./account.ts";

export type OrderStatus="pending_payment"|"paid"|"processing"|"shipped"|"completed"|"cancelled"|"refunded";
export type PaymentStatus="unpaid"|"paid"|"refunding"|"refunded"|"failed";

export interface AddressRecord { readonly id:string;readonly user_id:string;readonly recipient:string;readonly phone:string;readonly province:string;readonly city:string;readonly district:string;readonly detail:string;readonly is_default:boolean;readonly created_at:string;readonly updated_at:string; }
export interface CartRecord { readonly id:string;readonly user_id:string;readonly product_id:string;readonly variant_id:string|null;readonly quantity:number;readonly customization:Readonly<Record<string,unknown>>;readonly products?:Readonly<Record<string,unknown>>;readonly created_at:string;readonly updated_at:string; }
export interface CartSnapshot { readonly items:readonly CartRecord[];readonly version:string; }
export interface OrderRecord extends Readonly<Record<string,unknown>> { readonly id:string;readonly order_no:string;readonly status:OrderStatus;readonly payment_status:PaymentStatus;readonly order_items:readonly Readonly<Record<string,unknown>>[];readonly order_fulfillments:readonly Readonly<Record<string,unknown>>[]; }
export interface FulfillmentRecord extends Readonly<Record<string,unknown>> { readonly id:string;readonly order_id:string;readonly store_id:string;readonly status:OrderStatus; }

export interface CheckoutLine { readonly product_id:string;readonly variant_id:string|null;readonly quantity:number;readonly expected_price_version:string|null;readonly customization:Readonly<Record<string,unknown>>; }
export interface CheckoutInput { readonly items:readonly CheckoutLine[];readonly addressId:string|null;readonly expectedCartVersion:string;readonly note:string; }
export interface CartInput { readonly productId:string;readonly variantId:string|null;readonly quantity:number;readonly customization:Readonly<Record<string,unknown>>;readonly expectedUpdatedAt:string|null; }
export interface AddressInput { readonly recipient:string;readonly phone:string;readonly province:string;readonly city:string;readonly district:string;readonly detail:string;readonly isDefault:boolean; }
export interface OrderAction { readonly action:"start_processing"|"ship"|"complete"|"cancel"|"refund"|"confirm_payment";readonly note:string;readonly trackingCarrier:string|null;readonly trackingNo:string|null;readonly idempotencyKey:string; }
export interface FulfillmentBatchInput { readonly action:"start_processing"|"ship"|"complete";readonly note:string;readonly items:readonly {readonly fulfillment_id:string;readonly tracking_carrier:string|null;readonly tracking_no:string|null}[]; }
export interface CommerceResult<T> { readonly status:200|201;readonly item:T;readonly replayed:boolean; }
export interface CommerceMutationResult { readonly ok:true; }

export interface CommerceRepository {
  ensurePrincipal(principal:IdentityPrincipal):Promise<void>;
  listAddresses(userId:string):Promise<readonly AddressRecord[]>;
  createAddress(userId:string,input:AddressInput,idempotencyKey:string,fingerprint:string):Promise<CommerceResult<AddressRecord>>;
  updateAddress(userId:string,addressId:string,input:AddressInput,expectedUpdatedAt:string,idempotencyKey:string,fingerprint:string):Promise<CommerceResult<AddressRecord>>;
  deleteAddress(userId:string,addressId:string,expectedUpdatedAt:string,idempotencyKey:string,fingerprint:string):Promise<CommerceResult<CommerceMutationResult>>;
  listCart(userId:string):Promise<CartSnapshot>;
  addCart(userId:string,input:CartInput,idempotencyKey:string,fingerprint:string):Promise<CommerceResult<CartRecord>>;
  updateCart(userId:string,itemId:string,input:Pick<CartInput,"quantity"|"customization">,expectedUpdatedAt:string,idempotencyKey:string,fingerprint:string):Promise<CommerceResult<CartRecord>>;
  removeCart(userId:string,itemId:string,expectedUpdatedAt:string,idempotencyKey:string,fingerprint:string):Promise<CommerceResult<CommerceMutationResult>>;
  removeCartProduct(userId:string,productId:string,idempotencyKey:string,fingerprint:string):Promise<CommerceResult<CommerceMutationResult>>;
  preflight(userId:string,input:CheckoutInput):Promise<Readonly<Record<string,unknown>>>;
  createOrder(userId:string,input:CheckoutInput,idempotencyKey:string,fingerprint:string):Promise<CommerceResult<OrderRecord>>;
  getOrderByIdempotencyKey(userId:string,idempotencyKey:string):Promise<OrderRecord|null>;
  expirePendingOrders(limit:number,userId?:string):Promise<number>;
  listOrders(userId:string):Promise<readonly OrderRecord[]>;
  getOrder(userId:string,orderId:string):Promise<OrderRecord|null>;
  listAdminOrders(status:OrderStatus|"all"):Promise<readonly OrderRecord[]>;
  transitionAdmin(actorId:string,orderId:string,input:OrderAction,fingerprint:string):Promise<OrderRecord>;
  listMerchantFulfillments(actorId:string,status:OrderStatus|"all"):Promise<readonly FulfillmentRecord[]>;
  transitionMerchant(actorId:string,fulfillmentId:string,input:OrderAction,fingerprint:string):Promise<FulfillmentRecord>;
  listNotifications(userId:string,limit:number):Promise<{ readonly items:readonly Readonly<Record<string,unknown>>[];readonly unread_count:number }>;
  markNotificationsRead(userId:string,ids:readonly string[]):Promise<number>;
  getNotificationPreferences(userId:string):Promise<Readonly<Record<string,boolean>>>;
  setNotificationPreferences(userId:string,input:Readonly<Record<string,boolean>>):Promise<Readonly<Record<string,boolean>>>;
  dispatchOutbox(limit:number):Promise<number>;
}

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function text(value:unknown,max:number):string { const result=String(value??"").trim();if(result.length>max)throw commerceError("输入内容过长",400,"COMMERCE_INPUT_INVALID");return result; }
function object(value:unknown):Readonly<Record<string,unknown>> { return value&&typeof value==="object"&&!Array.isArray(value)?value as Readonly<Record<string,unknown>>:{}; }
export function commerceError(message:string,statusCode=400,code="COMMERCE_INPUT_INVALID"):Error { return Object.assign(new Error(message),{statusCode,code,expose:true}); }
export function requireCommerceUuid(value:unknown,label="资源"):string { const id=String(value||"").trim().toLowerCase();if(!UUID.test(id))throw commerceError(`${label}标识无效`,400,"INVALID_RESOURCE_ID");return id; }
export function normalizeQuantity(value:unknown):number { const quantity=Number(value??1);if(!Number.isInteger(quantity)||quantity<1||quantity>99)throw commerceError("商品数量必须在 1 到 99 之间",400,"CHECKOUT_QUANTITY_INVALID");return quantity; }
export function normalizeCartInput(value:unknown):CartInput { const body=object(value);return{productId:requireCommerceUuid(body.productId,"商品"),variantId:body.variantId?requireCommerceUuid(body.variantId,"规格"):null,quantity:normalizeQuantity(body.quantity),customization:object(body.customization),expectedUpdatedAt:normalizeExpectedUpdatedAt(body)}; }
export function normalizeCartUpdate(value:unknown):Pick<CartInput,"quantity"|"customization"> { const body=object(value);return{quantity:normalizeQuantity(body.quantity),customization:object(body.customization)}; }
export function normalizeAddressInput(value:unknown):AddressInput { const body=object(value),recipient=text(body.recipient,80),phone=text(body.phone,40),detail=text(body.detail,300);if(!recipient||!phone||!detail)throw commerceError("请完整填写收货人、手机号和详细地址",400,"ADDRESS_INPUT_INVALID");return{recipient,phone,province:text(body.province,80),city:text(body.city,80),district:text(body.district,80),detail,isDefault:Boolean(body.isDefault??body.is_default)}; }
export function normalizeExpectedUpdatedAt(value:unknown,required:true):string;
export function normalizeExpectedUpdatedAt(value:unknown,required?:false):string|null;
export function normalizeExpectedUpdatedAt(value:unknown,required=false):string|null { const body=object(value),raw=body.expectedUpdatedAt??body.expected_updated_at;if(raw==null||raw===""){if(required)throw commerceError("该写操作缺少服务端资源版本，请重新读取后再提交",400,"COMMERCE_VERSION_REQUIRED");return null;}const parsed=new Date(String(raw));if(!Number.isFinite(parsed.getTime()))throw commerceError("资源版本时间无效",400,"COMMERCE_VERSION_INVALID");return parsed.toISOString(); }
export function normalizeNotificationPreferences(value:unknown):Readonly<Record<string,boolean>>{const body=object(value);for(const key of ["follow_enabled","interaction_enabled","include_message_preview"]){if(typeof body[key]!=="boolean")throw commerceError("通知偏好设置无效",400,"NOTIFICATION_PREFERENCES_INVALID");}return{follow_enabled:Boolean(body.follow_enabled),interaction_enabled:Boolean(body.interaction_enabled),include_message_preview:Boolean(body.include_message_preview)};}
export function normalizeCheckoutInput(value:unknown):CheckoutInput { const body=object(value);if(!Array.isArray(body.items)||body.items.length<1||body.items.length>50)throw commerceError("结算商品数量无效",400,"CHECKOUT_ITEMS_INVALID");const seen=new Set<string>();const items=body.items.map(item=>{const line=object(item),productId=requireCommerceUuid(line.product_id,"商品"),variantId=line.variant_id?requireCommerceUuid(line.variant_id,"规格"):null,key=`${productId}:${variantId??"base"}`,customization=object(line.customization);if(seen.has(key))throw commerceError("同一商品规格不能重复提交",400,"CHECKOUT_DUPLICATE_LINE");seen.add(key);if(JSON.stringify(customization).length>12000)throw commerceError("单件商品的定制信息过长",400,"CHECKOUT_CUSTOMIZATION_TOO_LARGE");return{product_id:productId,variant_id:variantId,quantity:normalizeQuantity(line.quantity),expected_price_version:requireCommerceUuid(line.expected_price_version,"价格版本"),customization};});return{items,addressId:body.addressId?requireCommerceUuid(body.addressId,"地址"):body.address_id?requireCommerceUuid(body.address_id,"地址"):null,expectedCartVersion:requireCommerceUuid(body.expectedCartVersion??body.expected_cart_version,"购物车版本"),note:text(body.note,500)}; }
export function requireIdempotencyKey(value:unknown):string { const key=requireCommerceUuid(value,"幂等键");return key; }
function canonical(value:unknown):unknown { if(Array.isArray(value))return value.map(canonical);if(!value||typeof value!=="object")return value;return Object.fromEntries(Object.entries(value).filter(([,item])=>item!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,canonical(item)])); }
export function commerceFingerprint(value:unknown):string { return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex"); }
export function normalizeOrderAction(value:unknown,keyHeader:unknown):OrderAction { const body=object(value),action=String(body.action||"") as OrderAction["action"];if(!["start_processing","ship","complete","cancel","refund","confirm_payment"].includes(action))throw commerceError("订单处理动作不正确",400,"ORDER_ACTION_INVALID");const trackingCarrier=text(body.tracking_carrier,100)||null,trackingNo=text(body.tracking_no,120)||null;if(action==="ship"&&(!trackingCarrier||!trackingNo||trackingNo.length<5))throw commerceError("发货时请填写物流公司和有效运单号",400,"ORDER_TRACKING_REQUIRED");return{action,note:text(body.note,500),trackingCarrier,trackingNo,idempotencyKey:requireIdempotencyKey(body.idempotency_key??keyHeader)}; }
export function normalizeFulfillmentBatch(value:unknown):FulfillmentBatchInput{const body=object(value),action=String(body.action||"") as FulfillmentBatchInput["action"];if(!["start_processing","ship","complete"].includes(action)||!Array.isArray(body.items)||body.items.length<1||body.items.length>100)throw commerceError("批量履约请求无效",400,"FULFILLMENT_BATCH_INVALID");const seen=new Set<string>();const items=body.items.map(item=>{const row=object(item),id=requireCommerceUuid(row.fulfillment_id,"履约单");if(seen.has(id))throw commerceError("批量履约不能包含重复条目",400,"FULFILLMENT_BATCH_DUPLICATE");seen.add(id);const carrier=text(row.tracking_carrier,100)||null,no=text(row.tracking_no,120)||null;if(action==="ship"&&(!carrier||!no||no.length<5))throw commerceError("批量发货需要填写物流公司和有效运单号",400,"ORDER_TRACKING_REQUIRED");return{fulfillment_id:id,tracking_carrier:carrier,tracking_no:no};});return{action,note:text(body.note??body.consumer_note,500),items};}
export function requireOrderStatus(value:unknown,merchant=false):OrderStatus|"all" { const status=String(value||"all") as OrderStatus|"all";const allowed=merchant?["all","paid","processing","shipped","completed","cancelled","refunded"]:["all","pending_payment","paid","processing","shipped","completed","cancelled","refunded"];if(!allowed.includes(status))throw commerceError("订单筛选状态不正确",400,"ORDER_STATUS_INVALID");return status; }
export function assertAdminAction(current:OrderStatus,action:OrderAction["action"]):OrderStatus { if(action==="confirm_payment")throw commerceError("支付网关尚未配置，不能由后台伪造支付成功",503,"PAYMENT_NOT_CONFIGURED");const rules:Readonly<Record<string,{readonly from:readonly OrderStatus[];readonly to:OrderStatus}>>={start_processing:{from:["paid"],to:"processing"},ship:{from:["processing"],to:"shipped"},complete:{from:["shipped"],to:"completed"},cancel:{from:["pending_payment"],to:"cancelled"},refund:{from:["paid","processing","shipped","completed"],to:"refunded"}};const rule=rules[action];if(!rule||!rule.from.includes(current))throw commerceError("订单状态已经变化，请刷新后重试",409,"ORDER_ACTION_STATE_CONFLICT");return rule.to; }
export function assertMerchantAction(current:OrderStatus,action:OrderAction["action"]):OrderStatus { const rules:Readonly<Record<string,{readonly from:OrderStatus;readonly to:OrderStatus}>>={start_processing:{from:"paid",to:"processing"},ship:{from:"processing",to:"shipped"},complete:{from:"shipped",to:"completed"}};const rule=rules[action];if(!rule)throw commerceError("商家订单处理动作不正确",400,"ORDER_ACTION_INVALID");if(current!==rule.from)throw commerceError("订单状态已经变化，请刷新后重试",409,"ORDER_ACTION_STATE_CONFLICT");return rule.to; }
