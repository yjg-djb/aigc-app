import { afterSaleId } from "../../../../clients/after-sales/contract";
import type { AfterSaleStatus, RefundInventoryAuthorityEvidenceItem, RefundInventoryCompensation, RefundInventoryCompensationEvent, RefundInventoryEffect, RefundInventoryEffectDetail, RefundInventoryEffectsPage, RefundInventoryOutcome, RefundInventoryRemediationFilter, RefundInventorySummary } from "./types";

export interface InventoryFilter { readonly outcome: RefundInventoryOutcome; readonly remediation: RefundInventoryRemediationFilter; readonly pendingSlaMinutes: number; }
export interface InventoryCreate { readonly orderItemIds: readonly string[]; readonly reason: string; }
export interface InventoryReview { readonly id: string; readonly action: "approve" | "reject"; readonly note: string; }
export interface InventoryAccess { readonly canManage: boolean; readonly userId: string; }
export interface InventoryProof { readonly refundId: string; readonly compensationId: string; readonly eventId: string; readonly action: "create" | "approve" | "reject"; readonly idempotencyKey: string; readonly requestFingerprint: string; readonly createdAt: string; }
const reasons = new Set(["inventory_scope_count_mismatch", "inventory_scope_item_mismatch", "inventory_variant_unavailable", "inventory_partially_restored", "inventory_partially_restored_at_preparation", "inventory_restore_incomplete"]);
const outcomes = ["all", "restored", "no_action", "reconciliation"] as const;
const remediations = ["not_applicable", "unrequested", "pending", "approved", "retryable", "blocked"] as const;
const compensationStatuses = ["pending", "approved", "rejected"] as const;
const afterSaleStatuses: readonly AfterSaleStatus[] = ["pending_merchant", "awaiting_consumer", "merchant_rejected", "pending_platform", "awaiting_consumer_return", "return_in_transit", "inspecting_return", "approved_pending_refund", "replacement_pending", "replacement_shipped", "refund_processing", "refund_failed", "refund_confirmed", "resolved", "rejected", "withdrawn"];
function invalid(message = "库存补偿回执与原始权限证据不一致，请保留原操作并重新读取。") { return new Error(message); }
function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid(); return value as Record<string, unknown>; }
function text(value: unknown, max = 1000): string { if (typeof value !== "string" || !value.trim() || value.length > max) throw invalid(); return value; }
function integer(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) throw invalid(); return value; }
function money(value: unknown): number { if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || !Number.isSafeInteger(Math.round(value * 100)) || Math.round(value * 100) / 100 !== value) throw invalid(); return value; }
function date(value: unknown): string { const result = text(value, 80); if (!Number.isFinite(Date.parse(result))) throw invalid(); return result; }
function nullableDate(value: unknown): string | null { return value === null ? null : date(value); }
function nullableId(value: unknown): string | null { return value === null ? null : afterSaleId(value); }
function hash(value: unknown): string { if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) throw invalid(); return value; }
function bool(value: unknown): boolean { if (typeof value !== "boolean") throw invalid(); return value; }
function choice<T extends string>(value: unknown, allowed: readonly T[]): T { if (typeof value !== "string" || !allowed.includes(value as T)) throw invalid(); return value as T; }
function array<T>(value: unknown, decode: (entry: unknown) => T, max: number): T[] { if (!Array.isArray(value) || value.length > max) throw invalid(); return value.map(decode); }
function sameDate(a: string, b: string): boolean { return Date.parse(a) === Date.parse(b); }
function sameItems(a: readonly RefundInventoryAuthorityEvidenceItem[], b: readonly RefundInventoryAuthorityEvidenceItem[]): boolean { return JSON.stringify(a) === JSON.stringify(b); }

