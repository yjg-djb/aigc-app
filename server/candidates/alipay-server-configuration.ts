import { readAlipayLocalText } from "./alipay-local-material.mjs";
import { checkAlipayMerchantMaterial } from "./alipay-merchant-preflight.ts";
import { readAlipayKey } from "../integrations/alipay-key-material.ts";

const fields = ["appId", "sellerId", "keyMode", "notifyUrl", "appPrivateKeyPath", "alipayPublicKeyPath", "registeredAppPublicKeyPath"];
const rejected = () => Object.assign(new Error("支付宝服务端配置校验未通过"), { code: "ALIPAY_SERVER_CONFIGURATION_INVALID" });

/** Absent path leaves the existing host disabled. An explicit but invalid configuration stops startup.
 * Never derives a callback URL, scans for keys, generates keys or uses ambient inline credentials. */
export function loadAlipayServerConfiguration(environment: Readonly<Record<string, string | undefined>>) {
  const path = environment.ALIPAY_SERVER_CONFIG_PATH;
  if (path === undefined) return null;
  try {
    // The existing generic refund worker owns Stripe's journal, not this merchant's Alipay commands.
    if (environment.STRIPE_SECRET_KEY || environment.STRIPE_WEBHOOK_SECRET) throw rejected();
    const input: unknown = JSON.parse(readAlipayLocalText(path, 65536));
    if (!input || typeof input !== "object" || Array.isArray(input)) throw rejected();
    const value = input as Record<string, unknown>;
    if (Object.keys(value).sort().join(",") !== [...fields].sort().join(",") || fields.some(key => typeof value[key] !== "string") || value.keyMode !== "public_key") throw rejected();
    const merchant = { appId: value.appId as string, sellerId: value.sellerId as string, keyMode: "public_key" as const, notifyUrl: value.notifyUrl as string };
    const keys = {
      appPrivateKey: readAlipayLocalText(value.appPrivateKeyPath as string, 16384, true),
      alipayPublicKey: readAlipayLocalText(value.alipayPublicKeyPath as string, 16384, true),
      registeredAppPublicKey: readAlipayLocalText(value.registeredAppPublicKeyPath as string, 16384, true),
    };
    const preflight = checkAlipayMerchantMaterial(merchant, keys);
    if (preflight.status !== "passed") throw rejected();
    const appPrivateKeyPem = readAlipayKey(keys.appPrivateKey, "private").export({ type: "pkcs8", format: "pem" }).toString();
    const alipayPublicKeyPem = readAlipayKey(keys.alipayPublicKey, "public").export({ type: "spki", format: "pem" }).toString();
    // Material remains in the private closure. Inspecting/serializing configuration exposes only public evidence.
    return Object.freeze({ preflight, options: () => ({ ...merchant, appPrivateKeyPem, alipayPublicKeyPem }) });
  } catch {
    // No paths, parser fragments, key bodies or nested crypto/filesystem causes reach startup logs.
    throw rejected();
  }
}
