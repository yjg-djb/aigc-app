import { constants, createHash, createPublicKey, verify } from "node:crypto";
import { paymentError, type ProviderWebhookRequest, type VerifiedPaymentFact } from "../context/payment.ts";
import { alipayConfigError, alipayReference, captureAlipayMerchant, type AlipayMerchant } from "./alipay-app-order.ts";

export interface AlipayNotificationOptions extends AlipayMerchant {
  readonly alipayPublicKeyPem: string;
  readonly now?: () => number;
}
const invalid = () => paymentError("支付宝通知格式或业务字段无效", 400, "ALIPAY_NOTIFICATION_INVALID");
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

/** Decode the original form exactly once; no query merge, duplicate keys or tolerant UTF-8. */
function form(raw: Buffer): Map<string, string> {
  if (!Buffer.isBuffer(raw) || raw.length === 0 || raw.length > 65536) throw invalid();
  const text = raw.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(raw)) throw invalid();
  const pairs = text.split("&"), fields = new Map<string, string>();
  if (pairs.length > 128) throw invalid();
  for (const pair of pairs) {
    const at = pair.indexOf("=");
    if (at < 1) throw invalid();
    let name: string, value: string;
    try { name = decodeURIComponent(pair.slice(0, at).replaceAll("+", " ")); value = decodeURIComponent(pair.slice(at + 1).replaceAll("+", " ")); } catch { throw invalid(); }
    // Delimiter-shaped values make the legacy unescaped signature string ambiguous.
    if (!/^[a-z][a-z0-9_]{0,63}$/u.test(name) || fields.has(name) || /&[a-z][a-z0-9_]{0,63}=/u.test(value) || [...value].some(char => char.codePointAt(0)! < 32 || char.codePointAt(0) === 127)) throw invalid();
    fields.set(name, value);
  }
  return fields;
}
function chinaTime(value: string | undefined): number {
  if (typeof value !== "string" || !/^[2-9][0-9]{3}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}$/u.test(value)) throw invalid();
  const ms = Date.parse(value.replace(" ", "T") + "+08:00");
  if (!Number.isFinite(ms) || new Date(ms + 8 * 3600000).toISOString().slice(0, 19).replace("T", " ") !== value) throw invalid();
  return ms;
}
function minor(value: string | undefined): number {
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,2})?$/u.test(value)) throw invalid();
  const [whole, fraction = ""] = value.split("."), result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(result) || result < 1 || result > 10_000_000_000) throw invalid();
  return result;
}

