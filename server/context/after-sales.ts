import { createHash } from "node:crypto";

import type { IdentityPrincipal } from "./account.ts";
import type { AfterSaleRefundBlockReason, AfterSaleRefundEligibility } from "./after-sale-refund-eligibility.ts";

export type AfterSaleRole="consumer"|"merchant"|"platform";
export type AfterSaleType="cancel_refund"|"refund_only"|"return_refund"|"exchange"|"reship";
export type AfterSaleStatus="pending_merchant"|"awaiting_consumer"|"merchant_rejected"|"pending_platform"|"awaiting_consumer_return"|"return_in_transit"|"inspecting_return"|"approved_pending_refund"|"replacement_pending"|"replacement_shipped"|"refund_processing"|"refund_failed"|"refund_confirmed"|"resolved"|"rejected"|"withdrawn";
export type AfterSaleProjectionRow = Pick<AfterSaleRequest,"id"|"request_no"|"order_id"|"fulfillment_id"|"request_type"|
  "status"|"requested_amount"|"approved_amount"> & {readonly version:number|string} & Readonly<Record<string,unknown>>;

export const MERCHANT_AUTO_REFUND_MAX_YUAN = 2000;
export const MERCHANT_AUTO_REFUND_DEFAULT_FEN = 200_000;
export const MERCHANT_AUTO_REFUND_CEILING_FEN = 5_000_000;

export type MerchantAutoRefundPolicySource = "default" | "configured" | "disabled" | "invalid_fail_closed";
export interface MerchantAutoRefundPolicy {
  readonly enabled: boolean;
  readonly maxFen: number;
  readonly maxYuan: number;
  readonly source: MerchantAutoRefundPolicySource;
}

const STRICT_YUAN_PATTERN = /^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/u;

export function amountToExactFen(value: unknown): number | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    const match = STRICT_YUAN_PATTERN.exec(trimmed);
    if (!match) return null;
    const whole = Number(match[1]);
    const frac = (match[2] ?? "").padEnd(2, "0");
    const fen = whole * 100 + Number(frac);
    return Number.isSafeInteger(fen) && fen >= 0 ? fen : null;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return null;
    const fen = Math.round(value * 100);
    if (!Number.isSafeInteger(fen) || Math.abs(fen / 100 - value) > 1e-9) return null;
    return fen;
  }
  return null;
}

export function resolveMerchantAutoRefundPolicy(
  value: unknown = process.env.MERCHANT_AUTO_REFUND_MAX_YUAN,
  options?: { readonly defaultFen?: number; readonly ceilingFen?: number },
): MerchantAutoRefundPolicy {
  const ceilingFen = options?.ceilingFen ?? MERCHANT_AUTO_REFUND_CEILING_FEN;
  const defaultFen = options?.defaultFen ?? MERCHANT_AUTO_REFUND_DEFAULT_FEN;
  if (value === undefined || value === null) {
    return { enabled: defaultFen > 0, maxFen: defaultFen, maxYuan: defaultFen / 100, source: defaultFen > 0 ? "default" : "disabled" };
  }
  if (typeof value === "string" && value.trim() === "") {
    return { enabled: defaultFen > 0, maxFen: defaultFen, maxYuan: defaultFen / 100, source: defaultFen > 0 ? "default" : "disabled" };
  }
  const fen = amountToExactFen(value);
  if (fen === null || fen < 0 || fen > ceilingFen) {
    return { enabled: false, maxFen: 0, maxYuan: 0, source: "invalid_fail_closed" };
  }
  if (fen === 0) {
    return { enabled: false, maxFen: 0, maxYuan: 0, source: "disabled" };
  }
  return { enabled: true, maxFen: fen, maxYuan: fen / 100, source: "configured" };
}

export function resolveMerchantAutoRefundLimitFen(value: unknown = process.env.MERCHANT_AUTO_REFUND_MAX_YUAN): number {
  return resolveMerchantAutoRefundPolicy(value).maxFen;
}

export function resolveMerchantAutoRefundLimit(value: unknown = process.env.MERCHANT_AUTO_REFUND_MAX_YUAN): number {
  return resolveMerchantAutoRefundPolicy(value).maxYuan;
}

/** Payment-side independent direct-refund cap: takes the stricter of business limit and payment-service ceiling, fail-closed on any invalid value. */
export function resolvePaymentDirectRefundLimitFen(
  businessValue: unknown = process.env.MERCHANT_AUTO_REFUND_MAX_YUAN,
  paymentCeilingValue: unknown = process.env.ALIPAY_DIRECT_REFUND_MAX_YUAN,
): number {
  const business = resolveMerchantAutoRefundPolicy(businessValue);
  const paymentCeiling = resolveMerchantAutoRefundPolicy(paymentCeilingValue, { defaultFen: MERCHANT_AUTO_REFUND_CEILING_FEN });
  if (!business.enabled || !paymentCeiling.enabled) return 0;
  return Math.min(business.maxFen, paymentCeiling.maxFen);
}

export interface MerchantRefundRouteDecision {
  readonly nextStatus: AfterSaleStatus;
  readonly directRefund: boolean;
  readonly routeReason: "merchant_direct_auto_refund" | "return_required" | "amount_exceeds_limit" | "direct_refund_disabled" | "order_already_settled" | "replacement_flow";
}
export function decideMerchantRefundRoute(input: {
  readonly requestType: AfterSaleType;
  readonly action: "accept" | "approve_inspection";
  readonly requestedAmount: number;
  readonly isSettled: boolean;
  readonly maxYuan?: number;
  readonly maxFen?: number;
}): MerchantRefundRouteDecision {
  const policy: MerchantAutoRefundPolicy = input.maxFen !== undefined
    ? (Number.isSafeInteger(input.maxFen) && input.maxFen >= 0 && input.maxFen <= MERCHANT_AUTO_REFUND_CEILING_FEN
      ? { enabled: input.maxFen > 0, maxFen: input.maxFen, maxYuan: input.maxFen / 100, source: input.maxFen > 0 ? "configured" : "disabled" }
      : { enabled: false, maxFen: 0, maxYuan: 0, source: "invalid_fail_closed" })
    : input.maxYuan !== undefined
      ? resolveMerchantAutoRefundPolicy(input.maxYuan)
      : resolveMerchantAutoRefundPolicy();
  if (input.action === "accept" && (input.requestType === "exchange" || input.requestType === "reship")) {
    return { nextStatus: "replacement_pending", directRefund: false, routeReason: "replacement_flow" };
  }
  if (input.action === "accept" && input.requestType === "return_refund") {
    return { nextStatus: "awaiting_consumer_return", directRefund: false, routeReason: "return_required" };
  }
  if (input.isSettled) {
    return { nextStatus: "pending_platform", directRefund: false, routeReason: "order_already_settled" };
  }
  if (!policy.enabled || policy.maxFen <= 0) {
    return { nextStatus: "pending_platform", directRefund: false, routeReason: "direct_refund_disabled" };
  }
  const amountFen = amountToExactFen(input.requestedAmount);
  if (amountFen === null || amountFen <= 0 || amountFen > policy.maxFen) {
    return { nextStatus: "pending_platform", directRefund: false, routeReason: "amount_exceeds_limit" };
  }
  return { nextStatus: "approved_pending_refund", directRefund: true, routeReason: "merchant_direct_auto_refund" };
}

