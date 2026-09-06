import { constants, createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { paymentError, type ProviderPaymentQuery, type VerifiedPaymentFact } from "../context/payment.ts";
import { alipayConfigError, alipayReference, captureAlipayMerchant, type AlipayMerchant } from "./alipay-app-order.ts";
import { alipaySignedJson } from "./alipay-signed-json.ts";

export interface AlipaySignedOrderQuery {
  readonly method: "POST";
  readonly url: "https://openapi.alipay.com/gateway.do";
  readonly headers: Readonly<{ "Content-Type": "application/x-www-form-urlencoded; charset=utf-8"; Accept: "application/json" }>;
  readonly body: string;
  readonly request: ProviderPaymentQuery;
  readonly signedAt: string;
}
export interface AlipayQueryResponse { readonly statusCode: number; readonly rawBody: Buffer; }
export interface AlipayOrderQueryOptions extends AlipayMerchant {
  readonly appPrivateKeyPem: string;
  readonly alipayPublicKeyPem: string;
  readonly now?: () => number;
  /** Trusted direct TLS exchange: fixed command URL, no redirect/cache/proxy replay, bounded timeout/body. */
  readonly transport: (command: AlipaySignedOrderQuery, signal?: AbortSignal) => Promise<AlipayQueryResponse>;
}
const invalid = () => paymentError("支付宝原交易查询输入无效", 400, "ALIPAY_ORDER_QUERY_INVALID");
const unconfirmed = () => paymentError("支付宝原交易查询未取得可用结果", 502, "ALIPAY_ORDER_QUERY_UNCONFIRMED", true);
const review = () => paymentError("支付宝交易关闭或退款信息需专用核查", 409, "ALIPAY_ORDER_QUERY_REVIEW_REQUIRED", true);
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const china = (ms: number) => new Date(ms + 8 * 3600000).toISOString().slice(0, 19).replace("T", " ");
function clock(now: () => number): number {
  const at = now();
  if (!Number.isSafeInteger(at) || at < 0 || !Number.isFinite(new Date(at).getTime()) || new Date(at).getUTCFullYear() > 9998) throw unconfirmed();
  return at;
}
function minor(value: unknown): number {
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,2})?$/u.test(value)) throw unconfirmed();
  const [whole, fraction = ""] = value.split("."), result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (result < 1 || result > 10_000_000_000) throw unconfirmed();
  return result;
}
function paidTime(value: unknown, receivedAt: number): string {
  if (typeof value !== "string" || !/^[2-9][0-9]{3}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}$/u.test(value)) throw unconfirmed();
  const at = Date.parse(value.replace(" ", "T") + "+08:00");
  if (!Number.isFinite(at) || china(at) !== value || at > receivedAt + 300000) throw unconfirmed();
  return new Date(at).toISOString();
}

