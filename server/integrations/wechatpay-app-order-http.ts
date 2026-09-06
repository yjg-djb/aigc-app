import { createHash } from "node:crypto";
import { isUint8Array } from "node:util/types";
import { paymentError } from "../context/payment.ts";
import type { WechatpaySignedAppOrder } from "./wechatpay-app-order.ts";
import type { WechatpayAppOrderResponse } from "./wechatpay-app-order-exchange.ts";

const PATH = "/v3/pay/transactions/app";
const URL = `https://api.mch.weixin.qq.com${PATH}`;
const MAX_RESPONSE_BYTES = 1_048_576;
const MAX_CHUNKS = 4096;

export interface WechatpayAppOrderHttpOptions {
  /** Explicit trusted server fetch implementation; no environment lookup or automatic activation. */
  readonly fetcher: (url: string, init: RequestInit) => Promise<Response>;
  /** Entire request, including response reading. Local policy: 10–5000 ms. */
  readonly timeoutMs: number;
}

function unknownOutcome(): Error {
  return paymentError("微信下单传输结果未知，需按原支付引用核查", 502, "WECHATPAY_APP_ORDER_OUTCOME_UNKNOWN", true);
}

/** Fixed-origin candidate transport; returns raw bytes for the exchange's signature verification. */
export function createWechatpayAppOrderHttpTransport(options: WechatpayAppOrderHttpOptions) {
  if (!options || typeof options.fetcher !== "function" || !Number.isInteger(options.timeoutMs)
    || options.timeoutMs < 10 || options.timeoutMs > 5000) {
    throw paymentError("微信下单HTTP配置无效", 503, "WECHATPAY_APP_ORDER_HTTP_CONFIG_INVALID");
  }
  const fetcher = options.fetcher, timeoutMs = options.timeoutMs;
  return async function transport(command: WechatpaySignedAppOrder, signal?: AbortSignal): Promise<WechatpayAppOrderResponse> {
    // Capture and whitelist all bytes before invoking transport code; never forward extra headers or a caller URL.
    const body = command?.body, authorization = command?.headers?.Authorization;
    const signedAt = Date.parse(command?.signedAt), expiresAt = Date.parse(command?.request?.expiresAt ?? "");
    const now = Date.now();
    if (!command || command.method !== "POST" || command.path !== PATH || typeof body !== "string"
      || !body || Buffer.byteLength(body) > 65_536 || Buffer.from(body).toString("utf8") !== body
      || createHash("sha256").update(body).digest("hex") !== command.bodySha256
      || typeof authorization !== "string" || !/^WECHATPAY2-SHA256-RSA2048 [\x20-\x7e]{1,2000}$/u.test(authorization)
      || command.headers.Accept !== "application/json" || command.headers["Content-Type"] !== "application/json"
      || !Number.isSafeInteger(now) || !Number.isFinite(signedAt) || !Number.isFinite(expiresAt) || now < signedAt || now - signedAt > 30_000
      || expiresAt - now < 65_000 || signal?.aborted) {
      throw paymentError("微信下单HTTP命令无效或发送窗口失效，尚未发送", 409, "WECHATPAY_APP_ORDER_NOT_SENT");
    }
    const headers = Object.freeze({ Authorization: authorization, Accept: "application/json", "Content-Type": "application/json" });
    const controller = new AbortController(), deadlineAt = performance.now() + timeoutMs;
    let stopped = false, reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let rejectStopped!: (error: Error) => void;
    const interrupted = new Promise<never>((_resolve, reject) => { rejectStopped = reject; });
    function cancel(bodyToCancel?: ReadableStream<Uint8Array> | null): void {
      // Cleanup is best effort and must never replace the primary error or extend the deadline.
      try { void (reader ? reader.cancel() : bodyToCancel?.cancel())?.catch(() => undefined); } catch { /* best effort */ }
    }
    function stop(): void {
      if (stopped) return;
      stopped = true; rejectStopped(unknownOutcome()); controller.abort(); cancel();
    }
    function check(): void { if (stopped || performance.now() >= deadlineAt) throw unknownOutcome(); }
    signal?.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(stop, timeoutMs);
    const reading = (async (): Promise<WechatpayAppOrderResponse> => {
      check();
      const response = await fetcher(URL, { method: "POST", headers, body, redirect: "error", credentials: "omit", cache: "no-store", signal: controller.signal });
      try {
        check();
        if (response.redirected || response.url !== URL || !Number.isInteger(response.status)
          || response.status < 200 || response.status > 599 || !response.body) throw unknownOutcome();
        const declared = response.headers.get("content-length");
        if (declared !== null && (!/^(?:0|[1-9][0-9]*)$/u.test(declared) || Number(declared) > MAX_RESPONSE_BYTES)) throw unknownOutcome();
        // Fetch may combine duplicate headers with commas. The exchange's strict header grammar rejects these.
        const responseHeaders = Object.freeze(Object.fromEntries([...response.headers.entries()].filter(([name]) =>
          ["wechatpay-timestamp", "wechatpay-nonce", "wechatpay-serial", "wechatpay-signature", "wechatpay-signature-type"].includes(name))));
        reader = response.body.getReader();
        const chunks: Buffer[] = [];
        let size = 0, count = 0;
        while (true) {
          check();
          const item = await reader.read();
          check();
          if (item.done) break;
          if (!isUint8Array(item.value) || ++count > MAX_CHUNKS || (size += item.value.byteLength) > MAX_RESPONSE_BYTES) throw unknownOutcome();
          chunks.push(Buffer.from(item.value));
        }
        if (size === 0) throw unknownOutcome();
        return Object.freeze({ statusCode: response.status, rawBody: Buffer.concat(chunks, size), headers: responseHeaders });
      } catch (error) { cancel(response.body); throw error; }
      finally { reader?.releaseLock(); reader = undefined; }
    })();
    try { return await Promise.race([reading, interrupted]); }
    catch { controller.abort(); cancel(); throw unknownOutcome(); }
    finally { stopped = true; clearTimeout(timer); signal?.removeEventListener("abort", stop); }
  };
}
