// Offline public deployment review. No dotenv, candidate construction, SDK launch or network.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { inspectPhysicalCommercePublicPlan } from "../server/orchestration/physical-commerce-public-preflight.ts";
import { physicalPaymentAdapter } from "../apps/mobile/src/platform/payments/physicalPaymentAdapter.ts";

/** Call with public expected/server/mobile descriptors only. Caller native declarations
 * are never read: admission comes from this checkout's registry and main adapter. */
export function inspectRepositoryPublicPlan(plan) {
  const registry = JSON.parse(readFileSync(new URL("../config/mobile-sdk-registry.json", import.meta.url), "utf8"));
  const native = {}, sources = {};
  for (const [provider, capability] of [["wechatpay", "wechat-open-sdk"], ["alipay", "alipay-app-sdk"]]) {
    const entries = registry.capabilities.filter(value => value.id === capability);
    if (entries.length !== 1) throw new Error("PAYMENT_REGISTRY_CAPABILITY_AMBIGUOUS");
    const available = physicalPaymentAdapter.availability(provider);
    const handoff = provider === "wechatpay" ? physicalPaymentAdapter.launchWechatpay : physicalPaymentAdapter.launchAlipay;
    const adapterStatus = available.status === "available" && typeof handoff === "function" ? "available" : "unavailable";
    native[provider] = { registryStatus: entries[0].status, adapterStatus };
    sources[provider] = { capability, registryStatus: entries[0].status, adapterStatus,
      adapterReason: available.status === "unavailable" ? available.reason : adapterStatus === "unavailable" ? "handoff-not-implemented" : null };
  }
  return { ...inspectPhysicalCommercePublicPlan({ expected: plan.expected, server: plan.server, mobile: plan.mobile, native }),
    admissionSource: { registry: "config/mobile-sdk-registry.json", adapter: "apps/mobile/src/platform/payments/physicalPaymentAdapter.ts", providers: sources } };
}

export function syntheticPublicPlan(scenario) {
  if (!["consistent", "missing", "conflict"].includes(scenario)) throw new Error("PUBLIC_PAYMENT_SCENARIO_INVALID");
  const wechatpay = { appId: "wxSynthetic123", merchantId: "1900000001" }, alipay = { appId: "2026000000000001", sellerId: "2088000000000001" };
  const notifyUrl = "https://merchant.example.test/app-api/api/payments/provider-events/alipay";
  const input = { expected: { environment: "staging", callbackOrigin: "https://merchant.example.test", publicApiPrefix: "/app-api", wechatpay, alipay },
    server: { environment: "staging", channelEnvironment: "production", wechatpay: { ...wechatpay, merchantCertificateSerial: "AB1234",
      trustedKeyIds: ["PUB_KEY_ID_1234"], notifyUrl: "https://merchant.example.test/app-api/api/payments/provider-events/wechatpay",
      refundNotifyUrl: "https://merchant.example.test/app-api/api/payments/refunds/provider-events/wechatpay" },
    alipay: { ...alipay, keyMode: "public_key", verificationKeySha256: "a".repeat(64), notifyUrl } },
    mobile: { environment: "staging", wechatpay: { ...wechatpay }, alipay: { ...alipay, notifyUrl } } };
  if (scenario === "missing") { input.server.wechatpay = {}; input.server.alipay = {}; }
  if (scenario === "conflict") {
    input.server.environment = "production"; input.server.channelEnvironment = "sandbox";
    input.mobile.wechatpay.merchantId = "1999999999"; input.mobile.alipay.appId = "2026000000000002";
    input.server.wechatpay.refundNotifyUrl = "https://other.example.test/api/payments/refunds/provider-events/wechatpay";
  }
  return input;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4 || process.argv[2] !== "--synthetic") throw new Error("usage");
    const result = inspectRepositoryPublicPlan(syntheticPublicPlan(process.argv[3]));
    console.log(JSON.stringify({ scenario: process.argv[3], synthetic: true, ...result }, null, 2));
    process.exitCode = result.status === "blocked" ? 2 : 0;
  } catch {
    console.error("PUBLIC_PAYMENT_PREFLIGHT_FAILED: use --synthetic consistent|missing|conflict; no credential or environment files accepted");
    process.exitCode = 1;
  }
}
