export const afterSaleTypes = ["cancel_refund", "refund_only", "return_refund", "exchange", "reship"] as const;
export type AfterSaleType = (typeof afterSaleTypes)[number];
const statuses = ["pending_merchant", "awaiting_consumer", "merchant_rejected", "pending_platform", "awaiting_consumer_return", "return_in_transit", "inspecting_return", "approved_pending_refund", "replacement_pending", "replacement_shipped", "refund_processing", "refund_failed", "refund_confirmed", "resolved", "rejected", "withdrawn"] as const;
const reasons = ["AFTER_SALE_INELIGIBLE", "AFTER_SALE_ALREADY_ACTIVE", "PAYMENT_SOURCE_NOT_FOUND", "REFUND_PAYMENT_AMBIGUOUS", "REFUND_FULFILLMENT_BINDING_CONFLICT", "AFTER_SALE_NO_REFUNDABLE_AMOUNT"] as const;
export type AfterSaleRefundBlockReason = (typeof reasons)[number];
export interface AfterSaleRefundEligibility {
  readonly fulfillment_id: string; readonly order_id: string; readonly currency: string;
  readonly eligible: boolean; readonly reason: AfterSaleRefundBlockReason | null;
  readonly available_amount: number | null; readonly refunded_amount: number | null; readonly pending_refund_amount: number | null;
  readonly active_request_id: string | null; readonly as_of: string;
}
export interface AfterSaleRequest {
  readonly id: string; readonly request_no: string; readonly order_id: string; readonly fulfillment_id: string;
  readonly request_type: AfterSaleType; readonly status: (typeof statuses)[number]; readonly reason: string;
  readonly requested_amount: number; readonly approved_amount: number | null; readonly version: number;
  readonly created_at: string; readonly updated_at: string; readonly response_due_at: string | null;
  readonly store_name: string | null; readonly fulfillment_status: string | null;
  readonly return_due_at: string | null; readonly refund_due_at: string | null;
  readonly refund_confirmed_at: string | null; readonly resolved_at: string | null;
  // The reason category the buyer picked (no_longer_needed, size_mismatch, ...); absent on older records and responses.
  readonly reason_code?: string;
  // Optional Rule-1 & human-readable display metadata populated on enriched responses.
  readonly order_no?: string | null;
  readonly buyer_name?: string | null;
  readonly product_name?: string | null;
  readonly product_image?: string | null;
  readonly return_tracking_carrier?: string | null;
  readonly return_tracking_no?: string | null;
  readonly inspection_note?: string | null;
  readonly replacement_tracking_carrier?: string | null;
  readonly replacement_tracking_no?: string | null;
  readonly merchant_response?: string | null;
  readonly platform_decision?: string | null;
  readonly return_address?: Readonly<Record<string, unknown>> | null;
  readonly is_settled?: boolean;
  readonly direct_refund_eligible?: boolean;
  readonly direct_refund_limit?: number;
}
export interface AfterSaleEvidence { readonly id:string; readonly request_id:string; readonly file_name:string; readonly content_type:"image/jpeg"|"image/png"|"image/webp"; readonly byte_length:number; readonly sha256:string; readonly created_at:string; }
export interface AfterSaleStagedEvidence { readonly id:string; readonly fulfillment_id:string; readonly file_name:string; readonly content_type:"image/jpeg"|"image/png"|"image/webp"; readonly byte_length:number; readonly sha256:string; readonly expires_at:string; readonly created_at:string; }
export interface AfterSaleCreateInput {
  readonly fulfillmentId: string; readonly requestType: AfterSaleType; readonly reason: string; readonly reasonCode?: string; readonly stagedEvidenceIds?: readonly string[];
}
export interface AfterSaleListPage {
  readonly items: readonly AfterSaleRequest[];
  readonly next_cursor: string | null;
}

