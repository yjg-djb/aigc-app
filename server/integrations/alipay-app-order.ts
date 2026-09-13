import { createHash } from "node:crypto";
import { localAlipaySigning, captureAlipaySigning, type AlipaySigningOptions } from "./alipay-signing.ts";
import { paymentError, type ProviderIntentRequest } from "../context/payment.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
export interface AlipayMerchant { readonly appId: string; readonly sellerId: string; readonly keyMode: "public_key"; }
export interface AlipayAppOrderOptions extends AlipayMerchant, AlipaySigningOptions { readonly notifyUrl: string; readonly now?: () => number; }
export const alipayConfigError = () => paymentError("支付宝候选公钥模式配置无效", 503, "ALIPAY_APP_CONFIG_INVALID");
const invalid = () => paymentError("支付宝APP订单命令无效", 400, "ALIPAY_APP_ORDER_INPUT_INVALID");
export function captureAlipayMerchant(options: AlipayMerchant): AlipayMerchant {
  if (!options) throw alipayConfigError();
  const { appId, sellerId, keyMode } = options;
  if (keyMode !== "public_key" || typeof appId !== "string" || !/^[0-9]{16,32}$/u.test(appId) || typeof sellerId !== "string" || !/^2088[0-9]{12}$/u.test(sellerId)) throw alipayConfigError();
  return Object.freeze({ appId, sellerId, keyMode });
}
export function captureAlipayIntent(input: ProviderIntentRequest): ProviderIntentRequest {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw invalid();
  const { localPaymentId, orderId, orderNo, provider, amountMinor, currency, expiresAt, idempotencyKey } = input;
  if (provider !== "alipay" || ![localPaymentId, orderId, idempotencyKey].every(value => typeof value === "string" && UUID.test(value)) ||
      typeof orderNo !== "string" || !orderNo || orderNo.length > 240 || orderNo !== orderNo.trim() ||
      typeof amountMinor !== "number" || !Number.isSafeInteger(amountMinor) || amountMinor < 1 || amountMinor > 10_000_000_000 || currency !== "CNY" ||
      typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt)) || new Date(expiresAt).toISOString() !== expiresAt) throw invalid();
  return Object.freeze({ localPaymentId, orderId, orderNo, provider, amountMinor, currency, expiresAt, idempotencyKey });
}
export function alipayReference(merchant: AlipayMerchant, localPaymentId: string) {
  const config = captureAlipayMerchant(merchant);
  if (typeof localPaymentId !== "string" || !UUID.test(localPaymentId)) throw invalid();
  const outTradeNo = localPaymentId.replaceAll("-", "");
  return Object.freeze({ appId: config.appId, sellerId: config.sellerId, localPaymentId, outTradeNo, providerPaymentId: `${config.appId}:${config.sellerId}:${outTradeNo}` });
}
export function alipayYuan(amountMinor: number): string { return `${Math.floor(amountMinor / 100)}.${String(amountMinor % 100).padStart(2, "0")}`; }
function beijingDate(ms: number) { return new Date(ms + 8 * 3600000).toISOString().slice(0, 19).replace("T", " "); }

/** Offline order string for the App cashier, never a server-created payment receipt. */
function buildAlipayAppOrder(options: AlipayAppOrderOptions) {
  const merchant = captureAlipayMerchant(options);
  if (options.now !== undefined && typeof options.now !== "function") throw alipayConfigError();
  let url: URL;
  try { url = new URL(options.notifyUrl); } catch { throw alipayConfigError(); }
  if (typeof options.notifyUrl !== "string" || options.notifyUrl.length > 255 || url.protocol !== "https:" || url.username || url.password || url.hash || url.search || url.href !== options.notifyUrl) throw alipayConfigError();
  const notifyUrl = url.href, now = options.now ?? Date.now;
  return Object.freeze({ prepareIntent(input: ProviderIntentRequest, subject: string) {
    const request = captureAlipayIntent(input), reference = alipayReference(merchant, request.localPaymentId);
    if (typeof subject !== "string" || !subject || subject !== subject.trim() || Buffer.byteLength(subject, "utf8") > 128 || Buffer.from(subject, "utf8").toString("utf8") !== subject || [...subject].some(char => char.codePointAt(0)! < 32 || char.codePointAt(0) === 127)) throw invalid();
    const at = now();
    if (!Number.isSafeInteger(at) || at < 0 || !Number.isFinite(new Date(at + 8 * 3600000).getTime()) || new Date(at).getUTCFullYear() > 9998) throw paymentError("支付宝签名时钟无效", 503, "ALIPAY_APP_ORDER_CLOCK_INVALID");
    const expires = Date.parse(request.expiresAt!), effective = Math.floor(expires / 60000) * 60000;
    // App-pay time_expire has minute precision. Close early by <60s; never extend the order deadline.
    if (effective - at < 60000 || expires - at > 86400000) throw paymentError("支付宝订单支付窗口已失效", 409, "ALIPAY_APP_ORDER_EXPIRY_INVALID");
    const fields: Readonly<Record<string, string>> = Object.freeze({ app_id: merchant.appId, method: "alipay.trade.app.pay", charset: "utf-8", sign_type: "RSA2", timestamp: beijingDate(at), version: "1.0", notify_url: notifyUrl,
      biz_content: JSON.stringify({ out_trade_no: reference.outTradeNo, total_amount: alipayYuan(request.amountMinor), subject, product_code: "QUICK_MSECURITY_PAY", seller_id: merchant.sellerId, time_expire: beijingDate(effective).slice(0, 16) }) });
    const names = Object.keys(fields).sort();
    return { fields, finish(signature: string) {
    const orderString = [...names.map(name => `${name}=${encodeURIComponent(fields[name]!)}`), `sign=${encodeURIComponent(signature)}`].join("&");
    return Object.freeze({ provider: "alipay" as const, kind: "app_order_string" as const, request, reference, orderString, orderStringSha256: createHash("sha256").update(orderString).digest("hex"), signedAt: new Date(at).toISOString(), effectiveExpiresAt: new Date(effective).toISOString() });
    } };
  } });
}

/** Synchronous local preparation remains for isolated signing/offline contract checks. */
export function createAlipayAppOrderSigner(options: AlipayAppOrderOptions) {
  if (options.signingProvider) throw alipayConfigError();
  const signer = localAlipaySigning(options.appPrivateKeyPem!), builder = buildAlipayAppOrder(options);
  return Object.freeze({ prepareIntent(input: ProviderIntentRequest, subject: string) {
    const prepared = builder.prepareIntent(input, subject); return prepared.finish(signer.sign(prepared.fields));
  } });
}

export function createAlipayAppOrderPreparer(options: AlipayAppOrderOptions) {
  const signer = captureAlipaySigning(options), builder = buildAlipayAppOrder(options);
  return Object.freeze({ async prepareIntent(input: ProviderIntentRequest, subject: string) {
    const prepared = builder.prepareIntent(input, subject); return prepared.finish(await signer.sign(prepared.fields));
  } });
}
