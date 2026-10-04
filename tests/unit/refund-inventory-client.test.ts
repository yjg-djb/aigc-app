import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { afterSaleFingerprint, normalizeRefundInventoryCompensation, normalizeRefundInventoryCompensationAction } from "../../server/context/after-sales";
import { refundInventoryAuthorityFingerprint } from "../../server/storage/postgres/refund-inventory-authority";
import { createInventoryClient } from "../../src/app/features/after-sales/inventoryClient";
import { assertInventoryAuthority, assertInventoryCreateReceipt, assertInventoryProof, assertInventoryReviewReceipt, assertInventorySnapshot, decodeInventoryAccess, decodeInventoryCompensation, decodeInventoryDetail, decodeInventoryPage, decodeInventoryProof, decodeInventorySummary, inventoryFingerprint, inventoryScopeFingerprint, normalizeInventoryCreate, normalizeInventoryReview } from "../../src/app/features/after-sales/inventoryContract";
import { ApiRequestError, setApiSessionRecoveryProvider } from "../../src/app/services/httpClient";
import { actorId, approvedCompensation, compensationId, createCommand, createKey, createProof, deferred, fixtureScopeHash, inventoryApproved, inventoryDetail, inventoryFilter, inventoryId, inventoryItems, inventoryPage, inventoryPending, inventoryRejected, inventorySummary, pendingCompensation, refundId, reviewCommand, reviewerId, reviewKey, reviewProof } from "../fixtures/refund-inventory";
beforeEach(() => { vi.stubGlobal("crypto", webcrypto); });
afterEach(() => { vi.unstubAllGlobals(); setApiSessionRecoveryProvider(null); });
function response(value: unknown, status = 200) { return new Response(JSON.stringify(value), { status }); }
function transport(actor = actorId) {
  let active = true;
  const calls: { path: string; init?: RequestInit }[] = [], respond = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(async () => response(inventoryDetail));
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => { const path = new URL(url, "https://example.test").pathname; calls.push({ path, init }); return respond(path, init); });
  return { api: createInventoryClient({ accessToken: "synthetic-inventory-token", isCurrent: () => active }, actor), calls, respond, leave: () => { active = false; } };
}
describe("inventory compensation contracts", () => {
  it("decodes the original and progressed details without pretending immutable effects changed", async () => {
    for (const detail of [inventoryDetail, inventoryPending, inventoryApproved, inventoryRejected]) await expect(decodeInventoryDetail({ ...detail, privateField: "discard" }, refundId)).resolves.toEqual(detail);
    expect(inventoryApproved.restoredQuantity).toBe(0); expect(inventoryApproved.outcome).toBe("reconciliation");
  });
  it("keeps legacy effects without complete item authority readable and nonactionable", async () => {
    const old = { ...inventoryDetail, inventoryScopeFingerprint: null, inventoryScopeItems: [], itemAuthorityBound: false, remediationStatus: "blocked" as const };
    await expect(decodeInventoryDetail(old, refundId)).resolves.toEqual(old); expect(() => normalizeInventoryCreate(old, createCommand.orderItemIds, createCommand.reason)).toThrow();
  });
  it("rejects foreign resources, corrupted snapshots and duplicate original items", async () => {
    for (const value of [{ ...inventoryDetail, refundId: inventoryId(99) }, { ...inventoryDetail, inventoryScopeFingerprint: "f".repeat(64) }, { ...inventoryDetail, inventoryScopeItems: [...inventoryItems, inventoryItems[0]] }, { ...inventoryDetail, inventoryScopeItems: [{ ...inventoryItems[0], storeId: inventoryId(99) }] }, { ...inventoryDetail, refundAmount: "30" }, { ...inventoryDetail, outcome: "restored" }]) await expect(decodeInventoryDetail(value, refundId)).rejects.toThrow();
  });
  it("requires complete unique audit events and independent reviewers", async () => {
    for (const value of [{ ...pendingCompensation, events: [] }, { ...pendingCompensation, events: [pendingCompensation.events[0], pendingCompensation.events[0]] }, { ...approvedCompensation, reviewedBy: actorId }, { ...approvedCompensation, reviewNote: "changed" }, { ...approvedCompensation, events: pendingCompensation.events }, { ...pendingCompensation, totalQuantity: 5 }, { ...pendingCompensation, selectionFingerprint: "f".repeat(64) }]) await expect(decodeInventoryCompensation(value)).rejects.toThrow();
  });
  it("rejects a history linked to another refund, incomplete history and stale derived status", async () => {
    for (const value of [{ ...inventoryPending, inventoryCompensations: [{ ...pendingCompensation, refundId: inventoryId(99) }] }, { ...inventoryPending, inventoryCompensations: [] }, { ...inventoryPending, latestCompensationId: inventoryId(99) }, { ...inventoryPending, remediationStatus: "approved" }, { ...inventoryPending, pendingAgeMinutes: null }]) await expect(decodeInventoryDetail(value, refundId)).rejects.toThrow();
  });
  it("normalizes exact selections and guards eligibility before any write", () => {
    expect(normalizeInventoryCreate(inventoryDetail, [...createCommand.orderItemIds].reverse(), ` ${createCommand.reason} `)).toEqual(createCommand);
    for (const ids of [[], [inventoryId(99)], [createCommand.orderItemIds[0]!, createCommand.orderItemIds[0]!]]) expect(() => normalizeInventoryCreate(inventoryDetail, ids, createCommand.reason)).toThrow();
    expect(() => normalizeInventoryCreate(inventoryPending, createCommand.orderItemIds, createCommand.reason)).toThrow(); expect(() => normalizeInventoryCreate(inventoryDetail, createCommand.orderItemIds, "太短")).toThrow();
    expect(() => normalizeInventoryCreate({ ...inventoryDetail, inventoryScopeItems: [{ ...inventoryItems[0]!, wasInventoryRestored: true }, inventoryItems[1]!] }, createCommand.orderItemIds, createCommand.reason)).toThrow();
  });
  it("binds review to one pending application and another administrator", () => {
    expect(normalizeInventoryReview(inventoryPending, reviewerId, compensationId, "approve", ` ${reviewCommand.note} `)).toEqual(reviewCommand);
    for (const [detail, actor, id] of [[inventoryPending, actorId, compensationId], [inventoryApproved, reviewerId, compensationId], [inventoryPending, reviewerId, inventoryId(99)]] as const) expect(() => normalizeInventoryReview(detail, actor, id, "approve", reviewCommand.note)).toThrow();
  });
  it("matches the server selection and command fingerprints including item order and cents", async () => {
    expect(await inventoryScopeFingerprint(inventoryItems)).toBe(refundInventoryAuthorityFingerprint(inventoryItems));
    const create = normalizeRefundInventoryCompensation({ order_item_ids: createCommand.orderItemIds, reason: createCommand.reason, idempotency_key: createKey });
    const review = normalizeRefundInventoryCompensationAction({ ...reviewCommand, idempotency_key: reviewKey });
    expect(await inventoryFingerprint(refundId, createCommand, createKey)).toBe(afterSaleFingerprint({ refundId, ...create })); expect(await inventoryFingerprint(refundId, reviewCommand, reviewKey)).toBe(afterSaleFingerprint({ id: compensationId, ...review }));
  });
  it("binds create receipts to original scope, chosen items, actor and reason", () => {
    expect(() => assertInventoryCreateReceipt(inventoryDetail, createCommand, actorId, pendingCompensation)).not.toThrow(); expect(() => assertInventoryCreateReceipt(inventoryDetail, createCommand, actorId, approvedCompensation)).not.toThrow();
    for (const receipt of [{ ...pendingCompensation, requestedBy: reviewerId }, { ...pendingCompensation, reason: "changed" }, { ...pendingCompensation, refundId: inventoryId(99) }, { ...pendingCompensation, items: [inventoryItems[0]!], expectedItemCount: 1 }, { ...pendingCompensation, inventoryScopeFingerprint: "f".repeat(64) }]) expect(() => assertInventoryCreateReceipt(inventoryDetail, createCommand, actorId, receipt)).toThrow();
    expect(() => assertInventoryCreateReceipt(inventoryRejected, createCommand, actorId, pendingCompensation)).toThrow();
  });
  it("binds review receipts to exact original application, reviewer, action and note", () => {
    expect(() => assertInventoryReviewReceipt(inventoryPending, reviewCommand, reviewerId, approvedCompensation)).not.toThrow();
    for (const receipt of [pendingCompensation, { ...approvedCompensation, reviewedBy: inventoryId(99) }, { ...approvedCompensation, reviewNote: "changed" }, { ...approvedCompensation, selectionFingerprint: "f".repeat(64) }, { ...approvedCompensation, events: [approvedCompensation.events[1]!] }]) expect(() => assertInventoryReviewReceipt(inventoryPending, reviewCommand, reviewerId, receipt)).toThrow();
  });
  it("requires the exact proof event in a readback and refuses stale history", () => {
    expect(() => assertInventoryAuthority(inventoryDetail, pendingCompensation, createProof, inventoryApproved)).not.toThrow(); expect(() => assertInventoryAuthority(inventoryPending, approvedCompensation, reviewProof, inventoryApproved)).not.toThrow();
    for (const detail of [inventoryDetail, inventoryPending, { ...inventoryApproved, restoredQuantity: 3 }, { ...inventoryApproved, inventoryScopeItems: [{ ...inventoryItems[0]!, quantity: 50 }] }]) expect(() => assertInventoryAuthority(inventoryPending, approvedCompensation, reviewProof, detail)).toThrow();
    expect(() => assertInventoryAuthority(inventoryDetail, pendingCompensation, { ...createProof, eventId: inventoryId(99) }, inventoryPending)).toThrow(); expect(() => assertInventorySnapshot(inventoryDetail, { ...inventoryDetail, refundId: inventoryId(99) })).toThrow();
  });
  it("checks proof action, original key, digest and scope", () => {
    expect(decodeInventoryProof({ ...createProof, actor_id: "private" })).toEqual(createProof); expect(() => assertInventoryProof(createProof, refundId, createKey, createProof.requestFingerprint, "create")).not.toThrow();
    for (const proof of [{ ...createProof, idempotencyKey: reviewKey }, { ...createProof, refundId: inventoryId(99) }, { ...createProof, requestFingerprint: "f".repeat(64) }, { ...createProof, action: "approve" as const }]) expect(() => assertInventoryProof(proof, refundId, createKey, createProof.requestFingerprint, "create")).toThrow();
  });
  it("preserves every original rejected attempt and audit event when confirming a later application", () => {
    const at = "2026-10-04T00:03:00.000Z", next = { ...pendingCompensation, id: inventoryId(50), createdAt: at, updatedAt: at, events: [{ ...pendingCompensation.events[0]!, id: inventoryId(51), createdAt: at }] };
    const proof = { ...createProof, compensationId: next.id, eventId: inventoryId(51), createdAt: at };
    const fresh = { ...inventoryPending, compensationAttemptCount: 2, latestCompensationId: next.id, latestRemediationAt: at, inventoryCompensations: [next, ...inventoryRejected.inventoryCompensations] };
    expect(() => assertInventoryAuthority(inventoryRejected, next, proof, fresh)).not.toThrow();
    for (const detail of [{ ...fresh, inventoryCompensations: [next] }, { ...fresh, compensationAttemptCount: 0 }, { ...fresh, inventoryCompensations: [next, { ...inventoryRejected.inventoryCompensations[0]!, reason: "改写历史申请内容" }] }, { ...fresh, inventoryCompensations: [next, { ...inventoryRejected.inventoryCompensations[0]!, events: [] }] }]) expect(() => assertInventoryAuthority(inventoryRejected, next, proof, detail)).toThrow();
    expect(() => assertInventorySnapshot(inventoryPending, inventoryApproved)).not.toThrow();
  });
  it("validates actor-specific access, exact SLA, summary totals and filtered pages", () => {
    expect(decodeInventoryAccess({ source: "postgres", userId: actorId, permissions: ["platform.after_sales.read"] }, actorId)).toEqual({ userId: actorId, canManage: false }); expect(decodeInventoryAccess({ source: "postgres", userId: actorId, permissions: ["*"] }, actorId)).toEqual({ userId: actorId, canManage: true }); expect(() => decodeInventoryAccess({ source: "postgres", userId: reviewerId, permissions: ["platform.after_sales.read", "platform.after_sales.manage"] }, actorId)).toThrow();
    expect(decodeInventorySummary(inventorySummary, 60)).toEqual(inventorySummary); expect(() => decodeInventorySummary(inventorySummary, 120)).toThrow(); expect(() => decodeInventorySummary({ ...inventorySummary, totalEffects: 2 }, 60)).toThrow();
    expect(decodeInventoryPage(inventoryPage, inventoryFilter, null).items).toHaveLength(1);
    for (const page of [{ ...inventoryPage, items: [inventoryDetail, inventoryDetail] }, { ...inventoryPage, next_cursor: "cursor" }, { ...inventoryPage, next_cursor: "?bad" }, { ...inventoryPage, items: [], next_cursor: "next" }]) expect(() => decodeInventoryPage(page, inventoryFilter, "cursor")).toThrow();
    expect(() => decodeInventoryPage(inventoryPage, { ...inventoryFilter, remediation: "pending" }, null)).toThrow(); expect(() => decodeInventoryPage({ ...inventoryPage, items: [inventoryPending] }, { ...inventoryFilter, remediation: "overdue_pending" }, null)).toThrow();
  });
  it("verifies subset selections with original ordinals instead of recomputing list positions", async () => {
    const items = [inventoryItems[1]!], receipt = { ...pendingCompensation, items, expectedItemCount: 1, totalQuantity: 2, selectionFingerprint: fixtureScopeHash(items) };
    await expect(decodeInventoryCompensation(receipt)).resolves.toEqual(receipt); expect(() => assertInventoryCreateReceipt(inventoryDetail, { ...createCommand, orderItemIds: [items[0]!.orderItemId] }, actorId, receipt)).not.toThrow();
  });
});
describe("inventory scoped HTTP client", () => {
  it("uses fixed credentials, no-store and bounded list/detail/proof access", async () => {
    const s = transport(); s.respond.mockResolvedValueOnce(response({ source: "postgres", userId: actorId, permissions: ["platform.after_sales.read", "platform.after_sales.manage"] })); expect(await s.api.access()).toEqual({ userId: actorId, canManage: true }); s.respond.mockResolvedValueOnce(response(inventorySummary)); await s.api.summary(60); s.respond.mockResolvedValueOnce(response(inventoryPage)); await s.api.list(inventoryFilter); await s.api.read(refundId); s.respond.mockResolvedValueOnce(response(createProof)); await s.api.proof(refundId, createKey);
    expect(s.calls.map(call => call.path)).toEqual(["/api/admin/access", "/api/admin/refund-inventory/summary", "/api/admin/refund-inventory/effects", `/api/admin/refund-inventory/effects/${refundId}`, `/api/admin/refund-inventory/effects/${refundId}/compensation-receipts/${createKey}`]); for (const call of s.calls) { expect(call.init?.cache).toBe("no-store"); expect(new Headers(call.init?.headers).get("Authorization")).toBe("Bearer synthetic-inventory-token"); }
  });
  it("submits the exact creation key and content without implicit reads or claims", async () => {
    const s = transport(); s.respond.mockResolvedValueOnce(response(pendingCompensation, 201)); await expect(s.api.create(inventoryDetail, createCommand, createKey)).resolves.toEqual(pendingCompensation); expect(s.calls).toHaveLength(1); expect(JSON.parse(String(s.calls[0]?.init?.body))).toEqual({ order_item_ids: createCommand.orderItemIds, reason: createCommand.reason, idempotency_key: createKey }); expect(new Headers(s.calls[0]?.init?.headers).get("Idempotency-Key")).toBe(createKey);
  });
  it("submits a review as the captured reviewer and validates its audit receipt", async () => {
    const s = transport(reviewerId); s.respond.mockResolvedValueOnce(response(approvedCompensation)); await expect(s.api.review(inventoryPending, reviewCommand, reviewKey)).resolves.toEqual(approvedCompensation); expect(s.calls[0]?.path).toBe(`/api/admin/refund-inventory/compensations/${compensationId}/actions`); expect(JSON.parse(String(s.calls[0]?.init?.body))).toEqual({ action: "approve", note: reviewCommand.note, idempotency_key: reviewKey });
  });
  it("rejects success statuses or resource proofs that do not match the contract", async () => {
    const s = transport(); s.respond.mockResolvedValueOnce(response(pendingCompensation)); await expect(s.api.create(inventoryDetail, createCommand, createKey)).rejects.toThrow("回执无效"); s.respond.mockResolvedValueOnce(response({ ...createProof, compensationId: "wrong" })); await expect(s.api.proof(refundId, createKey)).rejects.toThrow(); s.respond.mockResolvedValueOnce(response({ ...createProof, idempotencyKey: reviewKey })); await expect(s.api.proof(refundId, createKey)).rejects.toThrow("不属于原操作");
  });
  it("validates bad inputs and self review without sending anything", async () => {
    const s = transport(); await expect(s.api.summary(0)).rejects.toThrow(); await expect(s.api.list(inventoryFilter, "?bad")).rejects.toThrow(); await expect(s.api.create(inventoryDetail, { ...createCommand, reason: "短" }, createKey)).rejects.toThrow(); await expect(s.api.review(inventoryPending, reviewCommand, reviewKey)).rejects.toThrow("申请人不能复核"); expect(s.calls).toHaveLength(0);
  });
  it("does not automatically replay 401s or send from an old account", async () => {
    const s = transport(), recover = vi.fn(async () => "new-account-token"); setApiSessionRecoveryProvider(recover); s.respond.mockResolvedValueOnce(response({}, 401)); await expect(s.api.create(inventoryDetail, createCommand, createKey)).rejects.toBeInstanceOf(ApiRequestError); expect(recover).not.toHaveBeenCalled(); s.leave(); await expect(s.api.read(refundId)).rejects.toThrow("会话已结束"); expect(s.calls).toHaveLength(1);
  });
  it("fences a late read after account departure", async () => {
    const s = transport(), pending = deferred<Response>(); s.respond.mockImplementationOnce(() => pending.promise); const read = s.api.read(refundId); s.leave(); pending.resolve(response(inventoryDetail)); await expect(read).rejects.toThrow("会话已结束");
  });
  it("bounds a hanging creation without retrying or using a replacement key", async () => {
    vi.useFakeTimers(); try { const s = transport(); s.respond.mockImplementation(() => new Promise<Response>(() => {})); const pending = expect(s.api.create(inventoryDetail, createCommand, createKey)).rejects.toThrow("超时"); await vi.advanceTimersByTimeAsync(10000); await pending; expect(s.calls).toHaveLength(1); expect(s.calls[0]?.init?.signal?.aborted).toBe(true); } finally { vi.useRealTimers(); }
  });
});
