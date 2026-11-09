import { StrictMode, type ReactNode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MobileApiClient, MobileApiRequestOptions } from "../src/platform/network/apiClient";
import { AppState, nativeEvents } from "./native-test-boundary";

const transport = vi.hoisted(() => ({ request: vi.fn(), requestWithMetadata: vi.fn(), session: {
  status: "authenticated", sessionBinding: "synthetic-search-account-A",
} }));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: transport }));
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid" } }));
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => transport.session }));
// Preserve request ownership while replacing only runtime-readiness response decoding.
vi.mock("../src/shared/api/runtimeReadinessRepository", () => ({
  createRuntimeReadinessRepository: (client: MobileApiClient) => ({ getSnapshots: () => client.request("/synthetic/readiness") }),
  assessRuntimeReadiness: () => ({ status: "ready" }),
}));
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus";
import { usePublicSearch } from "../src/features/content/usePublicSearch";

let focused = true;
function wrapper({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value={focused}>{children}</ScreenFocusContext.Provider>; }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
const flush = async () => { await act(async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); }); };
function response(query: string, ids: string[], next: string | null = "synthetic-next-page") {
  return { status: 200, requestId: "synthetic-server", clientRequestId: "synthetic-client", traceId: "synthetic-trace",
    data: { items: ids.map(id => ({ id, type: "product", title: id, subtitle: "", badge: "", score: 1, target: { type: "product", resource_id: id } })),
      next_cursor: next, suggestions: [], meta: { query, type: "all", result_count: ids.length, latency_bucket: "fast", authenticated: true } } };
}
function ids(hook: ReturnType<typeof usePublicSearch>) { return hook.state.status === "content" ? hook.state.data.items.map(item => item.id) : []; }
beforeEach(() => {
  focused = true; AppState.currentState = "active"; transport.session.sessionBinding = "synthetic-search-account-A";
  transport.request.mockReset().mockResolvedValue({});
  transport.requestWithMetadata.mockReset().mockImplementation((path: string) => response(new URL(path, "https://synthetic.invalid").searchParams.get("q")!, ["first"]));
});
afterEach(cleanup);

it("does not start searches with an empty query or while the screen is hidden", async () => {
  const hook = renderHook(({ query }) => usePublicSearch(query, "all"), { initialProps: { query: "" }, wrapper });
  await flush(); expect(transport.request).not.toHaveBeenCalled();
  focused = false; hook.rerender({ query: "上衣" }); await flush();
  expect(transport.request).not.toHaveBeenCalled(); expect(transport.requestWithMetadata).not.toHaveBeenCalled();
});

it("cancels the previous keyword before a delayed readiness read can send its search", async () => {
  const old = deferred<object>(); transport.request.mockImplementationOnce(() => old.promise);
  const hook = renderHook(({ query }) => usePublicSearch(query, "all"), { initialProps: { query: "上衣" }, wrapper });
  const options = transport.request.mock.calls[0]![1] as MobileApiRequestOptions | undefined;
  hook.rerender({ query: "戒指" }); await flush(); old.resolve({}); await flush();
  expect(transport.requestWithMetadata.mock.calls.map(([path]) => new URL(path, "https://synthetic.invalid").searchParams.get("q"))).toEqual(["戒指"]);
  expect(options?.signal?.aborted).toBe(true);
});

it("does not append an old continuation after switching keywords and returning to the same query", async () => {
  const page = deferred<ReturnType<typeof response>>();
  const hook = renderHook(({ query }) => usePublicSearch(query, "all"), { initialProps: { query: "上衣" }, wrapper }); await flush();
  transport.requestWithMetadata.mockImplementationOnce(() => page.promise);
  act(() => hook.result.current.loadMore());
  hook.rerender({ query: "戒指" }); await flush();
  transport.requestWithMetadata.mockResolvedValueOnce(response("上衣", ["fresh-first"]));
  hook.rerender({ query: "上衣" }); await flush();
  page.resolve(response("上衣", ["obsolete-second"], null)); await flush();
  expect(ids(hook.result.current)).toEqual(["fresh-first"]);
});

it("clearing and resubmitting the same query starts a fresh read instead of exposing the old page", async () => {
  const hook = renderHook(({ query }) => usePublicSearch(query, "all"), { initialProps: { query: "上衣" }, wrapper }); await flush();
  hook.rerender({ query: "" });
  const fresh = deferred<ReturnType<typeof response>>(); transport.requestWithMetadata.mockImplementationOnce(() => fresh.promise);
  hook.rerender({ query: "上衣" }); await flush();
  expect(hook.result.current.state.status).toBe("loading");
  fresh.resolve(response("上衣", ["fresh-first"])); await flush(); expect(ids(hook.result.current)).toEqual(["fresh-first"]);
});

