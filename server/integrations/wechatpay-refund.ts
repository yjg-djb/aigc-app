import { constants, createHash, createPrivateKey, randomBytes, sign, type KeyObject } from "node:crypto";
import { parseWechatpayPaymentReference } from "./wechatpay-payment-fact.ts";
import { createWechatpayNotificationSignatureVerifier, type WechatpayNotificationSignatureOptions } from "./wechatpay-notification-signature.ts";
import { readWechatpayHttpResponse, type WechatpayHttpOptions } from "./wechatpay-http-response.ts";

const PATH = "/v3/refund/domestic/refunds";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
export interface WechatpayRefundRequest {
  readonly localRefundId: string;
  readonly localPaymentId: string;
  readonly orderId: string;
  readonly providerPaymentId: string;
  /** From the authenticated original collection fact, not a client callback. */
  readonly transactionId: string;
  readonly totalMinor: number;
  readonly refundMinor: number;
  readonly currency: "CNY";
  readonly expectedRefundId?: string;
}
export interface WechatpayRefundSignerOptions {
  readonly merchantId: string;
  readonly merchantCertificateSerial: string;
  readonly merchantPrivateKeyPem: string;
  readonly notifyUrl: string;
  readonly now?: () => number;
  readonly nonce?: () => string;
}
export interface WechatpaySignedRefundCommand {
  readonly method: "POST" | "GET";
  readonly path: string;
  readonly body: string;
  readonly bodySha256: string;
  readonly merchantId: string;
  readonly outTradeNo: string;
  readonly outRefundNo: string;
  readonly request: WechatpayRefundRequest;
  readonly signedAt: string;
  readonly headers: Readonly<Record<string, string>>;
}
export interface WechatpayRefundObservation {
  readonly merchantId: string;
  readonly localRefundId: string;
  readonly providerRefundId: string;
  readonly providerPaymentId: string;
  readonly transactionId: string;
  readonly outRefundNo: string;
  readonly status: "SUCCESS" | "PROCESSING" | "CLOSED" | "ABNORMAL";
  readonly channel: "ORIGINAL" | "BALANCE" | "OTHER_BALANCE" | "OTHER_BANKCARD";
  readonly totalMinor: number;
  readonly refundMinor: number;
  readonly payerRefundMinor: number;
  readonly currency: "CNY";
  readonly createdAt: string;
  readonly succeededAt: string | null;
  readonly observedAt: string;
  readonly payloadHash: string;
  readonly signatureKeyId: string;
}
function invalid(config = false): Error {
  return Object.assign(new Error(config ? "微信退款配置无效" : "微信退款命令无效"), {
    code: config ? "WECHATPAY_REFUND_CONFIG_INVALID" : "WECHATPAY_REFUND_INPUT_INVALID", statusCode: config ? 503 : 400, expose: true, retryable: false,
  });
}
function unconfirmed(method: "POST" | "GET"): Error {
  return Object.assign(new Error(method === "POST" ? "微信退款申请结果未知，请核对原退款单" : "微信退款查询未取得可用结果"), {
    code: method === "POST" ? "WECHATPAY_REFUND_OUTCOME_UNKNOWN" : "WECHATPAY_REFUND_QUERY_UNCONFIRMED",
    statusCode: 502, expose: true, retryable: method === "GET", recovery: "query_original_refund",
  });
}
function identifier(value: unknown): value is string { return typeof value === "string" && /^[A-Za-z0-9_-]{1,32}$/u.test(value); }
function money(value: unknown, positive = false): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= (positive ? 1 : 0) && value <= 2_147_483_647;
}
function refundTime(value: unknown, latest: string): string {
  if (typeof value !== "string" || value.length > 64) throw unconfirmed("GET");
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-](\d{2}):(\d{2}))$/u.exec(value);
  if (!match) throw unconfirmed("GET");
  const date = new Date(0), year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  date.setUTCFullYear(year, month - 1, day);
  const milliseconds = Date.parse(value);
  if (year < 1 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day
    || Number(match[4]) > 23 || Number(match[5]) > 59 || Number(match[6]) > 59 || Number(match[8] ?? 0) > 23 || Number(match[9] ?? 0) > 59
    || !Number.isFinite(milliseconds) || milliseconds > Date.parse(latest) + 300_000) throw unconfirmed("GET");
  return new Date(milliseconds).toISOString();
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw unconfirmed("GET");
  return value as Record<string, unknown>;
}

