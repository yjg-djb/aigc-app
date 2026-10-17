import type { ReactNode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MobileApiRequestOptions } from "../src/platform/network/apiClient";
import { AppState, nativeEvents } from "./native-test-boundary";

const transport = vi.hoisted(() => ({ request: vi.fn(), requestWithMetadata: vi.fn(), session: {
  status: "authenticated", operation: null, sessionBinding: "synthetic-session-account-A", traceId: null,
  accountRead: { status: "ready" },
  account: { accountId: "synthetic-account", profile: { accountStatus: "active", displayName: "Synthetic", bio: null, avatarUrl: null },
    preferences: { autoSaveCreations: false, publishPublicByDefault: false, personalizedRecommendations: false, analyticsConsent: false, discoverableProfile: false, version: 1, updatedAt: null } },
} }));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: transport }));
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid" } }));
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => transport.session }));
import { ScreenFocusContext, useScreenRequestGate } from "../src/platform/navigation/ScreenFocus";
import { useAiTaskRecovery } from "../src/features/create/useAiTaskRecovery";
import { useAiPrivateResult } from "../src/features/create/useAiPrivateResult";
import { useAiDesignDraft } from "../src/features/create/useAiDesignDraft";
import { useNotificationCenter } from "../src/features/profile/useNotificationCenter";
import { usePublicContentFeed } from "../src/features/content/usePublicContentFeed";
import { useMarketCatalog } from "../src/features/market/useMarketCatalog";
import { useOwnedContentPublications } from "../src/features/publication/useOwnedContentPublications";
import { MobileApiError } from "../src/platform/network/apiError";

const binding = "synthetic-session-account-A", id = "80000000-0000-4000-8000-000000000023";
const time = "2026-09-06T00:00:00.000Z";
const job = { generationId: id, status: "queued", mode: "live", model: "synthetic-model", imageUrl: null, errorMessage: null, retryable: true, attemptCount: 0,
  createdAt: time, updatedAt: time, startedAt: null, cancelRequestedAt: null, completedAt: null,
  billing: { estimatedCredits: 4, priceVersion: "synthetic-v1", failurePolicy: "provider_invoked" } };
