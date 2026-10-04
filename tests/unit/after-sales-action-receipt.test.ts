// @vitest-environment node
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { AfterSaleActionReceipt, AfterSalesRepository } from "../../server/context/after-sales.ts";
import { createAfterSalesRoutes } from "../../server/api/routes/after-sales-routes.ts";
import { createAfterSalesService } from "../../server/orchestration/after-sales-service.ts";

const id = randomUUID(), key = randomUUID();
const admin: IdentityPrincipal = { accountId: randomUUID(), subject: randomUUID(), issuer: "synthetic", email: null,
  displayName: "Receipt reader", avatarUrl: null, role: "admin", assuranceLevel: "aal2", authenticationMethods: [] };
const proof: AfterSaleActionReceipt = { idempotency_key: key, request_id: id, request_fingerprint: "a".repeat(64), kind: "transition", created_at: "2026-10-04T00:00:00.000Z" };
function setup(item: AfterSaleActionReceipt | null = proof) {
  const getActionReceipt = vi.fn(async () => item), ensurePrincipal = vi.fn(), access = vi.fn(async (userId: string) => ({ userId,
    roles: ["finance_operator" as const], permissions: ["platform.finance.manage" as const], source: "postgres" as const }));
  const repository = { getActionReceipt, ensurePrincipal } as unknown as AfterSalesRepository;
  const service = createAfterSalesService(repository, { provider: "stripe", configured: false, requestRefund: vi.fn(), verifyWebhook: vi.fn() }, { access });
  return { service, getActionReceipt, ensurePrincipal, access };
}

describe("scoped after-sale action receipt reads", () => {
  it.each(["merchant", "platform"] as const)("routes an authenticated no-store %s read without reading a mutation body", async role => {
    const s = setup(), send = vi.fn(), setHeader = vi.fn(), readJsonBody = vi.fn();
    const handler = createAfterSalesRoutes({ service: s.service, authenticate: vi.fn(async () => admin), readJsonBody, send });
    expect(await handler({ req: { method: "GET", headers: {} } as never, res: { setHeader } as never,
      url: new URL(`https://synthetic.test/api/${role === "platform" ? "admin" : "merchant"}/after-sales/${id}/action-receipts/${key}`) })).toBe(true);
    expect(s.getActionReceipt).toHaveBeenCalledWith(admin.accountId, role, id, key);
    expect(send).toHaveBeenCalledWith(expect.anything(), 200, proof);
    expect(setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
    expect(readJsonBody).not.toHaveBeenCalled(); expect(s.access).not.toHaveBeenCalled();
  });
  it("does not expose a consumer endpoint or accept POST", async () => {
    const s = setup(), handler = createAfterSalesRoutes({ service: s.service, authenticate: vi.fn(async () => admin), readJsonBody: vi.fn(), send: vi.fn() });
    for (const [prefix, method] of [["/api/after-sales", "GET"], ["/api/admin/after-sales", "POST"]]) {
      expect(await handler({ req: { method, headers: {} } as never, res: {} as never,
        url: new URL(`https://synthetic.test${prefix}/${id}/action-receipts/${key}`) })).toBe(false);
    }
    expect(s.getActionReceipt).not.toHaveBeenCalled();
  });
  it("requires the current role and AAL before repository access", async () => {
    const s = setup();
    await expect(s.service.getActionReceipt({ ...admin, assuranceLevel: "aal1" }, "platform", id, key)).rejects.toMatchObject({ code: "AAL2_REQUIRED" });
    await expect(s.service.getActionReceipt({ ...admin, role: "consumer" }, "merchant", id, key)).rejects.toMatchObject({ code: "MERCHANT_REQUIRED" });
    await expect(s.service.getActionReceipt(admin, "consumer", id, key)).rejects.toMatchObject({ code: "AFTER_SALE_ACTION_RECEIPT_FORBIDDEN" });
    expect(s.ensurePrincipal).not.toHaveBeenCalled(); expect(s.getActionReceipt).not.toHaveBeenCalled();
  });
  it("rejects malformed keys before repository access and absent proofs with 404", async () => {
    const s = setup(null);
    await expect(s.service.getActionReceipt(admin, "platform", id, "unknown")).rejects.toMatchObject({ statusCode: 400 });
    expect(s.getActionReceipt).not.toHaveBeenCalled();
    await expect(s.service.getActionReceipt(admin, "platform", id, key)).rejects.toMatchObject({ statusCode: 404, code: "AFTER_SALE_ACTION_RECEIPT_NOT_FOUND" });
  });
  it("reads durable refund receipts with current finance authorization even if provider configuration is unavailable", async () => {
    const s = setup({ ...proof, kind: "refund_command" });
    await expect(s.service.getActionReceipt(admin, "platform", id, key)).resolves.toEqual({ ...proof, kind: "refund_command" });
    expect(s.access).toHaveBeenCalledWith(admin.accountId);
    s.access.mockResolvedValueOnce({ userId: admin.accountId, roles: [], permissions: [], source: "postgres" });
    await expect(s.service.getActionReceipt(admin, "platform", id, key)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    expect(s.access).toHaveBeenCalledTimes(2);
  });
  it("fails closed if refund finance authorization is unavailable", async () => {
    const s = setup({ ...proof, kind: "refund_command" }); s.access.mockRejectedValueOnce(Error("Synthetic access failure"));
    await expect(s.service.getActionReceipt(admin, "platform", id, key)).rejects.toThrow("Synthetic access failure");
    const missing = createAfterSalesService({ getActionReceipt: s.getActionReceipt, ensurePrincipal: s.ensurePrincipal } as unknown as AfterSalesRepository,
      { provider: "stripe", configured: false, requestRefund: vi.fn(), verifyWebhook: vi.fn() });
    await expect(missing.getActionReceipt(admin, "platform", id, key)).rejects.toMatchObject({ code: "REFUND_FINANCE_AUTHORIZATION_REQUIRED" });
  });
});
