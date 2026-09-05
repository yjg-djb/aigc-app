import { MobileApiError } from "./apiError.ts";

/** One caller's deadline and cancellation, including waits on shared session recovery. */
export function createMobileRequestLifetime(options: {
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
  readonly assertSessionBinding?: () => void;
}) {
  const controller = new AbortController();
  let failure: MobileApiError | null = null;
  let closed = false;

  function stop(reason: "timeout" | "cancelled"): void {
    if (failure || closed) return;
    failure = new MobileApiError(reason === "timeout"
      ? { kind: "timeout", code: "REQUEST_TIMEOUT", message: "请求超时，请检查网络后重试。", retryable: true }
      : { kind: "cancelled", code: "REQUEST_CANCELLED", message: "请求已取消。" });
    controller.abort();
  }
  const cancel = () => stop("cancelled");
  const timer = setTimeout(() => stop("timeout"), options.timeoutMs);
  options.signal?.addEventListener("abort", cancel, { once: true });
  if (options.signal?.aborted) cancel();

  function assertActive(): void {
    if (failure) throw failure;
    if (closed) throw new MobileApiError({ kind: "cancelled", code: "REQUEST_CANCELLED", message: "请求已结束。" });
    options.assertSessionBinding?.();
  }

  function wait<T>(operation: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const finish = (publish: () => void) => {
        if (settled) return;
        settled = true;
        controller.signal.removeEventListener("abort", aborted);
        publish();
      };
      const aborted = () => finish(() => reject(failure ?? new MobileApiError({ kind: "cancelled", code: "REQUEST_CANCELLED", message: "请求已结束。" })));
      controller.signal.addEventListener("abort", aborted, { once: true });
      Promise.resolve().then(() => { assertActive(); return operation(); }).then(value => {
        try { assertActive(); finish(() => resolve(value)); } catch (error) { finish(() => reject(error)); }
      }, error => {
        try { assertActive(); finish(() => reject(error)); } catch (currentError) { finish(() => reject(currentError)); }
      });
    });
  }

  function dispose(): void {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", cancel);
    controller.abort();
  }

  return { signal: controller.signal, assertActive, wait, dispose };
}
