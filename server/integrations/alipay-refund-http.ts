import { createHash } from "node:crypto";
import { isUint8Array } from "node:util/types";
import { paymentError } from "../context/payment.ts";
import { alipayReference, alipayYuan, captureAlipayMerchant, type AlipayMerchant } from "./alipay-app-order.ts";
import { createAlipayRefundProtocol, type AlipayRefundProtocolOptions, type AlipayRefundResponse, type AlipaySignedRefundCommand } from "./alipay-refund.ts";

export interface AlipayRefundHttpOptions extends AlipayMerchant {
  readonly fetcher: (url: string, init: RequestInit) => Promise<Response>;
  readonly timeoutMs: number; readonly now?: () => number;
}
const URL = "https://openapi.alipay.com/gateway.do";
const CONTENT_TYPE = "application/x-www-form-urlencoded; charset=utf-8";
// The gateway can label its RSA2-signed JSON receipt as UTF-8 HTML.
const RESPONSE_CONTENT_TYPE = /^(?:application\/json|text\/html)(?:\s*;\s*charset=(?:utf-8|"utf-8"))?$/iu;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
function failure(operation: "refund" | "query") {
  return Object.assign(paymentError("支付宝退款结果尚未确认，请查询原退款请求", 502,
    operation === "refund" ? "ALIPAY_REFUND_OUTCOME_UNKNOWN" : "ALIPAY_REFUND_QUERY_UNCONFIRMED", operation === "query"), { recovery: "query_original_refund" });
}
const hash = (body: string) => createHash("sha256").update(body).digest("hex");
const money = (value: number) => Number.isSafeInteger(value) && value > 0 && value <= 10_000_000_000;

