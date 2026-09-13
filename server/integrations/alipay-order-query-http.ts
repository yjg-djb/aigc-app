import { isUint8Array } from "node:util/types";
import { paymentError } from "../context/payment.ts";
import { alipayReference, captureAlipayMerchant, type AlipayMerchant } from "./alipay-app-order.ts";
import { createAlipayOrderQuery, type AlipayOrderQueryOptions, type AlipayQueryResponse, type AlipaySignedOrderQuery } from "./alipay-order-query.ts";

export interface AlipayQueryHttpOptions extends AlipayMerchant {
  readonly fetcher: (url: string, init: RequestInit) => Promise<Response>;
  readonly timeoutMs: number;
  readonly now?: () => number;
}
const URL = "https://openapi.alipay.com/gateway.do";
const CONTENT_TYPE = "application/x-www-form-urlencoded; charset=utf-8";
// The v2 gateway also labels its JSON envelope as text/html. This permits
// transport only: the bounded UTF-8 JSON scanner and RSA2 verification below
// still reject actual HTML, unsigned bodies and a different order's response.
const RESPONSE_CONTENT_TYPE = /^(?:application\/json|text\/html)(?:\s*;\s*charset=(?:utf-8|"utf-8"))?$/iu;
const failure = () => paymentError("支付宝原交易查询未取得可用结果", 502, "ALIPAY_ORDER_QUERY_UNCONFIRMED", true);

/** Fixed query-only POST; the injected fetcher must retain normal TLS certificate verification. */
export function createAlipayOrderQueryHttpTransport(options: AlipayQueryHttpOptions) {
  const merchant = captureAlipayMerchant(options), { fetcher, timeoutMs, now = Date.now } = options;
  if (typeof fetcher !== "function" || typeof now !== "function" || !Number.isInteger(timeoutMs) || timeoutMs < 10 || timeoutMs > 5000) throw paymentError("支付宝查单HTTP配置无效", 503, "ALIPAY_ORDER_QUERY_HTTP_CONFIG_INVALID");
  function captureBody(command: AlipaySignedOrderQuery): string {
    if (!command) throw failure();
    const { method, url, body, signedAt, headers, request } = command;
    if (method !== "POST" || url !== URL || typeof body !== "string" || body.length > 8192 || headers?.Accept !== "application/json" || headers["Content-Type"] !== CONTENT_TYPE || !request || request.provider !== "alipay") throw failure();
    const reference = alipayReference(merchant, request.localPaymentId);
    if (reference.providerPaymentId !== request.providerPaymentId) throw failure();
    const at = now(), signed = Date.parse(signedAt);
    if (!Number.isSafeInteger(at) || !Number.isFinite(signed) || new Date(signed).toISOString() !== signedAt || at < signed || at - signed > 30000) throw failure();
    const expected: Readonly<Record<string, string>> = { app_id: merchant.appId, biz_content: JSON.stringify({ out_trade_no: reference.outTradeNo }), charset: "utf-8", format: "JSON", method: "alipay.trade.query", sign_type: "RSA2", timestamp: new Date(signed + 8 * 3600000).toISOString().slice(0, 19).replace("T", " "), version: "1.0" };
    const fields = new URLSearchParams(body), names = Object.keys(expected).sort(), signature = fields.get("sign");
    if ([...fields].length !== names.length + 1 || names.some(name => fields.get(name) !== expected[name]) || typeof signature !== "string" || !/^[A-Za-z0-9+/]{342}==$/u.test(signature) || Buffer.from(signature, "base64").toString("base64") !== signature) throw failure();
    // Exact encoding rejects duplicates, malformed percent escapes, extra methods, business fields and tokens.
    const canonicalBody = [...names.map(name => `${name}=${encodeURIComponent(expected[name]!)}`), `sign=${encodeURIComponent(signature)}`].join("&");
    if (canonicalBody !== body) throw failure();
    return body;
  }
  return async function transport(command: AlipaySignedOrderQuery, signal?: AbortSignal): Promise<AlipayQueryResponse> {
    let body: string;
    try { if (signal?.aborted) throw failure(); body = captureBody(command); if (signal?.aborted) throw failure(); } catch { throw failure(); }
    const controller = new AbortController(), deadline = performance.now() + timeoutMs;
    let stopped = false, reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let rejectStopped!: (error: Error) => void;
    const interrupted = new Promise<never>((_resolve, reject) => { rejectStopped = reject; });
    function cancel(stream?: ReadableStream<Uint8Array> | null): void {
      // Cancellation is cleanup only. It cannot replace the primary error or extend the request deadline.
      try { void (reader ? reader.cancel() : stream?.cancel())?.catch(() => undefined); } catch { /* best-effort resource cleanup */ }
    }
    function stop(): void { if (!stopped) { stopped = true; rejectStopped(failure()); controller.abort(); cancel(); } }
    function check(): void { if (stopped || performance.now() >= deadline) throw failure(); }
    signal?.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(stop, timeoutMs);
    const reading = (async (): Promise<AlipayQueryResponse> => {
      check();
      const response = await fetcher(URL, { method: "POST", headers: { Accept: "application/json", "Content-Type": CONTENT_TYPE }, body, redirect: "error", credentials: "omit", cache: "no-store", signal: controller.signal });
      try {
        check();
        if (!response || response.redirected || response.url !== URL || response.status !== 200 || !response.body || !RESPONSE_CONTENT_TYPE.test(response.headers.get("content-type") ?? "")) throw failure();
        const declared = response.headers.get("content-length");
        if (declared !== null && (!/^(?:0|[1-9][0-9]*)$/u.test(declared) || Number(declared) > 65536)) throw failure();
        reader = response.body.getReader();
        const chunks: Buffer[] = []; let size = 0, count = 0;
        while (true) {
          check(); const item = await reader.read(); check();
          if (item.done) break;
          if (!isUint8Array(item.value) || ++count > 1024 || (size += item.value.byteLength) > 65536) throw failure();
          chunks.push(Buffer.from(item.value));
        }
        if (size === 0) throw failure();
        return Object.freeze({ statusCode: 200, rawBody: Buffer.concat(chunks, size) });
      } catch (error) { cancel(response?.body); throw error; }
      finally { reader?.releaseLock(); reader = undefined; }
    })();
    try { return await Promise.race([reading, interrupted]); }
    catch { controller.abort(); cancel(); throw failure(); }
    finally { stopped = true; clearTimeout(timer); signal?.removeEventListener("abort", stop); }
  };
}

export type AlipayQueryClientOptions = Omit<AlipayOrderQueryOptions, "transport"> & AlipayQueryHttpOptions;
/** Explicit candidate composition; no global fetch fallback or main payment gateway activation. */
export function createAlipayQueryClient(options: AlipayQueryClientOptions) {
  return createAlipayOrderQuery({ ...options, transport: createAlipayOrderQueryHttpTransport(options) });
}
