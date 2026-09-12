import assert from "node:assert/strict";
import test from "node:test";
import { createAlipayPaymentRuntime, paymentRuntime } from "../src/shared/payments/paymentRuntime.ts";

const base = "https://candidate.example.test/mobile-candidate/app-api";
const config = { enabled: true, apiBaseUrl: base,
  alipay: { appId: "2021000000000001", sellerId: "2088000000000001", notifyUrl: `${base}/api/payments/provider-events/alipay` } };
function dependencies() {
  return { client: {
    request() { throw new Error("Assembly must not request or create a payment"); },
    requestWithMetadata() { throw new Error("Assembly must not request or create a payment"); },
  }, adapter: paymentRuntime.adapter };
}

test("Alipay-only assembly supports the real gateway path without admitting an unavailable native adapter", () => {
  const configuration = structuredClone(config), deps = dependencies();
  const runtime = createAlipayPaymentRuntime(configuration, deps);
  configuration.alipay.sellerId = "2088999999999999";
  assert.equal(runtime.wechatpay, undefined);
  assert.equal(runtime.alipay.sellerId, config.alipay.sellerId);
  assert.equal(runtime.alipay.notifyUrl, config.alipay.notifyUrl);
  assert.equal(runtime.alipay.actionRoute, "alipay-candidate");
  assert.equal(runtime.client, deps.client);
  assert.equal(runtime.adapter.availability("alipay").status, "unavailable");
  assert.equal(Object.isFrozen(runtime), true);
  assert.equal(Object.isFrozen(runtime.alipay), true);
});

test("disabled Alipay composition never accesses dependencies", () => {
  const deps = new Proxy({}, { get() { throw new Error("Unexpected dependency access"); } });
  assert.equal(createAlipayPaymentRuntime(undefined, deps), paymentRuntime);
  assert.equal(createAlipayPaymentRuntime({ enabled: false }, deps), paymentRuntime);
});

for (const notifyUrl of [
  "https://another.example.test/mobile-candidate/app-api/api/payments/provider-events/alipay",
  "https://candidate.example.test/api/payments/provider-events/alipay",
  `${config.alipay.notifyUrl}?merchant=other`, `${config.alipay.notifyUrl}#return`,
  `${config.alipay.notifyUrl}/`, "http://candidate.example.test/api/payments/provider-events/alipay",
]) test(`rejects mismatched authoritative notification URL: ${notifyUrl}`, () => {
  assert.throws(() => createAlipayPaymentRuntime({ ...config, alipay: { ...config.alipay, notifyUrl } }, dependencies()),
    { code: "ALIPAY_PAYMENT_RUNTIME_INVALID" });
});

for (const apiBaseUrl of ["http://candidate.example.test", `${base}/`, `${base}?other`, `${base}#other`,
  "https://user:password@candidate.example.test", " https://candidate.example.test", "https://candidate.example.test/%2e%2e/app"])
  test(`rejects ambiguous or unsafe API binding: ${apiBaseUrl}`, () => {
    assert.throws(() => createAlipayPaymentRuntime({ ...config, apiBaseUrl }, dependencies()), { code: "ALIPAY_PAYMENT_RUNTIME_INVALID" });
  });

test("rejects incomplete clients and invalid merchant IDs", () => {
  assert.throws(() => createAlipayPaymentRuntime(config), { code: "ALIPAY_PAYMENT_RUNTIME_INVALID" });
  assert.throws(() => createAlipayPaymentRuntime(config, { ...dependencies(), client: { request() {} } }), { code: "ALIPAY_PAYMENT_RUNTIME_INVALID" });
  for (const alipay of [{ ...config.alipay, appId: "wrong" }, { ...config.alipay, sellerId: "wrong" }]) {
    assert.throws(() => createAlipayPaymentRuntime({ ...config, alipay }, dependencies()), { code: "ALIPAY_PAYMENT_RUNTIME_INVALID" });
  }
});