export function normalizeInventoryFilter(filter: InventoryFilter): InventoryFilter {
  return { outcome: choice(filter.outcome, outcomes), remediation: choice(filter.remediation, ["all", "unrequested", "pending", "approved", "retryable", "blocked", "overdue_pending"]), pendingSlaMinutes: integer(filter.pendingSlaMinutes, 1, 1440) };
}
export function inventoryCursor(value: unknown): string | null { if (value === undefined || value === null) return null; if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,2000}$/u.test(value)) throw invalid("库存对账分页游标无效，请重新读取首页。"); return value; }
function decodeItem(value: unknown): RefundInventoryAuthorityEvidenceItem {
  const row = object(value); return { ordinal: integer(row.ordinal, 1, 50), orderItemId: afterSaleId(row.orderItemId), fulfillmentId: afterSaleId(row.fulfillmentId), storeId: afterSaleId(row.storeId), productId: nullableId(row.productId), variantId: nullableId(row.variantId), quantity: integer(row.quantity, 1), lineTotal: money(row.lineTotal), wasInventoryRestored: bool(row.wasInventoryRestored) };
}
function decodeItems(value: unknown): readonly RefundInventoryAuthorityEvidenceItem[] {
  const items = array(value, decodeItem, 50);
  if (new Set(items.map(item => item.orderItemId)).size !== items.length || items.some((item, index) => index > 0 && item.ordinal <= items[index - 1]!.ordinal)) throw invalid();
  return items;
}
async function digest(value: unknown): Promise<string> { const result = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value))); return Array.from(new Uint8Array(result), byte => byte.toString(16).padStart(2, "0")).join(""); }
export function inventoryScopeFingerprint(items: readonly RefundInventoryAuthorityEvidenceItem[]): Promise<string> { return digest(items.map(item => [item.ordinal, item.orderItemId, item.fulfillmentId, item.storeId, item.productId, item.variantId, item.quantity, item.lineTotal.toFixed(2), item.wasInventoryRestored])); }
function decodeEvent(value: unknown): RefundInventoryCompensationEvent {
  const row = object(value); return { id: afterSaleId(row.id), actorId: afterSaleId(row.actorId), action: choice(row.action, ["create", "approve", "reject"]), fromStatus: row.fromStatus === null ? null : choice(row.fromStatus, compensationStatuses), toStatus: choice(row.toStatus, compensationStatuses), note: text(row.note, 500), createdAt: date(row.createdAt) };
}
export async function decodeInventoryCompensation(value: unknown): Promise<RefundInventoryCompensation> {
  const row = object(value), result: RefundInventoryCompensation = {
    id: afterSaleId(row.id), refundId: afterSaleId(row.refundId), status: choice(row.status, compensationStatuses), reason: text(row.reason, 500), inventoryScopeFingerprint: hash(row.inventoryScopeFingerprint), selectionFingerprint: hash(row.selectionFingerprint), expectedItemCount: integer(row.expectedItemCount, 1, 50), totalQuantity: integer(row.totalQuantity, 1), requestedBy: afterSaleId(row.requestedBy), reviewedBy: nullableId(row.reviewedBy), reviewNote: row.reviewNote === null ? null : text(row.reviewNote, 500), createdAt: date(row.createdAt), updatedAt: date(row.updatedAt), reviewedAt: nullableDate(row.reviewedAt), items: decodeItems(row.items), events: array(row.events, decodeEvent, 2),
  };
  if (result.items.length !== result.expectedItemCount || result.items.some(item => item.wasInventoryRestored || !item.productId || !item.variantId) || result.items.reduce((sum, item) => sum + item.quantity, 0) !== result.totalQuantity || await inventoryScopeFingerprint(result.items) !== result.selectionFingerprint) throw invalid();
  const creation = result.events[0], review = result.events[1];
  if (!creation || creation.action !== "create" || creation.fromStatus !== null || creation.toStatus !== "pending" || creation.actorId !== result.requestedBy || creation.note !== result.reason || !sameDate(creation.createdAt, result.createdAt)) throw invalid();
  if (result.status === "pending") {
    if (review || result.reviewedBy !== null || result.reviewNote !== null || result.reviewedAt !== null || !sameDate(result.updatedAt, result.createdAt)) throw invalid();
  } else if (!review || review.id === creation.id || review.action !== (result.status === "approved" ? "approve" : "reject") || review.fromStatus !== "pending" || review.toStatus !== result.status || review.actorId !== result.reviewedBy || review.actorId === result.requestedBy || review.note !== result.reviewNote || !result.reviewedAt || !sameDate(review.createdAt, result.reviewedAt) || !sameDate(result.updatedAt, result.reviewedAt) || Date.parse(review.createdAt) < Date.parse(creation.createdAt)) throw invalid();
  return result;
}
export function decodeInventoryEffect(value: unknown): RefundInventoryEffect {
  const row = object(value), result: RefundInventoryEffect = {
    refundId: afterSaleId(row.refundId), afterSaleId: afterSaleId(row.afterSaleId), requestNo: text(row.requestNo), orderId: afterSaleId(row.orderId), orderNo: text(row.orderNo), fulfillmentId: afterSaleId(row.fulfillmentId), storeId: afterSaleId(row.storeId), storeName: text(row.storeName), orderItemId: nullableId(row.orderItemId), requestType: choice(row.requestType, ["cancel_refund", "refund_only", "return_refund"]), inventoryAction: choice(row.inventoryAction, ["none", "restore_if_unshipped", "restore_returned"]), decisionReason: text(row.decisionReason, 100), outcome: choice(row.outcome, ["restored", "no_action", "reconciliation"]), remediationStatus: choice(row.remediationStatus, remediations), compensationAttemptCount: integer(row.compensationAttemptCount, 0, 20), latestCompensationId: nullableId(row.latestCompensationId), latestCompensationStatus: row.latestCompensationStatus === null ? null : choice(row.latestCompensationStatus, compensationStatuses), latestRemediationAt: nullableDate(row.latestRemediationAt), pendingAgeMinutes: row.pendingAgeMinutes === null ? null : integer(row.pendingAgeMinutes), expectedItemCount: integer(row.expectedItemCount), targetItemCount: integer(row.targetItemCount), restoredItemCount: integer(row.restoredItemCount), restoredQuantity: integer(row.restoredQuantity), movementCount: integer(row.movementCount), providerEventId: text(row.providerEventId), createdAt: date(row.createdAt),
  };
  const expectedOutcome = result.decisionReason === "inventory_restored" ? "restored" : result.inventoryAction === "none" ? "no_action" : "reconciliation";
  if (result.outcome !== expectedOutcome || result.compensationAttemptCount === 0 && (result.latestCompensationId !== null || result.latestCompensationStatus !== null || result.latestRemediationAt !== null) || result.compensationAttemptCount > 0 && (!result.latestCompensationId || !result.latestCompensationStatus || !result.latestRemediationAt) || (result.latestCompensationStatus === "pending") !== (result.pendingAgeMinutes !== null)) throw invalid();
  const expectedRemediation = result.outcome !== "reconciliation" ? "not_applicable" : result.latestCompensationStatus === "approved" ? "approved" : result.latestCompensationStatus === "pending" ? "pending" : result.compensationAttemptCount >= 20 ? "blocked" : result.latestCompensationStatus === "rejected" ? "retryable" : null;
  if (expectedRemediation ? result.remediationStatus !== expectedRemediation : !["unrequested", "blocked"].includes(result.remediationStatus)) throw invalid();
  return result;
}
export async function decodeInventoryDetail(value: unknown, id: string): Promise<RefundInventoryEffectDetail> {
  const row = object(value), effect = decodeInventoryEffect(row), inventoryScopeItems = decodeItems(row.inventoryScopeItems), scopeFingerprint = row.inventoryScopeFingerprint === null ? null : hash(row.inventoryScopeFingerprint), itemAuthorityBound = bool(row.itemAuthorityBound);
  if (effect.refundId !== afterSaleId(id) || inventoryScopeItems.some(item => item.fulfillmentId !== effect.fulfillmentId || item.storeId !== effect.storeId) || itemAuthorityBound !== (scopeFingerprint !== null && inventoryScopeItems.length === effect.expectedItemCount && await inventoryScopeFingerprint(inventoryScopeItems) === scopeFingerprint)) throw invalid();
  const inventoryCompensations = await Promise.all(array(row.inventoryCompensations, entry => entry, 20).map(decodeInventoryCompensation));
  if (inventoryCompensations.length !== effect.compensationAttemptCount || new Set(inventoryCompensations.map(item => item.id)).size !== inventoryCompensations.length) throw invalid();
  for (const compensation of inventoryCompensations) {
    if (compensation.refundId !== effect.refundId || compensation.inventoryScopeFingerprint !== scopeFingerprint || !sameItems(compensation.items, inventoryScopeItems.filter(item => compensation.items.some(selected => selected.orderItemId === item.orderItemId)))) throw invalid();
  }
  if (inventoryCompensations.filter(item => item.status !== "rejected").length > 1) throw invalid();
  const latest = inventoryCompensations.find(item => item.id === effect.latestCompensationId);
  if (effect.compensationAttemptCount && (!latest || latest.status !== effect.latestCompensationStatus || !effect.latestRemediationAt || !sameDate(latest.updatedAt, effect.latestRemediationAt))) throw invalid();
  const currency = text(row.currency, 3); if (!/^[A-Z]{3}$/u.test(currency)) throw invalid();
  return { ...effect, refundStatus: text(row.refundStatus, 80), refundAmount: money(row.refundAmount), currency, paymentStatus: text(row.paymentStatus, 80), afterSaleStatus: choice(row.afterSaleStatus, afterSaleStatuses), fulfillmentStatus: text(row.fulfillmentStatus, 80), orderStatus: text(row.orderStatus, 80), itemAuthorityBound, inventoryScopeFingerprint: scopeFingerprint, inventoryScopeItems, inventoryCompensations };
}
export function decodeInventorySummary(value: unknown, sla: number): RefundInventorySummary {
  const row = object(value), result: RefundInventorySummary = { windowDays: integer(row.windowDays, 1, 90), pendingSlaMinutes: integer(row.pendingSlaMinutes, 1, 1440), windowStartedAt: date(row.windowStartedAt), asOf: date(row.asOf), totalEffects: integer(row.totalEffects), restoredEffects: integer(row.restoredEffects), noActionEffects: integer(row.noActionEffects), reconciliationEffects: integer(row.reconciliationEffects), remediationUnrequestedEffects: integer(row.remediationUnrequestedEffects), remediationPendingEffects: integer(row.remediationPendingEffects), remediationApprovedEffects: integer(row.remediationApprovedEffects), remediationRetryableEffects: integer(row.remediationRetryableEffects), remediationBlockedEffects: integer(row.remediationBlockedEffects), overduePendingEffects: integer(row.overduePendingEffects), restoredQuantity: integer(row.restoredQuantity), oldestReconciliationAt: nullableDate(row.oldestReconciliationAt), oldestPendingAt: nullableDate(row.oldestPendingAt) };
  if (result.windowDays !== 30 || result.pendingSlaMinutes !== sla || Date.parse(result.windowStartedAt) > Date.parse(result.asOf) || result.totalEffects !== result.restoredEffects + result.noActionEffects + result.reconciliationEffects || result.reconciliationEffects !== result.remediationUnrequestedEffects + result.remediationPendingEffects + result.remediationApprovedEffects + result.remediationRetryableEffects + result.remediationBlockedEffects || result.overduePendingEffects > result.remediationPendingEffects) throw invalid("库存对账汇总与当前查询不一致。");
  return result;
}
export function decodeInventoryPage(value: unknown, filter: InventoryFilter, cursor: string | null): RefundInventoryEffectsPage {
  const row = object(value), items = array(row.items, decodeInventoryEffect, 20), as_of = date(row.as_of), next_cursor = inventoryCursor(row.next_cursor);
  if (row.next_cursor === undefined || new Set(items.map(item => item.refundId)).size !== items.length || next_cursor !== null && (next_cursor === cursor || !items.length) || items.some(item => Date.parse(item.createdAt) > Date.parse(as_of) || filter.outcome !== "all" && item.outcome !== filter.outcome || filter.remediation !== "all" && (filter.remediation === "overdue_pending" ? item.remediationStatus !== "pending" || item.pendingAgeMinutes === null || item.pendingAgeMinutes < filter.pendingSlaMinutes : item.remediationStatus !== filter.remediation))) throw invalid("库存对账分页与当前筛选不一致。");
  return { as_of, items, next_cursor };
}
export function decodeInventoryAccess(value: unknown, actorId: string): InventoryAccess {
  const row = object(value); if (row.source !== "postgres" || afterSaleId(row.userId) !== afterSaleId(actorId) || !Array.isArray(row.permissions) || row.permissions.some(entry => typeof entry !== "string") || !row.permissions.includes("*") && !row.permissions.includes("platform.after_sales.read")) throw invalid("当前账号没有库存对账读取权限，请重新核验身份。");
  return { userId: afterSaleId(row.userId), canManage: row.permissions.includes("*") || row.permissions.includes("platform.after_sales.manage") };
}
function reason(value: string): string { const result = value.trim(); if (result.length < 8 || result.length > 500) throw invalid("请填写 8 至 500 个字符的实际核对说明。"); return result; }
export function normalizeInventoryCreate(detail: RefundInventoryEffectDetail, ids: readonly string[], inputReason: string): InventoryCreate {
  if (detail.outcome !== "reconciliation" || detail.inventoryAction === "none" || !detail.itemAuthorityBound || !detail.inventoryScopeFingerprint || !reasons.has(detail.decisionReason) || detail.inventoryCompensations.some(item => item.status !== "rejected") || detail.inventoryCompensations.length >= 20) throw invalid("当前库存效果不满足补偿条件，请重新读取。");
  const orderItemIds = ids.map(afterSaleId).sort();
  if (orderItemIds.length < 1 || orderItemIds.length > 50 || new Set(orderItemIds).size !== orderItemIds.length || orderItemIds.some(id => { const item = detail.inventoryScopeItems.find(entry => entry.orderItemId === id); return !item || item.wasInventoryRestored || !item.productId || !item.variantId; })) throw invalid("请选择 1 至 50 个具备完整库存权限且未回库的订单项。");
  return { orderItemIds, reason: reason(inputReason) };
}
export function normalizeInventoryReview(detail: RefundInventoryEffectDetail, actorId: string, id: string, action: "approve" | "reject", inputNote: string): InventoryReview {
  const expectedId = afterSaleId(id), record = detail.inventoryCompensations.find(item => item.id === expectedId);
  if (!record || record.status !== "pending" || !detail.itemAuthorityBound || record.inventoryScopeFingerprint !== detail.inventoryScopeFingerprint) throw invalid("该补偿申请已变化或权限证据不完整，请重新读取。");
  if (record.requestedBy === afterSaleId(actorId)) throw invalid("申请人不能复核自己的库存补偿，请由另一位有权限的管理员处理。");
  return { id: expectedId, action: choice(action, ["approve", "reject"]), note: reason(inputNote) };
}
export function assertInventorySnapshot(original: RefundInventoryEffectDetail, fresh: RefundInventoryEffectDetail): void {
  for (const field of ["refundId", "afterSaleId", "requestNo", "orderId", "orderNo", "fulfillmentId", "storeId", "orderItemId", "requestType", "inventoryAction", "decisionReason", "outcome", "expectedItemCount", "targetItemCount", "restoredItemCount", "restoredQuantity", "movementCount", "providerEventId", "createdAt", "refundAmount", "currency", "itemAuthorityBound", "inventoryScopeFingerprint"] as const) if (original[field] !== fresh[field]) throw invalid();
  if (!sameItems(original.inventoryScopeItems, fresh.inventoryScopeItems)) throw invalid();
  if (fresh.compensationAttemptCount < original.compensationAttemptCount) throw invalid("库存补偿历史尚未同步，请重新读取。");
  for (const prior of original.inventoryCompensations) {
    const current = fresh.inventoryCompensations.find(item => item.id === prior.id);
    if (!current) throw invalid("库存补偿历史尚未同步，请重新读取。");
    assertCompensationCore(prior, current);
  }
}
function assertCompensationCore(original: RefundInventoryCompensation, current: RefundInventoryCompensation): void {
  for (const field of ["id", "refundId", "reason", "inventoryScopeFingerprint", "selectionFingerprint", "expectedItemCount", "totalQuantity", "requestedBy", "createdAt"] as const) if (original[field] !== current[field]) throw invalid();
  if (!sameItems(original.items, current.items) || Date.parse(current.updatedAt) < Date.parse(original.updatedAt) || original.status !== "pending" && (current.status !== original.status || current.reviewedBy !== original.reviewedBy || current.reviewNote !== original.reviewNote || current.reviewedAt !== original.reviewedAt) || original.events.some(event => !current.events.some(entry => JSON.stringify(entry) === JSON.stringify(event)))) throw invalid();
}
export function assertInventoryCreateReceipt(original: RefundInventoryEffectDetail, command: InventoryCreate, actorId: string, receipt: RefundInventoryCompensation): void {
  const items = original.inventoryScopeItems.filter(item => command.orderItemIds.includes(item.orderItemId));
  if (receipt.refundId !== original.refundId || receipt.inventoryScopeFingerprint !== original.inventoryScopeFingerprint || receipt.requestedBy !== afterSaleId(actorId) || receipt.reason !== command.reason || original.inventoryCompensations.some(item => item.id === receipt.id) || !sameItems(receipt.items, items) || receipt.expectedItemCount !== command.orderItemIds.length || Date.parse(receipt.createdAt) < Date.parse(original.createdAt)) throw invalid();
}
export function assertInventoryReviewReceipt(original: RefundInventoryEffectDetail, command: InventoryReview, actorId: string, receipt: RefundInventoryCompensation): void {
  const prior = original.inventoryCompensations.find(item => item.id === command.id); if (!prior) throw invalid(); assertCompensationCore(prior, receipt);
  if (receipt.status !== (command.action === "approve" ? "approved" : "rejected") || receipt.reviewedBy !== afterSaleId(actorId) || receipt.reviewNote !== command.note || receipt.events.filter(event => event.action === command.action && event.actorId === actorId && event.note === command.note).length !== 1) throw invalid();
}
export function decodeInventoryProof(value: unknown): InventoryProof {
  const row = object(value); return { refundId: afterSaleId(row.refundId), compensationId: afterSaleId(row.compensationId), eventId: afterSaleId(row.eventId), action: choice(row.action, ["create", "approve", "reject"]), idempotencyKey: afterSaleId(row.idempotencyKey), requestFingerprint: hash(row.requestFingerprint), createdAt: date(row.createdAt) };
}
export function assertInventoryProof(proof: InventoryProof, refundId: string, key: string, fingerprint: string, action: InventoryProof["action"]): void {
  if (proof.refundId !== afterSaleId(refundId) || proof.idempotencyKey !== afterSaleId(key) || proof.requestFingerprint !== fingerprint || proof.action !== action) throw invalid("库存补偿操作证明与原操作不一致，请保留原操作后重读。");
}
export function assertInventoryAuthority(original: RefundInventoryEffectDetail, receipt: RefundInventoryCompensation, proof: InventoryProof, detail: RefundInventoryEffectDetail): void {
  assertInventorySnapshot(original, detail);
  const current = detail.inventoryCompensations.find(item => item.id === receipt.id), event = current?.events.find(entry => entry.id === proof.eventId);
  if (!current || proof.refundId !== original.refundId || proof.compensationId !== receipt.id || !event || event.action !== proof.action || !sameDate(event.createdAt, proof.createdAt) || Date.parse(current.updatedAt) < Date.parse(proof.createdAt)) throw invalid("库存补偿详情尚未包含本次操作，请仅重新读取结果。");
  assertCompensationCore(receipt, current);
}
function canonical(value: unknown): unknown { if (Array.isArray(value)) return value.map(canonical); if (!value || typeof value !== "object") return value; return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, canonical(entry)])); }
export function inventoryFingerprint(refundId: string, command: InventoryCreate | InventoryReview, key: string): Promise<string> { return digest(canonical("orderItemIds" in command ? { refundId: afterSaleId(refundId), ...command, idempotencyKey: afterSaleId(key) } : { ...command, idempotencyKey: afterSaleId(key) })); }
