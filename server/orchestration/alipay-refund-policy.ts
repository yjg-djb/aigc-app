import { createHash, createPublicKey } from "node:crypto";
import type { AlipayRefundPolicy } from "../context/alipay-refund-command.ts";
import { alipayConfigError, captureAlipayMerchant } from "../integrations/alipay-app-order.ts";
import { validateAlipayRefundReason, type AlipayRefundSignerOptions } from "../integrations/alipay-refund.ts";
import { captureAlipaySigning } from "../integrations/alipay-signing.ts";

export interface AlipayRefundPolicyOptions extends AlipayRefundSignerOptions { readonly alipayPublicKeyPem: string; }
/** One captured merchant/key policy for authorization and dispatch; no secrets in the journal. */
export function captureAlipayRefundPolicy(options: AlipayRefundPolicyOptions, reason: string): AlipayRefundPolicy {
  const signer = captureAlipaySigning(options);
  if (typeof options.alipayPublicKeyPem !== "string" || options.alipayPublicKeyPem.length > 16384 || !/^-----BEGIN (?:RSA )?PUBLIC KEY-----\r?\n/u.test(options.alipayPublicKeyPem)) throw alipayConfigError();
  const platformKey = (() => { try { return createPublicKey(options.alipayPublicKeyPem); } catch { throw alipayConfigError(); } })();
  if (platformKey.asymmetricKeyType !== "rsa" || platformKey.asymmetricKeyDetails?.modulusLength !== 2048) throw alipayConfigError();
  const hash = (key: ReturnType<typeof createPublicKey>) => createHash("sha256").update(key.export({ type: "spki", format: "der" })).digest("hex");
  return Object.freeze({ ...captureAlipayMerchant(options), reason: validateAlipayRefundReason(reason),
    signatureKeySha256: hash(platformKey), signingKeySha256: signer.publicKeySha256 });
}
