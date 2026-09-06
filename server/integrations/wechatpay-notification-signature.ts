import { constants, createHash, createPublicKey, verify, type KeyObject } from "node:crypto";

import { paymentError, type ProviderWebhookRequest } from "../context/payment.ts";

const MAX_BODY_BYTES = 1_048_576;
const MAX_CLOCK_SKEW_SECONDS = 300;
const KEY_ID = /^(?:PUB_KEY_ID_[0-9]{1,32}|[A-F0-9]{1,64})$/u;
const SIGNATURE_TYPE = "WECHATPAY2-SHA256-RSA2048";

export interface WechatpayTrustedPublicKey {
  readonly keyId: string;
  readonly publicKeyPem: string;
}

export interface WechatpayNotificationSignatureOptions {
  /** Explicitly trusted server-side keys. Certificate discovery/rotation is owned by deployment. */
  readonly trustedKeys: readonly WechatpayTrustedPublicKey[];
  /** Milliseconds since the Unix epoch. */
  readonly now?: () => number;
}

/** Signature evidence only; this is not a decrypted or verified payment fact. */
export interface WechatpaySignedNotification {
  readonly provider: "wechatpay";
  readonly keyId: string;
  readonly signedAt: string;
  readonly receivedAt: string;
  readonly payloadHash: string;
  readonly body: string;
}

function configurationError(): Error {
  return paymentError("微信支付通知验签配置无效", 503, "WECHATPAY_SIGNATURE_CONFIG_INVALID");
}

function signatureError(): Error {
  return paymentError("微信支付通知未通过签名验证", 401, "PAYMENT_WEBHOOK_SIGNATURE_INVALID");
}

function trustedPublicKeys(values: readonly WechatpayTrustedPublicKey[]): ReadonlyMap<string, KeyObject> {
  if (!Array.isArray(values) || values.length < 1 || values.length > 16) throw configurationError();
  const keys = new Map<string, KeyObject>();
  for (const value of values) {
    if (!value || typeof value.keyId !== "string" || !KEY_ID.test(value.keyId) || keys.has(value.keyId)
      || typeof value.publicKeyPem !== "string" || value.publicKeyPem.length > 16_384
      || !/^-----BEGIN (?:RSA )?PUBLIC KEY-----\r?\n/u.test(value.publicKeyPem)) throw configurationError();
    let key: KeyObject;
    try { key = createPublicKey(value.publicKeyPem); } catch { throw configurationError(); }
    if (key.type !== "public" || key.asymmetricKeyType !== "rsa"
      || key.asymmetricKeyDetails?.modulusLength !== 2048) throw configurationError();
    keys.set(value.keyId, key);
  }
  return keys;
}

function header(headers: ProviderWebhookRequest["headers"], name: string, optional = false): string | undefined {
  const entries = Object.entries(headers).filter(([key]) => key.toLowerCase() === name);
  if (entries.length === 0 && optional) return undefined;
  if (entries.length !== 1 || typeof entries[0]![1] !== "string") throw signatureError();
  return entries[0]![1];
}

/** No network access, environment lookup, payment state mutation or automatic key fallback. */
export function createWechatpayNotificationSignatureVerifier(options: WechatpayNotificationSignatureOptions) {
  if (!options || (options.now !== undefined && typeof options.now !== "function")) throw configurationError();
  const keys = trustedPublicKeys(options.trustedKeys);
  const now = options.now ?? Date.now;

  return Object.freeze({
    verifyNotification(input: ProviderWebhookRequest): WechatpaySignedNotification {
      if (!input || input.provider !== "wechatpay") throw signatureError();
      if (!Buffer.isBuffer(input.rawBody) || input.rawBody.length === 0 || input.rawBody.length > MAX_BODY_BYTES) {
        throw paymentError("微信支付通知报文大小无效", 400, "WECHATPAY_NOTIFICATION_BODY_INVALID");
      }
      if (!input.headers || typeof input.headers !== "object" || Array.isArray(input.headers)) throw signatureError();
      const body = Buffer.from(input.rawBody);
      const timestamp = header(input.headers, "wechatpay-timestamp")!;
      const nonce = header(input.headers, "wechatpay-nonce")!;
      const keyId = header(input.headers, "wechatpay-serial")!;
      const signature = header(input.headers, "wechatpay-signature")!;
      const signatureType = header(input.headers, "wechatpay-signature-type", true);
      if (!/^[1-9][0-9]{0,15}$/u.test(timestamp) || !Number.isSafeInteger(Number(timestamp))
        || !Number.isFinite(new Date(Number(timestamp) * 1000).getTime())
        || !/^[\x21-\x7e]{1,128}$/u.test(nonce) || !KEY_ID.test(keyId)
        || (signatureType !== undefined && signatureType !== SIGNATURE_TYPE)) throw signatureError();
      // RSA-2048 signatures are exactly 256 bytes in canonical padded Base64.
      if (signature.length !== 344 || !/^[A-Za-z0-9+/]{342}==$/u.test(signature)) throw signatureError();
      const signatureBytes = Buffer.from(signature, "base64");
      if (signatureBytes.length !== 256 || signatureBytes.toString("base64") !== signature) throw signatureError();
      const key = keys.get(keyId);
      if (!key) throw signatureError();
      const receivedAtMs = now();
      if (!Number.isSafeInteger(receivedAtMs) || receivedAtMs < 0 || !Number.isFinite(new Date(receivedAtMs).getTime())) {
        throw paymentError("微信支付通知验签时钟无效", 503, "WECHATPAY_SIGNATURE_CLOCK_INVALID");
      }
      if (Math.abs(Math.floor(receivedAtMs / 1000) - Number(timestamp)) > MAX_CLOCK_SKEW_SECONDS) throw signatureError();
      const message = Buffer.concat([Buffer.from(`${timestamp}\n${nonce}\n`, "utf8"), body, Buffer.from("\n")]);
      if (!verify("RSA-SHA256", message, { key, padding: constants.RSA_PKCS1_PADDING }, signatureBytes)) throw signatureError();
      let decodedBody: string;
      try { decodedBody = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(body); }
      catch { throw paymentError("微信支付通知报文编码无效", 400, "WECHATPAY_NOTIFICATION_BODY_INVALID"); }
      return Object.freeze({
        provider: "wechatpay", keyId, signedAt: new Date(Number(timestamp) * 1000).toISOString(),
        receivedAt: new Date(receivedAtMs).toISOString(), payloadHash: createHash("sha256").update(body).digest("hex"),
        body: decodedBody,
      });
    },
  });
}