/** Original-order query protocol only. No default network transport, repository mutation or payment creation. */
export function createAlipayOrderQuery(options: AlipayOrderQueryOptions) {
  const merchant = captureAlipayMerchant(options), { appPrivateKeyPem, alipayPublicKeyPem, now = Date.now, transport } = options;
  if (typeof now !== "function" || typeof transport !== "function" || typeof appPrivateKeyPem !== "string" || appPrivateKeyPem.length > 16384 || !/^-----BEGIN (?:RSA )?PRIVATE KEY-----\r?\n/u.test(appPrivateKeyPem) ||
      typeof alipayPublicKeyPem !== "string" || alipayPublicKeyPem.length > 16384 || !/^-----BEGIN (?:RSA )?PUBLIC KEY-----\r?\n/u.test(alipayPublicKeyPem)) throw alipayConfigError();
  const keys = (() => { try { return { app: createPrivateKey(appPrivateKeyPem), platform: createPublicKey(alipayPublicKeyPem) }; } catch { throw alipayConfigError(); } })();
  if ([keys.app, keys.platform].some(key => key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails?.modulusLength !== 2048)) throw alipayConfigError();
  const signatureKeySha256 = hash(keys.platform.export({ type: "spki", format: "der" }));
  return Object.freeze({ async queryPayment(input: ProviderPaymentQuery, signal?: AbortSignal): Promise<VerifiedPaymentFact> {
    if (signal?.aborted) throw unconfirmed();
    if (!input) throw invalid();
    const { provider, localPaymentId, orderId, providerPaymentId, amountMinor, currency } = input;
    if (provider !== "alipay" || typeof orderId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(orderId) || !Number.isSafeInteger(amountMinor) || amountMinor < 1 || amountMinor > 10_000_000_000 || currency !== "CNY") throw invalid();
    const reference = alipayReference(merchant, localPaymentId);
    if (providerPaymentId !== reference.providerPaymentId) throw invalid();
    const request = Object.freeze({ provider, localPaymentId, orderId, providerPaymentId, amountMinor, currency }), startedAt = clock(now);
    // Only out_trade_no is sent: a supplied trade_no would take precedence and could query a different payment.
    const fields: Readonly<Record<string, string>> = Object.freeze({ app_id: merchant.appId, method: "alipay.trade.query", format: "JSON", charset: "utf-8", sign_type: "RSA2", timestamp: china(startedAt), version: "1.0", biz_content: JSON.stringify({ out_trade_no: reference.outTradeNo }) });
    const names = Object.keys(fields).sort(), canonical = names.map(name => `${name}=${fields[name]}`).join("&");
    const signature = sign("RSA-SHA256", Buffer.from(canonical), { key: keys.app, padding: constants.RSA_PKCS1_PADDING }).toString("base64");
    const body = [...names.map(name => `${name}=${encodeURIComponent(fields[name]!)}`), `sign=${encodeURIComponent(signature)}`].join("&");
    const command: AlipaySignedOrderQuery = Object.freeze({ method: "POST", url: "https://openapi.alipay.com/gateway.do", headers: Object.freeze({ "Content-Type": "application/x-www-form-urlencoded; charset=utf-8", Accept: "application/json" }), body, request, signedAt: new Date(startedAt).toISOString() });
    let response: AlipayQueryResponse;
    try { response = await transport(command, signal); } catch { throw unconfirmed(); }
    const receivedAt = clock(now);
    if (signal?.aborted || receivedAt < startedAt || receivedAt - startedAt > 30000 || !response || response.statusCode !== 200) throw unconfirmed();
    // Capture the exact bytes once; never accept a parsed/reserialized JSON object or a certificate envelope.
    const rawBody = response.rawBody;
    let envelope: ReturnType<typeof alipaySignedJson>;
    try { envelope = alipaySignedJson(rawBody, "alipay_trade_query_response"); } catch { throw unconfirmed(); }
    // Standard query envelopes omit sign_type. The algorithm is pinned in trusted configuration, never negotiated.
    if ((envelope.signType !== undefined && envelope.signType !== "RSA2") || typeof envelope.sign !== "string" || !/^[A-Za-z0-9+/]{342}==$/u.test(envelope.sign)) throw unconfirmed();
    const serverSignature = Buffer.from(envelope.sign, "base64");
    if (serverSignature.toString("base64") !== envelope.sign || !verify("RSA-SHA256", envelope.signedBytes, { key: keys.platform, padding: constants.RSA_PKCS1_PADDING }, serverSignature)) throw unconfirmed();
    const result = envelope.body;
    if (result.code !== "10000" || result.sub_code !== undefined) throw unconfirmed();
    if (result.out_trade_no !== reference.outTradeNo || (result.app_id !== undefined && result.app_id !== merchant.appId) || (result.seller_id !== undefined && result.seller_id !== merchant.sellerId) ||
        (result.auth_app_id !== undefined && result.auth_app_id !== merchant.appId) || (result.currency !== undefined && result.currency !== "CNY") || (result.charset !== undefined && result.charset !== "utf-8" && result.charset !== "UTF-8")) throw unconfirmed();
    const state = result.trade_status;
    if (state === "TRADE_CLOSED" || ["refund_amount", "refund_fee", "gmt_refund", "out_biz_no"].some(name => result[name] !== undefined)) throw review();
    if (state !== "WAIT_BUYER_PAY" && state !== "TRADE_SUCCESS" && state !== "TRADE_FINISHED") throw unconfirmed();
    const total = minor(result.total_amount), tradeNo = result.trade_no;
    if ((tradeNo !== undefined && (typeof tradeNo !== "string" || !/^[0-9]{16,64}$/u.test(tradeNo))) || (state !== "WAIT_BUYER_PAY" && tradeNo === undefined) || (state === "WAIT_BUYER_PAY" && result.send_pay_date !== undefined)) throw unconfirmed();
    const occurredAt = state === "WAIT_BUYER_PAY" ? new Date(receivedAt).toISOString() : paidTime(result.send_pay_date, receivedAt);
    const payloadHash = hash(rawBody), signedBodySha256 = hash(envelope.signedBytes);
    // The response has no signed nonce/timestamp: authenticity alone is not independent freshness proof.
    return Object.freeze({ provider: "alipay", providerPaymentId: reference.providerPaymentId,
      providerEventId: `query:${merchant.appId}:${merchant.sellerId}:${reference.outTradeNo}:${receivedAt}:${signedBodySha256}`,
      status: state === "WAIT_BUYER_PAY" ? "pending" : "succeeded", amountMinor: total, currency: "CNY", occurredAt, payloadHash,
      verificationMethod: "provider_query", signatureVerified: true, failureCode: null,
      metadata: Object.freeze({ reference_policy: "alipay_app_seller_payment_uuid_v1", app_id: merchant.appId, seller_id: merchant.sellerId, local_payment_id: localPaymentId, out_trade_no: reference.outTradeNo,
        trade_no: tradeNo ?? null, trade_status: state, queried_at: new Date(receivedAt).toISOString(), request_sha256: hash(body), signed_body_sha256: signedBodySha256, signature_key_sha256: signatureKeySha256, response_freshness: "trusted_direct_exchange" }) });
  } });
}
