import { createHash } from "node:crypto";
import { readAlipayLocalText } from "./alipay-local-material.mjs";
import { readAlipayKey } from "../integrations/alipay-key-material.ts";
import { captureAlipayMerchant } from "../integrations/alipay-app-order.ts";
import { createAlipaySigningClient } from "../integrations/alipay-signing-client.ts";
import { captureAlipaySigning } from "../integrations/alipay-signing.ts";

const fields = ["appId", "sellerId", "keyMode", "notifyUrl", "signerSocketPath", "alipayPublicKeyPath", "registeredAppPublicKeyPath"];
const rejected = () => Object.assign(new Error("支付宝服务端配置校验未通过"), { code: "ALIPAY_SERVER_CONFIGURATION_INVALID" });

/** The API accepts only public material and a Unix socket. Reject private-key configuration before any key file read. */
export function loadAlipayServerConfiguration(environment: Readonly<Record<string, string | undefined>>) {
  const path = environment.ALIPAY_SERVER_CONFIG_PATH;
  if (path === undefined) return null;
  try {
    if (environment.STRIPE_SECRET_KEY || environment.STRIPE_WEBHOOK_SECRET) throw rejected();
    const input: unknown = JSON.parse(readAlipayLocalText(path, 65536));
    if (!input || typeof input !== "object" || Array.isArray(input)) throw rejected();
    const value = input as Record<string, unknown>;
    if (Object.keys(value).sort().join(",") !== [...fields].sort().join(",") || fields.some(key => typeof value[key] !== "string") || value.keyMode !== "public_key") throw rejected();
    const merchant = { ...captureAlipayMerchant({ appId: value.appId as string, sellerId: value.sellerId as string, keyMode: "public_key" }), notifyUrl: value.notifyUrl as string };
    const url = new URL(merchant.notifyUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search || url.href !== merchant.notifyUrl || merchant.notifyUrl.length > 255) throw rejected();
    const app = readAlipayKey(readAlipayLocalText(value.registeredAppPublicKeyPath as string, 16384), "public");
    const platform = readAlipayKey(readAlipayLocalText(value.alipayPublicKeyPath as string, 16384), "public");
    const sha = (key: typeof app) => createHash("sha256").update(key.export({ type: "spki", format: "der" })).digest("hex");
    if (sha(app) === sha(platform)) throw rejected();
    const signingProvider = createAlipaySigningClient(value.signerSocketPath as string, app.export({ type: "spki", format: "pem" }).toString());
    captureAlipaySigning({ signingProvider });
    const alipayPublicKeyPem = platform.export({ type: "spki", format: "pem" }).toString();
    return Object.freeze({ preflight: Object.freeze({ status: "public-configuration-validated", signingMode: "isolated_socket", appPublicKeySha256: sha(app),
      alipayPublicKeySha256: sha(platform), merchantBindingVerified: false, privateKeyLoadedByApi: false }),
      options: () => ({ ...merchant, signingProvider, alipayPublicKeyPem }) });
  } catch { throw rejected(); }
}
