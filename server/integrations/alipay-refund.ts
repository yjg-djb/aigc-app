import { constants, createHash, createPublicKey, verify } from "node:crypto";
import { localAlipaySigning, captureAlipaySigning, type AlipaySigningOptions } from "./alipay-signing.ts";
import { paymentError } from "../context/payment.ts";
import { alipayConfigError, alipayReference, alipayYuan, captureAlipayMerchant, type AlipayMerchant } from "./alipay-app-order.ts";
import { alipaySignedJson } from "./alipay-signed-json.ts";

export interface AlipayRefundRequest {
  readonly localRefundId: string; readonly localPaymentId: string; readonly orderId: string;
  readonly providerPaymentId: string;
  /** Taken from the authenticated original collection fact, never a mobile return. */
  readonly transactionId: string;
  readonly totalMinor: number; readonly refundMinor: number; readonly currency: "CNY";
}
export interface AlipayRefundSignerOptions extends AlipayMerchant, AlipaySigningOptions { readonly now?: () => number; }
export interface AlipaySignedRefundCommand {
  readonly operation: "refund" | "query"; readonly method: "POST"; readonly url: "https://openapi.alipay.com/gateway.do";
  readonly headers: Readonly<{ "Content-Type": "application/x-www-form-urlencoded; charset=utf-8"; Accept: "application/json" }>;
  readonly body: string; readonly bodySha256: string; readonly request: AlipayRefundRequest;
  readonly outTradeNo: string; readonly outRequestNo: string; readonly signedAt: string;
}
export interface AlipayRefundResponse { readonly statusCode: number; readonly rawBody: Buffer; }
export interface AlipayRefundProtocolOptions extends AlipayRefundSignerOptions {
  readonly alipayPublicKeyPem: string;
  /** Inject a bounded direct TLS exchange, with no redirect, cache or automatic retries. No default transport. */
  readonly transport: (command: AlipaySignedRefundCommand, signal?: AbortSignal) => Promise<AlipayRefundResponse>;
}
export interface AlipayRefundObservation {
  readonly provider: "alipay"; readonly localRefundId: string; readonly providerPaymentId: string; readonly transactionId: string;
  readonly outRequestNo: string; readonly status: "query_required" | "succeeded";
  readonly totalMinor: number; readonly refundMinor: number; readonly currency: "CNY";
  /** The create reply reports cumulative refunds; it is never this request's refund amount. */
  readonly cumulativeRefundMinor: number | null; readonly fundChange: "Y" | "N" | null;
  readonly succeededAt: string | null; readonly observedAt: string; readonly payloadHash: string;
  readonly signedBodySha256: string; readonly signatureKeySha256: string;
  readonly responseFreshness: "trusted_direct_exchange";
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const invalid = () => paymentError("支付宝退款命令无效", 400, "ALIPAY_REFUND_INPUT_INVALID");
function unconfirmed(operation: "refund" | "query") {
  return Object.assign(paymentError("支付宝退款结果尚未确认，请查询原退款请求", 502,
    operation === "refund" ? "ALIPAY_REFUND_OUTCOME_UNKNOWN" : "ALIPAY_REFUND_QUERY_UNCONFIRMED", operation === "query"), { recovery: "query_original_refund" });
}
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const china = (at: number) => new Date(at + 8 * 3600000).toISOString().slice(0, 19).replace("T", " ");
function clock(now: () => number): number {
  const at = now();
  if (!Number.isSafeInteger(at) || at < 0 || !Number.isFinite(new Date(at + 8 * 3600000).getTime()) || new Date(at).getUTCFullYear() > 9998) throw invalid();
  return at;
}
function money(value: unknown): value is number { return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 10_000_000_000; }
function minor(value: unknown): number {
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,2})?$/u.test(value)) throw invalid();
  const [whole, fraction = ""] = value.split("."), result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(result) || result < 0 || result > 10_000_000_000) throw invalid(); return result;
}
function time(value: unknown, receivedAt: number): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || !/^[2-9][0-9]{3}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}$/u.test(value)) throw invalid();
  const at = Date.parse(value.replace(" ", "T") + "+08:00");
  if (!Number.isFinite(at) || china(at) !== value || at > receivedAt + 300000) throw invalid(); return new Date(at).toISOString();
}

export function validateAlipayRefundReason(reason: string): string {
  if (typeof reason !== "string" || !reason || reason !== reason.trim() || Buffer.byteLength(reason) > 256 || Buffer.from(reason).toString("utf8") !== reason
      || [...reason].some(char => char.codePointAt(0)! < 32 || char.codePointAt(0) === 127)) throw invalid();
  return reason;
}

