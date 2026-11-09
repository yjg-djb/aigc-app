import { StrictMode, type ReactNode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MobileApiClient, MobileApiRequestOptions } from "../src/platform/network/apiClient";
import { AppState, nativeEvents } from "./native-test-boundary";
const transport = vi.hoisted(() => ({ request: vi.fn(), requestWithMetadata: vi.fn(), session: { status: "authenticated", sessionBinding: "account-A" } }));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: transport }));
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid" } }));
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => transport.session }));
vi.mock("../src/shared/api/runtimeReadinessRepository", () => ({
  createRuntimeReadinessRepository: (client: MobileApiClient) => ({ getSnapshots: () => client.request("/synthetic/readiness") }), assessRuntimeReadiness: () => ({ status: "ready" }),
}));
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus";
import { usePublicEntity } from "../src/features/content/usePublicEntity";
const id = (n: number) => `90000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let focused = true;
function wrapper({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value={focused}>{children}</ScreenFocusContext.Provider>; }
const flush = async () => { await act(async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); }); };
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function response(owner = id(1), tab = "content", item = id(10), next: string | null = "next", followers = 2) {
  return { status: 200, requestId: "server", clientRequestId: "client", traceId: null, data: {
    profile: { type: "creator", id: owner, title: "同名作者", subtitle: "", image_url: null, badge: "", creator_id: owner, store_id: null, counts: { works: 2, followers, products: 1 }, viewer: { following: false } },
    items: [{ type: tab, id: item, title: item, subtitle: "", image_url: null, badge: "", score: 1, target: { type: tab, resource_id: item } }], next_cursor: next,
  } };
}
function items(hook: ReturnType<typeof usePublicEntity>) { return hook.state.status === "content" ? hook.state.data.items.map(item => item.id) : []; }
beforeEach(() => {
  focused = true; AppState.currentState = "active"; transport.session.sessionBinding = "account-A";
  transport.request.mockReset().mockResolvedValue({});
  transport.requestWithMetadata.mockReset().mockImplementation((path: string) => { const url = new URL(path, "https://synthetic.invalid"); return response(url.pathname.split("/").at(-1), url.searchParams.get("tab")!); });
});
afterEach(cleanup);
it("reads by ID rather than name and resets on tab changes", async () => {
  const hook = renderHook(({ tab }: { tab: "content" | "product" }) => usePublicEntity("creator", id(1), tab), { initialProps: { tab: "content" }, wrapper });
  await flush(); expect(items(hook.result.current)).toEqual([id(10)]);
  hook.rerender({ tab: "product" }); await flush();
  expect(transport.requestWithMetadata.mock.calls.map(([path]) => new URL(path, "https://synthetic.invalid").searchParams.get("tab"))).toEqual(["content", "product"]);
});
it("cancels stale identity and A-B-A account reads before publishing results", async () => {
  const old = deferred<ReturnType<typeof response>>(); transport.requestWithMetadata.mockImplementationOnce(() => old.promise);
  const hook = renderHook(() => usePublicEntity("creator", id(1), "content"), { wrapper }); await flush();
  const options = transport.requestWithMetadata.mock.calls[0]![1] as MobileApiRequestOptions;
  transport.session.sessionBinding = "account-B"; hook.rerender(); await flush();
  transport.session.sessionBinding = "account-A"; hook.rerender(); await flush();
  old.resolve(response(id(1), "content", id(99))); await flush();
  expect(options.signal?.aborted).toBe(true); expect(items(hook.result.current)).toEqual([id(10)]);
});
for (const event of ["blur", "background"] as const) it(`rereads counts after ${event} and rejects an old pagination completion`, async () => {
  const hook = renderHook(() => usePublicEntity("creator", id(1), "content"), { wrapper }); await flush();
  const before = items(hook.result.current);
  const page = deferred<ReturnType<typeof response>>(); transport.requestWithMetadata.mockImplementationOnce(() => page.promise);
  act(() => hook.result.current.loadMore());
  if (event === "blur") { focused = false; hook.rerender(); }
  else act(() => { AppState.currentState = "background"; nativeEvents.activity.forEach(listener => listener("background")); });
  // The late page is rejected; the page keeps what it showed (no blank screen on return, 2026-11-09).
  page.resolve(response(id(1), "content", id(99))); await flush(); expect(items(hook.result.current)).toEqual(before); expect(items(hook.result.current)).not.toContain(id(99));
  transport.requestWithMetadata.mockResolvedValueOnce(response(id(1), "content", id(11), null, 6));
  if (event === "blur") { focused = true; hook.rerender(); }
  else act(() => { AppState.currentState = "active"; nativeEvents.activity.forEach(listener => listener("active")); });
  await flush(); expect(items(hook.result.current)).toEqual([id(11)]);
  expect(hook.result.current.state.status === "content" && hook.result.current.state.data.profile.counts.followers).toBe(6);
});
it("does not fabricate empty profile counts on failure and preserves loaded rows on pagination errors", async () => {
  transport.requestWithMetadata.mockRejectedValueOnce(Error("offline"));
  const hook = renderHook(() => usePublicEntity("creator", id(1), "content"), { wrapper }); await flush(); expect(hook.result.current.state.status).toBe("error");
  act(() => hook.result.current.retry()); await flush();
  transport.requestWithMetadata.mockRejectedValueOnce(Error("offline")); act(() => hook.result.current.loadMore()); await flush();
  expect(items(hook.result.current)).toEqual([id(10)]); expect(hook.result.current.pageFailure).toBeTruthy();
  transport.requestWithMetadata.mockResolvedValueOnce(response(id(1), "content", id(11), null)); act(() => hook.result.current.loadMore()); await flush();
  expect(items(hook.result.current)).toEqual([id(10), id(11)]);
});
it("does not request a profile after closing during readiness and supports StrictMode", async () => {
  const pending = deferred<object>(); transport.request.mockImplementationOnce(() => pending.promise);
  const hook = renderHook(() => usePublicEntity("creator", id(1), "content"), { wrapper }); hook.unmount(); pending.resolve({}); await flush();
  expect(transport.requestWithMetadata).not.toHaveBeenCalled();
  const next = renderHook(() => usePublicEntity("creator", id(1), "content"), { wrapper: ({ children }) => <StrictMode>{children}</StrictMode> }); await flush();
  expect(items(next.result.current)).toEqual([id(10)]);
});


it("does not let an old creator/tab response replace a different selected owner", async () => {
  const old = deferred<ReturnType<typeof response>>(); transport.requestWithMetadata.mockImplementationOnce(() => old.promise);
  const hook = renderHook(({ owner, tab }: { owner: string; tab: "content" | "product" }) => usePublicEntity("creator", owner, tab), { initialProps: { owner: id(1), tab: "content" }, wrapper }); await flush();
  hook.rerender({ owner: id(2), tab: "product" }); await flush();
  old.resolve(response(id(1), "content", id(99))); await flush();
  expect(hook.result.current.state.status === "content" && hook.result.current.state.data.profile.id).toBe(id(2));
  expect(hook.result.current.state.status === "content" && hook.result.current.state.data.items[0]?.type).toBe("product");
  expect(items(hook.result.current)).toEqual([id(10)]);
});
