// @vitest-environment node
import type { IncomingMessage, ServerResponse } from "node:http";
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
  const req = { url: "/api/merchant/onboarding", method: "POST", headers: { "idempotency-key": "synthetic-key" } } as IncomingMessage;
  const res = { setHeader: vi.fn() } as unknown as ServerResponse;
  const route = createStoreOnboardingRoutes({ authenticate, read, submit, readJsonBody: async () => ({ id: "untrusted" }), send: vi.fn() });
  await expect(route({ req, res })).rejects.toThrow("wrong identity domain"); expect(submit).not.toHaveBeenCalled(); expect(read).not.toHaveBeenCalled();
  expect(await route({ req, res })).toBe(true);
  expect(submit).toHaveBeenCalledWith(authenticated, { id: "untrusted" }, "synthetic-key");
});
