// @vitest-environment node
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, vi } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { createDesignerPurchaseService } from "../../server/candidates/designer-purchase-service.ts";
import { createDesignerPurchaseRoutes } from "../../server/api/routes/designer-purchase-routes.ts";
type Service = ReturnType<typeof createDesignerPurchaseService>;
const principal: IdentityPrincipal = { accountId: "80000000-0000-4000-8000-000000000001", accountDomain: "consumer", issuer: "https://synthetic.invalid", subject: "test", role: "consumer", email: null, displayName: "Synthetic", avatarUrl: null, assuranceLevel: "aal2", authenticationMethods: [] };
async function harness(run: (url: string, service: { [K in keyof Service]: ReturnType<typeof vi.fn<Service[K]>> }, authorize: ReturnType<typeof vi.fn<() => Promise<IdentityPrincipal>>>) => Promise<void>) {
  const service = { summary: vi.fn<Service["summary"]>(), context: vi.fn<Service["context"]>(), quote: vi.fn<Service["quote"]>(), product: vi.fn<Service["product"]>(), cart: vi.fn<Service["cart"]>() };
  const authorize = vi.fn(async () => principal), route = createDesignerPurchaseRoutes({ authenticate: authorize, service });
  const server = createServer((req, res) => { void route({ req, res, url: new URL(req.url!, "http://localhost") }); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ai/designer`, service, authorize); }
  finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
}
it("routes private product reads and cart operations with authentication and no-store", async () => harness(async (base, service) => {
  service.cart.mockResolvedValue({ items: [] });
  const response = await fetch(`${base}/purchase-cart`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ operation: "list" }) });
  expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toBe("no-store"); expect(await response.json()).toEqual({ cart: { items: [] } });
  expect(service.cart).toHaveBeenCalledWith(principal, { operation: "list" }, expect.any(AbortSignal));
  service.product.mockRejectedValue({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE", statusCode: 404 });
  const product = await fetch(`${base}/purchase-product`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  expect(product.status).toBe(404); expect(service.product).toHaveBeenCalledOnce();
}));
it("rejects management identities and unsupported methods before the new handlers run", async () => harness(async (base, service, authorize) => {
  expect((await fetch(`${base}/purchase-cart`)).status).toBe(405);
  authorize.mockResolvedValue({ ...principal, accountDomain: "store" });
  expect((await fetch(`${base}/purchase-product`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status).toBe(403);
  expect(service.cart).not.toHaveBeenCalled(); expect(service.product).not.toHaveBeenCalled();
}));
it("returns a missing cart schema as unavailable and redacts unknown server errors", async () => harness(async (base, service) => {
  const post = () => fetch(`${base}/purchase-cart`, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"operation":"list"}' });
  service.cart.mockRejectedValueOnce({ code: "AI_DESIGNER_CART_SCHEMA_REQUIRED", statusCode: 503 });
  const unavailable = await post(); expect(unavailable.status).toBe(503); expect(await unavailable.json()).toMatchObject({ code: "AI_DESIGNER_CART_SCHEMA_REQUIRED" });
  service.cart.mockRejectedValueOnce(Error("private storage secret"));
  const failed = await post(); expect(failed.status).toBe(500); expect(await failed.text()).not.toContain("private storage secret");
}));

it("serves the authenticated reference-price observation and denies management callers", async () => harness(async (base, service, authorize) => {
  const body = { designVersionId: principal.accountId };
  const summary = { ...body, currency: "CNY" as const, amountUnit: "CNY_fen" as const, unitPriceMinor: 12900, customizationFeeMinor: 0, priceKind: "from" as const, validity: "quote_required" as const };
  service.summary.mockResolvedValue(summary);
  const post = () => fetch(`${base}/purchase-summary`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await post(); expect(result.status).toBe(200); expect(result.headers.get("cache-control")).toBe("no-store");
  expect(await result.json()).toEqual({ summary }); expect(service.summary).toHaveBeenCalledWith(principal, body, expect.any(AbortSignal));
  authorize.mockResolvedValue({ ...principal, accountDomain: "store" });
  expect((await post()).status).toBe(403); expect(service.summary).toHaveBeenCalledOnce();
}));