for (const event of ["blur", "background"] as const) it(`cancels pending pagination on ${event} and only rereads on return`, async () => {
  const hook = renderHook(() => usePublicSearch("上衣", "all"), { wrapper }); await flush();
  const before = ids(hook.result.current);
  const page = deferred<ReturnType<typeof response>>(); transport.requestWithMetadata.mockImplementationOnce(() => page.promise);
  act(() => hook.result.current.loadMore());
  const options = transport.requestWithMetadata.mock.calls.at(-1)![1] as MobileApiRequestOptions;
  const oldMore = hook.result.current.loadMore;
  if (event === "blur") { focused = false; hook.rerender(); }
  else act(() => { AppState.currentState = "background"; nativeEvents.activity.forEach(listener => listener("background")); });
  const count = transport.requestWithMetadata.mock.calls.length;
  page.resolve(response("上衣", ["obsolete-second"], null)); await flush();
  act(() => oldMore()); await flush();
  expect(options.signal?.aborted).toBe(true); expect(transport.requestWithMetadata).toHaveBeenCalledTimes(count);
  // The late page is rejected; the results keep what they showed until the fresh read (2026-11-09).
  expect(ids(hook.result.current)).toEqual(before); expect(ids(hook.result.current)).not.toContain("obsolete-second");
  transport.requestWithMetadata.mockResolvedValueOnce(response("上衣", ["fresh-first"]));
  if (event === "blur") { focused = true; hook.rerender(); }
  else act(() => { AppState.currentState = "active"; nativeEvents.activity.forEach(listener => listener("active")); });
  await flush(); expect(ids(hook.result.current)).toEqual(["fresh-first"]);
});

it("does not append A's old page after switching accounts A to B to A", async () => {
  const hook = renderHook(() => usePublicSearch("上衣", "all"), { wrapper }); await flush();
  const page = deferred<ReturnType<typeof response>>(); transport.requestWithMetadata.mockImplementationOnce(() => page.promise);
  act(() => hook.result.current.loadMore());
  transport.session.sessionBinding = "synthetic-search-account-B"; hook.rerender(); await flush();
  transport.session.sessionBinding = "synthetic-search-account-A"; hook.rerender(); await flush();
  page.resolve(response("上衣", ["obsolete-A-second"], null)); await flush();
  expect(ids(hook.result.current)).toEqual(["first"]);
});

it("keeps loaded results when pagination fails and retries the same cursor once", async () => {
  const hook = renderHook(() => usePublicSearch("上衣", "all"), { wrapper }); await flush();
  transport.requestWithMetadata.mockRejectedValueOnce(Error("synthetic network failure"));
  act(() => { hook.result.current.loadMore(); hook.result.current.loadMore(); }); await flush();
  expect(ids(hook.result.current)).toEqual(["first"]); expect(hook.result.current.pageFailure).toBeTruthy();
  transport.requestWithMetadata.mockResolvedValueOnce(response("上衣", ["second"], null));
  act(() => hook.result.current.loadMore()); await flush();
  expect(ids(hook.result.current)).toEqual(["first", "second"]); expect(hook.result.current.pageFailure).toBeNull();
  expect(transport.requestWithMetadata.mock.calls.slice(1).map(([path]) => new URL(path, "https://synthetic.invalid").searchParams.get("cursor"))).toEqual(["synthetic-next-page", "synthetic-next-page"]);
});

it("reports overlapping pagination as a retryable page failure without crashing the screen", async () => {
  const hook = renderHook(() => usePublicSearch("上衣", "all"), { wrapper }); await flush();
  transport.requestWithMetadata.mockResolvedValueOnce(response("上衣", ["first"], null));
  act(() => hook.result.current.loadMore()); await flush();
  expect(ids(hook.result.current)).toEqual(["first"]);
  expect(hook.result.current.pageFailure?.code).toBe("DISCOVERY_SEARCH_CONTINUATION_INVALID");
  expect(hook.result.current.loadingMore).toBe(false);
});

it("does not send a search after unmounting during readiness", async () => {
  const pending = deferred<object>(); transport.request.mockImplementationOnce(() => pending.promise);
  const hook = renderHook(() => usePublicSearch("上衣", "all"), { wrapper });
  hook.unmount(); pending.resolve({}); await flush(); expect(transport.requestWithMetadata).not.toHaveBeenCalled();
});

it("can search and paginate after StrictMode effect replay", async () => {
  const hook = renderHook(() => usePublicSearch("上衣", "all"), { wrapper: ({ children }) => <StrictMode>{children}</StrictMode> }); await flush();
  expect(ids(hook.result.current)).toEqual(["first"]);
  transport.requestWithMetadata.mockResolvedValueOnce(response("上衣", ["second"], null));
  act(() => hook.result.current.loadMore()); await flush(); expect(ids(hook.result.current)).toEqual(["first", "second"]);
});

it("keeps a replayed search loading while its new readiness read is pending", async () => {
  const pending = deferred<object>(); transport.request.mockImplementation(() => pending.promise);
  const hook = renderHook(() => usePublicSearch("上衣", "all"), { wrapper: ({ children }) => <StrictMode>{children}</StrictMode> });
  await flush(); expect(hook.result.current.state.status).toBe("loading");
  pending.resolve({}); await flush(); expect(ids(hook.result.current)).toEqual(["first"]);
});
