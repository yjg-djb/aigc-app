import { describe, expect, it } from "vitest";
import { inspectPhysicalCommercePublicPlan, type PhysicalCommercePublicPlan } from "../../server/orchestration/physical-commerce-public-preflight.ts";

function plan(): PhysicalCommercePublicPlan {
  const wechatpay = { appId: "wxSynthetic123", merchantId: "1900000001" }, alipay = { appId: "2026000000000001", sellerId: "2088000000000001" };
  const notifyUrl = "https://merchant.example.test/api/payments/provider-events/alipay";
  return { expected: { environment: "staging", callbackOrigin: "https://merchant.example.test", publicApiPrefix: "", wechatpay, alipay },
    server: { environment: "staging", channelEnvironment: "production", wechatpay: { ...wechatpay, merchantCertificateSerial: "AB1234",
      trustedKeyIds: ["PUB_KEY_ID_1234"], notifyUrl: "https://merchant.example.test/api/payments/provider-events/wechatpay",
      refundNotifyUrl: "https://merchant.example.test/api/payments/refunds/provider-events/wechatpay" },
    alipay: { ...alipay, keyMode: "public_key", verificationKeySha256: "a".repeat(64), notifyUrl } },
    mobile: { environment: "staging", wechatpay, alipay: { ...alipay, notifyUrl } },
    native: { wechatpay: { registryStatus: "spike-required", adapterStatus: "unavailable" }, alipay: { registryStatus: "spike-required", adapterStatus: "unavailable" } } };
}
describe("physical commerce public deployment preflight", () => {
  function prefixed(prefix: string): PhysicalCommercePublicPlan {
    const input = plan(), url = (path: string) => input.expected.callbackOrigin + prefix + path;
    return { ...input, expected: { ...input.expected, publicApiPrefix: prefix },
      server: { ...input.server, wechatpay: { ...input.server.wechatpay,
        notifyUrl: url("/api/payments/provider-events/wechatpay"), refundNotifyUrl: url("/api/payments/refunds/provider-events/wechatpay") },
      alipay: { ...input.server.alipay, notifyUrl: url("/api/payments/provider-events/alipay") } },
      mobile: { ...input.mobile, alipay: { ...input.mobile.alipay, notifyUrl: url("/api/payments/provider-events/alipay") } } };
  }
  it.each(["/app-api", "/mobile-candidate/app-api"])("accepts approved public proxy prefix %s for all four callbacks", prefix => {
    const result = inspectPhysicalCommercePublicPlan(prefixed(prefix));
    expect(result.publicConfigurationConsistent).toBe(true);
    expect(result.issues.every(issue => issue.code.startsWith("NATIVE_"))).toBe(true);
  });
  it("rejects a different prefix even on the approved origin", () => {
    const input = prefixed("/app-api");
    const result = inspectPhysicalCommercePublicPlan({ ...input, expected: { ...input.expected, publicApiPrefix: "/mobile-candidate/app-api" } });
    expect(result.issues.filter(issue => issue.code === "CALLBACK_MISMATCH")).toHaveLength(4);
  });
  it.each(["/app-api/../other", "/app-api/%2e%2e/other", "/app-api%2fother", "//app-api", "/app-api/", "/app-api\\other", "https://other.test", "/app-api?x=1"])("rejects noncanonical approved prefix %s", prefix => {
    expect(inspectPhysicalCommercePublicPlan(prefixed(prefix)).issues).toContainEqual({ field: "expected.publicApiPrefix", code: "INVALID" });
  });
  it.each(["/app-api/../app-api", "/app-api/%2e%2e/app-api", "/app-api%2f", "/app-api//"])("rejects callback path normalization/escape %s", path => {
    const input = prefixed("/app-api");
    const result = inspectPhysicalCommercePublicPlan({ ...input, server: { ...input.server, alipay: { ...input.server.alipay,
      notifyUrl: input.expected.callbackOrigin + path + "/api/payments/provider-events/alipay" } } });
    expect(result.issues.some(issue => issue.field === "server.alipay.notifyUrl")).toBe(true);
  });
  it("reports native admission separately even when all public descriptors match", () => {
    const result = inspectPhysicalCommercePublicPlan(plan());
    expect(result.publicConfigurationConsistent).toBe(true); expect(result.status).toBe("blocked");
    expect(result.issues).toHaveLength(4);
    expect(result.issues).toContainEqual({ field: "native.wechatpay.registryStatus", code: "NATIVE_REGISTRY_NOT_APPROVED" });
    expect(result.paymentEnabled).toBe(false); expect(result.paymentAccepted).toBe(false);
  });
  it("even declared native admission never enables payment or claims validation of channel/key/SDK evidence", () => {
    const input = plan(), declared = { registryStatus: "approved", adapterStatus: "available" };
    const result = inspectPhysicalCommercePublicPlan({ ...input, native: { wechatpay: declared, alipay: declared } });
    expect(result).toMatchObject({ status: "public-inputs-consistent", evidence: "caller-declared-public-inputs-only", issues: [], paymentEnabled: false, paymentAccepted: false });
  });
  it("names all missing public App/merchant/key identifiers without constructing a crypto client", () => {
    const result = inspectPhysicalCommercePublicPlan({ expected: {}, server: {}, mobile: {}, native: {} });
    for (const field of ["expected.publicApiPrefix", "server.wechatpay.appId", "server.wechatpay.merchantId", "server.wechatpay.merchantCertificateSerial",
      "server.wechatpay.trustedKeyIds", "server.alipay.appId", "server.alipay.sellerId", "server.alipay.verificationKeySha256", "server.alipay.notifyUrl"]) {
      expect(result.issues).toContainEqual({ field, code: "MISSING" });
    }
    expect(result.publicConfigurationConsistent).toBe(false);
  });
  it("rejects app/merchant drift, mixed deployment environments and unsupported channel sandbox", () => {
    const input = plan();
    const result = inspectPhysicalCommercePublicPlan({ ...input, server: { ...input.server, environment: "production", channelEnvironment: "sandbox" },
      mobile: { ...input.mobile, environment: "development", wechatpay: { ...input.mobile.wechatpay, merchantId: "1999999999" }, alipay: { ...input.mobile.alipay, appId: "2026000000000002" } } });
    for (const [field, code] of [["server.environment", "ENVIRONMENT_MISMATCH"], ["mobile.environment", "ENVIRONMENT_MISMATCH"],
      ["server.channelEnvironment", "CHANNEL_ENVIRONMENT_UNSUPPORTED"], ["mobile.wechatpay.merchantId", "IDENTITY_MISMATCH"], ["mobile.alipay.appId", "IDENTITY_MISMATCH"]]) {
      expect(result.issues).toContainEqual({ field, code });
    }
  });
  it.each(["http://merchant.example.test/api/payments/provider-events/alipay", "https://wrong.example.test/api/payments/provider-events/alipay",
    "https://merchant.example.test/wrong", "https://merchant.example.test/api/payments/provider-events/alipay?secret=synthetic",
    "https://user:synthetic@merchant.example.test/api/payments/provider-events/alipay"])("rejects unsafe or wrong callback without reflecting its value: %s", notifyUrl => {
    const input = plan(); const result = inspectPhysicalCommercePublicPlan({ ...input, server: { ...input.server, alipay: { ...input.server.alipay, notifyUrl } } });
    expect(result.issues.some(value => value.field === "server.alipay.notifyUrl")).toBe(true);
    expect(JSON.stringify(result)).not.toContain(notifyUrl); expect(JSON.stringify(result)).not.toContain("synthetic");
  });
  it("checks refund callback and public-key mode without inventing an Alipay certificate identifier", () => {
    const input = plan(); const result = inspectPhysicalCommercePublicPlan({ ...input, server: { ...input.server,
      wechatpay: { ...input.server.wechatpay, refundNotifyUrl: input.server.wechatpay!.notifyUrl, trustedKeyIds: ["ABC", "ABC"] },
      alipay: { ...input.server.alipay, keyMode: "certificate", verificationKeySha256: "invalid" } } });
    expect(result.issues).toContainEqual({ field: "server.wechatpay.refundNotifyUrl", code: "CALLBACK_MISMATCH" });
    for (const field of ["server.wechatpay.trustedKeyIds", "server.alipay.keyMode", "server.alipay.verificationKeySha256"]) expect(result.issues).toContainEqual({ field, code: "INVALID" });
  });
  it("never reads or returns unexpected secret properties and results do not retain caller aliases", () => {
    const input = plan();
    for (const key of ["merchantPrivateKeyPem", "apiV3Key", "appPrivateKeyPem", "accessToken"]) {
      Object.defineProperty(input.server, key, { get() { throw new Error("secret accessed"); } });
    }
    const result = inspectPhysicalCommercePublicPlan(input);
    expect(Object.isFrozen(result)).toBe(true); expect(Object.isFrozen(result.issues)).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/wxSynthetic|1900000001|merchantPrivateKeyPem|apiV3Key|accessToken/);
  });
});