/** Authenticated success evidence only. The existing repository must still bind and compare the original order. */
export function createAlipayPaymentNotificationVerifier(options: AlipayNotificationOptions) {
  const merchant = captureAlipayMerchant(options), { alipayPublicKeyPem, now = Date.now } = options;
  if (typeof now !== "function" || typeof alipayPublicKeyPem !== "string" || alipayPublicKeyPem.length > 16384 || !/^-----BEGIN (?:RSA )?PUBLIC KEY-----\r?\n/u.test(alipayPublicKeyPem)) throw alipayConfigError();
  const key = (() => { try { return createPublicKey(alipayPublicKeyPem); } catch { throw alipayConfigError(); } })();
  if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails?.modulusLength !== 2048) throw alipayConfigError();
  const signatureKeySha256 = hash(key.export({ type: "spki", format: "der" }));
  return Object.freeze({ verifyWebhook(input: ProviderWebhookRequest): VerifiedPaymentFact {
    if (!input || input.provider !== "alipay" || !input.headers || typeof input.headers !== "object") throw invalid();
    const contentTypes = Object.entries(input.headers).filter(([name]) => name.toLowerCase() === "content-type");
    if (contentTypes.length !== 1 || typeof contentTypes[0]![1] !== "string" || !/^application\/x-www-form-urlencoded(?:\s*;\s*charset=(?:utf-8|"utf-8"))?$/iu.test(contentTypes[0]![1])) throw invalid();
    const rawBody = input.rawBody, fields = form(rawBody), signatureText = fields.get("sign");
    if (fields.get("sign_type") !== "RSA2" || typeof signatureText !== "string" || !/^[A-Za-z0-9+/]{342}==$/u.test(signatureText)) throw invalid();
    const signature = Buffer.from(signatureText, "base64");
    const canonical = [...fields.keys()].filter(name => name !== "sign" && name !== "sign_type").sort().map(name => `${name}=${fields.get(name)}`).join("&");
    if (signature.toString("base64") !== signatureText || !verify("RSA-SHA256", Buffer.from(canonical, "utf8"), { key, padding: constants.RSA_PKCS1_PADDING }, signature)) throw paymentError("支付宝通知签名无效", 401, "ALIPAY_NOTIFICATION_SIGNATURE_INVALID");
    if (fields.get("app_id") !== merchant.appId || fields.get("seller_id") !== merchant.sellerId || (fields.has("auth_app_id") && fields.get("auth_app_id") !== merchant.appId)) throw paymentError("支付宝通知应用或商户不匹配", 400, "ALIPAY_NOTIFICATION_MERCHANT_MISMATCH");
    if (fields.get("notify_type") !== "trade_status_sync" || !/^[A-Za-z0-9_-]{1,64}$/u.test(fields.get("notify_id") ?? "") || !/^[0-9]{16,64}$/u.test(fields.get("trade_no") ?? "") || !/^utf-8$/iu.test(fields.get("charset") ?? "") || ["alipay_cert_sn", "app_cert_sn", "alipay_root_cert_sn"].some(name => fields.has(name))) throw invalid();
    // CLOSED also describes a full refund. Refund/split notifications may carry TRADE_SUCCESS.
    if (!["TRADE_SUCCESS", "TRADE_FINISHED"].includes(fields.get("trade_status") ?? "") || ["out_biz_no", "gmt_refund", "refund_fee", "send_back_fee"].some(name => fields.has(name))) throw paymentError("支付宝通知需原交易查询或专用退款处理", 409, "ALIPAY_NOTIFICATION_QUERY_REQUIRED", true);
    const outTradeNo = fields.get("out_trade_no") ?? "";
    if (!/^[0-9a-f]{12}[1-8][0-9a-f]{3}[89ab][0-9a-f]{15}$/u.test(outTradeNo)) throw invalid();
    const localPaymentId = `${outTradeNo.slice(0, 8)}-${outTradeNo.slice(8, 12)}-${outTradeNo.slice(12, 16)}-${outTradeNo.slice(16, 20)}-${outTradeNo.slice(20)}`;
    const reference = alipayReference(merchant, localPaymentId), amountMinor = minor(fields.get("total_amount"));
    const paidAt = chinaTime(fields.get("gmt_payment")), notifiedAt = chinaTime(fields.get("notify_time")), at = now();
    if (!Number.isSafeInteger(at) || at < 0) throw paymentError("支付宝通知校验时钟无效", 503, "ALIPAY_NOTIFICATION_CLOCK_INVALID");
    // No short replay window: legitimate retries can arrive a day later. Deduplicate persisted facts.
    if (paidAt > notifiedAt || notifiedAt > at + 300000 || (fields.has("gmt_create") && chinaTime(fields.get("gmt_create")) > paidAt)) throw invalid();
    const occurredAt = new Date(paidAt).toISOString();
    // Financial identity excludes transport encoding and retry time, but not changed signed money/reference.
    const identity = hash(JSON.stringify([reference.providerPaymentId, fields.get("notify_id"), fields.get("trade_no"), fields.get("trade_status"), amountMinor, occurredAt]));
    return Object.freeze({ provider: "alipay", providerPaymentId: reference.providerPaymentId, providerEventId: `${merchant.appId}:${merchant.sellerId}:${fields.get("notify_id")}:${identity}`,
      status: "succeeded", amountMinor, currency: "CNY", occurredAt, payloadHash: hash(rawBody), verificationMethod: "webhook_signature", signatureVerified: true, failureCode: null,
      metadata: Object.freeze({ reference_policy: "alipay_app_seller_payment_uuid_v1", app_id: merchant.appId, seller_id: merchant.sellerId, local_payment_id: localPaymentId, out_trade_no: outTradeNo,
        trade_no: fields.get("trade_no"), notify_id: fields.get("notify_id"), trade_status: fields.get("trade_status"), notified_at: new Date(notifiedAt).toISOString(), signed_parameters_sha256: hash(canonical), signature_key_sha256: signatureKeySha256, financial_identity_sha256: identity }) });
  } });
}