export function validateWechatpayRefundReason(reason: string): string {
  if (typeof reason !== "string" || !reason || reason !== reason.trim() || Buffer.byteLength(reason) > 80
    || Buffer.from(reason).toString("utf8") !== reason || [...reason].some(value => value.codePointAt(0)! < 32 || value.codePointAt(0) === 127)) throw invalid();
  return reason;
}

/** Offline preparation. One local refund UUID defines one merchant refund number across retries/restarts. */
export function createWechatpayRefundSigner(options: WechatpayRefundSignerOptions) {
  if (!options || typeof options.merchantId !== "string" || !/^[0-9]{1,32}$/u.test(options.merchantId)
    || typeof options.merchantCertificateSerial !== "string" || !/^[A-F0-9]{1,64}$/u.test(options.merchantCertificateSerial)
    || typeof options.merchantPrivateKeyPem !== "string" || options.merchantPrivateKeyPem.length > 16_384
    || !/^-----BEGIN (?:RSA )?PRIVATE KEY-----\r?\n/u.test(options.merchantPrivateKeyPem)
    || typeof options.notifyUrl !== "string" || Buffer.byteLength(options.notifyUrl) > 256
    || (options.now !== undefined && typeof options.now !== "function") || (options.nonce !== undefined && typeof options.nonce !== "function")) throw invalid(true);
  let key: KeyObject, url: URL;
  try { key = createPrivateKey(options.merchantPrivateKeyPem); url = new URL(options.notifyUrl); } catch { throw invalid(true); }
  if (key.asymmetricKeyType !== "rsa" || key.asymmetricKeyDetails?.modulusLength !== 2048
    || url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.href !== options.notifyUrl) throw invalid(true);
  const merchantId = options.merchantId, serial = options.merchantCertificateSerial, notifyUrl = url.href;
  const now = options.now ?? Date.now, nextNonce = options.nonce ?? (() => randomBytes(16).toString("hex"));
  function prepare(input: WechatpayRefundRequest, method: "POST" | "GET", reason?: string): WechatpaySignedRefundCommand {
    if (!input) throw invalid();
    const { localRefundId, localPaymentId, orderId, providerPaymentId, transactionId, totalMinor, refundMinor, currency, expectedRefundId } = input;
    if (![localRefundId, localPaymentId, orderId].every(value => typeof value === "string" && UUID.test(value))
      || !identifier(transactionId) || !money(totalMinor, true) || !money(refundMinor, true) || refundMinor > totalMinor || currency !== "CNY"
      || (expectedRefundId !== undefined && !identifier(expectedRefundId))) throw invalid();
    let reference;
    try { reference = parseWechatpayPaymentReference(merchantId, providerPaymentId); } catch { throw invalid(); }
    if (reference.localPaymentId !== localPaymentId) throw invalid();
    if (reason !== undefined) validateWechatpayRefundReason(reason);
    const request = Object.freeze({ localRefundId, localPaymentId, orderId, providerPaymentId, transactionId, totalMinor, refundMinor, currency,
      ...(expectedRefundId === undefined ? {} : { expectedRefundId }) });
    const outRefundNo = localRefundId.replaceAll("-", ""), path = method === "POST" ? PATH : `${PATH}/${outRefundNo}`;
    // Exactly one original-payment identifier. No caller-supplied merchant number or destination account.
    const body = method === "GET" ? "" : JSON.stringify({ transaction_id: transactionId, out_refund_no: outRefundNo,
      ...(reason === undefined ? {} : { reason }), notify_url: notifyUrl, amount: { refund: refundMinor, total: totalMinor, currency } });
    const milliseconds = now(), nonce = nextNonce();
    if (!Number.isSafeInteger(milliseconds) || milliseconds < 0 || !Number.isFinite(new Date(milliseconds).getTime())
      || typeof nonce !== "string" || !/^[A-Za-z0-9]{16,32}$/u.test(nonce)) throw invalid();
    const timestamp = String(Math.floor(milliseconds / 1000));
    const signature = sign("RSA-SHA256", Buffer.from(`${method}\n${path}\n${timestamp}\n${nonce}\n${body}\n`), { key, padding: constants.RSA_PKCS1_PADDING }).toString("base64");
    return Object.freeze({ method, path, body, bodySha256: createHash("sha256").update(body).digest("hex"), merchantId,
      outTradeNo: reference.outTradeNo, outRefundNo, request, signedAt: new Date(milliseconds).toISOString(),
      headers: Object.freeze({ Accept: "application/json", ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
        Authorization: `WECHATPAY2-SHA256-RSA2048 mchid="${merchantId}",nonce_str="${nonce}",timestamp="${timestamp}",serial_no="${serial}",signature="${signature}"` }) });
  }
  return Object.freeze({ prepareRefund: (input: WechatpayRefundRequest, reason?: string) => prepare(input, "POST", reason),
    prepareQuery: (input: WechatpayRefundRequest) => prepare(input, "GET") });
}