function normalizePublicRefundProvider(value: unknown): "alipay" | "wechatpay" | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized.includes("wechat") || normalized === "wx" || normalized === "wxpay" || normalized.includes("微信")) {
    return "wechatpay";
  }
  if (normalized.includes("alipay") || normalized.includes("支付宝")) {
    return "alipay";
  }
  return null;
}

function resolvePublicRefundProvider(item: AfterSaleProjectionRow): "alipay" | "wechatpay" | null {
  const refunds = Array.isArray(item.payment_refunds) ? item.payment_refunds : [];
  const candidates: unknown[] = [
    item.refund_provider,
    ...refunds.map(entry => (entry && typeof entry === "object" && !Array.isArray(entry) ? (entry as Record<string, unknown>).provider : null)),
    item.payment_provider,
    item.payment_channel,
  ];
  for (const candidate of candidates) {
    const resolved = normalizePublicRefundProvider(candidate);
    if (resolved) return resolved;
  }
  return null;
}

export function publicAfterSaleRequest(item:AfterSaleProjectionRow):Readonly<Record<string,unknown>>{
  // PostgreSQL returns bigint as text. The shared web and mobile contract requires a safe JSON integer.
  const version=Number(item.version);
  if(!Number.isSafeInteger(version)||version<1)throw afterSaleError("售后版本无效",500,"AFTER_SALE_VERSION_INVALID");
  const isSettled = typeof item.is_settled === "boolean" ? item.is_settled : undefined;
  const policy = resolveMerchantAutoRefundPolicy();
  const limit = policy.maxYuan;
  const amountFen = amountToExactFen(item.requested_amount);
  const isRefundType = ["cancel_refund", "refund_only", "return_refund"].includes(String(item.request_type));
  const isTerminal = ["refund_confirmed", "resolved", "rejected", "withdrawn"].includes(String(item.status));
  const directRefundEligible = isSettled === undefined || !isRefundType || isTerminal
    ? undefined
    : policy.enabled && !isSettled && amountFen !== null && amountFen > 0 && amountFen <= policy.maxFen;
  const refundProvider = resolvePublicRefundProvider(item);
  // Keep the consumer projection explicit. It includes the dates needed to render
  // the lifecycle without exposing actor IDs, provider IDs, event payloads, or
  // internal platform notes.
  return {
    id:item.id,request_no:item.request_no,order_id:item.order_id,fulfillment_id:item.fulfillment_id,
    request_type:item.request_type,status:item.status,reason:String(item.reason??""),reason_code:String(item.reason_code??""),
    requested_amount:item.requested_amount,approved_amount:item.approved_amount,version,
    created_at:item.created_at,updated_at:item.updated_at,response_due_at:item.response_due_at??null,
    return_due_at:item.return_due_at??null,refund_due_at:item.refund_due_at??null,
    refund_confirmed_at:item.refund_confirmed_at??null,resolved_at:item.resolved_at??null,
    store_name:item.store_name??null,fulfillment_status:item.fulfillment_status??null,
    refund_provider:refundProvider,
    ...(item.order_no !== undefined ? { order_no: item.order_no ? String(item.order_no) : null } : {}),
    ...(item.buyer_name !== undefined ? { buyer_name: item.buyer_name ? String(item.buyer_name) : null } : {}),
    ...(item.product_name !== undefined ? { product_name: item.product_name ? String(item.product_name) : null } : {}),
    ...(item.product_image !== undefined ? { product_image: item.product_image ? String(item.product_image) : null } : {}),
    ...(item.return_tracking_carrier !== undefined ? { return_tracking_carrier: item.return_tracking_carrier ? String(item.return_tracking_carrier) : null } : {}),
    ...(item.return_tracking_no !== undefined ? { return_tracking_no: item.return_tracking_no ? String(item.return_tracking_no) : null } : {}),
    ...(item.return_received_at !== undefined ? { return_received_at: item.return_received_at ? String(item.return_received_at) : null } : {}),
    ...(item.inspected_at !== undefined ? { inspected_at: item.inspected_at ? String(item.inspected_at) : null } : {}),
    ...(item.inspection_note !== undefined ? { inspection_note: item.inspection_note ? String(item.inspection_note) : null } : {}),
    ...(item.replacement_tracking_carrier !== undefined ? { replacement_tracking_carrier: item.replacement_tracking_carrier ? String(item.replacement_tracking_carrier) : null } : {}),
    ...(item.replacement_tracking_no !== undefined ? { replacement_tracking_no: item.replacement_tracking_no ? String(item.replacement_tracking_no) : null } : {}),
    ...(item.merchant_response !== undefined ? { merchant_response: item.merchant_response ? String(item.merchant_response) : null } : {}),
    ...(item.platform_decision !== undefined ? { platform_decision: item.platform_decision ? String(item.platform_decision) : null } : {}),
    ...(item.return_address !== undefined && item.return_address && typeof item.return_address === "object" && Object.keys(item.return_address as object).length > 0 ? { return_address: item.return_address } : {}),
    ...(isSettled !== undefined ? { is_settled: isSettled, ...(directRefundEligible !== undefined ? { direct_refund_eligible: directRefundEligible } : {}), direct_refund_limit: limit } : {}),
  };
}