/** Offline preparation only. One local refund UUID fixes out_request_no for both create and query. */
function buildAlipayRefund(options: AlipayRefundSignerOptions) {
  const merchant = captureAlipayMerchant(options), { now = Date.now } = options;
  if (typeof now !== "function") throw alipayConfigError();
  function prepare(input: AlipayRefundRequest, operation: "refund" | "query", reason?: string) {
    if (!input) throw invalid();
    const { localRefundId, localPaymentId, orderId, providerPaymentId, transactionId, totalMinor, refundMinor, currency } = input;
    if (![localRefundId, localPaymentId, orderId].every(value => typeof value === "string" && UUID.test(value))
      || typeof transactionId !== "string" || !/^[0-9]{16,64}$/u.test(transactionId) || !money(totalMinor) || !money(refundMinor) || refundMinor > totalMinor || currency !== "CNY") throw invalid();
    const reference = alipayReference(merchant, localPaymentId); if (providerPaymentId !== reference.providerPaymentId) throw invalid();
    if (reason !== undefined) validateAlipayRefundReason(reason);
    const request = Object.freeze({ localRefundId, localPaymentId, orderId, providerPaymentId, transactionId, totalMinor, refundMinor, currency }), outRequestNo = localRefundId.replaceAll("-", ""), at = clock(now);
    // Send exactly one original-payment identifier. trade_no would take precedence if both were sent.
    const biz = { out_trade_no: reference.outTradeNo, out_request_no: outRequestNo,
      ...(operation === "refund" ? { refund_amount: alipayYuan(refundMinor), ...(reason === undefined ? {} : { refund_reason: reason }) } : {}) };
    const fields: Readonly<Record<string, string>> = { app_id: merchant.appId, method: operation === "refund" ? "alipay.trade.refund" : "alipay.trade.fastpay.refund.query",
      format: "JSON", charset: "utf-8", sign_type: "RSA2", timestamp: china(at), version: "1.0", biz_content: JSON.stringify(biz) };
    const names = Object.keys(fields).sort();
    return { fields, finish(signature: string): AlipaySignedRefundCommand {
    const body = [...names.map(name => `${name}=${encodeURIComponent(fields[name]!)}`), `sign=${encodeURIComponent(signature)}`].join("&");
    return Object.freeze({ operation, method: "POST", url: "https://openapi.alipay.com/gateway.do", headers: Object.freeze({ "Content-Type": "application/x-www-form-urlencoded; charset=utf-8", Accept: "application/json" }),
      body, bodySha256: hash(body), request, outTradeNo: reference.outTradeNo, outRequestNo, signedAt: new Date(at).toISOString() });
    } };
  }
  return Object.freeze({ prepareRefund: (input: AlipayRefundRequest, reason?: string) => prepare(input, "refund", reason), prepareQuery: (input: AlipayRefundRequest) => prepare(input, "query") });
}

/** Validate before the durable one-time dispatch claim without requesting a signature. */
export function createAlipayRefundValidator(options: AlipayRefundSignerOptions) {
  const builder = buildAlipayRefund(options);
  return (input: AlipayRefundRequest, reason: string) => { builder.prepareRefund(input, reason); };
}

export function createAlipayRefundSigner(options: AlipayRefundSignerOptions) {
  if (options.signingProvider) throw alipayConfigError();
  const signer = localAlipaySigning(options.appPrivateKeyPem!), builder = buildAlipayRefund(options);
  return Object.freeze({
    prepareRefund(input: AlipayRefundRequest, reason?: string) { const p = builder.prepareRefund(input, reason); return p.finish(signer.sign(p.fields)); },
    prepareQuery(input: AlipayRefundRequest) { const p = builder.prepareQuery(input); return p.finish(signer.sign(p.fields)); },
  });
}