export type WechatpayRefundClientOptions = WechatpayRefundSignerOptions & WechatpayNotificationSignatureOptions & WechatpayHttpOptions;
/** Candidate only. No automatic retry, persistence, refund settlement or legacy Stripe gateway registration. */
export function createWechatpayRefundClient(options: WechatpayRefundClientOptions) {
  const signer = createWechatpayRefundSigner(options), verifier = createWechatpayNotificationSignatureVerifier(options);
  if (typeof options.fetcher !== "function" || !Number.isInteger(options.timeoutMs) || options.timeoutMs < 10 || options.timeoutMs > 5000) throw invalid(true);
  const http = Object.freeze({ fetcher: options.fetcher, timeoutMs: options.timeoutMs });
  async function exchange(command: WechatpaySignedRefundCommand, signal?: AbortSignal): Promise<WechatpayRefundObservation> {
    try {
      const response = await readWechatpayHttpResponse(http, command.path, { method: command.method, headers: command.headers,
        ...(command.method === "POST" ? { body: command.body } : {}) }, () => unconfirmed(command.method), signal);
      if (signal?.aborted || response.statusCode !== 200) throw unconfirmed(command.method);
      const signed = verifier.verifyNotification({ provider: "wechatpay", rawBody: response.rawBody, headers: response.headers });
      const value = object(JSON.parse(signed.body)), amount = object(value.amount), input = command.request;
      if (Date.parse(signed.receivedAt) < Date.parse(command.signedAt) || value.out_refund_no !== command.outRefundNo
        || value.out_trade_no !== command.outTradeNo || value.transaction_id !== input.transactionId || !identifier(value.refund_id)
        || (input.expectedRefundId !== undefined && value.refund_id !== input.expectedRefundId)
        || (value.mchid !== undefined && value.mchid !== command.merchantId)
        || amount.currency !== "CNY" || amount.total !== input.totalMinor || amount.refund !== input.refundMinor) throw unconfirmed(command.method);
      const status = value.status, channel = value.channel;
      if (status !== "SUCCESS" && status !== "PROCESSING" && status !== "CLOSED" && status !== "ABNORMAL") throw unconfirmed(command.method);
      if (channel !== "ORIGINAL" && channel !== "BALANCE" && channel !== "OTHER_BALANCE" && channel !== "OTHER_BANKCARD") throw unconfirmed(command.method);
      if (!money(amount.payer_total) || !money(amount.payer_refund) || !money(amount.discount_refund)
        || !money(amount.settlement_total) || !money(amount.settlement_refund)
        || amount.payer_total > input.totalMinor || amount.payer_refund > amount.payer_total || amount.payer_refund > input.refundMinor
        || amount.discount_refund + amount.payer_refund !== input.refundMinor
        || amount.settlement_total > input.totalMinor || amount.settlement_refund > amount.settlement_total || amount.settlement_refund > input.refundMinor) throw unconfirmed(command.method);
      const createdAt = refundTime(value.create_time, signed.signedAt);
      const succeededAt = status === "SUCCESS" ? refundTime(value.success_time, signed.signedAt) : null;
      if ((succeededAt !== null && succeededAt < createdAt) || (status !== "SUCCESS" && value.success_time !== undefined)) throw unconfirmed(command.method);
      // Do not retain user_received_account or arbitrary provider metadata in the observation.
      return Object.freeze({ merchantId: command.merchantId, localRefundId: input.localRefundId, providerRefundId: value.refund_id,
        providerPaymentId: input.providerPaymentId, transactionId: input.transactionId, outRefundNo: command.outRefundNo,
        status, channel, totalMinor: input.totalMinor, refundMinor: input.refundMinor, payerRefundMinor: amount.payer_refund, currency: "CNY",
        createdAt, succeededAt, observedAt: signed.signedAt, payloadHash: signed.payloadHash, signatureKeyId: signed.keyId });
    } catch { throw unconfirmed(command.method); }
  }
  return Object.freeze({
    async requestRefund(input: WechatpayRefundRequest, reason?: string, signal?: AbortSignal) {
      const observation = await exchange(signer.prepareRefund(input, reason), signal);
      return Object.freeze({ kind: "accepted" as const, observation });
    },
    async queryRefund(input: WechatpayRefundRequest, signal?: AbortSignal) {
      const observation = await exchange(signer.prepareQuery(input), signal);
      return Object.freeze({ kind: "observed" as const, observation });
    },
  });
}
