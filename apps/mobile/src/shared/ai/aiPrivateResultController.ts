import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { isMobileApiError, MobileApiError } from "../../platform/network/apiError.ts";
import { privateImagePathPattern, type PrivateImageResponse } from "../../platform/network/privateImageResponse.ts";

export type AiPrivateResultState = {
  readonly phase: "idle" | "loading" | "ready" | "confirming" | "deleting" | "unknown" | "revoked" | "unavailable" | "error" | "paused";
  readonly dataUri: string | null;
};
export const initialPrivateResultState: AiPrivateResultState = { phase: "idle", dataUri: null };
export function privateResultContentPath(id: string) { return `/api/ai/private-results/${id}/content`; }
export function createAiPrivateResultController(options: {
  readonly client: MobileApiClient; readonly generationId: string; readonly sessionBinding: string; readonly currentSessionBinding: () => string | null;
}) {
  const path = privateResultContentPath(options.generationId);
  if (!privateImagePathPattern.test(path) || options.sessionBinding.length < 16) throw new MobileApiError({ kind: "configuration", code: "PRIVATE_RESULT_SCOPE_INVALID", message: "私有结果请求归属无效。" });
  let state = initialPrivateResultState, disposed = false, epoch = 0, pendingDelete = false;
  let request: AbortController | null = null, timer: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<() => void>();
  function publish(phase: AiPrivateResultState["phase"], dataUri: string | null = null) { state = { phase, dataUri }; listeners.forEach(listener => listener()); }
  function stop() { epoch++; request?.abort(); request = null; if (timer) clearTimeout(timer); timer = null; }
  function valid() {
    if (disposed) return false;
    if (options.currentSessionBinding() === options.sessionBinding) return true;
    stop(); publish("unavailable"); disposed = true; listeners.clear(); return false;
  }
  function assertSessionBinding() { if (!valid()) throw new MobileApiError({ kind: "authentication", code: "REQUEST_SESSION_CHANGED", message: "账号已变化，请重新读取。" }); }
  const active = (ticket: number) => valid() && ticket === epoch;
  async function load() {
    if (!valid() || ["loading", "deleting", "revoked", "confirming"].includes(state.phase) || pendingDelete) return;
    stop(); const ticket = epoch; request = new AbortController(); publish("loading");
    try {
      const result = await options.client.request<PrivateImageResponse>(path, { responseType: "private-image", auth: "required", signal: request.signal, assertSessionBinding });
      if (!active(ticket)) return;
      if (!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/u.test(result.dataUri) || result.dataUri.length > 12 * 1024 * 1024) throw new Error("PRIVATE_PREVIEW_INVALID");
      const remaining = Math.min(60000, Date.parse(result.expiresAt) - Date.now());
      if (!Number.isFinite(remaining) || remaining <= 0) throw new Error("PRIVATE_PREVIEW_EXPIRED");
      publish("ready", result.dataUri);
      timer = setTimeout(() => { if (active(ticket)) { stop(); publish("paused"); } }, remaining);
    } catch (error) {
      if (active(ticket)) publish(isMobileApiError(error) && [401,403,404,410].includes(error.status ?? 0) ? "unavailable" : "error");
    }
  }
  async function remove() {
    if (!valid() || !["confirming", "unknown"].includes(state.phase)) return;
    stop(); const ticket = epoch; request = new AbortController(); pendingDelete = true; publish("deleting");
    try {
      const response = await options.client.requestWithMetadata<unknown>(path.slice(0, -8), { method: "DELETE", auth: "required", replayPolicy: "never", signal: request.signal, assertSessionBinding });
      if (!active(ticket)) return;
      if (response.status !== 204 || response.data !== undefined) throw new Error("PRIVATE_REVOCATION_UNCONFIRMED");
      pendingDelete = false; publish("revoked");
    } catch { if (active(ticket)) publish("unknown"); }
  }
  return {
    getState: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    load, remove,
    askRemoval() { if (valid() && !["loading", "deleting", "revoked"].includes(state.phase)) { stop(); publish(pendingDelete ? "unknown" : "confirming"); } },
    cancelRemoval() { if (valid() && state.phase === "confirming") publish("idle"); },
    imageFailed() { if (valid() && state.phase === "ready") { stop(); publish("error"); } },
    pause() { if (valid()) { stop(); publish(pendingDelete ? "unknown" : state.phase === "revoked" ? "revoked" : "paused"); } },
    dispose() { stop(); state = initialPrivateResultState; disposed = true; listeners.clear(); },
  };
}
