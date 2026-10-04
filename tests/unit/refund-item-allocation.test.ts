// @vitest-environment node
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { permissionsFor, type PlatformRole } from "../../server/context/platform-governance.ts";
import { allocationFingerprint, normalizeRefundItemAllocation, normalizeRefundItemAllocationReview, type RefundItemAllocationRepository } from "../../server/context/refund-item-allocation.ts";
import { createRefundItemAllocationService } from "../../server/orchestration/refund-item-allocation-service.ts";
import { createRefundItemAllocationRoutes } from "../../server/api/routes/refund-item-allocation-routes.ts";
import { requireRefundItemAllocationSchema, refundItemAllocationSchemaAvailable } from "../../server/storage/postgres/refund-item-allocation-schema.ts";

const id = randomUUID(), second = randomUUID(), key = randomUUID();
const actor: IdentityPrincipal = { accountId: id, subject: id, issuer: "synthetic", email: null, displayName: "Synthetic", avatarUrl: null, role: "admin", assuranceLevel: "aal2", authenticationMethods: [] };
const body = { sourceFingerprint: "a".repeat(64), items: [{ orderItemId: id, amountMinor: 100 }, { orderItemId: second, amountMinor: 200 }], reason: "Synthetic allocation reason", evidenceRef: "synthetic-evidence-reference", idempotency_key: key };
function fixture(roles: PlatformRole[] = ["finance_operator"]) {
  const repo = { readRefund: vi.fn(), get: vi.fn(), propose: vi.fn(), review: vi.fn() } satisfies RefundItemAllocationRepository;
  const access = vi.fn(async (userId: string) => ({ userId, roles, permissions: permissionsFor(roles), source: "postgres" as const }));
  return { repo, access, roles, service: createRefundItemAllocationService(repo, { access }) };
}
describe("allocation input and audit fingerprints", () => {
  it("normalizes complete explicit minor-unit assignments and preserves evidence", () => {
    const normalized = normalizeRefundItemAllocation(body, key);
    expect(normalized.items.map(item => item.orderItemId)).toEqual([id, second].sort());
    expect(normalized).toMatchObject({ evidenceRef: body.evidenceRef, idempotencyKey: key });
    expect(allocationFingerprint({ b: 2, a: { d: 4, c: 3 } })).toBe(allocationFingerprint({ a: { c: 3, d: 4 }, b: 2 }));
  });
  it.each([null, "100", -1, 0.1, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])("rejects malformed minor units %s", amountMinor => {
    expect(() => normalizeRefundItemAllocation({ ...body, items: [{ orderItemId: id, amountMinor }, body.items[1]] }, key)).toThrow();
  });
  it.each([{ sourceFingerprint: "fake" }, { items: [body.items[0]] }, { items: [body.items[0], body.items[0]] }, { items: Array(101).fill(body.items[0]) }, { evidenceRef: "" }, { reason: "short" }, { idempotency_key: second }])("rejects incomplete proof %j", input => {
    expect(() => normalizeRefundItemAllocation({ ...body, ...input }, key)).toThrow();
  });
  it("rejects unsupported review actions and missing review notes", () => {
    expect(() => normalizeRefundItemAllocationReview({ decision: "approve", note: "", idempotency_key: key }, key)).toThrow();
    expect(() => normalizeRefundItemAllocationReview({ decision: "force", note: "Synthetic complete note", idempotency_key: key }, key)).toThrow();
  });
});
describe("allocation authorization", () => {
  it("requires an AAL2 administrator before parsing or accessing the repository", async () => {
    const s = fixture();
    for (const principal of [{ ...actor, role: "consumer" as const }, { ...actor, assuranceLevel: "aal1" as const }]) {
      await expect(s.service.propose(principal, "invalid", null, null)).rejects.toThrow();
      await expect(s.service.readRefund(principal, "invalid")).rejects.toThrow();
    }
    expect(s.access).not.toHaveBeenCalled(); expect(s.repo.propose).not.toHaveBeenCalled(); expect(s.repo.readRefund).not.toHaveBeenCalled();
  });
  it("keeps auditors read-only and blocks ordinary order operators", async () => {
    const s = fixture(["auditor"]); await s.service.readRefund(actor, id); await s.service.get(actor, id);
    await expect(s.service.propose(actor, id, body, key)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    await expect(s.service.review(actor, id, {}, key)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    s.roles.splice(0, 1, "order_operator"); await expect(s.service.get(actor, id)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    expect(s.repo.propose).not.toHaveBeenCalled(); expect(s.repo.review).not.toHaveBeenCalled();
  });
  it("checks current permissions again for the same idempotent request after revocation", async () => {
    const s = fixture(); await s.service.propose(actor, id, body, key); s.roles.splice(0);
    await expect(s.service.propose(actor, id, body, key)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    expect(s.repo.propose).toHaveBeenCalledOnce(); expect(s.access).toHaveBeenCalledTimes(2);
  });
  it("fails closed with missing, unavailable, or mismatched financial authorization", async () => {
    const s = fixture();
    await expect(createRefundItemAllocationService(s.repo).get(actor, id)).rejects.toMatchObject({ code: "REFUND_FINANCE_AUTHORIZATION_REQUIRED" });
    s.access.mockRejectedValueOnce(Error("Synthetic unavailable")); await expect(s.service.get(actor, id)).rejects.toThrow("Synthetic unavailable");
    s.access.mockResolvedValueOnce({ userId: second, roles: ["finance_operator"], permissions: permissionsFor(["finance_operator"]), source: "postgres" });
    await expect(s.service.get(actor, id)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" }); expect(s.repo.get).not.toHaveBeenCalled();
  });
});
describe("allocation route and schema boundaries", () => {
  it("has explicit read/create/review routes with no-store and verified idempotency metadata", async () => {
    const s = fixture(), send = vi.fn(), res = { setHeader: vi.fn() }, input = { ...body, decision: "approve", note: "Synthetic financial review" };
    const route = createRefundItemAllocationRoutes({ service: s.service, authenticate: async () => actor, readJsonBody: async () => input, send });
    s.repo.readRefund.mockResolvedValue({}); s.repo.get.mockResolvedValue({});
    s.repo.propose.mockResolvedValue({ item: { id }, replayed: false }); s.repo.review.mockResolvedValue({ item: { id }, replayed: true });
    for (const [method, path] of [["GET", `refunds/${id}`], ["GET", `proposals/${id}`], ["POST", `refunds/${id}/proposals`], ["POST", `proposals/${id}/review`]]) {
      expect(await route({ req: { method, headers: { "idempotency-key": key } } as never, res: res as never, url: new URL(`https://example.test/api/admin/refund-item-allocations/${path}`) })).toBe(true);
    }
    expect(send.mock.calls.map(call => call[1])).toEqual([200, 200, 201, 200]);
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store"); expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed", "true");
    expect(s.repo.review).toHaveBeenCalledWith(id, id, { decision: "approve", note: input.note, idempotencyKey: key });
  });
  it("absent overlay retains old blocking behavior but cannot enable allocation writes", async () => {
    const tx = { query: vi.fn().mockResolvedValue({ rows: [{ present: false }], rowCount: 1 }) };
    expect(await refundItemAllocationSchemaAvailable(tx)).toBe(false);
    await expect(requireRefundItemAllocationSchema(tx)).rejects.toMatchObject({ code: "REFUND_ALLOCATION_SCHEMA_REQUIRED", statusCode: 503 });
    expect(tx.query.mock.calls.every(call => String(call[0]).startsWith("select"))).toBe(true);
  });
});
