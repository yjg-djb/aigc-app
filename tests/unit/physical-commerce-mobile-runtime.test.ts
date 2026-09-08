// @vitest-environment node
import { expect, it, vi } from "vitest";
import { createPhysicalCommercePaymentRuntime, paymentRuntime } from "../../apps/mobile/src/shared/payments/paymentRuntime.ts";
import { createAlipayActionRepository } from "../../apps/mobile/src/shared/payments/alipayActionRepository.ts";
const config = { enabled: true as const, wechatpay: { appId: "wxSyntheticApp1", merchantId: "1900000001" }, alipay: { appId: "2021000000000001", sellerId: "2088000000000001", notifyUrl: "https://candidate.example.test/api/payments/provider-events/alipay" } };
function setup() { const client = { request: vi.fn(), requestWithMetadata: vi.fn() }; return { client, adapter: paymentRuntime.adapter! }; }
it("default/disabled runtime returns the closed main boundary without reading injected dependencies", () => {
  const dependencies = new Proxy(setup(), { get() { throw new Error("Unexpected disabled dependency access"); } });
  expect(createPhysicalCommercePaymentRuntime(undefined, dependencies)).toBe(paymentRuntime);
  expect(createPhysicalCommercePaymentRuntime({ enabled: false }, dependencies)).toBe(paymentRuntime);
});
it("captures merchant configuration and fixed route without upgrading the supplied native availability", () => {
  const deps = setup(), configuration = structuredClone(config), runtime = createPhysicalCommercePaymentRuntime(configuration, deps);
  configuration.wechatpay.merchantId = "1999999999"; configuration.alipay.sellerId = "2088999999999999";
  expect(runtime.wechatpay?.merchantId).toBe(config.wechatpay.merchantId); expect(runtime.alipay?.sellerId).toBe(config.alipay.sellerId);
  expect(runtime.alipay?.actionRoute).toBe("physical-commerce-candidate"); expect(Object.isFrozen(runtime.alipay)).toBe(true);
  expect(runtime.adapter?.availability("alipay").status).toBe("unavailable"); expect(deps.client.request).not.toHaveBeenCalled();
});
it.each(["http://candidate.example.test/api/payments/provider-events/alipay", "https://candidate.example.test/other", "https://candidate.example.test/api/payments/provider-events/alipay?merchant=other"])("rejects notification scope override %s", notifyUrl => {
  expect(() => createPhysicalCommercePaymentRuntime({ ...config, alipay: { ...config.alipay, notifyUrl } }, setup())).toThrowError(expect.objectContaining({ code: "PHYSICAL_PAYMENT_RUNTIME_INVALID" }));
});
it("requires explicit typed client/adapter and rejects arbitrary action routes", () => {
  expect(() => createPhysicalCommercePaymentRuntime(config)).toThrow();
  expect(() => createAlipayActionRepository(setup().client, { recoverIntent: vi.fn() }, { ...config.alipay, sessionBinding: "synthetic-session-binding", currentSessionBinding: () => "synthetic-session-binding", actionRoute: "https://other.invalid/action" as never })).toThrow();
});
