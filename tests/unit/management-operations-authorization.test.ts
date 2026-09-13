import type { IncomingMessage } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { createManagementOperationsAuthorization } from "../../server/api/routes/management-operations-authorization.ts";
describe("management financial and after-sales authorization", () => {
  it.each([
    ["GET", "/api/admin/settlement-batches", "platform.finance.read"],
    ["POST", "/api/admin/settlement-batches/id/actions", "platform.finance.manage"],
    ["GET", "/api/admin/settlement-reconciliations/export.csv", "platform.finance.read"],
    ["POST", "/api/admin/settlement-adjustments/id/actions", "platform.finance.manage"],
    ["GET", "/api/admin/payment-anomalies", "platform.finance.read"],
    ["GET", "/api/admin/payment-operations/query-jobs", "platform.finance.read"],
    ["POST", "/api/admin/wechatpay-refunds/id/review", "platform.finance.manage"],
    ["POST", "/api/admin/alipay-refunds/id/review", "platform.finance.manage"],
    ["GET", "/api/admin/after-sales/id/messages", "platform.after_sales.read"],
    ["POST", "/api/admin/after-sales/id/actions", "platform.after_sales.manage"],
    ["POST", "/api/admin/refund-inventory/effects/id/compensations", "platform.after_sales.manage"],
  ])("requires %s %s permission", async (method, path, permission) => {
    const authorize = vi.fn(async () => {}), principal = { accountId: "actor" }, guard = createManagementOperationsAuthorization({ authenticate: async () => principal, authorize });
    expect(await guard({ req: { method } as IncomingMessage, url: new URL(path, "http://local") })).toBe(false);
    expect(authorize).toHaveBeenCalledWith(principal, permission);
  });
  it("stops dispatch on denied access and leaves unrelated merchant endpoints alone", async () => {
    const authenticate = vi.fn(async () => ({})), authorize = vi.fn(async () => { throw Object.assign(new Error("Denied"), { statusCode: 403 }); }), guard = createManagementOperationsAuthorization({ authenticate, authorize });
    await expect(guard({ req: { method: "POST" } as IncomingMessage, url: new URL("http://local/api/admin/settlement-batches") })).rejects.toMatchObject({ statusCode: 403 });
    authenticate.mockClear();
    for (const path of ["/api/merchant/after-sales", "/api/merchant/settlements", "/api/admin/settlement-batches-sibling", "/api/payment/webhook"]) expect(await guard({ req: { method: "POST" } as IncomingMessage, url: new URL(path, "http://local") })).toBe(false);
    expect(authenticate).not.toHaveBeenCalled();
  });
});