const input = { template: { title: "测试作品", productType: "服装" }, manufacturingProfile: { fabric: "cotton" } };
const fresh = { sessionId: id, currentStage: "intent", status: "active", ...input, intent: {}, strategies: [], finalDesign: {}, generationJob: null, version: 1, createdAt: time, updatedAt: time };
const metadata = (data: unknown, options?: MobileApiRequestOptions) => ({ data, status: 200, clientRequestId: "synthetic-client", requestId: "synthetic-server", traceId: "synthetic-trace", idempotencyKey: options?.idempotencyKey ?? null, idempotencyReplayed: options?.idempotencyKey ? false : null });
const flush = async () => { await act(async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); }); };
let focused = true;
function wrapper({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value={focused}>{children}</ScreenFocusContext.Provider>; }
beforeEach(() => { focused = true; AppState.currentState = "active"; transport.request.mockReset(); transport.requestWithMetadata.mockReset(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it("aborts in-flight reads, fences late results and reopens a fresh lease on return", async () => {
  let finish!: (value: unknown) => void;
  transport.request.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const hook = renderHook(() => useScreenRequestGate(), { wrapper });
  const result = hook.result.current.client.request("/api/authority").catch(error => error.code);
  const options = transport.request.mock.calls[0]![1] as MobileApiRequestOptions;
  focused = false; hook.rerender();
  expect(options.signal?.aborted).toBe(true);
  expect(await result).toBe("SCREEN_NOT_ACTIVE");
  focused = true; hook.rerender(); finish({ private: "old" }); await flush();
  expect(() => options.assertSessionBinding?.()).toThrow();
  expect(transport.request).toHaveBeenCalledTimes(1);
});

it("pauses actual AI polling under a detail and returns by GET only", async () => {
  vi.useFakeTimers(); transport.request.mockResolvedValue(job);
  const hook = renderHook(() => useAiTaskRecovery(binding), { wrapper });
  act(() => hook.result.current.openTask(id)); await flush();
  expect(hook.result.current.state.phase).toBe("observing");
  focused = false; hook.rerender(); await flush();
  const count = transport.request.mock.calls.length;
  await act(async () => { await vi.advanceTimersByTimeAsync(120000); });
  expect(transport.request).toHaveBeenCalledTimes(count);
  expect(hook.result.current.state.phase).toBe("paused");
  focused = true; hook.rerender(); await flush();
  expect(transport.request).toHaveBeenCalledTimes(count + 1);
  expect(transport.requestWithMetadata).not.toHaveBeenCalled();
});

it("rereads after an immediate detail round trip while the initial AI read is still pending", async () => {
  transport.request.mockImplementationOnce(() => new Promise(() => undefined)).mockResolvedValue(job);
  const hook = renderHook(() => useAiTaskRecovery(binding), { wrapper });
  act(() => hook.result.current.openTask(id));
  focused = false; hook.rerender();
  focused = true; hook.rerender(); await flush();
  expect(transport.request).toHaveBeenCalledTimes(2);
  expect(transport.requestWithMetadata).not.toHaveBeenCalled();
});

it("drops private preview bytes on blur/background and rejects a late image without auto-reloading", async () => {
  const preview = { dataUri: "data:image/png;base64,AAAA", expiresAt: new Date(Date.now() + 60000).toISOString() };
  transport.request.mockResolvedValue(preview);
  const hook = renderHook(() => useAiPrivateResult(binding, id), { wrapper });
  act(() => hook.result.current.load()); await flush();
  expect(hook.result.current.state.phase).toBe("ready");
  focused = false; hook.rerender();
  expect(JSON.stringify(hook.result.current.state)).not.toContain("base64");
  focused = true; hook.rerender();
  expect(transport.request).toHaveBeenCalledTimes(1);
  let finish!: (value: unknown) => void;
  transport.request.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  act(() => hook.result.current.load());
  const options = transport.request.mock.calls.at(-1)![1] as MobileApiRequestOptions;
  act(() => { AppState.currentState = "background"; nativeEvents.activity.forEach(listener => listener("background")); });
  expect(options.signal?.aborted).toBe(true);
  finish(preview); await flush();
  expect(JSON.stringify(hook.result.current.state)).not.toContain("base64");
});

it("retains the original draft command on blur and only looks it up on return", async () => {
  transport.requestWithMetadata.mockImplementation((_path: string, options: MobileApiRequestOptions) => options.method === "POST" ? new Promise(() => undefined) : Promise.reject(new Error("synthetic authority unavailable")));
  transport.request.mockRejectedValue(new Error("synthetic authority unavailable"));
  const hook = renderHook(() => useAiDesignDraft(binding), { wrapper });
  let result: Promise<unknown> | undefined;
  act(() => { result = hook.result.current.createDraft(input); }); await flush();
  const key = hook.result.current.state.pending?.key;
  expect(key).toBeTruthy(); expect(transport.requestWithMetadata).toHaveBeenCalledTimes(1);
  focused = false; hook.rerender(); await flush(); await result;
  expect(hook.result.current.state.pending?.key).toBe(key);
  focused = true; hook.rerender(); await flush();
  expect(hook.result.current.state.pending?.key).toBe(key);
  expect(transport.requestWithMetadata).toHaveBeenCalledTimes(2);
  expect(transport.requestWithMetadata.mock.calls[1]![0]).toContain(`/by-idempotency/${key}`);
  expect(transport.requestWithMetadata.mock.calls[1]![1].method).toBeUndefined();
  act(() => { void hook.result.current.retryUnconfirmed(); }); await flush();
  expect(transport.requestWithMetadata.mock.calls[2]![1].idempotencyKey).toBe(key);
});

it("disposes A's actual draft hook and does not accept its delayed authority for B", async () => {
  let finish!: (value: unknown) => void;
  transport.request.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const hook = renderHook(({ owner }) => useAiDesignDraft(owner), { initialProps: { owner: binding }, wrapper });
  act(() => { void hook.result.current.restore(id); });
  const old = hook.result.current;
  hook.rerender({ owner: "synthetic-session-account-B" }); finish(fresh); await flush();
  expect(hook.result.current.state.sessionId).toBeNull();
  act(() => { void old.createDraft(input); });
  expect(transport.requestWithMetadata).not.toHaveBeenCalled();
});

it("hides profile private reads, aborts them, and rereads authority without a write on return", async () => {
  const prefs = { follow_enabled: true, interaction_enabled: true, include_message_preview: true, version: 1, updated_at: time };
  const page = { items: [], next_cursor: null, has_more: false, unread_count: 0 };
  transport.requestWithMetadata.mockImplementation(async (path: string) => metadata(path.includes("preferences") ? prefs : page));
  const hook = renderHook(() => useNotificationCenter(), { wrapper }); await flush();
  expect(hook.result.current.state.status).toBe("empty");
  focused = false; hook.rerender(); await flush();
  expect(hook.result.current.preferences).toBeNull();
  expect(hook.result.current.state.status).toBe("loading");
  const count = transport.requestWithMetadata.mock.calls.length;
  focused = true; hook.rerender(); await flush();
  expect(transport.requestWithMetadata).toHaveBeenCalledTimes(count + 2);
  expect(transport.requestWithMetadata.mock.calls.every(([, options]) => !options.method || options.method === "GET")).toBe(true);
});

it("retries a rejected owned-works read with the existing session and retains server request evidence", async () => {
  transport.requestWithMetadata.mockRejectedValueOnce(new MobileApiError({ kind: "authentication", status: 401,
    code: "AUTHENTICATION_REQUIRED", message: "请先登录后再继续。", traceId: "trace-rejected", requestId: "request-rejected" }))
    .mockResolvedValue(metadata({ items: [], next_cursor: null }));
  const hook = renderHook(() => useOwnedContentPublications(), { wrapper }); await flush();
  expect(hook.result.current.state).toMatchObject({ status: "authentication-required", traceId: "trace-rejected", requestId: "request-rejected" });
  act(() => hook.result.current.retry()); await flush();
  expect(hook.result.current.state.status).toBe("empty");
  expect(transport.session.status).toBe("authenticated");
  expect(transport.session.sessionBinding).toBe(binding);
  expect(transport.requestWithMetadata).toHaveBeenCalledTimes(2);
  expect(transport.requestWithMetadata.mock.calls.every(([path, options]) => path.startsWith("/api/content/publications/mine?") && options.auth === "required" && (!options.method || options.method === "GET"))).toBe(true);
});

for (const [name, useRead] of [
  ["content feed", () => usePublicContentFeed("recommend")],
  ["market", () => useMarketCatalog()],
  ["owned publications", () => useOwnedContentPublications()],
] as const) {
  it(`${name} cancels hidden reads and restarts only authoritative reads on return`, async () => {
    transport.requestWithMetadata.mockImplementation(() => new Promise(() => undefined));
    const hook = renderHook(() => useRead(), { wrapper }); await flush();
    const previous = [...transport.requestWithMetadata.mock.calls];
    expect(previous.length).toBeGreaterThan(0);
    focused = false; hook.rerender(); await flush();
    expect(previous.every(([, options]) => options.signal.aborted)).toBe(true);
    expect(transport.requestWithMetadata).toHaveBeenCalledTimes(previous.length);
    focused = true; hook.rerender(); await flush();
    expect(transport.requestWithMetadata.mock.calls.length).toBeGreaterThan(previous.length);
    expect(transport.requestWithMetadata.mock.calls.every(([, options]) => !options.method || options.method === "GET")).toBe(true);
  });
}

it("retains a pending notification preference's key while focus changes and never retries it automatically", async () => {
  const prefs = { follow_enabled: true, interaction_enabled: true, include_message_preview: true, version: 1, updated_at: time };
  const page = { items: [], next_cursor: null, has_more: false, unread_count: 0 };
  transport.requestWithMetadata.mockImplementation((path: string, options: MobileApiRequestOptions) => options.method
    ? new Promise(() => undefined) : Promise.resolve(metadata(path.includes("preferences") ? prefs : page)));
  const hook = renderHook(() => useNotificationCenter(), { wrapper }); await flush();
  act(() => hook.result.current.updatePreferences({ followEnabled: false, interactionEnabled: true, includeMessagePreview: true }));
  await flush();
  const first = transport.requestWithMetadata.mock.calls.find(([, options]) => options.method)![1];
  focused = false; hook.rerender(); await flush();
  focused = true; hook.rerender(); await flush();
  expect(hook.result.current.preferenceMutation.status).toBe("error");
  expect(transport.requestWithMetadata.mock.calls.filter(([, options]) => options.method)).toHaveLength(1);
  act(() => hook.result.current.retryPreferences()); await flush();
  const writes = transport.requestWithMetadata.mock.calls.filter(([, options]) => options.method);
  expect(writes).toHaveLength(2);
  expect(writes[1]![1].idempotencyKey).toBe(first.idempotencyKey);
});
