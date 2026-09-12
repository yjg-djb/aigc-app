import { MobileApiError } from "./apiError.ts";

/** React Native's AbortSignal has aborted/events, but may lack throwIfAborted/reason. */
export function assertNotAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  throw signal.reason ?? new MobileApiError({ kind: "cancelled", code: "REQUEST_CANCELLED", message: "请求已取消。" });
}
