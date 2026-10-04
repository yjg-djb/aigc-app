import { describe, expect, it, vi } from "vitest";
import { createAfterSalesRoutes } from "../../server/api/routes/after-sales-routes.ts";
import { createAfterSalesService } from "../../server/orchestration/after-sales-service.ts";

const accountId = "a3300000-0000-4000-8000-000000000001", fulfillmentId = "a3300000-0000-4000-8000-000000000002";
const principal = { accountId, subject: "consumer", issuer: "test", email: null, displayName: "Consumer", avatarUrl: null,
  role: "consumer" as const, assuranceLevel: "aal1" as const, authenticationMethods: [] };
const item = { fulfillment_id: fulfillmentId, order_id: "a3300000-0000-4000-8000-000000000003", eligible: true, reason: null,
  currency: "CNY", available_amount: 10, refunded_amount: 40, pending_refund_amount: 0, active_request_id: null, as_of: "2026-10-04T00:00:00.000Z" };
const url = (prefix = "/api/after-sales") => new URL(`https://api.example.test${prefix}/fulfillments/${fulfillmentId}/refund-eligibility`);

describe("consumer refund eligibility route and account authority", () => {
  it("uses an authenticated GET and marks its current monetary snapshot no-store", async () => {
    const refundEligibility = vi.fn().mockResolvedValue(item), authenticate = vi.fn().mockResolvedValue(principal), send = vi.fn(), readJsonBody = vi.fn(), setHeader = vi.fn();
    const route = createAfterSalesRoutes({ service: { refundEligibility } as never, authenticate, send, readJsonBody });
    expect(await route({ req: { method: "GET", headers: {} } as never, res: { setHeader } as never, url: url() })).toBe(true);
    expect(refundEligibility).toHaveBeenCalledWith(principal, fulfillmentId); expect(readJsonBody).not.toHaveBeenCalled();
    expect(setHeader).toHaveBeenCalledWith("Cache-Control", "no-store"); expect(send).toHaveBeenCalledWith(expect.anything(), 200, item);
  });
  it.each(["/api/admin/after-sales", "/api/merchant/after-sales"])("does not grant an owner-read endpoint to the %s route", async prefix => {
    const refundEligibility = vi.fn(), route = createAfterSalesRoutes({ service: { refundEligibility } as never, authenticate: vi.fn().mockResolvedValue(principal), send: vi.fn(), readJsonBody: vi.fn() });
    expect(await route({ req: { method: "GET", headers: {} } as never, res: {} as never, url: url(prefix) })).toBe(false);
    expect(refundEligibility).not.toHaveBeenCalled();
  });
  it("cannot be used as a mutation endpoint", async () => {
    const refundEligibility = vi.fn(), route = createAfterSalesRoutes({ service: { refundEligibility } as never, authenticate: vi.fn().mockResolvedValue(principal), send: vi.fn(), readJsonBody: vi.fn() });
    expect(await route({ req: { method: "POST", headers: {} } as never, res: {} as never, url: url() })).toBe(false); expect(refundEligibility).not.toHaveBeenCalled();
  });
  it("does not query eligibility when authentication fails", async () => {
    const refundEligibility = vi.fn(), send = vi.fn(), error = Object.assign(new Error("Sign in required"), { statusCode: 401 });
    const route = createAfterSalesRoutes({ service: { refundEligibility } as never, authenticate: vi.fn().mockRejectedValue(error), send, readJsonBody: vi.fn() });
    await expect(route({ req: { method: "GET", headers: {} } as never, res: {} as never, url: url() })).rejects.toBe(error);
    expect(refundEligibility).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled();
  });
  it("validates ids, binds the authenticated account, and treats missing and foreign targets as 404", async () => {
    const refundEligibility = vi.fn().mockResolvedValueOnce(item).mockResolvedValueOnce(null), ensurePrincipal = vi.fn();
    const service = createAfterSalesService({ refundEligibility, ensurePrincipal } as never, { configured: false } as never);
    await expect(service.refundEligibility(principal, "invalid")).rejects.toMatchObject({ code: "INVALID_RESOURCE_ID" });
    expect(ensurePrincipal).not.toHaveBeenCalled(); expect(refundEligibility).not.toHaveBeenCalled();
    expect(await service.refundEligibility(principal, fulfillmentId)).toEqual(item);
    expect(refundEligibility).toHaveBeenCalledWith(accountId, fulfillmentId);
    await expect(service.refundEligibility(principal, fulfillmentId)).rejects.toMatchObject({ statusCode: 404, code: "AFTER_SALE_NOT_FOUND" });
  });
  it("propagates repository failure rather than returning eligible or zero balance", async () => {
    const error = new Error("Database unavailable"), service = createAfterSalesService({ ensurePrincipal: vi.fn(), refundEligibility: vi.fn().mockRejectedValue(error) } as never, { configured: false } as never);
    await expect(service.refundEligibility(principal, fulfillmentId)).rejects.toBe(error);
  });
});
