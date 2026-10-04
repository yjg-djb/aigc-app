// @vitest-environment node
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { AfterSalesRepository, RefundInventoryCompensationReceipt } from "../../server/context/after-sales.ts";
import { permissionsFor, type PlatformAccess, type PlatformRole } from "../../server/context/platform-governance.ts";
import { createAfterSalesService } from "../../server/orchestration/after-sales-service.ts";
import { createAfterSalesRoutes } from "../../server/api/routes/after-sales-routes.ts";

const principal: IdentityPrincipal = { accountId: randomUUID(), subject: randomUUID(), issuer: "synthetic", email: null,
  displayName: "Inventory operator", avatarUrl: null, role: "admin", assuranceLevel: "aal2", authenticationMethods: [] };
const refundId = randomUUID(), compensationId = randomUUID(), key = randomUUID(), itemId = randomUUID();
const createBody = { order_item_ids: [itemId], reason: "Synthetic immutable evidence", idempotency_key: key };
const reviewBody = { action: "approve", note: "Independent synthetic review", idempotency_key: key };
const proof: RefundInventoryCompensationReceipt = { refundId, compensationId, eventId: randomUUID(), action: "create",
  idempotencyKey: key, requestFingerprint: "a".repeat(64), createdAt: "2026-10-04T00:00:00.000Z" };
function setup(initial: PlatformRole[] = ["order_operator"], configured = true) {
  const roles = [...initial], access = vi.fn(async (userId: string): Promise<PlatformAccess> => ({ userId, roles, permissions: permissionsFor(roles), source: "postgres" }));
  const repository = { ensurePrincipal: vi.fn(), refundInventorySummary: vi.fn(async () => ({ totalEffects: 1 })),
    listRefundInventoryEffects: vi.fn(async () => ({ asOf: proof.createdAt, items: [], nextCursor: null })), refundInventoryEffectDetail: vi.fn(async () => ({ refundId })),
    createRefundInventoryCompensation: vi.fn(async () => ({ id: compensationId })), transitionRefundInventoryCompensation: vi.fn(async () => ({ id: compensationId })),
    getRefundInventoryCompensationReceipt: vi.fn(async (): Promise<RefundInventoryCompensationReceipt | null> => proof) };
  const service = createAfterSalesService(repository as unknown as AfterSalesRepository,
    { provider: "stripe", configured: false, requestRefund: vi.fn(), verifyWebhook: vi.fn() }, configured ? { access } : undefined);
  return { roles, access, repository, service };
}
type Service = ReturnType<typeof setup>["service"];
const operations = [
  { name: "summary", run: (s: Service, p = principal) => s.refundInventorySummary(p, 30, 60) },
  { name: "queue", run: (s: Service, p = principal) => s.refundInventoryEffects(p, { outcome: "all", remediation: "all", pendingSlaMinutes: 60, cursor: null, limit: 20 }) },
  { name: "detail", run: (s: Service, p = principal) => s.refundInventoryEffectDetail(p, refundId) },
  { name: "proof", run: (s: Service, p = principal) => s.getRefundInventoryCompensationReceipt(p, refundId, key) },
  { name: "create", run: (s: Service, p = principal) => s.createRefundInventoryCompensation(p, refundId, createBody) },
  { name: "review", run: (s: Service, p = principal) => s.transitionRefundInventoryCompensation(p, compensationId, reviewBody) },
];