export type AfterSaleConsumerAction = "withdraw" | "escalate" | "supplement" | "submit_return" | "confirm_resolution";
export interface AfterSaleActionInput { readonly action: AfterSaleConsumerAction; readonly note: string; readonly logistics?: { readonly carrier: string; readonly trackingNo: string }; }
export function normalizeConsumerAction(input: AfterSaleActionInput) {
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (!["withdraw", "escalate", "supplement", "submit_return", "confirm_resolution"].includes(input.action) || note.length < 4 || note.length > 1000) throw new AfterSaleClientError("AFTER_SALE_INPUT_INVALID", "请填写至少四个字的处理说明。");
  const carrier = input.logistics?.carrier.trim() ?? "", trackingNo = input.logistics?.trackingNo.trim() ?? "";
  if (input.action === "submit_return" && (!carrier || carrier.length > 80 || trackingNo.length < 5 || trackingNo.length > 100)) throw new AfterSaleClientError("AFTER_SALE_INPUT_INVALID", "请填写有效的物流公司和运单号。");
  return { action: input.action, note, evidence: {}, logistics: input.action === "submit_return" ? { carrier, trackingNo } : undefined };
}
export interface AfterSaleMessageAttachment { readonly url?: string; readonly image_url?: string; readonly file_name?: string; readonly name?: string; readonly label?: string; }
export interface AfterSaleMessage { readonly id: string; readonly request_id: string; readonly sender_role: "consumer" | "merchant" | "platform"; readonly body: string; readonly attachments?: readonly AfterSaleMessageAttachment[]; readonly created_at: string; }
function decodeMessageAttachment(value: unknown): AfterSaleMessageAttachment {
  if (typeof value === "string" && value.trim()) return { url: value.trim() };
  const entry = record(value);
  const url = typeof entry.url === "string" && entry.url.trim() ? entry.url.trim() : typeof entry.image_url === "string" && entry.image_url.trim() ? entry.image_url.trim() : undefined;
  const file_name = typeof entry.file_name === "string" && entry.file_name.trim() ? entry.file_name.trim() : typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : undefined;
  const label = typeof entry.label === "string" && entry.label.trim() ? entry.label.trim() : undefined;
  if (!url && !file_name && !label) throw invalid();
  return { ...(url ? { url } : {}), ...(file_name ? { file_name } : {}), ...(label ? { label } : {}) };
}
export function decodeAfterSaleMessage(value: unknown, requestId: string): AfterSaleMessage {
  const r = record(value);
  if (r.request_id !== afterSaleId(requestId) || r.audience !== "participants" || !["consumer", "merchant", "platform"].includes(String(r.sender_role)) || !Array.isArray(r.attachments)) throw invalid();
  const attachments = r.attachments.map(decodeMessageAttachment);
  return {
    id: afterSaleId(r.id),
    request_id: afterSaleId(r.request_id),
    sender_role: r.sender_role as AfterSaleMessage["sender_role"],
    body: text(r.body),
    ...(attachments.length > 0 ? { attachments } : {}),
    created_at: date(r.created_at),
  };
}
export class AfterSaleClientError extends Error {
  constructor(readonly code: string, message: string, readonly pending = false, options?: ErrorOptions) { super(message, options); this.name = "AfterSaleClientError"; }
}
export function afterSaleId(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)) throw new AfterSaleClientError("AFTER_SALE_SCOPE_INVALID", "售后资源标识无效，请重新读取订单。");
  return value.toLowerCase();
}
const invalid = () => new AfterSaleClientError("AFTER_SALE_RESPONSE_INVALID", "售后回执与当前请求不一致，请重新读取。");
function record(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid(); return value as Record<string, unknown>; }
function text(value: unknown): string { if (typeof value !== "string" || !value.trim()) throw invalid(); return value; }
function date(value: unknown): string { const result = text(value); if (!Number.isFinite(Date.parse(result))) throw invalid(); return result; }
function money(value: unknown): number { if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !Number.isSafeInteger(Math.round(value * 100)) || Math.round(value * 100) / 100 !== value) throw invalid(); return value; }
function nullableMoney(value: unknown): number | null { return value === null ? null : money(value); }
function nullableDate(value: unknown): string | null { return value == null ? null : date(value); }
export function decodeAfterSaleEvidence(value: unknown, requestId: string): AfterSaleEvidence {
  const r=record(value), request=afterSaleId(r.request_id), contentType=r.content_type;
  if(request!==afterSaleId(requestId)||typeof r.file_name!=="string"||!r.file_name.trim()||r.file_name.length>120
    ||!["image/jpeg","image/png","image/webp"].includes(String(contentType))||!Number.isSafeInteger(r.byte_length)||Number(r.byte_length)<16||Number(r.byte_length)>8*1024*1024
    ||typeof r.sha256!=="string"||!/^[a-f0-9]{64}$/u.test(r.sha256))throw invalid();
  return{id:afterSaleId(r.id),request_id:request,file_name:r.file_name,content_type:contentType as AfterSaleEvidence["content_type"],byte_length:Number(r.byte_length),sha256:r.sha256,created_at:date(r.created_at)};
}
export function decodeAfterSaleStagedEvidence(value: unknown, fulfillmentId: string): AfterSaleStagedEvidence {
  const r=record(value), fulfillment=afterSaleId(r.fulfillment_id), contentType=r.content_type;
  if(fulfillment!==afterSaleId(fulfillmentId)||typeof r.file_name!=="string"||!r.file_name.trim()||r.file_name.length>120
    ||!["image/jpeg","image/png","image/webp"].includes(String(contentType))||!Number.isSafeInteger(r.byte_length)||Number(r.byte_length)<16||Number(r.byte_length)>8*1024*1024
    ||typeof r.sha256!=="string"||!/^[a-f0-9]{64}$/u.test(r.sha256))throw invalid();
  return{id:afterSaleId(r.id),fulfillment_id:fulfillment,file_name:r.file_name,content_type:contentType as AfterSaleStagedEvidence["content_type"],byte_length:Number(r.byte_length),sha256:r.sha256,expires_at:date(r.expires_at),created_at:date(r.created_at)};
}