export interface AfterSaleRequest extends Readonly<Record<string,unknown>>{readonly id:string;readonly request_no:string;readonly order_id:string;readonly fulfillment_id:string;readonly user_id:string;readonly store_id:string;readonly request_type:AfterSaleType;readonly status:AfterSaleStatus;readonly requested_amount:number;readonly approved_amount:number|null;readonly version:number;}
export const afterSaleEvidenceTypes={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"} as const;
export type AfterSaleEvidenceContentType=keyof typeof afterSaleEvidenceTypes;
export const AFTER_SALE_EVIDENCE_MIN_SHIPPED=1;
export const AFTER_SALE_EVIDENCE_MAX_COUNT=3;
export interface AfterSaleEvidence{readonly id:string;readonly request_id:string;readonly file_name:string;readonly content_type:AfterSaleEvidenceContentType;readonly byte_length:number;readonly sha256:string;readonly created_at:string;}
export interface AfterSaleStagedEvidence{readonly id:string;readonly fulfillment_id:string;readonly file_name:string;readonly content_type:AfterSaleEvidenceContentType;readonly byte_length:number;readonly sha256:string;readonly expires_at:string;readonly created_at:string;}
export interface AfterSaleEvidenceUpload{readonly idempotencyKey:string;readonly fileName:string;readonly contentType:AfterSaleEvidenceContentType;readonly byteLength:number;readonly sha256:string;readonly bytes:Uint8Array;}
export interface AfterSaleCreateInput{readonly fulfillmentId:string;readonly requestType:AfterSaleType;readonly reasonCode:string;readonly reason:string;readonly evidence:Readonly<Record<string,unknown>>;readonly stagedEvidenceIds?:readonly string[];readonly stagedEvidenceExplicit?:boolean;readonly idempotencyKey:string;}
export interface AfterSaleActionInput{readonly action:string;readonly note:string;readonly evidence:Readonly<Record<string,unknown>>;readonly logistics:Readonly<Record<string,unknown>>;readonly approvedAmount:number|null;readonly idempotencyKey:string;}
export interface AfterSaleMessageInput{readonly body:string;readonly audience:"participants"|"merchant_platform"|"platform_internal";readonly attachments:readonly Readonly<Record<string,unknown>>[];readonly idempotencyKey:string;}
export interface AfterSaleMessage extends Readonly<Record<string,unknown>>{readonly id:string;readonly request_id:string;readonly sender_role:AfterSaleRole;readonly audience:"participants"|"merchant_platform"|"platform_internal";readonly body:string;readonly attachments:readonly never[];readonly created_at:string;}
export interface AfterSaleMessageReadInput{readonly messageId:string;readonly idempotencyKey:string;}
export interface AfterSaleMessageReadState{readonly request_id:string;readonly last_read_message_id:string|null;readonly last_read_message_created_at:string|null;}
export interface AfterSaleListCursor{readonly at:string;readonly id:string;}
// reasonCode narrows the list to one reason category (the code the buyer picked); null lists every reason.
export interface AfterSaleListQuery{readonly status:AfterSaleStatus|"all";readonly orderId:string|null;readonly reasonCode?:string|null;readonly cursor:AfterSaleListCursor|null;readonly limit:number;}
export interface AfterSalePage{readonly items:readonly AfterSaleRequest[];readonly nextCursor:string|null;}
export interface AfterSaleMessageListCursor{readonly at:string;readonly id:string;}
export interface AfterSaleMessageListQuery{readonly cursor:AfterSaleMessageListCursor|null;readonly limit:number;}
export interface AfterSaleMessagePage{readonly items:readonly AfterSaleMessage[];readonly nextCursor:string|null;}
export interface AfterSaleMutationResult{readonly item:AfterSaleRequest;readonly replayed:boolean;}
export interface AfterSaleActionReceipt{readonly idempotency_key:string;readonly request_id:string;readonly request_fingerprint:string;readonly kind:"transition"|"refund_command";readonly created_at:string;}
export interface AfterSaleMessageMutationResult{readonly item:AfterSaleMessage;readonly replayed:boolean;}
export interface AfterSaleMessageReadMutationResult{readonly item:AfterSaleMessageReadState;readonly replayed:boolean;}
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
export type RefundInventoryOperationsOutcome="all"|"restored"|"no_action"|"reconciliation";
export type RefundInventoryRemediationStatus="not_applicable"|"unrequested"|"pending"|"approved"|"retryable"|"blocked";
export type RefundInventoryRemediationFilter="all"|Exclude<RefundInventoryRemediationStatus,"not_applicable">|"overdue_pending";
export interface RefundInventoryOperationsCursor{readonly at:string;readonly id:string;readonly asOf:string;}
export interface RefundInventoryOperationsQuery{readonly actorId:string;readonly outcome:RefundInventoryOperationsOutcome;readonly remediation:RefundInventoryRemediationFilter;readonly pendingSlaMinutes:number;readonly cursor:RefundInventoryOperationsCursor|null;readonly limit:number;}
export interface RefundInventoryEffect{readonly refundId:string;readonly afterSaleId:string;readonly requestNo:string;readonly orderId:string;readonly orderNo:string;readonly fulfillmentId:string;readonly storeId:string;readonly storeName:string;readonly orderItemId:string|null;readonly requestType:Extract<AfterSaleType,"cancel_refund"|"refund_only"|"return_refund">;readonly inventoryAction:RefundInventoryAction;readonly decisionReason:string;readonly outcome:Exclude<RefundInventoryOperationsOutcome,"all">;readonly remediationStatus:RefundInventoryRemediationStatus;readonly compensationAttemptCount:number;readonly latestCompensationId:string|null;readonly latestCompensationStatus:RefundInventoryCompensationStatus|null;readonly latestRemediationAt:string|null;readonly pendingAgeMinutes:number|null;readonly expectedItemCount:number;readonly targetItemCount:number;readonly restoredItemCount:number;readonly restoredQuantity:number;readonly movementCount:number;readonly providerEventId:string;readonly createdAt:string;}
export interface RefundInventoryAuthorityEvidenceItem{readonly ordinal:number;readonly orderItemId:string;readonly fulfillmentId:string;readonly storeId:string;readonly productId:string|null;readonly variantId:string|null;readonly quantity:number;readonly lineTotal:number;readonly wasInventoryRestored:boolean;}
export type RefundInventoryCompensationStatus="pending"|"approved"|"rejected";
export interface RefundInventoryCompensationEvent{readonly id:string;readonly actorId:string;readonly action:"create"|"approve"|"reject";readonly fromStatus:RefundInventoryCompensationStatus|null;readonly toStatus:RefundInventoryCompensationStatus;readonly note:string;readonly createdAt:string;}
export interface RefundInventoryCompensation{readonly id:string;readonly refundId:string;readonly status:RefundInventoryCompensationStatus;readonly reason:string;readonly inventoryScopeFingerprint:string;readonly selectionFingerprint:string;readonly expectedItemCount:number;readonly totalQuantity:number;readonly requestedBy:string;readonly reviewedBy:string|null;readonly reviewNote:string|null;readonly createdAt:string;readonly updatedAt:string;readonly reviewedAt:string|null;readonly items:readonly RefundInventoryAuthorityEvidenceItem[];readonly events:readonly RefundInventoryCompensationEvent[];}
export interface RefundInventoryCompensationInput{readonly orderItemIds:readonly string[];readonly reason:string;readonly idempotencyKey:string;}
export interface RefundInventoryCompensationActionInput{readonly action:"approve"|"reject";readonly note:string;readonly idempotencyKey:string;}
export interface RefundInventoryCompensationReceipt{readonly refundId:string;readonly compensationId:string;readonly eventId:string;readonly action:"create"|"approve"|"reject";readonly idempotencyKey:string;readonly requestFingerprint:string;readonly createdAt:string;}
export interface RefundInventoryEffectDetail extends RefundInventoryEffect{readonly refundStatus:string;readonly refundAmount:number;readonly currency:string;readonly paymentStatus:string;readonly afterSaleStatus:AfterSaleStatus;readonly fulfillmentStatus:string;readonly orderStatus:string;readonly itemAuthorityBound:boolean;readonly inventoryScopeFingerprint:string|null;readonly inventoryScopeItems:readonly RefundInventoryAuthorityEvidenceItem[];readonly inventoryCompensations:readonly RefundInventoryCompensation[];}
export interface RefundInventoryOperationsPage{readonly asOf:string;readonly items:readonly RefundInventoryEffect[];readonly nextCursor:string|null;}
export interface RefundInventoryOperationsSummary{readonly windowDays:number;readonly pendingSlaMinutes:number;readonly windowStartedAt:string;readonly asOf:string;readonly totalEffects:number;readonly restoredEffects:number;readonly noActionEffects:number;readonly reconciliationEffects:number;readonly remediationUnrequestedEffects:number;readonly remediationPendingEffects:number;readonly remediationApprovedEffects:number;readonly remediationRetryableEffects:number;readonly remediationBlockedEffects:number;readonly overduePendingEffects:number;readonly restoredQuantity:number;readonly oldestReconciliationAt:string|null;readonly oldestPendingAt:string|null;}
export interface AfterSalesRepository{
  ensurePrincipal(principal:IdentityPrincipal):Promise<void>;
  refundEligibility(actorId:string,fulfillmentId:string):Promise<AfterSaleRefundEligibility|null>;
  list(actorId:string,role:AfterSaleRole,query:AfterSaleListQuery):Promise<AfterSalePage>;
  get(actorId:string,role:AfterSaleRole,requestId:string):Promise<AfterSaleRequest|null>;
  getActionReceipt(actorId:string,role:Exclude<AfterSaleRole,"consumer">,requestId:string,key:string):Promise<AfterSaleActionReceipt|null>;
  create(actorId:string,input:AfterSaleCreateInput,fingerprint:string):Promise<{readonly item:AfterSaleRequest;readonly replayed:boolean}>;
  transition(actorId:string,role:AfterSaleRole,requestId:string,input:AfterSaleActionInput,fingerprint:string):Promise<AfterSaleMutationResult>;
  prepareRefund(actorId:string,requestId:string,input:AfterSaleActionInput,fingerprint:string):Promise<AfterSaleRequest>;
  claimRefundCommand(workerId:string,leaseSeconds:number,provider:"stripe"):Promise<RefundCommand|null>;
  completeRefundCommand(commandId:string,workerId:string,attemptCount:number,result:ProviderRefundResult):Promise<RefundCommand>;
  failRefundCommand(commandId:string,workerId:string,attemptCount:number,error:{readonly code:string;readonly message:string;readonly retryable:boolean},retryDelaySeconds:number):Promise<RefundCommand>;
  applyProviderResult(result:ProviderRefundResult):Promise<{readonly applied:boolean;readonly request:AfterSaleRequest|null}>;
  listMessages(actorId:string,role:AfterSaleRole,requestId:string,query:AfterSaleMessageListQuery):Promise<AfterSaleMessagePage>;
  getMessage(actorId:string,role:AfterSaleRole,requestId:string,messageId:string):Promise<AfterSaleMessage|null>;
  createMessage(actorId:string,role:AfterSaleRole,requestId:string,input:AfterSaleMessageInput,fingerprint:string):Promise<AfterSaleMessageMutationResult>;
  getReadState(actorId:string,role:AfterSaleRole,requestId:string):Promise<AfterSaleMessageReadState|null>;
  listEvidence?(actorId:string,role:AfterSaleRole,requestId:string):Promise<readonly AfterSaleEvidence[]>;
  readEvidence?(actorId:string,role:AfterSaleRole,requestId:string,evidenceId:string):Promise<{readonly item:AfterSaleEvidence;readonly bytes:Uint8Array}|null>;
  uploadEvidence?(actorId:string,role:AfterSaleRole,requestId:string,input:AfterSaleEvidenceUpload,fingerprint:string):Promise<{readonly item:AfterSaleEvidence;readonly replayed:boolean}>;
  listStagedEvidence?(actorId:string,fulfillmentId:string):Promise<readonly AfterSaleStagedEvidence[]>;
  stageEvidence?(actorId:string,fulfillmentId:string,input:AfterSaleEvidenceUpload,fingerprint:string):Promise<{readonly item:AfterSaleStagedEvidence;readonly replayed:boolean}>;
  markRead(actorId:string,role:AfterSaleRole,requestId:string,input:AfterSaleMessageReadInput,fingerprint:string):Promise<AfterSaleMessageReadMutationResult>;
  refundInventorySummary(windowDays:number,pendingSlaMinutes:number):Promise<RefundInventoryOperationsSummary>;
  listRefundInventoryEffects(query:RefundInventoryOperationsQuery):Promise<RefundInventoryOperationsPage>;
  refundInventoryEffectDetail(refundId:string):Promise<RefundInventoryEffectDetail|null>;
  createRefundInventoryCompensation(actorId:string,refundId:string,input:RefundInventoryCompensationInput,fingerprint:string):Promise<RefundInventoryCompensation>;
  transitionRefundInventoryCompensation(actorId:string,id:string,input:RefundInventoryCompensationActionInput,fingerprint:string):Promise<RefundInventoryCompensation>;
  getRefundInventoryCompensationReceipt(actorId:string,refundId:string,key:string):Promise<RefundInventoryCompensationReceipt|null>;
}

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const TYPES=new Set<AfterSaleType>(["cancel_refund","refund_only","return_refund","exchange","reship"]);
const STATUSES=new Set<AfterSaleStatus>(["pending_merchant","awaiting_consumer","merchant_rejected","pending_platform","awaiting_consumer_return","return_in_transit","inspecting_return","approved_pending_refund","replacement_pending","replacement_shipped","refund_processing","refund_failed","refund_confirmed","resolved","rejected","withdrawn"]);
function object(value:unknown):Readonly<Record<string,unknown>>{return value&&typeof value==="object"&&!Array.isArray(value)?value as Readonly<Record<string,unknown>>:{};}
function text(value:unknown,max:number):string{const result=String(value??"").trim();if(result.length>max)throw afterSaleError("输入内容过长",400,"AFTER_SALE_INPUT_INVALID");return result;}
export function afterSaleError(message:string,statusCode=400,code="AFTER_SALE_INPUT_INVALID"):Error{return Object.assign(new Error(message),{statusCode,code,expose:true});}
export function requireAfterSaleRefundAmount(eligibility: AfterSaleRefundEligibility): number {
  const messages: Record<AfterSaleRefundBlockReason, string> = {
    AFTER_SALE_INELIGIBLE: "当前订单状态暂不可申请退款售后",
    AFTER_SALE_ALREADY_ACTIVE: "该订单商品已有处理中的售后，请继续处理原申请",
    PAYMENT_SOURCE_NOT_FOUND: "尚无可核实的成功支付记录，请刷新订单状态",
    REFUND_PAYMENT_AMBIGUOUS: "订单存在多笔成功支付记录，请先核对支付归属",
    REFUND_FULFILLMENT_BINDING_CONFLICT: "退款金额或币种归属异常，请先核对订单",
    AFTER_SALE_NO_REFUNDABLE_AMOUNT: "当前订单商品已无剩余可申请退款金额",
  };
  if (eligibility.reason) throw afterSaleError(messages[eligibility.reason], 409, eligibility.reason);
  if (!eligibility.eligible || eligibility.available_amount == null || eligibility.available_amount <= 0) {
    throw afterSaleError(messages.AFTER_SALE_NO_REFUNDABLE_AMOUNT, 409, "AFTER_SALE_NO_REFUNDABLE_AMOUNT");
  }
  return eligibility.available_amount;
}
export function requireAfterSaleUuid(value:unknown,label="资源"):string{const id=String(value||"").trim().toLowerCase();if(!UUID.test(id))throw afterSaleError(`${label}标识无效`,400,"INVALID_RESOURCE_ID");return id;}
export function normalizeAfterSaleEvidenceUpload(fileName:unknown,contentType:unknown,bytes:Uint8Array,idempotencyKey:unknown):AfterSaleEvidenceUpload{
  const name=String(fileName??"").trim(),type=String(contentType??"") as AfterSaleEvidenceContentType,key=requireAfterSaleUuid(idempotencyKey,"幂等键");
  const hasControl=Array.from(name).some(character=>(character.codePointAt(0)??0)<32);
  if(!name||name.length>120||hasControl||/[\\/]/u.test(name)||!Object.hasOwn(afterSaleEvidenceTypes,type)||!(bytes instanceof Uint8Array)||bytes.byteLength<16||bytes.byteLength>8*1024*1024)throw afterSaleError("售后凭证必须是 16 字节至 8 MB 的 JPG、PNG 或 WebP 图片",413,"AFTER_SALE_EVIDENCE_INVALID");
  const valid=type==="image/png"?Buffer.from(bytes).subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):type==="image/jpeg"?(bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217):(Buffer.from(bytes).toString("ascii",0,4)==="RIFF"&&Buffer.from(bytes).toString("ascii",8,12)==="WEBP");
  if(!valid)throw afterSaleError("图片内容与文件类型不一致",422,"AFTER_SALE_EVIDENCE_FORMAT_INVALID");
  const sha256=createHash("sha256").update(bytes).digest("hex");
  return{fileName:name,contentType:type,byteLength:bytes.byteLength,sha256,bytes,idempotencyKey:key};
}
export function requireAfterSaleStatus(value:unknown):AfterSaleStatus|"all"{const status=String(value||"all") as AfterSaleStatus|"all";if(status!=="all"&&!STATUSES.has(status))throw afterSaleError("售后状态筛选不正确",400,"AFTER_SALE_STATUS_INVALID");return status;}
// A reason filter is appended only when set, so cursors issued before the filter existed stay valid.
function afterSaleListScopeHash(actorId:string,role:AfterSaleRole,status:AfterSaleStatus|"all",orderId:string|null,reasonCode:string|null=null):string{return createHash("sha256").update(`after-sale-list:${actorId}:${role}:${status}:${orderId??"all"}${reasonCode?`:reason=${reasonCode}`:""}`).digest("hex").slice(0,24);}
function afterSaleListTimestamp(value:unknown):string{const result=String(value??"").trim();if(result.length>80||!Number.isFinite(new Date(result).getTime()))throw afterSaleError("售后分页游标时间无效",400,"AFTER_SALE_CURSOR_INVALID");return result;}
export function normalizeAfterSaleListLimit(value:unknown):number{if(value==null||value==="")return 20;const result=Number(value);if(!Number.isInteger(result)||result<1||result>50)throw afterSaleError("售后分页大小必须为 1 至 50",400,"AFTER_SALE_PAGE_LIMIT_INVALID");return result;}
export function encodeAfterSaleListCursor(at:unknown,id:unknown,actorId:string,role:AfterSaleRole,status:AfterSaleStatus|"all",orderId:string|null,reasonCode:string|null=null):string{const cursorAt=afterSaleListTimestamp(at),cursorId=requireAfterSaleUuid(id,"售后单");return Buffer.from(JSON.stringify({v:1,at:cursorAt,id:cursorId,scope:afterSaleListScopeHash(actorId,role,status,orderId,reasonCode)})).toString("base64url");}
export function decodeAfterSaleListCursor(value:unknown,actorId:string,role:AfterSaleRole,status:AfterSaleStatus|"all",orderId:string|null,reasonCode:string|null=null):AfterSaleListCursor|null{if(value==null||value==="")return null;try{const parsed=JSON.parse(Buffer.from(String(value),"base64url").toString("utf8")) as Record<string,unknown>,at=afterSaleListTimestamp(parsed.at),id=String(parsed.id??"").trim().toLowerCase();if(parsed.v!==1||parsed.scope!==afterSaleListScopeHash(actorId,role,status,orderId,reasonCode)||!UUID.test(id))throw new Error("invalid");return{at,id};}catch{throw afterSaleError("售后分页游标无效或与当前账号、角色、筛选条件不匹配",400,"AFTER_SALE_CURSOR_INVALID");}}
export function normalizeAfterSaleListQuery(input:{readonly status:unknown;readonly orderId:unknown;readonly reasonCode?:unknown;readonly cursor:unknown;readonly limit:unknown},actorId:string,role:AfterSaleRole):AfterSaleListQuery{const status=requireAfterSaleStatus(input.status),orderId=input.orderId?requireAfterSaleUuid(input.orderId,"订单"):null,reasonCode=normalizeAfterSaleReasonFilter(input.reasonCode);return{status,orderId,...(reasonCode?{reasonCode}:{}),cursor:decodeAfterSaleListCursor(input.cursor,actorId,role,status,orderId,reasonCode),limit:normalizeAfterSaleListLimit(input.limit)};}
function normalizeAfterSaleReasonFilter(value:unknown):string|null{if(value==null||value==="")return null;const code=String(value).trim();if(!/^[a-z][a-z0-9_]{0,39}$/u.test(code))throw afterSaleError("售后原因筛选无效",400,"AFTER_SALE_REASON_FILTER_INVALID");return code;}
function afterSaleMessageListScopeHash(actorId:string,role:AfterSaleRole,requestId:string):string{return createHash("sha256").update(`after-sale-message-list:${actorId}:${role}:${requestId}`).digest("hex").slice(0,24);}
export function normalizeAfterSaleMessageListLimit(value:unknown):number{if(value==null||value==="")return 20;const result=Number(value);if(!Number.isInteger(result)||result<1||result>50)throw afterSaleError("售后消息分页大小必须为 1 至 50",400,"AFTER_SALE_MESSAGE_PAGE_LIMIT_INVALID");return result;}
export function encodeAfterSaleMessageListCursor(at:unknown,id:unknown,actorId:string,role:AfterSaleRole,requestId:string):string{const cursorAt=afterSaleListTimestamp(at),cursorId=requireAfterSaleUuid(id,"售后消息"),scopeRequestId=requireAfterSaleUuid(requestId,"售后单");return Buffer.from(JSON.stringify({v:1,at:cursorAt,id:cursorId,scope:afterSaleMessageListScopeHash(actorId,role,scopeRequestId)})).toString("base64url");}
export function decodeAfterSaleMessageListCursor(value:unknown,actorId:string,role:AfterSaleRole,requestId:string):AfterSaleMessageListCursor|null{if(value==null||value==="")return null;const scopeRequestId=requireAfterSaleUuid(requestId,"售后单");try{const parsed=JSON.parse(Buffer.from(String(value),"base64url").toString("utf8")) as Record<string,unknown>,at=afterSaleListTimestamp(parsed.at),id=String(parsed.id??"").trim().toLowerCase();if(parsed.v!==1||parsed.scope!==afterSaleMessageListScopeHash(actorId,role,scopeRequestId)||!UUID.test(id))throw new Error("invalid");return{at,id};}catch{throw afterSaleError("售后消息分页游标无效或与当前账号、角色、售后单不匹配",400,"AFTER_SALE_MESSAGE_CURSOR_INVALID");}}
export function normalizeAfterSaleMessageListQuery(input:{readonly cursor:unknown;readonly limit:unknown},actorId:string,role:AfterSaleRole,requestId:string):AfterSaleMessageListQuery{return{cursor:decodeAfterSaleMessageListCursor(input.cursor,actorId,role,requestId),limit:normalizeAfterSaleMessageListLimit(input.limit)};}
const REFUND_INVENTORY_OUTCOMES=new Set<RefundInventoryOperationsOutcome>(["all","restored","no_action","reconciliation"]);
const REFUND_INVENTORY_REMEDIATIONS=new Set<RefundInventoryRemediationFilter>(["all","unrequested","pending","approved","retryable","blocked","overdue_pending"]);
function refundInventoryTimestamp(value:unknown):string{const result=String(value??"").trim();if(result.length>80||!Number.isFinite(new Date(result).getTime()))throw afterSaleError("退款库存分页游标时间无效",400,"REFUND_INVENTORY_CURSOR_INVALID");return result;}
function refundInventoryOutcome(value:unknown):RefundInventoryOperationsOutcome{const result=String(value??"all").trim().toLowerCase() as RefundInventoryOperationsOutcome;if(!REFUND_INVENTORY_OUTCOMES.has(result))throw afterSaleError("退款库存结果筛选无效",400,"REFUND_INVENTORY_OUTCOME_INVALID");return result;}
function refundInventoryRemediation(value:unknown):RefundInventoryRemediationFilter{const result=String(value??"all").trim().toLowerCase() as RefundInventoryRemediationFilter;if(!REFUND_INVENTORY_REMEDIATIONS.has(result))throw afterSaleError("退款库存处置状态筛选无效",400,"REFUND_INVENTORY_REMEDIATION_INVALID");return result;}
export function normalizeRefundInventoryPendingSlaMinutes(value:unknown):number{if(value==null||value==="")return 60;const result=Number(value);if(!Number.isInteger(result)||result<1||result>1440)throw afterSaleError("退款库存待复核 SLA 必须为 1 至 1440 分钟",400,"REFUND_INVENTORY_PENDING_SLA_INVALID");return result;}
function refundInventoryScopeHash(actorId:string,outcome:RefundInventoryOperationsOutcome,remediation:RefundInventoryRemediationFilter,pendingSlaMinutes:number):string{return createHash("sha256").update(`refund-inventory-operations:${actorId}:${outcome}:${remediation}:${pendingSlaMinutes}`).digest("hex").slice(0,24);}
export function encodeRefundInventoryOperationsCursor(at:unknown,id:unknown,asOf:unknown,actorId:string,outcomeValue:unknown,remediationValue:unknown="all",pendingSlaMinutesValue:unknown=60):string{const outcome=refundInventoryOutcome(outcomeValue),remediation=refundInventoryRemediation(remediationValue),pendingSlaMinutes=normalizeRefundInventoryPendingSlaMinutes(pendingSlaMinutesValue);return Buffer.from(JSON.stringify({v:3,at:refundInventoryTimestamp(at),id:requireAfterSaleUuid(id,"退款记录"),as_of:refundInventoryTimestamp(asOf),scope:refundInventoryScopeHash(requireAfterSaleUuid(actorId,"管理员账号"),outcome,remediation,pendingSlaMinutes)})).toString("base64url");}
export function decodeRefundInventoryOperationsCursor(value:unknown,actorId:string,outcomeValue:unknown,remediationValue:unknown="all",pendingSlaMinutesValue:unknown=60):RefundInventoryOperationsCursor|null{if(value==null||value==="")return null;const outcome=refundInventoryOutcome(outcomeValue),remediation=refundInventoryRemediation(remediationValue),pendingSlaMinutes=normalizeRefundInventoryPendingSlaMinutes(pendingSlaMinutesValue),scopeActor=requireAfterSaleUuid(actorId,"管理员账号");try{const parsed=JSON.parse(Buffer.from(String(value),"base64url").toString("utf8")) as Record<string,unknown>,id=String(parsed.id??"").trim().toLowerCase();if(parsed.v!==3||parsed.scope!==refundInventoryScopeHash(scopeActor,outcome,remediation,pendingSlaMinutes)||!UUID.test(id))throw new Error("invalid");return{at:refundInventoryTimestamp(parsed.at),id,asOf:refundInventoryTimestamp(parsed.as_of)};}catch{throw afterSaleError("退款库存分页游标无效或与当前管理员、结果、处置筛选、SLA 阈值不匹配",400,"REFUND_INVENTORY_CURSOR_INVALID");}}
export function normalizeRefundInventoryOperationsLimit(value:unknown):number{if(value==null||value==="")return 20;const result=Number(value);if(!Number.isInteger(result)||result<1||result>50)throw afterSaleError("退款库存分页大小必须为 1 至 50",400,"REFUND_INVENTORY_PAGE_LIMIT_INVALID");return result;}
export function normalizeRefundInventoryOperationsQuery(input:{readonly outcome:unknown;readonly remediation?:unknown;readonly pendingSlaMinutes?:unknown;readonly cursor:unknown;readonly limit:unknown},actorId:string):RefundInventoryOperationsQuery{const outcome=refundInventoryOutcome(input.outcome),remediation=refundInventoryRemediation(input.remediation),pendingSlaMinutes=normalizeRefundInventoryPendingSlaMinutes(input.pendingSlaMinutes),scopeActor=requireAfterSaleUuid(actorId,"管理员账号");return{actorId:scopeActor,outcome,remediation,pendingSlaMinutes,cursor:decodeRefundInventoryOperationsCursor(input.cursor,scopeActor,outcome,remediation,pendingSlaMinutes),limit:normalizeRefundInventoryOperationsLimit(input.limit)};}
export function normalizeRefundInventoryWindowDays(value:unknown):number{if(value==null||value==="")return 30;const result=Number(value);if(!Number.isInteger(result)||result<1||result>90)throw afterSaleError("退款库存统计窗口必须为 1 至 90 天",400,"REFUND_INVENTORY_WINDOW_INVALID");return result;}
export function normalizeRefundInventoryCompensation(value:unknown):RefundInventoryCompensationInput{const body=object(value),source=body.orderItemIds??body.order_item_ids,reason=text(body.reason,500);if(!Array.isArray(source)||source.length<1||source.length>REFUND_INVENTORY_MAX_ITEMS||reason.length<8)throw afterSaleError("库存补偿必须选择 1 至 50 个订单项并填写至少 8 个字符的核对原因",400,"REFUND_INVENTORY_COMPENSATION_INPUT_INVALID");const orderItemIds=source.map(item=>requireAfterSaleUuid(item,"订单项")).sort(),unique=[...new Set(orderItemIds)];if(unique.length!==orderItemIds.length)throw afterSaleError("库存补偿订单项不能重复",400,"REFUND_INVENTORY_COMPENSATION_INPUT_INVALID");return{orderItemIds:unique,reason,idempotencyKey:requireAfterSaleUuid(body.idempotencyKey??body.idempotency_key,"幂等键")};}
export function normalizeRefundInventoryCompensationAction(value:unknown):RefundInventoryCompensationActionInput{const body=object(value),action=String(body.action??"") as RefundInventoryCompensationActionInput["action"],note=text(body.note,500);if(!["approve","reject"].includes(action)||note.length<8)throw afterSaleError("库存补偿复核动作无效或说明少于 8 个字符",400,"REFUND_INVENTORY_COMPENSATION_ACTION_INVALID");return{action,note,idempotencyKey:requireAfterSaleUuid(body.idempotencyKey??body.idempotency_key,"幂等键")};}
function afterSaleMutationKey(body:Readonly<Record<string,unknown>>,headerValue:unknown):string{const bodyKey=String(body.idempotencyKey??body.idempotency_key??"").trim().toLowerCase(),rawHeader=Array.isArray(headerValue)?headerValue[0]:headerValue,headerKey=String(rawHeader??"").trim().toLowerCase();if(!UUID.test(bodyKey)||bodyKey!==headerKey)throw afterSaleError("售后请求头与请求体的幂等键无效或不一致",400,"AFTER_SALE_IDEMPOTENCY_KEY_MISMATCH");return bodyKey;}
function normalizeStagedEvidenceIds(value:unknown):readonly string[]{
  if(value===undefined||value===null)return [];
  if(!Array.isArray(value))throw afterSaleError("图片凭证列表格式无效",400,"AFTER_SALE_EVIDENCE_INVALID");
  if(value.length>AFTER_SALE_EVIDENCE_MAX_COUNT)throw afterSaleError(`最多可附带 ${AFTER_SALE_EVIDENCE_MAX_COUNT} 张图片凭证`,400,"AFTER_SALE_EVIDENCE_LIMIT_EXCEEDED");
  const ids=value.map(item=>requireAfterSaleUuid(item,"图片凭证"));
  if(new Set(ids).size!==ids.length)throw afterSaleError("请勿重复提交相同的图片凭证",400,"AFTER_SALE_EVIDENCE_INVALID");
  return ids;
}
function stripReservedEvidenceKeys(value:Readonly<Record<string,unknown>>):Readonly<Record<string,unknown>>{if(!Object.prototype.hasOwnProperty.call(value,"_awaiting_initial_evidence"))return value;const clean:Record<string,unknown>={};for(const [k,v] of Object.entries(value)){if(k==="_awaiting_initial_evidence")continue;clean[k]=v;}return clean;}
export function normalizeAfterSaleCreate(value:unknown,headerValue:unknown):AfterSaleCreateInput{const body=object(value),requestType=String((body.requestType??body.request_type)||"") as AfterSaleType,reason=text(body.reason,1000),reasonCode=text(body.reasonCode??body.reason_code,80);if(!TYPES.has(requestType)||reason.length<4||!reasonCode)throw afterSaleError("售后类型、原因分类和说明必须完整",400,"AFTER_SALE_INPUT_INVALID");const hasExplicitStaged=Object.prototype.hasOwnProperty.call(body,"stagedEvidenceIds")||Object.prototype.hasOwnProperty.call(body,"staged_evidence_ids");const rawStaged=body.stagedEvidenceIds!==undefined?body.stagedEvidenceIds:body.staged_evidence_ids;const stagedEvidenceIds=normalizeStagedEvidenceIds(rawStaged);return{fulfillmentId:requireAfterSaleUuid(body.fulfillmentId??body.fulfillment_id,"履约单"),requestType,reasonCode,reason,evidence:stripReservedEvidenceKeys(object(body.evidence)),...(stagedEvidenceIds.length>0?{stagedEvidenceIds}:{}),...(hasExplicitStaged?{stagedEvidenceExplicit:true}:{}),idempotencyKey:afterSaleMutationKey(body,headerValue)};}
function validApprovedAmount(value: unknown): value is number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return false;
  const minor = Math.round(value * 100);
  return Number.isSafeInteger(minor) && minor / 100 === value;
}

