import { StrictMode, type ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus.tsx";
import { MobileApiError } from "../src/platform/network/apiError.ts";
import { MarketBrowseCacheProvider, useMarketBrowseRead } from "../src/shared/catalog/MarketBrowseCacheProvider.tsx";
import { MarketInvalidationProvider, useInvalidateMarket, useMarketInvalidationRevision } from "../src/shared/catalog/MarketInvalidationProvider.tsx";
import { createMarketBrowseCache } from "../src/shared/catalog/marketBrowseCache.ts";
import { reloadMarketPages, loadMoreMarketPages } from "../src/shared/catalog/marketBrowsePagination.ts";
import { useMarketFollowing } from "../src/features/market/useMarketFollowing.ts";
import { useCrowdfundingList, useCrowdfundingDetail } from "../src/features/market/useCrowdfunding.ts";
import type { MobileApiClient } from "../src/platform/network/apiClient.ts";

const h = vi.hoisted(() => ({ focused: true, session: { status: "authenticated", sessionBinding: "owner-a" }, request: vi.fn<(path: string) => Promise<unknown>>() }));
vi.mock("../src/platform/auth/MobileSessionProvider.tsx", () => ({ useMobileSession: () => h.session }));
vi.mock("../src/shared/api/mobileApi.ts", () => ({ mobileApi: {
  request: (path: string) => h.request(path),
  requestWithMetadata: async (path: string) => ({ status: 200, data: await h.request(path) }),
} }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://api.example/" } }));
function Providers({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value={h.focused}><MarketInvalidationProvider><MarketBrowseCacheProvider>{children}</MarketBrowseCacheProvider></MarketInvalidationProvider></ScreenFocusContext.Provider>; }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; }
const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
const load = (client: MobileApiClient) => client.request<{ value: string }>("/read");
const error = (kind: "network" | "authentication") => new MobileApiError({ kind, code: kind, message: kind, status: kind === "authentication" ? 401 : null });
beforeEach(() => { h.focused = true; h.session = { status: "authenticated", sessionBinding: "owner-a" }; h.request.mockReset(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

it("keeps the same payload and makes zero new requests on a fresh hide/show; expiry rereads in place", async () => {
  let now = 1000; vi.spyOn(Date, "now").mockImplementation(() => now);
  h.request.mockResolvedValue({ value: "first" });
  const hook = renderHook(({ visible }) => useMarketBrowseRead({ cacheKey: "recommended", visible, load }), { wrapper: Providers, initialProps: { visible: true } });
  await waitFor(() => expect(hook.result.current.read.status).toBe("ready"));
  hook.rerender({ visible: false }); hook.rerender({ visible: true }); await flush();
  expect(h.request).toHaveBeenCalledTimes(1);
  hook.rerender({ visible: false }); now += 60_001;
  const pending = deferred<unknown>(); h.request.mockReturnValue(pending.promise);
  hook.rerender({ visible: true }); await flush();
  expect(hook.result.current.read).toEqual({ status: "ready", data: { value: "first" } });
  expect(hook.result.current.refreshing).toBe(true);
  pending.resolve({ value: "fresh" }); await flush();
  expect(hook.result.current.read).toEqual({ status: "ready", data: { value: "fresh" } });
  vi.restoreAllMocks();
});

it("leaves content with a refresh error, but clears every owner entry on authentication failure", async () => {
  h.request.mockResolvedValue({ value: "private" });
  const hook = renderHook(() => ({ first: useMarketBrowseRead({ cacheKey: "one", load }), second: useMarketBrowseRead({ cacheKey: "two", load }) }), { wrapper: Providers });
  await waitFor(() => expect(hook.result.current.second.read.status).toBe("ready"));
  h.request.mockRejectedValue(error("network"));
  await act(async () => { await expect(hook.result.current.first.refresh()).rejects.toMatchObject({ kind: "network" }); });
  expect(hook.result.current.first.read.status).toBe("ready"); expect(hook.result.current.first.refreshError?.kind).toBe("network");
  h.request.mockRejectedValue(error("authentication"));
  await act(async () => { await expect(hook.result.current.first.refresh()).rejects.toMatchObject({ kind: "authentication" }); });
  expect(hook.result.current.first.read.status).toBe("error"); expect(hook.result.current.second.read.status).toBe("error");
});

it("deduplicates active observers; losing one observer does not cancel the other's shared request", async () => {
  const pending = deferred<unknown>(); h.request.mockReturnValue(pending.promise);
  const hook = renderHook(({ first }) => ({ a: useMarketBrowseRead({ cacheKey: "shared-followed-stores", visible: first, load }), b: useMarketBrowseRead({ cacheKey: "shared-followed-stores", load }) }),
    { wrapper: Providers, initialProps: { first: true } });
  await flush(); expect(h.request).toHaveBeenCalledTimes(1);
  hook.rerender({ first: false }); pending.resolve({ value: "shared" }); await flush();
  expect(hook.result.current.b.read).toEqual({ status: "ready", data: { value: "shared" } });
});

it("cancels the last observer; a new active observer starts a new lease and ignores the old response", async () => {
  const old = deferred<unknown>(), next = deferred<unknown>(); h.request.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
  const hook = renderHook(({ visible }) => useMarketBrowseRead({ cacheKey: "recommended", visible, load }), { wrapper: Providers, initialProps: { visible: true } });
  await flush(); hook.rerender({ visible: false }); hook.rerender({ visible: true }); await flush();
  expect(h.request).toHaveBeenCalledTimes(2); next.resolve({ value: "new" }); await flush(); old.resolve({ value: "old" }); await flush();
  expect(hook.result.current.read).toEqual({ status: "ready", data: { value: "new" } });
});

it("a hidden dirty source waits until active, then keeps its payload while rereading", async () => {
  h.request.mockResolvedValue({ value: "old" });
  const hook = renderHook(({ visible, revision }) => useMarketBrowseRead({ cacheKey: "following:favorites", visible, revision, load }),
    { wrapper: Providers, initialProps: { visible: true, revision: 0 } });
  await flush(); hook.rerender({ visible: false, revision: 1 }); await flush(); expect(h.request).toHaveBeenCalledTimes(1);
  const pending = deferred<unknown>(); h.request.mockReturnValue(pending.promise);
  hook.rerender({ visible: true, revision: 1 }); await flush(); expect(h.request).toHaveBeenCalledTimes(2);
  expect(hook.result.current.read).toEqual({ status: "ready", data: { value: "old" } }); pending.resolve({ value: "new" }); await flush();
});

it("a newer invalidation cancels an in-flight read instead of publishing the older revision", async () => {
  const old = deferred<unknown>(), next = deferred<unknown>(); h.request.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
  const hook = renderHook(({ revision }) => useMarketBrowseRead({ cacheKey: "crowdfunding:live", revision, load }), { wrapper: Providers, initialProps: { revision: 0 } });
  await flush(); hook.rerender({ revision: 1 }); await flush(); old.resolve({ value: "old" }); await flush();
  expect(hook.result.current.read.status).toBe("loading"); next.resolve({ value: "new" }); await flush();
  expect(hook.result.current.read).toEqual({ status: "ready", data: { value: "new" } });
});

it("account changes do not expose old data or accept the former account's late response", async () => {
  const old = deferred<unknown>(); h.request.mockReturnValueOnce(old.promise).mockResolvedValue({ value: "B" });
  const hook = renderHook(() => useMarketBrowseRead({ cacheKey: "following:favorites", load }), { wrapper: Providers }); await flush();
  h.session = { status: "authenticated", sessionBinding: "owner-b" }; hook.rerender(); await flush(); old.resolve({ value: "A" }); await flush();
  expect(hook.result.current.read).toEqual({ status: "ready", data: { value: "B" } });
});

it("StrictMode cleanup keeps entries registered for later owner-wide authentication erasure", async () => {
  h.request.mockResolvedValue({ value: "private" });
  const wrapper = ({ children }: { children: ReactNode }) => <StrictMode><Providers>{children}</Providers></StrictMode>;
  const hook = renderHook(() => ({ a: useMarketBrowseRead({ cacheKey: "one", load }), b: useMarketBrowseRead({ cacheKey: "two", load }) }), { wrapper }); await flush();
  expect(hook.result.current.a.read.status).toBe("ready"); expect(hook.result.current.b.read.status).toBe("ready");
  h.request.mockRejectedValue(error("authentication"));
  await act(async () => { await hook.result.current.a.refresh().catch(() => undefined); });
  expect(hook.result.current.a.read.status).toBe("error"); expect(hook.result.current.b.read.status).toBe("error");
});

it("releases inactive payloads after five minutes and clears payloads at actual disposal", async () => {
  vi.useFakeTimers();
  const cache = createMarketBrowseCache({} as MobileApiClient), entry = cache.entry<string>("A", "recommended");
  const stop = cache.watch(entry, { ttlMs: 60_000, load: async () => "payload" }, 0); await flush(); stop();
  expect(entry.snapshot.data).toBe("payload"); act(() => vi.advanceTimersByTime(5 * 60_000)); expect(entry.snapshot.data).toBeUndefined();
  cache.watch(entry, { ttlMs: 60_000, load: async () => "again" }, 0); await flush(); cache.dispose(); expect(entry.snapshot.data).toBeUndefined();
});

it("bounds cache keys and rejects eviction of active entries explicitly", () => {
  const cache = createMarketBrowseCache({} as MobileApiClient, () => 1, 2);
  const a = cache.entry("A", "a"), b = cache.entry("A", "b");
  const offA = cache.subscribe(a, () => undefined), offB = cache.subscribe(b, () => undefined);
  expect(() => cache.entry("A", "c")).toThrow("市场读取项超出上限"); offA(); offB();
  expect(cache.entry("A", "c").snapshot.data).toBeUndefined(); cache.dispose();
});

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const store = { id: id(1), creator_id: id(2), name: "商店", logo_url: null, products: 2, new_products: 1 };
const product = (n: number) => ({ id: id(n), name: `商品${n}`, cover_url: null, category: "服装", base_price: 10, currency: "CNY", customizable: true, is_new: false, store: { id: id(1), name: "商店" } });
it("the actual following hooks share stores across source panes and keep the header while the second source loads", async () => {
  const favorite = deferred<unknown>();
  h.request.mockImplementation(async path => path.endsWith("/stores") ? { items: [store], suggestions: [] }
    : path.includes("source=stores") ? { source: "stores", items: [product(3)], next_cursor: null } : favorite.promise);
  const hook = renderHook(({ source }) => ({ stores: useMarketFollowing("stores", source === "stores"), favorites: useMarketFollowing("favorites", source === "favorites") }),
    { wrapper: Providers, initialProps: { source: "stores" } }); await flush();
  expect(hook.result.current.stores.view.status).toBe("ready"); hook.rerender({ source: "favorites" }); await flush();
  expect(hook.result.current.favorites.view.status).toBe("loading"); expect(hook.result.current.favorites.stores[0]?.name).toBe("商店");
  expect(h.request.mock.calls.filter(([path]) => path.endsWith("/stores"))).toHaveLength(1);
  favorite.resolve({ source: "favorites", items: [product(4)], next_cursor: null }); await flush();
  expect(hook.result.current.favorites.view.status).toBe("ready");
});

it("following reloads every previously loaded page in sequence and publishes the replacement window atomically", async () => {
  let refreshing = false;
  const head = deferred<unknown>(), tail = deferred<unknown>();
  h.request.mockImplementation(async path => path.endsWith("/stores") ? { items: [store], suggestions: [] }
    : refreshing ? path.includes("cursor=") ? tail.promise : head.promise
      : { source: "stores", items: [product(path.includes("cursor=") ? 4 : 3)], next_cursor: path.includes("cursor=") ? null : "old-tail" });
  const hook = renderHook(() => ({ following: useMarketFollowing("stores", true), invalidate: useInvalidateMarket() }), { wrapper: Providers }); await flush();
  act(() => hook.result.current.following.loadMore()); await flush();
  const ids = () => { const view = hook.result.current.following.view; return view.status === "ready" ? view.products.map(p => p.id) : []; };
  expect(ids()).toEqual([id(3), id(4)]); refreshing = true;
  act(() => hook.result.current.invalidate("following")); await flush();
  expect(ids()).toEqual([id(3), id(4)]); head.resolve({ source: "stores", items: [product(5)], next_cursor: "fresh-tail" }); await flush();
  expect(ids()).toEqual([id(3), id(4)]); expect(h.request.mock.calls.at(-1)?.[0]).toContain("cursor=fresh-tail");
  tail.resolve({ source: "stores", items: [product(6)], next_cursor: null }); await flush(); expect(ids()).toEqual([id(5), id(6)]);
});

it("actual crowdfunding filters are lazy, independently cached, and reservation invalidations remain dirty while hidden", async () => {
  h.request.mockImplementation(async path => ({ filter: path.includes("filter=ending") ? "ending" : "live", items: [], next_cursor: null }));
  const hook = renderHook(({ visible }) => ({ live: useCrowdfundingList("live", visible), ending: useCrowdfundingList("ending", !visible), invalidate: useInvalidateMarket() }),
    { wrapper: Providers, initialProps: { visible: true } }); await flush(); expect(h.request).toHaveBeenCalledTimes(1);
  hook.rerender({ visible: false }); await flush(); expect(h.request).toHaveBeenCalledTimes(2);
  act(() => hook.result.current.invalidate("crowdfunding")); await flush(); expect(h.request).toHaveBeenCalledTimes(3);
  hook.rerender({ visible: true }); await flush(); expect(h.request).toHaveBeenCalledTimes(4);
  expect(hook.result.current.live.read.status).toBe("ready");
});

describe("bounded atomic pagination", () => {
  it("refreshes at most five pages / 100 entries and does not reuse the old cursor", async () => {
    let calls = 0;
    const read = vi.fn(async (cursor: string | null) => { const page = cursor ? Number(cursor) : 0; calls++; return { items: Array.from({ length: 20 }, (_, i) => ({ id: String(page * 20 + i) })), nextCursor: String(page + 1) }; });
    let value = await reloadMarketPages(read);
    for (let i = 0; i < 6; i++) value = await loadMoreMarketPages(read, value);
    expect(value.items).toHaveLength(100); expect(value.capped).toBe(true); expect(calls).toBe(5);
    const refreshed = await reloadMarketPages(read, value); expect(refreshed.items).toHaveLength(100); expect(calls).toBe(10);
  });
  it("does not manufacture a mixed page window if a refresh fails halfway", async () => {
    const previous = { items: [{ id: "old" }], nextCursor: null, pages: 2, capped: false, cursors: ["old-cursor"] };
    const read = vi.fn().mockResolvedValueOnce({ items: [{ id: "new" }], nextCursor: "next" }).mockRejectedValue(error("network"));
    await expect(reloadMarketPages(read, previous)).rejects.toMatchObject({ kind: "network" }); expect(previous.items).toEqual([{ id: "old" }]);
  });
});

const campaign = { id: id(40), status: "live", title: "众筹", description: "说明", category: "服装", cover_url: null, image_urls: [],
  target_quantity: 100, reserved_quantity: 0, price_min: 10, price_max: 15, currency: "CNY", duration_days: 14, ship_days: 20, per_user_limit: 5, options: [],
  starts_at: null, ends_at: null, final_price: null, product_id: null, priority_until: null, store: { id: id(1), name: "店铺", logo_url: null }, viewer_reservation: null };
it("reservation attempts invalidate before sending and again after an uncertain result", async () => {
  const pending = deferred<unknown>();
  h.request.mockImplementation(async path => path.endsWith("/reservation") ? pending.promise : campaign);
  const hook = renderHook(() => ({ detail: useCrowdfundingDetail(id(40)), revision: useMarketInvalidationRevision("crowdfunding") }), { wrapper: Providers }); await flush();
  let saved!: Promise<boolean>;
  act(() => { saved = hook.result.current.detail.reserve({ quantity: 1, selection: {} }); }); await flush();
  expect(hook.result.current.revision).toBe(1);
  // The request may have committed even though its body cannot be decoded.
  pending.resolve({ invalid: true }); await act(async () => { expect(await saved).toBe(false); });
  expect(hook.result.current.revision).toBe(2);
});
it("pagination detects a cursor cycle across separate load-more requests", async () => {
  const head = await reloadMarketPages(async () => ({ items: [{ id: "one" }], nextCursor: "a" }));
  const second = await loadMoreMarketPages(async () => ({ items: [{ id: "two" }], nextCursor: "b" }), head);
  await expect(loadMoreMarketPages(async () => ({ items: [{ id: "three" }], nextCursor: "a" }), second)).rejects.toMatchObject({ code: "MARKET_PAGE_CURSOR_INVALID" });
});

it("binds authenticated sequential reads to their original session and keeps anonymous optional reads public", async () => {
  const requests: unknown[] = [];
  const upstream: MobileApiClient = {
    request: async <T,>(_path: string, options?: unknown) => { requests.push(options); return "payload" as T; },
    requestWithMetadata: async () => { throw Error("unexpected metadata call"); },
  };
  const cache = createMarketBrowseCache(upstream);
  const authenticated = cache.entry<string>("A", "following:favorites", "verified-session-A");
  const anonymous = cache.entry<string>("anonymous", "crowdfunding:live");
  cache.watch(authenticated, { ttlMs: 60_000, load: client => client.request("/private", { auth: "required" }) }, 0);
  cache.watch(anonymous, { ttlMs: 60_000, load: client => client.request("/public", { auth: "optional" }) }, 0);
  await flush();
  expect(requests).toEqual([expect.objectContaining({ expectedSessionBinding: "verified-session-A", auth: "required" }), expect.objectContaining({ auth: "none" })]);
  cache.dispose();
});

it("leaving during reservation still invalidates on the unknown outcome, and a late native response cannot mark it fresh", async () => {
  const pending = deferred<unknown>();
  h.request.mockImplementation(async path => path.endsWith("/reservation") ? pending.promise : campaign);
  const hook = renderHook(() => ({ detail: useCrowdfundingDetail(id(40)), revision: useMarketInvalidationRevision("crowdfunding") }), { wrapper: Providers }); await flush();
  let result!: Promise<boolean>;
  act(() => { result = hook.result.current.detail.reserve({ quantity: 1, selection: {} }); }); await flush();
  h.focused = false; hook.rerender(); await act(async () => { expect(await result).toBe(false); });
  expect(hook.result.current.revision).toBe(2);
  pending.resolve({ campaign_id: id(40), reserved_quantity: 1, reservation: { quantity: 1, selection: {} } }); await flush();
  expect(hook.result.current.revision).toBe(2);
});
it("invalidation supersedes a pending pagination update without accepting its late response", async () => {
  const pending = deferred<unknown>();
  h.request.mockResolvedValue({ value: "head" });
  const hook = renderHook(({ revision }) => useMarketBrowseRead({ cacheKey: "following:favorites", revision, load }), { wrapper: Providers, initialProps: { revision: 0 } }); await flush();
  h.request.mockImplementation(path => path === "/page" ? pending.promise : Promise.resolve({ value: "fresh-head" }));
  let page!: Promise<void>;
  act(() => { page = hook.result.current.update(client => client.request("/page")).catch(() => undefined); }); await flush();
  hook.rerender({ revision: 1 }); await flush(); pending.resolve({ value: "obsolete-page" }); await act(async () => { await page; });
  expect(hook.result.current.read).toEqual({ status: "ready", data: { value: "fresh-head" } });
});

it("loading another page does not hide a failed refresh of the older loaded window", async () => {
  h.request.mockResolvedValue({ value: "old-head" });
  const hook = renderHook(() => useMarketBrowseRead({ cacheKey: "following:favorites", load }), { wrapper: Providers }); await flush();
  h.request.mockRejectedValue(error("network"));
  await act(async () => { await hook.result.current.refresh().catch(() => undefined); });
  h.request.mockResolvedValue({ value: "old-head-plus-next-page" });
  await act(async () => { await hook.result.current.update(client => client.request("/page")); });
  expect(hook.result.current.refreshError?.kind).toBe("network");
  expect(hook.result.current.read).toEqual({ status: "ready", data: { value: "old-head-plus-next-page" } });
});