export function decodeAfterSaleRefundEligibility(value: unknown, orderId: string, fulfillmentId: string): AfterSaleRefundEligibility {
  const r = record(value), order = afterSaleId(r.order_id), fulfillment = afterSaleId(r.fulfillment_id);
  const available = nullableMoney(r.available_amount), refunded = nullableMoney(r.refunded_amount), pending = nullableMoney(r.pending_refund_amount);
  const active = r.active_request_id === null ? null : afterSaleId(r.active_request_id), reason = r.reason;
  if (order !== afterSaleId(orderId) || fulfillment !== afterSaleId(fulfillmentId) || typeof r.currency !== "string" || !/^[A-Z]{3}$/u.test(r.currency)
    || typeof r.eligible !== "boolean" || !(reason === null || reasons.includes(reason as AfterSaleRefundBlockReason))
    || r.eligible !== (reason === null) || (r.eligible && (active !== null || available === null || available <= 0 || refunded === null || pending === null))
    || (reason === "AFTER_SALE_ALREADY_ACTIVE" && active === null)) throw invalid();
  return { order_id: order, fulfillment_id: fulfillment, currency: r.currency, eligible: r.eligible, reason: reason as AfterSaleRefundBlockReason | null,
    available_amount: available, refunded_amount: refunded, pending_refund_amount: pending, active_request_id: active, as_of: date(r.as_of) };
}
export function decodeAfterSaleRequest(value: unknown, orderId: string): AfterSaleRequest {
  const r = record(value), order = afterSaleId(r.order_id);
  if (order !== afterSaleId(orderId) || !afterSaleTypes.includes(r.request_type as AfterSaleType) || !statuses.includes(r.status as AfterSaleRequest["status"])
    || !Number.isSafeInteger(r.version) || Number(r.version) < 1) throw invalid();
  return { id: afterSaleId(r.id), request_no: text(r.request_no), order_id: order, fulfillment_id: afterSaleId(r.fulfillment_id),
    request_type: r.request_type as AfterSaleType, status: r.status as AfterSaleRequest["status"], reason: text(r.reason), requested_amount: money(r.requested_amount),
    approved_amount: nullableMoney(r.approved_amount), version: Number(r.version), created_at: date(r.created_at), updated_at: date(r.updated_at),
    response_due_at: r.response_due_at == null ? null : date(r.response_due_at), store_name: r.store_name == null ? null : text(r.store_name),
    fulfillment_status: r.fulfillment_status == null ? null : text(r.fulfillment_status),
    return_due_at: nullableDate(r.return_due_at), refund_due_at: nullableDate(r.refund_due_at),
    refund_confirmed_at: nullableDate(r.refund_confirmed_at), resolved_at: nullableDate(r.resolved_at),
    ...(typeof r.reason_code === "string" && r.reason_code ? { reason_code: r.reason_code } : {}),
    ...(typeof r.order_no === "string" ? { order_no: r.order_no } : {}),
    ...(typeof r.buyer_name === "string" ? { buyer_name: r.buyer_name } : {}),
    ...(typeof r.product_name === "string" ? { product_name: r.product_name } : {}),
    ...(typeof r.product_image === "string" ? { product_image: r.product_image } : {}),
    ...(typeof r.return_tracking_carrier === "string" ? { return_tracking_carrier: r.return_tracking_carrier } : {}),
    ...(typeof r.return_tracking_no === "string" ? { return_tracking_no: r.return_tracking_no } : {}),
    ...(typeof r.inspection_note === "string" ? { inspection_note: r.inspection_note } : {}),
    ...(typeof r.replacement_tracking_carrier === "string" ? { replacement_tracking_carrier: r.replacement_tracking_carrier } : {}),
    ...(typeof r.replacement_tracking_no === "string" ? { replacement_tracking_no: r.replacement_tracking_no } : {}),
    ...(typeof r.merchant_response === "string" ? { merchant_response: r.merchant_response } : {}),
    ...(typeof r.platform_decision === "string" ? { platform_decision: r.platform_decision } : {}),
    ...(r.return_address && typeof r.return_address === "object" && !Array.isArray(r.return_address) ? { return_address: r.return_address as Readonly<Record<string, unknown>> } : {}),
    ...(typeof r.is_settled === "boolean" ? { is_settled: r.is_settled } : {}),
    ...(typeof r.direct_refund_eligible === "boolean" ? { direct_refund_eligible: r.direct_refund_eligible } : {}),
    ...(typeof r.direct_refund_limit === "number" && Number.isFinite(r.direct_refund_limit) ? { direct_refund_limit: r.direct_refund_limit } : {}) };
}
export function normalizeAfterSaleInput(input: AfterSaleCreateInput) {
  const reason = typeof input.reason === "string" ? input.reason.trim() : "", reasonCode = input.reasonCode ?? "other";
  if (!afterSaleTypes.includes(input.requestType) || reason.length < 4 || reason.length > 1000 || typeof reasonCode !== "string" || !reasonCode.trim() || reasonCode.length > 80) {
    throw new AfterSaleClientError("AFTER_SALE_INPUT_INVALID", "请填写完整的售后类型和至少四个字的原因。");
  }
  const staged = input.stagedEvidenceIds ?? [];
  if (staged.length > 3) {
    throw new AfterSaleClientError("AFTER_SALE_EVIDENCE_LIMIT_EXCEEDED", "最多可附带 3 张图片凭证。");
  }
  const stagedIds = staged.map(item => afterSaleId(item));
  if (new Set(stagedIds).size !== stagedIds.length) {
    throw new AfterSaleClientError("AFTER_SALE_EVIDENCE_INVALID", "请勿重复提交相同的图片凭证。");
  }
  return {
    fulfillmentId: afterSaleId(input.fulfillmentId),
    requestType: input.requestType,
    reasonCode: reasonCode.trim(),
    reason,
    evidence: {},
    ...(input.stagedEvidenceIds !== undefined ? { stagedEvidenceIds: stagedIds } : {}),
  } as const;
}
export function assertRefundEligibility(value: AfterSaleRefundEligibility): void {
  const messages: Record<AfterSaleRefundBlockReason, string> = {
    AFTER_SALE_INELIGIBLE: "当前订单状态不能申请退款，请刷新订单。", AFTER_SALE_ALREADY_ACTIVE: "该店铺订单已有进行中的售后申请，请查看原申请。",
    PAYMENT_SOURCE_NOT_FOUND: "尚未确认有效收款，请刷新支付结果。", REFUND_PAYMENT_AMBIGUOUS: "收款记录需要平台核对，暂不能申请退款。",
    REFUND_FULFILLMENT_BINDING_CONFLICT: "退款记录需要平台核对，暂不能申请退款。", AFTER_SALE_NO_REFUNDABLE_AMOUNT: "该店铺订单已无可申请退款金额。",
  };
  if (!value.eligible) throw new AfterSaleClientError(value.reason ?? "AFTER_SALE_INELIGIBLE", messages[value.reason ?? "AFTER_SALE_INELIGIBLE"]);
}
