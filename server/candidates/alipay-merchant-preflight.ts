import { readAlipayKey } from "../integrations/alipay-key-material.ts";
import { constants, createHash, createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import { captureAlipayMerchant, createAlipayAppOrderSigner } from "../integrations/alipay-app-order.ts";
import { createAlipayPaymentNotificationVerifier } from "../integrations/alipay-payment-notification.ts";

export interface AlipayMerchantPreflightInput {
  readonly appId: string | null;
  readonly sellerId: string | null;
  readonly keyMode: "public_key";
  readonly notifyUrl: string | null;
}
export interface AlipayMerchantKeyMaterials {
  readonly appPrivateKey: string | null;
  readonly alipayPublicKey: string | null;
  /** Public key copied/exported from the target application's signing settings, not a newly derived key. */
  readonly registeredAppPublicKey: string | null;
}
interface Check { readonly name: string; readonly status: "passed" | "blocked"; readonly code: string; }
const rejected = () => new Error("ALIPAY_KEY_MATERIAL_INVALID");
const fingerprint = (key: KeyObject) => createHash("sha256").update(key.export({ type: "spki", format: "der" })).digest("hex");

/** Offline only: no file, environment, database or network access; only a public diagnostic report leaves this boundary. */
export function checkAlipayMerchantMaterial(input: AlipayMerchantPreflightInput, material: AlipayMerchantKeyMaterials) {
  const checks: Check[] = [];
  const add = (name: string, passed: boolean, code: string) => checks.push({ name, status: passed ? "passed" : "blocked", code });
  let merchant: ReturnType<typeof captureAlipayMerchant> | null = null;
  try { merchant = captureAlipayMerchant({ appId: input.appId ?? "", sellerId: input.sellerId ?? "", keyMode: input.keyMode }); }
  catch { /* Report a fixed code, never the supplied identifiers or parser error. */ }
  add("merchant-identifiers", merchant !== null, merchant ? "IDENTIFIER_FORMAT_VALID" : "MERCHANT_IDENTIFIERS_INVALID");
  let notifyUrl: string | null = null;
  try {
    const raw = input.notifyUrl, url = new URL(raw ?? "");
    if (typeof raw !== "string" || raw.length > 255 || url.href !== raw || url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      !url.pathname.endsWith("/api/payments/provider-events/alipay")) throw rejected();
    notifyUrl = raw;
  } catch { /* Missing or unverified callback URL stays blocked. */ }
  add("notify-url", notifyUrl !== null, notifyUrl ? "CALLBACK_URL_FORMAT_VALID" : "CALLBACK_URL_MISSING_OR_INVALID");
  const parse = (name: string, value: string | null, kind: "private" | "public") => {
    if (value === null) { add(name, false, "KEY_MATERIAL_MISSING"); return null; }
    try { const key = readAlipayKey(value, kind); add(name, true, "RSA_2048_KEY_VALID"); return key; }
    catch { add(name, false, "KEY_MATERIAL_INVALID"); return null; }
  };
  const appPrivate = parse("app-private-key", material.appPrivateKey, "private");
  const alipayPublic = parse("alipay-public-key", material.alipayPublicKey, "public");
  const registeredAppPublic = parse("registered-app-public-key", material.registeredAppPublicKey, "public");
  const derivedAppPublic = appPrivate ? createPublicKey(appPrivate.export({ type: "pkcs8", format: "pem" })) : null;
  const appFingerprint = derivedAppPublic ? fingerprint(derivedAppPublic) : null;
  const registeredFingerprint = registeredAppPublic ? fingerprint(registeredAppPublic) : null;
  const platformFingerprint = alipayPublic ? fingerprint(alipayPublic) : null;
  const matched = appFingerprint !== null && appFingerprint === registeredFingerprint;
  add("registered-app-key-match", matched, matched ? "SUPPLIED_APP_PUBLIC_KEY_MATCHES" : "APP_KEY_PAIR_MISSING_OR_MISMATCH");
  const separated = platformFingerprint !== null && appFingerprint !== null && registeredFingerprint !== null &&
    platformFingerprint !== appFingerprint && platformFingerprint !== registeredFingerprint;
  add("key-role-separation", separated, separated ? "APP_AND_PLATFORM_KEYS_DIFFER" : "PLATFORM_KEY_MISSING_OR_APP_KEY_REUSED");
  let rsa2 = false;
  if (appPrivate && registeredAppPublic && matched) {
    const challenge = Buffer.from("ido-alipay-offline-key-check-v1", "utf8");
    try {
      const signature = sign("RSA-SHA256", challenge, { key: appPrivate, padding: constants.RSA_PKCS1_PADDING });
      rsa2 = verify("RSA-SHA256", challenge, { key: registeredAppPublic, padding: constants.RSA_PKCS1_PADDING }, signature);
    } catch { /* No cryptographic exception or signature is returned. */ }
  }
  add("offline-rsa2", rsa2, rsa2 ? "LOCAL_RSA2_CHALLENGE_VERIFIED" : "LOCAL_RSA2_CHECK_BLOCKED");
  let runtimeOptions = false;
  if (merchant && notifyUrl && appPrivate && alipayPublic && matched && separated && rsa2) {
    try {
      const options = { ...merchant, notifyUrl, appPrivateKeyPem: appPrivate.export({ type: "pkcs8", format: "pem" }).toString(),
        alipayPublicKeyPem: alipayPublic.export({ type: "spki", format: "pem" }).toString() };
      createAlipayAppOrderSigner(options);
      createAlipayPaymentNotificationVerifier(options);
      runtimeOptions = true;
    } catch { /* Existing runtime validators remain authoritative for supported configuration. */ }
  }
  add("runtime-option-compatibility", runtimeOptions, runtimeOptions ? "SIGNER_AND_VERIFIER_OPTIONS_ACCEPTED" : "RUNTIME_OPTIONS_NOT_READY");
  return Object.freeze({ scope: "offline-alipay-merchant-material-preflight", status: checks.every(item => item.status === "passed") ? "passed" : "blocked",
    merchant, notifyUrl, checks,
    publicKeyFingerprints: { derivedAppSpkiSha256: appFingerprint, suppliedAppSpkiSha256: registeredFingerprint, alipaySpkiSha256: platformFingerprint },
    remoteRegistrationVerified: false, merchantBindingVerified: false, platformKeyOriginVerified: false, callbackReachableVerified: false,
    paymentAuthorized: false, productionEligible: false,
    pending: ["verify-public-key-origin-in-target-app-settings", "verify-appid-enterprise-pid-and-product-permission", "resolve-qualification-validity-and-limits",
      "deploy-and-verify-notification-route", "device-login-sdk-payment-query-and-refund"] });
}