function normalizeApprovedAmount(value: unknown): number | null {
  if (value == null || value === "") return null;
  if (typeof value === "string") {
    const text = value.trim();
    if (!/^\d+(?:\.\d{1,2})?$/u.test(text)) throw afterSaleError("核准退款金额必须为精确到分的有效金额", 400, "AFTER_SALE_APPROVED_AMOUNT_INVALID");
    value = Number(text);
  }
  if (!validApprovedAmount(value)) throw afterSaleError("核准退款金额必须为精确到分的有效金额", 400, "AFTER_SALE_APPROVED_AMOUNT_INVALID");
  return value;
}

/** Approval belongs to the platform's approve transition, never to evidence, return or refund commands. */
export function assertAfterSaleApprovedAmount(role: AfterSaleRole, input: AfterSaleActionInput, requestedAmount?: number): void {
  if (input.approvedAmount == null) return;
  if (role !== "platform" || input.action !== "approve") throw afterSaleError("只有平台审核通过操作可以设置核准退款金额", 403, "AFTER_SALE_APPROVED_AMOUNT_FORBIDDEN");
  if (!validApprovedAmount(input.approvedAmount) || (requestedAmount !== undefined && (!Number.isFinite(requestedAmount) || input.approvedAmount > requestedAmount))) {
    throw afterSaleError("核准退款金额无效或超过申请金额", 400, "AFTER_SALE_APPROVED_AMOUNT_INVALID");
  }
}