/** Protocol candidate only: no default networking, durable refund admission, settlement or automatic retry. */
export function createAlipayRefundProtocol(options: AlipayRefundProtocolOptions) {
  const merchant = captureAlipayMerchant(options), builder = buildAlipayRefund(options), signer = captureAlipaySigning(options), { alipayPublicKeyPem, now = Date.now, transport } = options;
  if (typeof transport !== "function" || typeof alipayPublicKeyPem !== "string" || alipayPublicKeyPem.length > 16384 || !/^-----BEGIN (?:RSA )?PUBLIC KEY-----\r?\n/u.test(alipayPublicKeyPem)) throw alipayConfigError();
  const key = (() => { try { return createPublicKey(alipayPublicKeyPem); } catch { throw alipayConfigError(); } })();
  if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails?.modulusLength !== 2048) throw alipayConfigError();
  const signatureKeySha256 = hash(key.export({ type: "spki", format: "der" }));
  async function exchange(command: AlipaySignedRefundCommand, signal?: AbortSignal): Promise<AlipayRefundObservation> {
    try {
      if (signal?.aborted) throw unconfirmed(command.operation);
      const response = await transport(command, signal), at = clock(now);
      if (signal?.aborted || at < Date.parse(command.signedAt) || at - Date.parse(command.signedAt) > 30000 || response?.statusCode !== 200) throw unconfirmed(command.operation);
      const raw = response.rawBody, envelope = alipaySignedJson(raw, command.operation === "refund" ? "alipay_trade_refund_response" : "alipay_trade_fastpay_refund_query_response");
      if ((envelope.signType !== undefined && envelope.signType !== "RSA2") || typeof envelope.sign !== "string" || !/^[A-Za-z0-9+/]{342}==$/u.test(envelope.sign)) throw unconfirmed(command.operation);
      const signature = Buffer.from(envelope.sign, "base64");
      if (signature.toString("base64") !== envelope.sign || !verify("RSA-SHA256", envelope.signedBytes, { key, padding: constants.RSA_PKCS1_PADDING }, signature)) throw unconfirmed(command.operation);
      const value = envelope.body, request = command.request;
      if (value.code !== "10000" || value.sub_code !== undefined || value.out_trade_no !== command.outTradeNo || value.trade_no !== request.transactionId
        || (value.app_id !== undefined && value.app_id !== merchant.appId) || (value.auth_app_id !== undefined && value.auth_app_id !== merchant.appId)
        || (value.seller_id !== undefined && value.seller_id !== merchant.sellerId) || (value.currency !== undefined && value.currency !== "CNY")) throw unconfirmed(command.operation);
      let cumulativeRefundMinor: number | null = null, fundChange: "Y" | "N" | null = null, succeededAt: string | null = null;
      if (command.operation === "refund") {
        if (value.out_request_no !== undefined && value.out_request_no !== command.outRequestNo) throw unconfirmed(command.operation);
        cumulativeRefundMinor = minor(value.refund_fee);
        if (cumulativeRefundMinor > request.totalMinor || (value.fund_change !== undefined && value.fund_change !== "Y" && value.fund_change !== "N")) throw unconfirmed(command.operation);
        fundChange = value.fund_change === undefined ? null : value.fund_change;
        if (fundChange === "Y" && cumulativeRefundMinor < request.refundMinor) throw unconfirmed(command.operation);
        // Standard create reply does not bind out_request_no and refund_fee is cumulative. Even Y goes to original query.
      } else {
        if (value.out_request_no !== command.outRequestNo || value.refund_status !== "REFUND_SUCCESS" || minor(value.total_amount) !== request.totalMinor || minor(value.refund_amount) !== request.refundMinor) throw unconfirmed(command.operation);
        succeededAt = time(value.gmt_refund_pay, at);
      }
      return Object.freeze({ provider: "alipay", localRefundId: request.localRefundId, providerPaymentId: request.providerPaymentId, transactionId: request.transactionId, outRequestNo: command.outRequestNo,
        status: command.operation === "query" ? "succeeded" : "query_required", totalMinor: request.totalMinor, refundMinor: request.refundMinor, currency: "CNY", cumulativeRefundMinor, fundChange,
        succeededAt, observedAt: new Date(at).toISOString(), payloadHash: hash(raw), signedBodySha256: hash(envelope.signedBytes), signatureKeySha256, responseFreshness: "trusted_direct_exchange" });
    } catch { throw unconfirmed(command.operation); }
  }
  return Object.freeze({ async requestRefund(input: AlipayRefundRequest, reason?: string, signal?: AbortSignal) {
    if (signal?.aborted) throw unconfirmed("refund");
    const p = builder.prepareRefund(input, reason); return exchange(p.finish(await signer.sign(p.fields, signal)), signal);
  }, async queryRefund(input: AlipayRefundRequest, signal?: AbortSignal) {
    if (signal?.aborted) throw unconfirmed("query");
    const p = builder.prepareQuery(input); return exchange(p.finish(await signer.sign(p.fields, signal)), signal);
  } });
}
