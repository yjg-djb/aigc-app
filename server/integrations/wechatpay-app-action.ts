import { constants, createPrivateKey, randomBytes, sign, type KeyObject } from "node:crypto";
import { paymentError } from "../context/payment.ts";
import type { WechatpayAppPaymentAction } from "../context/wechatpay-app-action.ts";
import type { WechatpayAppOrderReceipt } from "./wechatpay-app-order-exchange.ts";
import { createWechatpayPaymentReference } from "./wechatpay-payment-fact.ts";

export interface WechatpayAppActionSignerOptions {
  readonly merchantId: string;
  readonly appId: string;
  readonly merchantPrivateKeyPem: string;
  readonly now?: () => number;
  readonly nonce?: () => string;
}
const configurationError = () => paymentError("微信APP调起签名配置无效", 503, "WECHATPAY_APP_ACTION_CONFIG_INVALID");
const receiptError = () => paymentError("微信APP调起回执证据无效", 409, "WECHATPAY_APP_ACTION_RECEIPT_INVALID");
const clockError = () => paymentError("微信APP调起签名时钟无效", 503, "WECHATPAY_APP_ACTION_CLOCK_INVALID");
const timestamp = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString() === value;

/** Input must come from the authenticated server journal. AppID association is checked by its context hash.
 * This signer does not create orders, verify payment success, perform HTTP, or call an SDK. */
export function createWechatpayAppActionSigner(options: WechatpayAppActionSignerOptions) {
  if (!options || typeof options.merchantId !== "string" || !/^[0-9]{1,32}$/u.test(options.merchantId)
    || typeof options.appId !== "string" || !/^[A-Za-z0-9]{1,32}$/u.test(options.appId)
    || typeof options.merchantPrivateKeyPem !== "string" || options.merchantPrivateKeyPem.length > 16384
    || !/^-----BEGIN (?:RSA )?PRIVATE KEY-----\r?\n/u.test(options.merchantPrivateKeyPem)
    || (options.now !== undefined && typeof options.now !== "function")
    || (options.nonce !== undefined && typeof options.nonce !== "function")) throw configurationError();
  let key: KeyObject;
  try { key = createPrivateKey(options.merchantPrivateKeyPem); } catch { throw configurationError(); }
  if (key.type !== "private" || key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails?.modulusLength !== 2048) throw configurationError();
  const merchantId = options.merchantId, appId = options.appId, now = options.now ?? Date.now;
  const nonce = options.nonce ?? (() => randomBytes(16).toString("hex"));
  function clock() {
    const value = now();
    if (!Number.isSafeInteger(value) || value < 1000 || value > 9_999_999_999_999) throw clockError();
    return value;
  }
  return Object.freeze({
    issue(input: WechatpayAppOrderReceipt): WechatpayAppPaymentAction | null {
      const receipt = structuredClone(input), request = receipt?.request;
      if (!receipt || receipt.provider !== "wechatpay" || receipt.association !== "direct_transport_response"
        || !request || request.provider !== "wechatpay" || request.currency !== "CNY"
        || !Number.isSafeInteger(request.amountMinor) || request.amountMinor < 1 || request.amountMinor > 2_147_483_647
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(request.orderId)
        || !timestamp(request.expiresAt) || !timestamp(receipt.expiresAt) || !timestamp(receipt.receivedAt)
        || typeof receipt.prepayId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/u.test(receipt.prepayId)
        || !/^[a-f0-9]{64}$/u.test(receipt.requestBodySha256) || !/^[a-f0-9]{64}$/u.test(receipt.responseBodySha256)) throw receiptError();
      const reference = createWechatpayPaymentReference(merchantId, request.localPaymentId);
      if (!receipt.reference || (["merchantId", "localPaymentId", "outTradeNo", "providerPaymentId"] as const).some(name => receipt.reference[name] !== reference[name])) throw receiptError();
      const received = Date.parse(receipt.receivedAt), deadline = Date.parse(receipt.expiresAt);
      if (deadline <= received || deadline > Date.parse(request.expiresAt!) || deadline > received + 7_200_000) throw receiptError();
      const issued = clock();
      if (issued < received) throw clockError();
      // Policy: at most 60 seconds to hand off, with at least five seconds remaining at return.
      const expires = Math.min(issued + 60_000, deadline);
      if (expires - issued < 5000) return null;
      const nonceStr = nonce();
      if (typeof nonceStr !== "string" || !/^[A-Za-z0-9]{16,32}$/u.test(nonceStr)) throw configurationError();
      const timeStamp = String(Math.floor(issued / 1000));
      // APP v3 uses the bare prepay ID and a trailing newline, not the JSAPI package string.
      const signature = sign("RSA-SHA256", Buffer.from(`${appId}\n${timeStamp}\n${nonceStr}\n${receipt.prepayId}\n`, "utf8"),
        { key, padding: constants.RSA_PKCS1_PADDING }).toString("base64");
      const finished = clock();
      if (finished < issued) throw clockError();
      if (expires - finished < 5000) return null;
      return Object.freeze({ version: 1, type: "wechatpay_app", localPaymentId: request.localPaymentId,
        orderId: request.orderId, providerPaymentId: reference.providerPaymentId,
        issuedAt: new Date(issued).toISOString(), expiresAt: new Date(expires).toISOString(),
        parameters: Object.freeze({ appId, partnerId: merchantId, prepayId: receipt.prepayId, packageValue: "Sign=WXPay",
          nonceStr, timeStamp, sign: signature }) });
    },
  });
}
