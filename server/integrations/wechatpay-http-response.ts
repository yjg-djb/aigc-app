import { isUint8Array } from "node:util/types";
import type { WechatpayAppOrderResponse } from "./wechatpay-app-order-exchange.ts";

export interface WechatpayHttpOptions {
  readonly fetcher: (url: string, init: RequestInit) => Promise<Response>;
  /** Whole request budget, validated by the operation-specific factory. */
  readonly timeoutMs: number;
}

/** Internal shared reader. Callers capture/validate commands; this boundary also restricts method and path. */
export async function readWechatpayHttpResponse(
  options: WechatpayHttpOptions,
  path: string,
  init: Readonly<{ method: "GET" | "POST"; headers: Readonly<Record<string, string>>; body?: string }>,
  failure: () => Error,
  signal?: AbortSignal,
): Promise<WechatpayAppOrderResponse> {
  if (signal?.aborted || !Number.isInteger(options.timeoutMs) || options.timeoutMs < 10 || options.timeoutMs > 5000
    || !(init.method === "POST" && path === "/v3/pay/transactions/app"
      || init.method === "GET" && /^\/v3\/pay\/transactions\/out-trade-no\/[0-9a-f]{32}\?mchid=[0-9]{1,32}$/u.test(path)
      || init.method === "POST" && path === "/v3/refund/domestic/refunds"
      || init.method === "GET" && /^\/v3\/refund\/domestic\/refunds\/[0-9a-f]{32}$/u.test(path))) throw failure();
  const url = `https://api.mch.weixin.qq.com${path}`, { fetcher, timeoutMs } = options;
  const MAX_RESPONSE_BYTES = 1_048_576, MAX_CHUNKS = 4096;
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
    stopped = true; rejectStopped(failure()); controller.abort(); cancel();
  }
  function check(): void { if (stopped || performance.now() >= deadlineAt) throw failure(); }
  signal?.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, timeoutMs);
  const reading = (async (): Promise<WechatpayAppOrderResponse> => {
    check();
    const response = await fetcher(url, { ...init, redirect: "error", credentials: "omit", cache: "no-store", signal: controller.signal });
    try {
      check();
      if (response.redirected || response.url !== url || !Number.isInteger(response.status)
        || response.status < 200 || response.status > 599 || !response.body) throw failure();
      const declared = response.headers.get("content-length");
      if (declared !== null && (!/^(?:0|[1-9][0-9]*)$/u.test(declared) || Number(declared) > MAX_RESPONSE_BYTES)) throw failure();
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
        if (!isUint8Array(item.value) || ++count > MAX_CHUNKS || (size += item.value.byteLength) > MAX_RESPONSE_BYTES) throw failure();
        chunks.push(Buffer.from(item.value));
      }
      if (size === 0) throw failure();
      return Object.freeze({ statusCode: response.status, rawBody: Buffer.concat(chunks, size), headers: responseHeaders });
    } catch (error) { cancel(response.body); throw error; }
    finally { reader?.releaseLock(); reader = undefined; }
  })();
  try { return await Promise.race([reading, interrupted]); }
  catch { controller.abort(); cancel(); throw failure(); }
  finally { stopped = true; clearTimeout(timer); signal?.removeEventListener("abort", stop); }
}
