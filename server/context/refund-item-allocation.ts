import { createHash } from "node:crypto";
import { afterSaleError, requireAfterSaleUuid } from "./after-sales.ts";

export interface RefundItemAllocationLine { readonly orderItemId: string; readonly amountMinor: number }
export interface RefundItemAllocationInput {
  readonly sourceFingerprint: string; readonly items: readonly RefundItemAllocationLine[];
  readonly reason: string; readonly evidenceRef: string; readonly idempotencyKey: string;
}
export interface RefundItemAllocationReview { readonly decision: "approve" | "reject"; readonly note: string; readonly idempotencyKey: string }
export interface RefundItemAllocationSource {
  readonly refundId: string; readonly afterSaleId: string; readonly orderId: string; readonly fulfillmentId: string; readonly paymentId: string;
  readonly currency: string; readonly provider: string; readonly paymentAmountMinor: number; readonly amountMinor: number; readonly inventoryFingerprint: string;
  readonly items: readonly { readonly orderItemId: string; readonly lineTotalMinor: number }[];
}
export interface RefundItemAllocationProposal {
  readonly id: string; readonly refundId: string; readonly source: RefundItemAllocationSource; readonly sourceFingerprint: string;
  readonly items: readonly RefundItemAllocationLine[]; readonly reason: string; readonly evidenceRef: string;
  readonly requestedBy: string; readonly reviewedBy: string | null; readonly status: "pending" | "approved" | "rejected";
  readonly reviewNote: string | null; readonly createdAt: string; readonly reviewedAt: string | null;
}
export interface RefundItemAllocationRepository {
  readRefund(refundId: string): Promise<{ source: RefundItemAllocationSource; sourceFingerprint: string; proposals: readonly RefundItemAllocationProposal[] }>;
  get(id: string): Promise<RefundItemAllocationProposal>;
  propose(actorId: string, refundId: string, input: RefundItemAllocationInput): Promise<{ item: RefundItemAllocationProposal; replayed: boolean }>;
  review(actorId: string, id: string, input: RefundItemAllocationReview): Promise<{ item: RefundItemAllocationProposal; replayed: boolean }>;
}
export const allocationError = (message: string, code: string, status = 409) => afterSaleError(message, status, code);
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, canonical(entry)]));
  return value;
}
export const allocationFingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw allocationError("金额分配参数无效", "REFUND_ALLOCATION_INPUT_INVALID", 400);
  return value as Record<string, unknown>;
}
function note(value: unknown, max: number): string {
  if (typeof value !== "string" || value.trim().length < 8 || value.trim().length > max) throw allocationError("请提供完整的金额分配说明与证据引用", "REFUND_ALLOCATION_INPUT_INVALID", 400);
  return value.trim();
}
function key(body: Record<string, unknown>, header: unknown): string {
  const result = requireAfterSaleUuid(header, "幂等请求");
  if (requireAfterSaleUuid(body.idempotency_key, "幂等请求") !== result) throw allocationError("请求头与正文幂等标识不一致", "REFUND_ALLOCATION_INPUT_INVALID", 400);
  return result;
}
export function normalizeRefundItemAllocation(body: unknown, header: unknown): RefundItemAllocationInput {
  const r = record(body);
  if (typeof r.sourceFingerprint !== "string" || !/^[a-f0-9]{64}$/u.test(r.sourceFingerprint) || !Array.isArray(r.items) || r.items.length < 2 || r.items.length > 100) throw allocationError("请重新读取退款范围并逐项填写金额", "REFUND_ALLOCATION_INPUT_INVALID", 400);
  const items = r.items.map(value => {
    const item = record(value);
    if (typeof item.amountMinor !== "number" || !Number.isSafeInteger(item.amountMinor) || item.amountMinor < 0) throw allocationError("逐项金额必须为非负整数分", "REFUND_ALLOCATION_INPUT_INVALID", 400);
    return { orderItemId: requireAfterSaleUuid(item.orderItemId, "订单项"), amountMinor: item.amountMinor };
  }).sort((a, b) => a.orderItemId.localeCompare(b.orderItemId));
  if (new Set(items.map(item => item.orderItemId)).size !== items.length) throw allocationError("订单项不能重复", "REFUND_ALLOCATION_INPUT_INVALID", 400);
  return { sourceFingerprint: r.sourceFingerprint, items, reason: note(r.reason, 1000), evidenceRef: note(r.evidenceRef, 200), idempotencyKey: key(r, header) };
}
export function normalizeRefundItemAllocationReview(body: unknown, header: unknown): RefundItemAllocationReview {
  const r = record(body);
  if (r.decision !== "approve" && r.decision !== "reject") throw allocationError("金额分配复核动作无效", "REFUND_ALLOCATION_INPUT_INVALID", 400);
  return { decision: r.decision, note: note(r.note, 1000), idempotencyKey: key(r, header) };
}
export function assertAllocationLines(source: RefundItemAllocationSource, items: readonly RefundItemAllocationLine[]) {
  const amounts = new Map(items.map(item => [item.orderItemId, item.amountMinor]));
  const total = items.reduce((sum, item) => sum + item.amountMinor, 0);
  if (items.length !== source.items.length || amounts.size !== items.length || !Number.isSafeInteger(total) || total !== source.amountMinor
    || items.some(item => !Number.isSafeInteger(item.amountMinor) || item.amountMinor < 0)
    || source.items.some(item => !amounts.has(item.orderItemId) || amounts.get(item.orderItemId)! > item.lineTotalMinor)) {
    throw allocationError("分配必须覆盖原退款的全部订单项，合计等于退款金额且不能超过各商品金额", "REFUND_ALLOCATION_TOTAL_INVALID");
  }
}
