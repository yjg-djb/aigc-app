import { constants, createHash, createPrivateKey, randomBytes, sign, type KeyObject } from "node:crypto";
import { paymentError, type ProviderIntentRequest } from "../context/payment.ts";
import { createWechatpayPaymentReference, type WechatpayPaymentReference } from "./wechatpay-payment-fact.ts";

const PATH = "/v3/pay/transactions/app";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const MAX_EXPIRY_MS = 15 * 24 * 60 * 60 * 1000;

export interface WechatpayAppOrderOptions {
  readonly merchantId: string;
  readonly appId: string;
  readonly notifyUrl: string;
  readonly merchantCertificateSerial: string;
  readonly merchantPrivateKeyPem: string;
  readonly now?: () => number;
  readonly nonce?: () => string;
}

export interface WechatpaySignedAppOrder {
  readonly method: "POST";
  readonly path: "/v3/pay/transactions/app";
  readonly body: string;
  readonly bodySha256: string;
  readonly headers: Readonly<{ Authorization: string; Accept: "application/json"; "Content-Type": "application/json" }>;
  readonly reference: WechatpayPaymentReference;
  readonly request: ProviderIntentRequest;
  readonly signedAt: string;
}

function configurationError(): Error {
  return paymentError("微信APP下单签名配置无效", 503, "WECHATPAY_APP_ORDER_CONFIG_INVALID");
}

function inputError(): Error {
  return paymentError("微信APP下单命令无效", 400, "WECHATPAY_APP_ORDER_INPUT_INVALID");
}

function privateKey(pem: string): KeyObject {
  if (typeof pem !== "string" || pem.length > 16_384 || !/^-----BEGIN (?:RSA )?PRIVATE KEY-----\r?\n/u.test(pem)) throw configurationError();
  let key: KeyObject;
  try { key = createPrivateKey(pem); } catch { throw configurationError(); }
  if (key.type !== "private" || key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails?.modulusLength !== 2048) throw configurationError();
  return key;
}

function callbackUrl(value: string): string {
  if (typeof value !== "string" || value.length < 1 || value.length > 255 || value !== value.trim()) throw configurationError();
  let url: URL;
  try { url = new URL(value); } catch { throw configurationError(); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.href !== value) throw configurationError();
  return value;
}

function descriptionText(value: string): string {
  if (typeof value !== "string" || !value || value !== value.trim() || [...value].length > 127
    || Buffer.from(value, "utf8").toString("utf8") !== value
    || [...value].some(character => character.codePointAt(0)! < 32 || character.codePointAt(0) === 127)) throw inputError();
  return value;
}

/** Produces an offline signed command; it does not send, retry, or mark an intent created. */
export function createWechatpayAppOrderSigner(options: WechatpayAppOrderOptions) {
  if (!options || typeof options.merchantId !== "string" || !/^[0-9]{1,32}$/u.test(options.merchantId)
    || typeof options.appId !== "string" || !/^[A-Za-z0-9]{1,32}$/u.test(options.appId)
    || typeof options.merchantCertificateSerial !== "string" || !/^[A-F0-9]{1,64}$/u.test(options.merchantCertificateSerial)
    || (options.now !== undefined && typeof options.now !== "function")
    || (options.nonce !== undefined && typeof options.nonce !== "function")) throw configurationError();
  const merchantId = options.merchantId, appId = options.appId, serial = options.merchantCertificateSerial;
  const notifyUrl = callbackUrl(options.notifyUrl), key = privateKey(options.merchantPrivateKeyPem);
  const now = options.now ?? Date.now, nextNonce = options.nonce ?? (() => randomBytes(16).toString("hex"));
  return Object.freeze({
    prepareIntent(input: ProviderIntentRequest, description: string): WechatpaySignedAppOrder {
      if (!input || typeof input !== "object") throw inputError();
      const { localPaymentId, orderId, orderNo, provider, amountMinor, currency, expiresAt, idempotencyKey } = input;
      if (provider !== "wechatpay" || typeof orderId !== "string" || !UUID.test(orderId)
        || typeof idempotencyKey !== "string" || !UUID.test(idempotencyKey)
        || typeof orderNo !== "string" || !orderNo || orderNo.length > 240 || orderNo !== orderNo.trim()
        || typeof amountMinor !== "number" || !Number.isSafeInteger(amountMinor) || amountMinor < 1 || amountMinor > 2_147_483_647
        || currency !== "CNY" || typeof expiresAt !== "string") throw inputError();
      const expiry = Date.parse(expiresAt);
      if (!Number.isFinite(expiry) || new Date(expiry).toISOString() !== expiresAt) throw inputError();
      const reference = createWechatpayPaymentReference(merchantId, localPaymentId), itemDescription = descriptionText(description);
      const request = Object.freeze({ localPaymentId, orderId, orderNo, provider, amountMinor, currency, expiresAt, idempotencyKey });
      const body = JSON.stringify({ appid: appId, mchid: merchantId, description: itemDescription,
        out_trade_no: reference.outTradeNo, time_expire: expiresAt, notify_url: notifyUrl, amount: { total: amountMinor, currency } });
      const timestampMs = now();
      if (!Number.isSafeInteger(timestampMs) || timestampMs < 0 || !Number.isFinite(new Date(timestampMs).getTime())) {
        throw paymentError("微信APP下单签名时钟无效", 503, "WECHATPAY_APP_ORDER_CLOCK_INVALID");
      }
      if (expiry - timestampMs < 60_000 || expiry - timestampMs > MAX_EXPIRY_MS) {
        throw paymentError("订单剩余支付期限不满足微信下单窗口", 409, "WECHATPAY_APP_ORDER_EXPIRY_INVALID");
      }
      const nonce = nextNonce();
      if (typeof nonce !== "string" || !/^[A-Za-z0-9]{16,32}$/u.test(nonce)) {
        throw paymentError("微信APP下单签名随机串无效", 503, "WECHATPAY_APP_ORDER_NONCE_INVALID");
      }
      const timestamp = String(Math.floor(timestampMs / 1000));
      const signature = sign("RSA-SHA256", Buffer.from(`POST\n${PATH}\n${timestamp}\n${nonce}\n${body}\n`, "utf8"), { key, padding: constants.RSA_PKCS1_PADDING }).toString("base64");
      return Object.freeze({ method: "POST", path: PATH, body, bodySha256: createHash("sha256").update(body, "utf8").digest("hex"),
        headers: Object.freeze({ Authorization: `WECHATPAY2-SHA256-RSA2048 mchid="${merchantId}",nonce_str="${nonce}",timestamp="${timestamp}",serial_no="${serial}",signature="${signature}"`, Accept: "application/json", "Content-Type": "application/json" }),
        reference, request, signedAt: new Date(timestampMs).toISOString() });
    },
  });
}
