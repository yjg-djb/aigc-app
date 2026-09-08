import type { MobileApiClient, MobileApiRequestOptions } from "../network/apiClient.ts";
import { MobileApiError } from "../network/apiError.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";

/** Cancellation and send/receipt fences for one visible screen; no retry or mutation scheduling. */
export function createScreenRequestGate(upstream: MobileApiClient) {
  let lease: AbortController | null = null;
  const closed = () => new MobileApiError({ kind: "cancelled", code: "SCREEN_NOT_ACTIVE", message: zhCN.screenFocus.inactive });
  async function run<T>(options: MobileApiRequestOptions | undefined, send: (options: MobileApiRequestOptions) => Promise<T>): Promise<T> {
    const owner = lease;
    const assertCurrent = () => {
      if (!owner || owner !== lease || owner.signal.aborted) throw closed();
      options?.assertSessionBinding?.();
    };
    assertCurrent();
    const request = new AbortController();
    let rejectClosed!: (reason: unknown) => void;
    const cancelled = new Promise<never>((_resolve, reject) => { rejectClosed = reject; });
    const abort = () => { request.abort(); rejectClosed(closed()); };
    owner!.signal.addEventListener("abort", abort, { once: true });
    options?.signal?.addEventListener("abort", abort, { once: true });
    try {
      if (options?.signal?.aborted) { abort(); return await cancelled; }
      const result = await Promise.race([send({ ...options, signal: request.signal, assertSessionBinding: assertCurrent }), cancelled]);
      assertCurrent();
      return result;
    } finally {
      owner!.signal.removeEventListener("abort", abort);
      options?.signal?.removeEventListener("abort", abort);
    }
  }
  const client: MobileApiClient = {
    request: (path, options) => run(options, next => upstream.request(path, next)),
    requestWithMetadata: (path, options) => run(options, next => upstream.requestWithMetadata(path, next)),
  };
  return {
    client,
    isActive: () => lease !== null && !lease.signal.aborted,
    open() { lease?.abort(); lease = new AbortController(); },
    close() { lease?.abort(); lease = null; },
  };
}