describe("current after-sales inventory authorization", () => {
  it.each(operations)("fails closed for missing permission configuration before $name reaches business storage", async operation => {
    const s = setup([], false);
    await expect(operation.run(s.service)).rejects.toMatchObject({ statusCode: 503, code: "REFUND_INVENTORY_AUTHORIZATION_REQUIRED" });
    for (const call of Object.values(s.repository)) expect(call).not.toHaveBeenCalled();
  });
  it("enforces current admin and AAL2 on every inventory endpoint", async () => {
    const s = setup();
    for (const operation of operations) {
      await expect(operation.run(s.service, { ...principal, role: "merchant" })).rejects.toMatchObject({ code: "PLATFORM_ADMIN_REQUIRED" });
      await expect(operation.run(s.service, { ...principal, assuranceLevel: "aal1" })).rejects.toMatchObject({ code: "AAL2_REQUIRED" });
    }
    expect(s.access).not.toHaveBeenCalled(); for (const call of Object.values(s.repository)) expect(call).not.toHaveBeenCalled();
  });
  it.each(([[], ["finance_operator"], ["catalog_operator"]] as PlatformRole[][]).map(roles => ({ roles })))("rejects unrelated or unassigned roles $roles", async ({ roles }) => {
    const s = setup(roles);
    for (const operation of operations) await expect(operation.run(s.service)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    for (const call of Object.values(s.repository)) expect(call).not.toHaveBeenCalled();
  });
  it("allows auditors to read and keeps create/review blocked", async () => {
    const s = setup(["auditor"]);
    for (const operation of operations.slice(0, 4)) await operation.run(s.service);
    for (const operation of operations.slice(4)) await expect(operation.run(s.service)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    expect(s.repository.createRefundInventoryCompensation).not.toHaveBeenCalled(); expect(s.repository.transitionRefundInventoryCompensation).not.toHaveBeenCalled();
    expect(s.repository.getRefundInventoryCompensationReceipt).toHaveBeenCalledWith(principal.accountId, refundId, key);
  });
  it("rechecks grants before both replay paths, but permits a read-only audit after manage is revoked", async () => {
    const s = setup(); await s.service.createRefundInventoryCompensation(principal, refundId, createBody);
    await s.service.transitionRefundInventoryCompensation(principal, compensationId, reviewBody);
    s.roles.splice(0, s.roles.length, "auditor");
    await expect(s.service.createRefundInventoryCompensation(principal, refundId, createBody)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    await expect(s.service.transitionRefundInventoryCompensation(principal, compensationId, reviewBody)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    await expect(s.service.getRefundInventoryCompensationReceipt(principal, refundId, key)).resolves.toEqual(proof);
    expect(s.repository.createRefundInventoryCompensation).toHaveBeenCalledOnce(); expect(s.repository.transitionRefundInventoryCompensation).toHaveBeenCalledOnce();
    s.roles.splice(0); await expect(s.service.getRefundInventoryCompensationReceipt(principal, refundId, key)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
  });
  it("rejects another account or a nonauthoritative access source and propagates lookup failure", async () => {
    const s = setup();
    s.access.mockResolvedValueOnce({ userId: randomUUID(), roles: ["super_admin"], permissions: ["*"], source: "postgres" });
    await expect(s.service.refundInventoryEffectDetail(principal, refundId)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    s.access.mockResolvedValueOnce({ userId: principal.accountId, roles: ["super_admin"], permissions: ["*"], source: "cache" } as unknown as PlatformAccess);
    await expect(s.service.refundInventoryEffectDetail(principal, refundId)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    s.access.mockRejectedValueOnce(Error("Synthetic grant lookup failure"));
    await expect(s.service.createRefundInventoryCompensation(principal, refundId, createBody)).rejects.toThrow("Synthetic grant lookup failure");
    for (const call of Object.values(s.repository)) expect(call).not.toHaveBeenCalled();
  });
  it("validates proof identifiers and returns a scoped absent-proof error", async () => {
    const s = setup(); await expect(s.service.getRefundInventoryCompensationReceipt(principal, refundId, "invalid")).rejects.toMatchObject({ statusCode: 400 });
    expect(s.repository.getRefundInventoryCompensationReceipt).not.toHaveBeenCalled();
    s.repository.getRefundInventoryCompensationReceipt.mockResolvedValueOnce(null);
    await expect(s.service.getRefundInventoryCompensationReceipt(principal, refundId, key)).rejects.toMatchObject({ statusCode: 404, code: "REFUND_INVENTORY_COMPENSATION_RECEIPT_NOT_FOUND" });
  });
  it("routes proof GET as authenticated no-store, with no mutation body and no POST fallback", async () => {
    const s = setup(), send = vi.fn(), setHeader = vi.fn(), readJsonBody = vi.fn();
    const handler = createAfterSalesRoutes({ service: s.service, authenticate: async () => principal, readJsonBody, send });
    const url = new URL(`https://synthetic.test/api/admin/refund-inventory/effects/${refundId}/compensation-receipts/${key}`);
    await expect(handler({ req: { method: "GET", headers: {} } as never, res: { setHeader } as never, url })).resolves.toBe(true);
    expect(send).toHaveBeenCalledWith(expect.anything(), 200, proof); expect(setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
    await expect(handler({ req: { method: "POST", headers: {} } as never, res: {} as never, url })).resolves.toBe(false);
    expect(readJsonBody).not.toHaveBeenCalled(); expect(s.repository.getRefundInventoryCompensationReceipt).toHaveBeenCalledOnce();
  });
});