/** Candidate transport. Inject a fetcher with normal TLS verification; never automatically retry either POST. */
export function createAlipayRefundHttpTransport(options: AlipayRefundHttpOptions) {
  const merchant = captureAlipayMerchant(options), { fetcher, timeoutMs, now = Date.now } = options;
  if (typeof fetcher !== "function" || typeof now !== "function" || !Number.isInteger(timeoutMs) || timeoutMs < 10 || timeoutMs > 5000) throw paymentError("支付宝退款HTTP配置无效", 503, "ALIPAY_REFUND_HTTP_CONFIG_INVALID");
  function captureBody(command: AlipaySignedRefundCommand): string {
    if (!command) throw failure("refund");
    const { operation, method, url, body, signedAt, headers, request } = command;
    if ((operation !== "refund" && operation !== "query") || method !== "POST" || url !== URL || typeof body !== "string" || body.length > 8192
      || command.bodySha256 !== hash(body) || headers?.Accept !== "application/json" || headers["Content-Type"] !== CONTENT_TYPE || Object.keys(headers).length !== 2 || !request) throw failure("refund");
    const { localPaymentId, localRefundId, orderId, providerPaymentId, transactionId, totalMinor, refundMinor, currency } = request;
    if (![localPaymentId, localRefundId, orderId].every(value => typeof value === "string" && UUID.test(value)) || typeof transactionId !== "string" || !/^[0-9]{16,64}$/u.test(transactionId)
      || !money(totalMinor) || !money(refundMinor) || refundMinor > totalMinor || currency !== "CNY") throw failure(operation);
    const reference = alipayReference(merchant, localPaymentId), outRequestNo = localRefundId.replaceAll("-", "");
    if (providerPaymentId !== reference.providerPaymentId || command.outTradeNo !== reference.outTradeNo || command.outRequestNo !== outRequestNo) throw failure(operation);
    const at = now(), signed = Date.parse(signedAt);
    if (!Number.isSafeInteger(at) || at < 0 || !Number.isFinite(signed) || signed < 0 || new Date(signed).toISOString() !== signedAt || at < signed || at - signed > 30000) throw failure(operation);
    const fields = new URLSearchParams(body), encodedBiz = fields.get("biz_content"), signature = fields.get("sign");
    if (encodedBiz === null) throw failure(operation);
    const parsed: unknown = JSON.parse(encodedBiz);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw failure(operation);
    const reason = "refund_reason" in parsed ? parsed.refund_reason : undefined;
    if (reason !== undefined && (operation !== "refund" || typeof reason !== "string" || !reason || reason !== reason.trim() || Buffer.byteLength(reason) > 256 || Buffer.from(reason).toString("utf8") !== reason
      || [...reason].some(char => char.codePointAt(0)! < 32 || char.codePointAt(0) === 127))) throw failure(operation);
    const biz = { out_trade_no: reference.outTradeNo, out_request_no: outRequestNo,
      ...(operation === "refund" ? { refund_amount: alipayYuan(refundMinor), ...(reason === undefined ? {} : { refund_reason: reason }) } : {}) };
    const expected: Readonly<Record<string, string>> = { app_id: merchant.appId, biz_content: JSON.stringify(biz), charset: "utf-8", format: "JSON",
      method: operation === "refund" ? "alipay.trade.refund" : "alipay.trade.fastpay.refund.query", sign_type: "RSA2",
      timestamp: new Date(signed + 8 * 3600000).toISOString().slice(0, 19).replace("T", " "), version: "1.0" };
    const names = Object.keys(expected).sort();
    if ([...fields].length !== names.length + 1 || names.some(name => fields.get(name) !== expected[name]) || typeof signature !== "string" || !/^[A-Za-z0-9+/]{342}==$/u.test(signature) || Buffer.from(signature, "base64").toString("base64") !== signature) throw failure(operation);
    const canonicalBody = [...names.map(name => `${name}=${encodeURIComponent(expected[name]!)}`), `sign=${encodeURIComponent(signature)}`].join("&");
    if (canonicalBody !== body) throw failure(operation);
    return body;
  }
  return async function transport(command: AlipaySignedRefundCommand, signal?: AbortSignal): Promise<AlipayRefundResponse> {
    let body: string, operation: "refund" | "query" = "refund";
    try { if (command?.operation === "query") operation = "query"; if (signal?.aborted) throw failure(operation); body = captureBody(command); if (signal?.aborted) throw failure(operation); } catch { throw failure(operation); }
    const controller = new AbortController(), deadline = performance.now() + timeoutMs;
    let stopped = false, reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let rejectStopped!: (error: Error) => void;
    const interrupted = new Promise<never>((_resolve, reject) => { rejectStopped = reject; });
    function cancel(stream?: ReadableStream<Uint8Array> | null): void {
      // Cancellation is cleanup only. It cannot replace the primary error or extend the request deadline.
      try { void (reader ? reader.cancel() : stream?.cancel())?.catch(() => undefined); } catch { /* best-effort resource cleanup */ }
    }
    function stop(): void { if (!stopped) { stopped = true; rejectStopped(failure(operation)); controller.abort(); cancel(); } }
    function check(): void { if (stopped || performance.now() >= deadline) throw failure(operation); }
    signal?.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(stop, timeoutMs);
    if (signal?.aborted) stop();
    const reading = (async (): Promise<AlipayRefundResponse> => {
      check();
      const response = await fetcher(URL, { method: "POST", headers: { Accept: "application/json", "Content-Type": CONTENT_TYPE }, body, redirect: "error", credentials: "omit", cache: "no-store", signal: controller.signal });
      try {
        check();
        if (!response || response.redirected || response.url !== URL || response.status !== 200 || !response.body || !RESPONSE_CONTENT_TYPE.test(response.headers.get("content-type") ?? "")) throw failure(operation);
        const declared = response.headers.get("content-length");
        if (declared !== null && (!/^(?:0|[1-9][0-9]*)$/u.test(declared) || Number(declared) > 65536)) throw failure(operation);
        reader = response.body.getReader();
        const chunks: Buffer[] = []; let size = 0, count = 0;
        while (true) {
          check(); const item = await reader.read(); check();
          if (item.done) break;
          if (!isUint8Array(item.value) || ++count > 1024 || (size += item.value.byteLength) > 65536) throw failure(operation);
          chunks.push(Buffer.from(item.value));
        }
        if (size === 0) throw failure(operation);
        return Object.freeze({ statusCode: 200, rawBody: Buffer.concat(chunks, size) });
      } catch (error) { cancel(response?.body); throw error; }
      finally { reader?.releaseLock(); reader = undefined; }
    })();
    try { return await Promise.race([reading, interrupted]); }
    catch { controller.abort(); cancel(); throw failure(operation); }
    finally { stopped = true; clearTimeout(timer); signal?.removeEventListener("abort", stop); }
  };
}

export type AlipayRefundClientOptions = Omit<AlipayRefundProtocolOptions, "transport"> & AlipayRefundHttpOptions;
/** Explicit composition only; no global fetch, environment lookup, durable dispatch or settlement activation. */
export function createAlipayRefundClient(options: AlipayRefundClientOptions) {
  return createAlipayRefundProtocol({ ...options, transport: createAlipayRefundHttpTransport(options) });
}
