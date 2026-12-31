import { afterSaleId, decodeAfterSaleRequest } from "../../../../clients/after-sales/contract";
import type { AfterSalePage, AfterSaleRequest } from "./types";

export type OperationRole = "merchant" | "platform";
export type OperationAction = "accept" | "request_evidence" | "reject" | "receive_return" | "approve_inspection" | "reject_inspection" | "ship_replacement" | "approve" | "prepare_refund" | "retry_refund";
export interface OperationReturnAddress {
  readonly recipient: string;
  readonly phone: string;
  readonly province?: string;
  readonly city?: string;
  readonly district?: string;
  readonly detail: string;
}
export interface OperationInput {
  readonly action: OperationAction;
  readonly note: string;
  readonly approvedAmount: string;
  readonly carrier: string;
  readonly trackingNo: string;
  readonly returnAddress?: OperationReturnAddress | null;
}
export interface OperationCommand {
  readonly action: OperationAction;
  readonly note: string;
  readonly evidence: Readonly<{ return_address?: OperationReturnAddress }> | Readonly<Record<string, never>>;
  readonly logistics: Readonly<{ carrier: string; trackingNo: string }> | Readonly<Record<string, never>>;
  readonly approvedAmount: number | null;
}
export interface OperationProof { readonly idempotency_key: string; readonly request_id: string; readonly request_fingerprint: string; readonly kind: "transition" | "refund_command"; readonly created_at: string; }
function invalid(message = "售后操作回执与原操作不一致，请保留原操作后重读。") { return new Error(message); }
function record(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid(); return value as Record<string, unknown>; }
export function operationActions(role: OperationRole, row: AfterSaleRequest): readonly OperationAction[] {
  if (role === "merchant") {
    if (row.status === "pending_merchant") return ["accept", "request_evidence", "reject"];
    if (row.status === "return_in_transit") return ["receive_return"];
    if (row.status === "inspecting_return") return ["approve_inspection", "reject_inspection"];
    return row.status === "replacement_pending" ? ["ship_replacement"] : [];
  }
  if (row.status === "pending_platform") return ["approve", "reject"];
  if (row.status === "approved_pending_refund") return ["prepare_refund"];
  return row.status === "refund_failed" ? ["retry_refund"] : [];
}
export function normalizeOperationCommand(role: OperationRole, original: AfterSaleRequest, input: OperationInput): OperationCommand {
  if (!operationActions(role, original).includes(input.action)) throw invalid("当前售后状态不允许此操作，请重新读取。");
  const note = input.note.trim(), minimum = input.action === "reject" || input.action === "request_evidence" ? 4 : 1;
  if (note.length < minimum || note.length > 1000) throw invalid(`请填写 ${minimum} 至 1000 个字符的操作说明。`);
  const isNonMonetaryType = original.request_type === "exchange" || original.request_type === "reship";
  let approvedAmount: number | null = null;
  if (input.action === "approve" && !isNonMonetaryType) {
    const raw = input.approvedAmount.trim(); approvedAmount = Number(raw);
    if (!/^\d+(?:\.\d{1,2})?$/u.test(raw) || !Number.isSafeInteger(Math.round(approvedAmount * 100)) || Math.round(approvedAmount * 100) / 100 !== approvedAmount || approvedAmount > original.requested_amount) throw invalid("核准金额必须精确到分，且不能超过申请金额。");
  }
  if (input.action === "ship_replacement") {
    const carrier = input.carrier.trim(), trackingNo = input.trackingNo.trim();
    if (!carrier || carrier.length > 100 || trackingNo.length < 5 || trackingNo.length > 120) throw invalid("请填写有效的物流公司和 5 至 120 个字符的运单号。");
    return { action: input.action, note, approvedAmount, evidence: {}, logistics: { carrier, trackingNo } };
  }
  const shouldUseReturnAddress = original.request_type === "return_refund" && (input.action === "accept" || input.action === "approve") && input.returnAddress;
  if (shouldUseReturnAddress) {
    const recipient = input.returnAddress.recipient.trim();
    const phone = input.returnAddress.phone.trim();
    const detail = input.returnAddress.detail.trim();
    const province = (input.returnAddress.province ?? "").trim();
    const city = (input.returnAddress.city ?? "").trim();
    const district = (input.returnAddress.district ?? "").trim();
    if (recipient || phone || detail || province || city || district) {
      if (!recipient || !phone || detail.length < 3) {
        throw invalid("请填写完整的退货收件人、联系电话和详细地址。");
      }
      const cleanAddr: OperationReturnAddress = {
        recipient,
        phone,
        ...(province ? { province } : {}),
        ...(city ? { city } : {}),
        ...(district ? { district } : {}),
        detail,
      };
      return { action: input.action, note, approvedAmount, evidence: { return_address: cleanAddr }, logistics: {} };
    }
  }
  return { action: input.action, note, approvedAmount, evidence: {}, logistics: {} };
}
export function decodeOperationRequest(value: unknown, id?: string): AfterSaleRequest {
  const row = record(value), base = decodeAfterSaleRequest(row, afterSaleId(row.order_id));
  if (id !== undefined && base.id !== afterSaleId(id) || Date.parse(base.updated_at) < Date.parse(base.created_at) || base.approved_amount !== null && base.approved_amount > base.requested_amount) throw invalid();
  const paymentRefunds = Array.isArray(row.payment_refunds)
    ? row.payment_refunds
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map(entry => ({ provider: typeof entry.provider === "string" ? entry.provider : null }))
    : undefined;
  return {
    ...base,
    ...(typeof row.payment_provider === "string" ? { payment_provider: row.payment_provider } : {}),
    ...(typeof row.refund_provider === "string" ? { refund_provider: row.refund_provider } : {}),
    ...(typeof row.payment_channel === "string" ? { payment_channel: row.payment_channel } : {}),
    ...(paymentRefunds ? { payment_refunds: paymentRefunds } : {}),
  };
}
export function operationCursor(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,2000}$/u.test(value)) throw invalid("售后分页游标无效，请重新读取首页。");
  return value;
}
export function decodeOperationPage(value: unknown, cursor: string | null): AfterSalePage {
  const row = record(value);
  if (!Array.isArray(row.items) || row.items.length > 20 || row.next_cursor === undefined) throw invalid("售后队列分页回执无效。");
  const items = row.items.map(item => decodeOperationRequest(item)), next_cursor = operationCursor(row.next_cursor);
  if (new Set(items.map(item => item.id)).size !== items.length || next_cursor !== null && (next_cursor === cursor || items.length === 0)) throw invalid("售后队列分页回执无效。");
  return { items, next_cursor };
}
function assertSameRequest(original: AfterSaleRequest, received: AfterSaleRequest): void {
  for (const field of ["id", "request_no", "order_id", "fulfillment_id", "request_type", "reason", "requested_amount", "created_at"] as const) if (received[field] !== original[field]) throw invalid();
}
export function assertOperationReceipt(original: AfterSaleRequest, receipt: AfterSaleRequest): void {
  assertSameRequest(original, receipt);
  if (receipt.version <= original.version || Date.parse(receipt.updated_at) < Date.parse(original.updated_at)) throw invalid("售后操作尚无更新回执，请保留原操作后重读。");
}
export function decodeOperationProof(value: unknown): OperationProof {
  const row = record(value);
  if (typeof row.request_fingerprint !== "string" || !/^[a-f0-9]{64}$/u.test(row.request_fingerprint) || row.kind !== "transition" && row.kind !== "refund_command" || typeof row.created_at !== "string" || !Number.isFinite(Date.parse(row.created_at))) throw invalid("售后操作证明无效，请保留原操作后重读。");
  return { idempotency_key: afterSaleId(row.idempotency_key), request_id: afterSaleId(row.request_id), request_fingerprint: row.request_fingerprint, kind: row.kind, created_at: row.created_at };
}
export function assertOperationProof(proof: OperationProof, id: string, key: string, fingerprint: string, command: OperationCommand): void {
  const kind = command.action === "prepare_refund" || command.action === "retry_refund" ? "refund_command" : "transition";
  if (proof.request_id !== afterSaleId(id) || proof.idempotency_key !== afterSaleId(key) || proof.request_fingerprint !== fingerprint || proof.kind !== kind) throw invalid("售后操作证明与原操作不一致，请保留原操作后重读。");
}
export function assertOperationAuthority(original: AfterSaleRequest, receipt: AfterSaleRequest | null, proof: OperationProof, authority: AfterSaleRequest): void {
  assertOperationReceipt(original, authority);
  if (proof.request_id !== original.id || Date.parse(authority.updated_at) < Date.parse(proof.created_at)) throw invalid("售后详情尚未包含本次操作，请仅重新读取结果。");
  if (receipt) {
    assertOperationReceipt(original, receipt);
    if (authority.version < receipt.version || Date.parse(authority.updated_at) < Date.parse(receipt.updated_at) || authority.version === receipt.version && (authority.status !== receipt.status || authority.approved_amount !== receipt.approved_amount)) throw invalid("售后详情尚未包含本次操作，请仅重新读取结果。");
  }
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, canonical(entry)]));
}
export async function operationFingerprint(role: OperationRole, id: string, command: OperationCommand, key: string): Promise<string> {
  const payload = canonical({ id: afterSaleId(id), requested: role, ...command, idempotencyKey: afterSaleId(key) });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(payload)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
