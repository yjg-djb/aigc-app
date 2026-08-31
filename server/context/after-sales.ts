import { createHash } from "node:crypto";

import type { IdentityPrincipal } from "./account.ts";

export type AfterSaleRole="consumer"|"merchant"|"platform";
export type AfterSaleType="cancel_refund"|"refund_only"|"return_refund"|"exchange"|"reship";
export type AfterSaleStatus="pending_merchant"|"awaiting_consumer"|"merchant_rejected"|"pending_platform"|"awaiting_consumer_return"|"return_in_transit"|"inspecting_return"|"approved_pending_refund"|"replacement_pending"|"replacement_shipped"|"refund_processing"|"refund_failed"|"refund_confirmed"|"resolved"|"rejected"|"withdrawn";
export interface AfterSaleRequest extends Readonly<Record<string,unknown>>{readonly id:string;readonly request_no:string;readonly order_id:string;readonly fulfillment_id:string;readonly user_id:string;readonly store_id:string;readonly request_type:AfterSaleType;readonly status:AfterSaleStatus;readonly requested_amount:number;readonly approved_amount:number|null;readonly version:number;}
export interface AfterSaleCreateInput{readonly fulfillmentId:string;readonly requestType:AfterSaleType;readonly reasonCode:string;readonly reason:string;readonly evidence:Readonly<Record<string,unknown>>;readonly idempotencyKey:string;}
export interface AfterSaleActionInput{readonly action:string;readonly note:string;readonly evidence:Readonly<Record<string,unknown>>;readonly logistics:Readonly<Record<string,unknown>>;readonly approvedAmount:number|null;readonly idempotencyKey:string;}
export interface AfterSaleMessageInput{readonly body:string;readonly audience:"participants"|"merchant_platform"|"platform_internal";readonly attachments:readonly Readonly<Record<string,unknown>>[];readonly idempotencyKey:string;}
export interface AfterSaleListCursor{readonly at:string;readonly id:string;}
export interface AfterSaleListQuery{readonly status:AfterSaleStatus|"all";readonly orderId:string|null;readonly cursor:AfterSaleListCursor|null;readonly limit:number;}
export interface AfterSalePage{readonly items:readonly AfterSaleRequest[];readonly nextCursor:string|null;}
export interface AfterSaleMessageListCursor{readonly at:string;readonly id:string;}
export interface AfterSaleMessageListQuery{readonly cursor:AfterSaleMessageListCursor|null;readonly limit:number;}
export interface AfterSaleMessagePage{readonly items:readonly Readonly<Record<string,unknown>>[];readonly nextCursor:string|null;}
export type RefundCommandStatus="scheduled"|"leased"|"retry_wait"|"completed"|"dead_letter";
export interface ProviderRefundResult{readonly provider:"stripe";readonly providerEventId:string;readonly providerRefundId:string;readonly localRefundId?:string;readonly status:"pending"|"succeeded"|"failed";readonly failureCode:string|null;readonly failureMessage:string|null;readonly amount:number|null;readonly currency:string|null;readonly occurredAt:string;readonly payloadHash:string;readonly verificationMethod:"provider_api"|"webhook_signature";readonly signatureVerified:boolean;}
export interface RefundRequest{readonly localRefundId:string;readonly providerPaymentId:string;readonly amount:number;readonly currency:string;readonly idempotencyKey:string;}
export interface RefundGateway{readonly provider:"stripe";readonly configured:boolean;requestRefund(input:RefundRequest):Promise<ProviderRefundResult>;verifyWebhook(rawBody:Buffer,signatureHeader:unknown):{readonly ignored:boolean;readonly result?:ProviderRefundResult};}
export interface RefundCommand{readonly id:string;readonly refundId:string;readonly afterSaleId:string;readonly paymentId:string;readonly actorId:string;readonly action:"prepare_refund"|"retry_refund";readonly idempotencyKey:string;readonly requestFingerprint:string;readonly providerIdempotencyKey:string;readonly provider:"stripe";readonly providerPaymentId:string;readonly amount:number;readonly currency:string;readonly status:RefundCommandStatus;readonly attemptCount:number;readonly maxAttempts:number;readonly nextAttemptAt:string;readonly leaseUntil:string|null;readonly lastErrorCode:string|null;readonly lastErrorRetryable:boolean|null;readonly providerStatus:"pending"|"succeeded"|"failed"|null;readonly createdAt:string;readonly updatedAt:string;}
export interface RefundCommandRunResult{readonly gatewayConfigured:boolean;readonly claimed:boolean;readonly commandId:string|null;readonly status:RefundCommandStatus|null;readonly providerStatus:"pending"|"succeeded"|"failed"|null;readonly errorCode:string|null;}
export type RefundInventoryAction="none"|"restore_if_unshipped"|"restore_returned";
export interface RefundInventoryPolicyInput{readonly requestType:AfterSaleType;readonly amount:number;readonly scopeAmount:number;readonly scopeKind:"fulfillment"|"order_item";readonly itemCount:number;readonly fulfillmentStatus:string;readonly fulfillmentShipped:boolean;readonly returnReceived:boolean;readonly inspected:boolean;}
export interface RefundInventoryPolicy{readonly action:RefundInventoryAction;readonly reason:string;readonly fulfillmentRefundComplete:boolean;}
export const REFUND_INVENTORY_MAX_ITEMS=50;
export interface AfterSalesRepository{
  ensurePrincipal(principal:IdentityPrincipal):Promise<void>;
  list(actorId:string,role:AfterSaleRole,query:AfterSaleListQuery):Promise<AfterSalePage>;
  create(actorId:string,input:AfterSaleCreateInput,fingerprint:string):Promise<{readonly item:AfterSaleRequest;readonly replayed:boolean}>;
  transition(actorId:string,role:AfterSaleRole,requestId:string,input:AfterSaleActionInput,fingerprint:string):Promise<AfterSaleRequest>;
  prepareRefund(actorId:string,requestId:string,input:AfterSaleActionInput,fingerprint:string):Promise<AfterSaleRequest>;
  claimRefundCommand(workerId:string,leaseSeconds:number,provider:"stripe"):Promise<RefundCommand|null>;
  completeRefundCommand(commandId:string,workerId:string,attemptCount:number,result:ProviderRefundResult):Promise<RefundCommand>;
  failRefundCommand(commandId:string,workerId:string,attemptCount:number,error:{readonly code:string;readonly message:string;readonly retryable:boolean},retryDelaySeconds:number):Promise<RefundCommand>;
  applyProviderResult(result:ProviderRefundResult):Promise<{readonly applied:boolean;readonly request:AfterSaleRequest|null}>;
  listMessages(actorId:string,role:AfterSaleRole,requestId:string,query:AfterSaleMessageListQuery):Promise<AfterSaleMessagePage>;
  createMessage(actorId:string,role:AfterSaleRole,requestId:string,input:AfterSaleMessageInput,fingerprint:string):Promise<Readonly<Record<string,unknown>>>;
  markRead(actorId:string,role:AfterSaleRole,requestId:string):Promise<Readonly<Record<string,unknown>>>;
}

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const TYPES=new Set<AfterSaleType>(["cancel_refund","refund_only","return_refund","exchange","reship"]);
const STATUSES=new Set<AfterSaleStatus>(["pending_merchant","awaiting_consumer","merchant_rejected","pending_platform","awaiting_consumer_return","return_in_transit","inspecting_return","approved_pending_refund","replacement_pending","replacement_shipped","refund_processing","refund_failed","refund_confirmed","resolved","rejected","withdrawn"]);
function object(value:unknown):Readonly<Record<string,unknown>>{return value&&typeof value==="object"&&!Array.isArray(value)?value as Readonly<Record<string,unknown>>:{};}
function text(value:unknown,max:number):string{const result=String(value??"").trim();if(result.length>max)throw afterSaleError("输入内容过长",400,"AFTER_SALE_INPUT_INVALID");return result;}
export function afterSaleError(message:string,statusCode=400,code="AFTER_SALE_INPUT_INVALID"):Error{return Object.assign(new Error(message),{statusCode,code,expose:true});}
export function requireAfterSaleUuid(value:unknown,label="资源"):string{const id=String(value||"").trim().toLowerCase();if(!UUID.test(id))throw afterSaleError(`${label}标识无效`,400,"INVALID_RESOURCE_ID");return id;}
export function requireAfterSaleStatus(value:unknown):AfterSaleStatus|"all"{const status=String(value||"all") as AfterSaleStatus|"all";if(status!=="all"&&!STATUSES.has(status))throw afterSaleError("售后状态筛选不正确",400,"AFTER_SALE_STATUS_INVALID");return status;}
function afterSaleListScopeHash(actorId:string,role:AfterSaleRole,status:AfterSaleStatus|"all",orderId:string|null):string{return createHash("sha256").update(`after-sale-list:${actorId}:${role}:${status}:${orderId??"all"}`).digest("hex").slice(0,24);}
function afterSaleListTimestamp(value:unknown):string{const result=String(value??"").trim();if(result.length>80||!Number.isFinite(new Date(result).getTime()))throw afterSaleError("售后分页游标时间无效",400,"AFTER_SALE_CURSOR_INVALID");return result;}
export function normalizeAfterSaleListLimit(value:unknown):number{if(value==null||value==="")return 20;const result=Number(value);if(!Number.isInteger(result)||result<1||result>50)throw afterSaleError("售后分页大小必须为 1 至 50",400,"AFTER_SALE_PAGE_LIMIT_INVALID");return result;}
export function encodeAfterSaleListCursor(at:unknown,id:unknown,actorId:string,role:AfterSaleRole,status:AfterSaleStatus|"all",orderId:string|null):string{const cursorAt=afterSaleListTimestamp(at),cursorId=requireAfterSaleUuid(id,"售后单");return Buffer.from(JSON.stringify({v:1,at:cursorAt,id:cursorId,scope:afterSaleListScopeHash(actorId,role,status,orderId)})).toString("base64url");}
export function decodeAfterSaleListCursor(value:unknown,actorId:string,role:AfterSaleRole,status:AfterSaleStatus|"all",orderId:string|null):AfterSaleListCursor|null{if(value==null||value==="")return null;try{const parsed=JSON.parse(Buffer.from(String(value),"base64url").toString("utf8")) as Record<string,unknown>,at=afterSaleListTimestamp(parsed.at),id=String(parsed.id??"").trim().toLowerCase();if(parsed.v!==1||parsed.scope!==afterSaleListScopeHash(actorId,role,status,orderId)||!UUID.test(id))throw new Error("invalid");return{at,id};}catch{throw afterSaleError("售后分页游标无效或与当前账号、角色、筛选条件不匹配",400,"AFTER_SALE_CURSOR_INVALID");}}
export function normalizeAfterSaleListQuery(input:{readonly status:unknown;readonly orderId:unknown;readonly cursor:unknown;readonly limit:unknown},actorId:string,role:AfterSaleRole):AfterSaleListQuery{const status=requireAfterSaleStatus(input.status),orderId=input.orderId?requireAfterSaleUuid(input.orderId,"订单"):null;return{status,orderId,cursor:decodeAfterSaleListCursor(input.cursor,actorId,role,status,orderId),limit:normalizeAfterSaleListLimit(input.limit)};}
function afterSaleMessageListScopeHash(actorId:string,role:AfterSaleRole,requestId:string):string{return createHash("sha256").update(`after-sale-message-list:${actorId}:${role}:${requestId}`).digest("hex").slice(0,24);}
export function normalizeAfterSaleMessageListLimit(value:unknown):number{if(value==null||value==="")return 20;const result=Number(value);if(!Number.isInteger(result)||result<1||result>50)throw afterSaleError("售后消息分页大小必须为 1 至 50",400,"AFTER_SALE_MESSAGE_PAGE_LIMIT_INVALID");return result;}
export function encodeAfterSaleMessageListCursor(at:unknown,id:unknown,actorId:string,role:AfterSaleRole,requestId:string):string{const cursorAt=afterSaleListTimestamp(at),cursorId=requireAfterSaleUuid(id,"售后消息"),scopeRequestId=requireAfterSaleUuid(requestId,"售后单");return Buffer.from(JSON.stringify({v:1,at:cursorAt,id:cursorId,scope:afterSaleMessageListScopeHash(actorId,role,scopeRequestId)})).toString("base64url");}
export function decodeAfterSaleMessageListCursor(value:unknown,actorId:string,role:AfterSaleRole,requestId:string):AfterSaleMessageListCursor|null{if(value==null||value==="")return null;const scopeRequestId=requireAfterSaleUuid(requestId,"售后单");try{const parsed=JSON.parse(Buffer.from(String(value),"base64url").toString("utf8")) as Record<string,unknown>,at=afterSaleListTimestamp(parsed.at),id=String(parsed.id??"").trim().toLowerCase();if(parsed.v!==1||parsed.scope!==afterSaleMessageListScopeHash(actorId,role,scopeRequestId)||!UUID.test(id))throw new Error("invalid");return{at,id};}catch{throw afterSaleError("售后消息分页游标无效或与当前账号、角色、售后单不匹配",400,"AFTER_SALE_MESSAGE_CURSOR_INVALID");}}
export function normalizeAfterSaleMessageListQuery(input:{readonly cursor:unknown;readonly limit:unknown},actorId:string,role:AfterSaleRole,requestId:string):AfterSaleMessageListQuery{return{cursor:decodeAfterSaleMessageListCursor(input.cursor,actorId,role,requestId),limit:normalizeAfterSaleMessageListLimit(input.limit)};}
export function normalizeAfterSaleCreate(value:unknown):AfterSaleCreateInput{const body=object(value),requestType=String((body.requestType??body.request_type)||"") as AfterSaleType,reason=text(body.reason,1000),reasonCode=text(body.reasonCode??body.reason_code,80);if(!TYPES.has(requestType)||reason.length<4||!reasonCode)throw afterSaleError("售后类型、原因分类和说明必须完整",400,"AFTER_SALE_INPUT_INVALID");return{fulfillmentId:requireAfterSaleUuid(body.fulfillmentId??body.fulfillment_id,"履约单"),requestType,reasonCode,reason,evidence:object(body.evidence),idempotencyKey:requireAfterSaleUuid(body.idempotencyKey??body.idempotency_key,"幂等键")};}
export function normalizeAfterSaleAction(value:unknown):AfterSaleActionInput{const body=object(value),approved=body.approvedAmount??body.approved_amount;return{action:text(body.action,80),note:text(body.note,1000),evidence:object(body.evidence),logistics:object(body.logistics),approvedAmount:approved==null||approved===""?null:Number(approved),idempotencyKey:requireAfterSaleUuid(body.idempotencyKey??body.idempotency_key,"幂等键")};}
export function normalizeRefundCommandWorkerId(value:unknown):string{const result=String(value??"").trim();if(!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/u.test(result))throw afterSaleError("退款命令 Worker 标识无效",500,"REFUND_COMMAND_WORKER_ID_INVALID");return result;}
export function normalizeRefundCommandLeaseSeconds(value:unknown):number{const result=Number(value);if(!Number.isInteger(result)||result<5||result>300)throw afterSaleError("退款命令租约必须为 5 至 300 秒",500,"REFUND_COMMAND_LEASE_INVALID");return result;}
export function normalizeAfterSaleMessage(value:unknown,role:AfterSaleRole):AfterSaleMessageInput{const input=object(value),body=text(input.body,1000),audience=String(input.audience||"participants") as AfterSaleMessageInput["audience"],attachments=Array.isArray(input.attachments)?input.attachments.map(object):[];if(!body||!["participants","merchant_platform","platform_internal"].includes(audience)||attachments.length>3)throw afterSaleError("售后消息内容不正确",400,"AFTER_SALE_MESSAGE_INVALID");if(role==="consumer"&&audience!=="participants"||role==="merchant"&&audience==="platform_internal")throw afterSaleError("当前角色不能发送该可见范围的消息",403,"AFTER_SALE_MESSAGE_AUDIENCE_FORBIDDEN");for(const item of attachments){const mime=String(item.mime_type||"");const size=Number(item.size_bytes||0),key=String(item.storage_key||"");if(!["image/jpeg","image/png","image/webp"].includes(mime)||size<1||size>5*1024*1024||!key.startsWith("after-sales/"))throw afterSaleError("消息附件不符合格式或大小限制",400,"AFTER_SALE_ATTACHMENT_INVALID");}return{body,audience,attachments,idempotencyKey:requireAfterSaleUuid(input.idempotencyKey??input.idempotency_key,"幂等键")};}
function canonical(value:unknown):unknown{if(Array.isArray(value))return value.map(canonical);if(!value||typeof value!=="object")return value;return Object.fromEntries(Object.entries(value).filter(([,v])=>v!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,canonical(v)]));}
export function afterSaleFingerprint(value:unknown):string{return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");}
export function assertAfterSaleAction(role:AfterSaleRole,status:AfterSaleStatus,type:AfterSaleType,action:string):AfterSaleStatus{
  const common:Record<string,readonly [readonly AfterSaleStatus[],AfterSaleStatus]>={
    "consumer:withdraw":[["pending_merchant","awaiting_consumer","merchant_rejected","pending_platform"],"withdrawn"],"consumer:supplement":[["awaiting_consumer"],"pending_merchant"],"consumer:escalate":[["merchant_rejected"],"pending_platform"],"consumer:submit_return":[["awaiting_consumer_return"],"return_in_transit"],"consumer:confirm_resolution":[["replacement_shipped"],"resolved"],
    "merchant:request_evidence":[["pending_merchant"],"awaiting_consumer"],"merchant:reject":[["pending_merchant"],"merchant_rejected"],"merchant:complete":[["replacement_shipped"],"resolved"],"merchant:receive_return":[["return_in_transit"],"inspecting_return"],"merchant:approve_inspection":[["inspecting_return"],"approved_pending_refund"],"merchant:reject_inspection":[["inspecting_return"],"pending_platform"],"merchant:ship_replacement":[["replacement_pending"],"replacement_shipped"],
    "platform:reject":[["pending_platform"],"rejected"],"platform:prepare_refund":[["approved_pending_refund"],"refund_processing"],"platform:retry_refund":[["refund_failed"],"refund_processing"]};
  if(action==="confirm_refund")throw afterSaleError("退款成功只能由已验签的支付渠道结果确认",409,"REFUND_MANUAL_CONFIRMATION_DISABLED");
  if(action==="fail_refund")throw afterSaleError("退款失败只能由已验签的支付渠道结果确认",409,"REFUND_MANUAL_CONFIRMATION_DISABLED");
  if(role==="merchant"&&action==="accept"){if(status!=="pending_merchant")throw afterSaleError("售后状态已变化",409,"AFTER_SALE_TRANSITION_CONFLICT");return ["cancel_refund","refund_only","return_refund"].includes(type)?"pending_platform":"replacement_pending";}
  if(role==="platform"&&action==="approve"){if(status!=="pending_platform")throw afterSaleError("售后状态已变化",409,"AFTER_SALE_TRANSITION_CONFLICT");return type==="return_refund"?"awaiting_consumer_return":["cancel_refund","refund_only"].includes(type)?"approved_pending_refund":"replacement_pending";}
  const rule=common[`${role}:${action}`];if(!rule||!rule[0].includes(status))throw afterSaleError("当前售后状态不允许执行该操作",409,"AFTER_SALE_TRANSITION_CONFLICT");return rule[1];
}

export function decideRefundInventoryPolicy(input:RefundInventoryPolicyInput):RefundInventoryPolicy{
  if(!Number.isInteger(input.itemCount)||input.itemCount<0||input.itemCount>REFUND_INVENTORY_MAX_ITEMS)throw afterSaleError("退款库存目标超过 50 条，必须先人工拆分并核对",409,"REFUND_INVENTORY_SCOPE_TOO_LARGE");
  if(input.scopeKind==="order_item"&&input.itemCount!==1)throw afterSaleError("退款指定订单项不属于当前履约单",409,"REFUND_INVENTORY_ITEM_SCOPE_INVALID");
  const fullScopeAmount=Math.round(input.scopeAmount*100)===Math.round(input.amount*100);
  let action:RefundInventoryAction="none",reason="refund_type_does_not_restore_inventory";
  if(!fullScopeAmount)reason="partial_refund_has_no_quantity_authority";
  else if(input.requestType==="refund_only")reason="refund_only_goods_retained";
  else if(input.requestType==="cancel_refund"){
    if(["paid","processing"].includes(input.fulfillmentStatus)&&!input.fulfillmentShipped){action="restore_if_unshipped";reason="cancel_refund_unshipped";}
    else reason="cancel_refund_fulfillment_advanced";
  }else if(input.requestType==="return_refund"){
    if(input.returnReceived&&input.inspected){action="restore_returned";reason="return_refund_inspection_approved";}
    else reason="return_refund_missing_inspection_authority";
  }
  if(action!=="none"&&input.itemCount===0)throw afterSaleError("退款库存目标为空，不能调用退款渠道",409,"REFUND_INVENTORY_SCOPE_EMPTY");
  return{action,reason,fulfillmentRefundComplete:input.scopeKind==="fulfillment"&&fullScopeAmount};
}
