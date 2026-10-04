// @vitest-environment node
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { expect, it, vi } from "vitest";
import { createStoreOnboardingRoutes, isStoreOnboardingRequest } from "../../server/api/routes/store-onboarding-routes.ts";
it("restricts the onboarding exception to exact GET/POST requests", () => {
  for (const method of ["GET", "POST"]) expect(isStoreOnboardingRequest({ url: "/api/merchant/onboarding", method })).toBe(true);
  for (const url of ["/api/merchant/onboarding/", "/api/merchant/onboarding/approve", "/api/merchant/store", "/api/admin/onboarding", "/api/store-application"]) expect(isStoreOnboardingRequest({ url, method: "POST" })).toBe(false);
  expect(isStoreOnboardingRequest({ url: "/api/merchant/onboarding", method: "PATCH" })).toBe(false);
});
it("authenticates before reads or writes and does not trust a principal supplied in the body", async () => {
  const authenticated = { id: "verified-store-principal" }, read = vi.fn(), submit = vi.fn();
  const authenticate = vi.fn().mockRejectedValueOnce(new Error("wrong identity domain")).mockResolvedValue(authenticated);
  const req = new IncomingMessage(new Socket());
  req.url = "/api/merchant/onboarding"; req.method = "POST"; req.headers = { "idempotency-key": "synthetic-key" };
  const res = new ServerResponse(req);
  const route = createStoreOnboardingRoutes({ authenticate, read, submit, readJsonBody: async () => ({ id: "untrusted" }), send: vi.fn() });
  await expect(route({ req, res })).rejects.toThrow("wrong identity domain"); expect(submit).not.toHaveBeenCalled(); expect(read).not.toHaveBeenCalled();
  expect(await route({ req, res })).toBe(true);
  expect(submit).toHaveBeenCalledWith(authenticated, { id: "untrusted" }, "synthetic-key");
  expect(res.getHeader("cache-control")).toBe("no-store");
  req.destroy(); res.destroy();
});