export function normalizeAfterSaleAction(value:unknown,headerValue:unknown):AfterSaleActionInput{const body=object(value),approved=body.approvedAmount??body.approved_amount;return{action:text(body.action,80),note:text(body.note,1000),evidence:stripReservedEvidenceKeys(object(body.evidence)),logistics:object(body.logistics),approvedAmount:normalizeApprovedAmount(approved),idempotencyKey:afterSaleMutationKey(body,headerValue)};}
export function normalizeRefundCommandWorkerId(value:unknown):string{const result=String(value??"").trim();if(!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/u.test(result))throw afterSaleError("退款命令 Worker 标识无效",500,"REFUND_COMMAND_WORKER_ID_INVALID");return result;}
export function normalizeRefundCommandLeaseSeconds(value:unknown):number{const result=Number(value);if(!Number.isInteger(result)||result<5||result>300)throw afterSaleError("退款命令租约必须为 5 至 300 秒",500,"REFUND_COMMAND_LEASE_INVALID");return result;}
export function normalizeAfterSaleMessage(value:unknown,role:AfterSaleRole,headerValue:unknown):AfterSaleMessageInput{const input=object(value),body=text(input.body,1000),audience=String(input.audience||"participants") as AfterSaleMessageInput["audience"],attachments=Array.isArray(input.attachments)?input.attachments.map(object):[];if(!body||!["participants","merchant_platform","platform_internal"].includes(audience))throw afterSaleError("售后消息内容不正确",400,"AFTER_SALE_MESSAGE_INVALID");if(attachments.length!==0)throw afterSaleError("售后消息附件尚未开放，请发送纯文本消息",409,"AFTER_SALE_MESSAGE_ATTACHMENTS_DISABLED");if(role==="consumer"&&audience!=="participants"||role==="merchant"&&audience==="platform_internal")throw afterSaleError("当前角色不能发送该可见范围的消息",403,"AFTER_SALE_MESSAGE_AUDIENCE_FORBIDDEN");return{body,audience,attachments:[],idempotencyKey:afterSaleMutationKey(input,headerValue)};}
export function normalizeAfterSaleMessageRead(value:unknown,headerValue:unknown):AfterSaleMessageReadInput{const input=object(value);return{messageId:requireAfterSaleUuid(input.messageId??input.message_id,"已读目标消息"),idempotencyKey:afterSaleMutationKey(input,headerValue)};}
function canonical(value:unknown):unknown{if(Array.isArray(value))return value.map(canonical);if(!value||typeof value!=="object")return value;return Object.fromEntries(Object.entries(value).filter(([,v])=>v!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,canonical(v)]));}
export function afterSaleFingerprint(value:unknown):string{return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");}
export function assertAfterSaleAction(
  role:AfterSaleRole,
  status:AfterSaleStatus,
  type:AfterSaleType,
  action:string,
  options?: { readonly directRefundEligible?: boolean; readonly directReturnAddress?: boolean; readonly returnReceived?: boolean },
):AfterSaleStatus{
  const common:Record<string,readonly [readonly AfterSaleStatus[],AfterSaleStatus]>={
    "consumer:withdraw":[["pending_merchant","awaiting_consumer","merchant_rejected","pending_platform"],"withdrawn"],"consumer:supplement":[["awaiting_consumer"],"pending_merchant"],"consumer:escalate":[["merchant_rejected"],"pending_platform"],"consumer:submit_return":[["awaiting_consumer_return"],"return_in_transit"],"consumer:confirm_resolution":[["replacement_shipped"],"resolved"],
    "merchant:request_evidence":[["pending_merchant"],"awaiting_consumer"],"merchant:reject":[["pending_merchant"],"merchant_rejected"],"merchant:complete":[["replacement_shipped"],"resolved"],"merchant:receive_return":[["return_in_transit"],"inspecting_return"],"merchant:reject_inspection":[["inspecting_return"],"pending_platform"],"merchant:ship_replacement":[["replacement_pending"],"replacement_shipped"],
    "platform:reject":[["pending_platform"],"rejected"],"platform:prepare_refund":[["approved_pending_refund"],"refund_processing"],"platform:retry_refund":[["refund_failed"],"refund_processing"]};
  if(action==="confirm_refund")throw afterSaleError("退款成功只能由已验签的支付渠道结果确认",409,"REFUND_MANUAL_CONFIRMATION_DISABLED");
  if(action==="fail_refund")throw afterSaleError("退款失败只能由已验签的支付渠道结果确认",409,"REFUND_MANUAL_CONFIRMATION_DISABLED");
  if(role==="merchant"&&action==="accept"){
    if(status!=="pending_merchant")throw afterSaleError("售后状态已变化",409,"AFTER_SALE_TRANSITION_CONFLICT");
    if(type==="return_refund")return options?.directReturnAddress?"awaiting_consumer_return":"pending_platform";
    if(["cancel_refund","refund_only"].includes(type))return options?.directRefundEligible?"approved_pending_refund":"pending_platform";
    return "replacement_pending";
  }
  if(role==="merchant"&&action==="approve_inspection"){
    if(status!=="inspecting_return")throw afterSaleError("当前售后状态不允许执行该操作",409,"AFTER_SALE_TRANSITION_CONFLICT");
    return options?.directRefundEligible===false?"pending_platform":"approved_pending_refund";
  }
  if(role==="platform"&&action==="approve"){if(status!=="pending_platform")throw afterSaleError("售后状态已变化",409,"AFTER_SALE_TRANSITION_CONFLICT");return type==="return_refund"&&!options?.returnReceived?"awaiting_consumer_return":["cancel_refund","refund_only","return_refund"].includes(type)?"approved_pending_refund":"replacement_pending";}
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
