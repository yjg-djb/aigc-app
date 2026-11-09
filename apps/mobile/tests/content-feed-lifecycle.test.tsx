import { StrictMode, Suspense, startTransition, useLayoutEffect, useState, type ReactNode } from "react";
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MobileApiClient, MobileApiRequestOptions } from "../src/platform/network/apiClient";
import { AppState, nativeEvents } from "./native-test-boundary";

const h = vi.hoisted(() => ({ request: vi.fn<(path: string, options?: MobileApiRequestOptions) => Promise<object>>(), requestWithMetadata: vi.fn<(path: string, options?: MobileApiRequestOptions) => Promise<ReturnType<typeof response>>>(), session: {
  status: "authenticated", sessionBinding: "synthetic-feed-account-A", account: {preferences:{version:1}} as {preferences:{version:number}}|undefined,
  accountRead: { status: "ready" },
} }));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: h }));
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid" } }));
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => h.session }));
// Keep the actual request gates and content decoder; only readiness payload decoding is synthetic.
vi.mock("../src/shared/api/runtimeReadinessRepository", () => ({
  createRuntimeReadinessRepository: (client: MobileApiClient) => ({ getSnapshots: () => client.request("/synthetic/readiness") }),
  assessRuntimeReadiness: () => ({ status: "ready" }),
}));
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus";
import { usePublicContentFeed, type PublicContentFeedMode } from "../src/features/content/usePublicContentFeed";

type Feed = ReturnType<typeof usePublicContentFeed>;
const id = (n: number) => `91000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const cursor = "synthetic-next-page";
let focused = true;
function wrapper({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value={focused}>{children}</ScreenFocusContext.Provider>; }
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
const flush = async () => { await act(async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); }); };
function response(indices: number[] = [1], next: string | null = cursor, title = "fresh") {
  return { status: 200, requestId: "synthetic-server", clientRequestId: "synthetic-client", traceId: "synthetic-trace",
    data: { items: indices.map(n => ({ id: id(n), kind: "scene", title: `${title}-${n}`, body: "", cover_url: null, video_url: null,
      author: { id: id(99), name: "Synthetic author", avatar_url: null }, related_product_ids: [], publication_version: 1,
      published_at: "2026-10-04T00:00:00Z", like_count: 0, comment_count: 0, share_count: 0,
      viewer_liked: false, viewer_saved: false, viewer_following: true })), next_cursor: next } };
}
function contents(feed: Feed) {
  if (feed.state.status !== "content" && feed.state.status !== "empty") throw Error(`Expected loaded feed, got ${feed.state.status}`);
  return feed.state.data.items;
}
function firstContent(feed: Feed) {
  const first = contents(feed)[0];
  if (!first) throw Error("Expected at least one loaded content");
  return first;
}
function requests() { return h.requestWithMetadata.mock.calls.map(([path]) => new URL(path, "https://synthetic.invalid").searchParams); }
function options(index: number): MobileApiRequestOptions {
  const requestOptions = h.requestWithMetadata.mock.calls[index]?.[1];
  if (!requestOptions) throw Error(`Missing feed request ${index}`);
  return requestOptions;
}
function readinessOptions(index: number): MobileApiRequestOptions {
  const requestOptions = h.request.mock.calls[index]?.[1];
  if (!requestOptions) throw Error(`Missing readiness request ${index}`);
  return requestOptions;
}
beforeEach(() => {
  focused = true; AppState.currentState = "active"; h.session.status = "authenticated"; h.session.sessionBinding = "synthetic-feed-account-A"; h.session.accountRead = { status: "ready" }; h.session.account = {preferences:{version:1}};
  h.request.mockReset().mockResolvedValue({}); h.requestWithMetadata.mockReset().mockResolvedValue(response());
});
afterEach(() => { cleanup(); expect(nativeEvents.activity.size).toBe(0); });

it("waits for sign-in to settle on launch, then loads the feed once (no black reload)", async () => {
  h.session.status = "booting"; h.session.account = undefined; h.session.accountRead = { status: "loading" };
  const hook = renderHook(() => usePublicContentFeed("recommend"), { wrapper }); await flush();
  expect(requests()).toHaveLength(0); expect(hook.result.current.state.status).toBe("loading");
  h.session.status = "authenticated"; hook.rerender(); await flush();
  expect(requests()).toHaveLength(0);  // Signed in, account still being read.
  h.session.accountRead = { status: "ready" }; h.session.account = {preferences:{version:1}}; hook.rerender(); await flush();
  expect(requests()).toHaveLength(1); expect(hook.result.current.state.status).toBe("content");
});
it("rejects an old recommendation page after recommend-following-recommend with the same cursor", async () => {
  const old = deferred<ReturnType<typeof response>>();
  const hook = renderHook(({ mode }: { mode: PublicContentFeedMode }) => usePublicContentFeed(mode), { initialProps: { mode: "recommend" }, wrapper }); await flush();
  h.requestWithMetadata.mockReturnValueOnce(old.promise); act(() => hook.result.current.loadMore());
  const pending = options(1);
  hook.rerender({ mode: "following" }); await flush(); hook.rerender({ mode: "recommend" }); await flush();
  old.resolve(response([2], null, "obsolete")); await flush();
  expect(contents(hook.result.current).map(item => item.id)).toEqual([id(1)]);
  expect(pending.signal?.aborted).toBe(true); expect(hook.result.current.loadMoreError).toBeNull();
});

it("keeps the current pagination lock and busy state when an obsolete page settles", async () => {
  const old = deferred<ReturnType<typeof response>>(), current = deferred<ReturnType<typeof response>>();
  const hook = renderHook(({ mode }: { mode: PublicContentFeedMode }) => usePublicContentFeed(mode), { initialProps: { mode: "recommend" }, wrapper }); await flush();
  h.requestWithMetadata.mockReturnValueOnce(old.promise); act(() => hook.result.current.loadMore());
  hook.rerender({ mode: "following" }); await flush(); hook.rerender({ mode: "recommend" }); await flush();
  h.requestWithMetadata.mockReturnValueOnce(current.promise); act(() => { hook.result.current.loadMore(); hook.result.current.loadMore(); });
  const count = requests().length;
  old.reject(Error("obsolete page failed")); await flush();
  expect(hook.result.current.loadingMore).toBe(true); expect(hook.result.current.loadMoreError).toBeNull();
  act(() => hook.result.current.loadMore()); expect(requests()).toHaveLength(count);
  current.resolve(response([3], null)); await flush();
  expect(contents(hook.result.current).map(item => item.id)).toEqual([id(1), id(3)]); expect(hook.result.current.loadingMore).toBe(false);
});

it("does not revive old authoritative callbacks after returning to the same mode", async () => {
  const hook = renderHook(({ mode }: { mode: PublicContentFeedMode }) => usePublicContentFeed(mode), { initialProps: { mode: "recommend" }, wrapper }); await flush();
  const accept = hook.result.current.acceptAuthoritative, old = { ...firstContent(hook.result.current), title: "obsolete authority" };
  hook.rerender({ mode: "following" }); await flush(); hook.rerender({ mode: "recommend" }); await flush();
  act(() => accept(old)); expect(firstContent(hook.result.current).title).toBe("fresh-1");
});

it("fences an old retry callback after the original visit ends", async () => {
  const hook = renderHook(({ mode }: { mode: PublicContentFeedMode }) => usePublicContentFeed(mode), { initialProps: { mode: "recommend" }, wrapper }); await flush();
  const retry = hook.result.current.retry;
  hook.rerender({ mode: "following" }); await flush(); hook.rerender({ mode: "recommend" }); await flush();
  const count = requests().length; act(() => retry()); await flush(); expect(requests()).toHaveLength(count);
});

it("cancels old readiness before it can send a request for the previous mode", async () => {
  const old = deferred<object>(); h.request.mockReturnValueOnce(old.promise);
  const hook = renderHook(({ mode }: { mode: PublicContentFeedMode }) => usePublicContentFeed(mode), { initialProps: { mode: "recommend" }, wrapper });
  const pending = readinessOptions(0);
  hook.rerender({ mode: "following" }); await flush(); old.resolve({}); await flush();
  expect(requests().map(query => query.get("feed"))).toEqual(["following"]); expect(pending.signal?.aborted).toBe(true);
});

it("does not accept account A's previous page after A-B-A in the mounted hook", async () => {
  const hook = renderHook(() => usePublicContentFeed("recommend"), { wrapper }); await flush();
  const old = deferred<ReturnType<typeof response>>(), accept = hook.result.current.acceptAuthoritative;
  const oldAuthority = { ...firstContent(hook.result.current), title: "old account authority" };
  h.requestWithMetadata.mockReturnValueOnce(old.promise); act(() => hook.result.current.loadMore());
  h.session.sessionBinding = "synthetic-feed-account-B"; hook.rerender(); await flush();
  h.session.sessionBinding = "synthetic-feed-account-A"; hook.rerender(); await flush();
  old.resolve(response([2], null)); await flush(); act(() => accept(oldAuthority));
  expect(contents(hook.result.current).map(item => item.title)).toEqual(["fresh-1"]);
});

it("cancels StrictMode's first readiness and keeps first-setup callbacks permanently inactive", async () => {
  const first = deferred<object>(), second = deferred<object>();
  h.request.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  let firstSetup: Feed | null = null;
  const hook = renderHook(() => {
    const feed = usePublicContentFeed("recommend");
    useLayoutEffect(() => { firstSetup ??= feed; }, [feed]);
    return feed;
  }, { wrapper: ({ children }) => <StrictMode>{wrapper({ children })}</StrictMode> });
  expect(h.request).toHaveBeenCalledTimes(2);
  expect(readinessOptions(0).signal?.aborted).toBe(true);
  second.resolve({}); await flush(); expect(requests()).toHaveLength(1);
  const invokeFirstSetup = () => {
    if (!firstSetup) throw Error("Missing StrictMode first setup");
    firstSetup.retry(); firstSetup.loadMore();
    firstSetup.acceptAuthoritative({ ...firstContent(hook.result.current), title: "discarded setup" });
  };
  act(invokeFirstSetup); first.reject(Error("obsolete StrictMode readiness")); await flush();
  expect(requests()).toHaveLength(1); expect(h.request).toHaveBeenCalledTimes(2);
  expect(firstContent(hook.result.current).title).toBe("fresh-1");
  h.requestWithMetadata.mockResolvedValueOnce(response([2], null)); act(() => hook.result.current.loadMore()); await flush();
  expect(contents(hook.result.current).map(item => item.id)).toEqual([id(1), id(2)]);
});

it("keeps the committed feed live through a suspended mode transition and never activates its uncommitted callbacks", async () => {
  const blocked = deferred<void>(), page = deferred<ReturnType<typeof response>>();
  let released = false, staged: Feed | null = null, committed: Feed | null = null;
  let setMode: ((mode: PublicContentFeedMode) => void) | null = null;
  const current = () => { if (!committed) throw Error("Missing committed feed"); return committed; };
  function Probe({ mode }: { mode: PublicContentFeedMode }) {
    const feed = usePublicContentFeed(mode);
    useLayoutEffect(() => { committed = feed; }, [feed]);
    if (mode === "following" && !released) { staged = feed; throw blocked.promise; }
    return <span>{mode}:{feed.state.status}</span>;
  }
  function Harness() {
    const [mode, changeMode] = useState<PublicContentFeedMode>("recommend");
    useLayoutEffect(() => { setMode = changeMode; }, []);
    return <Suspense fallback={<span>waiting</span>}><Probe mode={mode} /></Suspense>;
  }
  render(<StrictMode><ScreenFocusContext.Provider value={true}><Harness /></ScreenFocusContext.Provider></StrictMode>); await flush();
  h.requestWithMetadata.mockReturnValueOnce(page.promise); act(() => current().loadMore());
  const pending = options(1);
  act(() => startTransition(() => { if (!setMode) throw Error("Missing mode setter"); setMode("following"); }));
  await waitFor(() => expect(staged).not.toBeNull());
  const invokeStaged = () => {
    if (!staged) throw Error("Missing uncommitted feed");
    staged.retry(); staged.loadMore(); staged.acceptAuthoritative({ ...firstContent(current()), title: "uncommitted authority" });
  };
  act(invokeStaged); await flush();
  expect(requests().map(query => query.get("feed"))).toEqual(["recommend", "recommend"]);
  expect(pending.signal?.aborted).toBe(false);
  page.resolve(response([2], null)); await flush();
  expect(contents(current()).map(item => item.id)).toEqual([id(1), id(2)]);
  const old = current(), oldItem = firstContent(old);
  released = true; blocked.resolve(); await flush();
  await waitFor(() => expect(requests().map(query => query.get("feed"))).toEqual(["recommend", "recommend", "following"]));
  act(() => { old.retry(); old.loadMore(); old.acceptAuthoritative({ ...oldItem, title: "previous commit" }); }); await flush();
  expect(requests()).toHaveLength(3); expect(firstContent(current()).title).toBe("fresh-1");
});

it("preserves authority over an in-flight page and permits an explicit current-page retry", async () => {
  const hook = renderHook(() => usePublicContentFeed("recommend"), { wrapper }); await flush();
  const page = deferred<ReturnType<typeof response>>();
  h.requestWithMetadata.mockReturnValueOnce(page.promise); act(() => hook.result.current.loadMore());
  act(() => hook.result.current.acceptAuthoritative({ ...firstContent(hook.result.current), title: "verified authority" }));
  page.resolve(response([2], null)); await flush();
  expect(contents(hook.result.current).map(item => item.title)).toEqual(["verified authority"]);
  expect(hook.result.current.loadMoreError?.code).toBe("PUBLIC_CONTENT_FEED_PAGE_SUPERSEDED");
  expect(hook.result.current.loadingMore).toBe(false);
  h.requestWithMetadata.mockResolvedValueOnce(response([3], null)); act(() => hook.result.current.loadMore()); await flush();
  expect(contents(hook.result.current).map(item => item.title)).toEqual(["verified authority", "fresh-3"]);
  expect(hook.result.current.loadMoreError).toBeNull();
});

it("does not send pagination from a rendered snapshot predating accepted authority", async () => {
  const hook = renderHook(() => usePublicContentFeed("recommend"), { wrapper }); await flush();
  const oldLoadMore = hook.result.current.loadMore;
  act(() => hook.result.current.acceptAuthoritative({ ...firstContent(hook.result.current), title: "verified authority" }));
  act(oldLoadMore); await flush(); expect(requests()).toHaveLength(1);
  h.requestWithMetadata.mockResolvedValueOnce(response([2], null)); act(() => hook.result.current.loadMore()); await flush();
  expect(contents(hook.result.current).map(item => item.title)).toEqual(["verified authority", "fresh-2"]);
});

it("does not roll back authority when a page settles in the same React batch", async () => {
  const hook = renderHook(() => usePublicContentFeed("recommend"), { wrapper }); await flush();
  const page = deferred<ReturnType<typeof response>>();
  const item = firstContent(hook.result.current);
  h.requestWithMetadata.mockReturnValueOnce(page.promise); act(() => hook.result.current.loadMore());
  await act(async () => {
    page.resolve(response([2], null));
    for (let i = 0; i < 50; i++) await Promise.resolve();
    hook.result.current.acceptAuthoritative({ ...item, title: "verified authority", viewer: { ...item.viewer, followingAuthor: false } });
  });
  expect(firstContent(hook.result.current).title).toBe("verified authority");
  expect(contents(hook.result.current).every(content => !content.viewer.followingAuthor)).toBe(true);
  expect(hook.result.current.loadingMore).toBe(false);
});

it("lets empty and failed first pages retry without reviving obsolete callbacks", async () => {
  h.requestWithMetadata.mockRejectedValueOnce(Error("first read failed"));
  const hook = renderHook(() => usePublicContentFeed("recommend"), { wrapper }); await flush();
  expect(hook.result.current.state.status).toBe("error");
  const oldRetry = hook.result.current.retry;
  h.requestWithMetadata.mockResolvedValueOnce(response([], null)); act(() => { oldRetry(); oldRetry(); }); await flush();
  expect(hook.result.current.state.status).toBe("empty"); expect(requests()).toHaveLength(2);
  act(oldRetry); await flush(); expect(requests()).toHaveLength(2);
  act(() => hook.result.current.retry()); await flush();
  expect(firstContent(hook.result.current).id).toBe(id(1)); expect(requests()).toHaveLength(3);
});

it("invalidates pagination and authority synchronously when retry is selected", async () => {
  const hook = renderHook(() => usePublicContentFeed("recommend"), { wrapper }); await flush();
  const old = hook.result.current, oldItem = firstContent(old);
  act(() => { old.retry(); old.loadMore(); old.acceptAuthoritative({ ...oldItem, title: "invalidated authority" }); }); await flush();
  expect(requests()).toHaveLength(2); expect(requests().every(query => !query.has("cursor"))).toBe(true);
  expect(firstContent(hook.result.current).title).toBe("fresh-1");
});

it.each(["blur", "background"] as const)("aborts pagination on %s and fences late results and callbacks after return", async reason => {
  const hook = renderHook(() => usePublicContentFeed("recommend"), { wrapper }); await flush();
  const old = hook.result.current, oldItem = firstContent(old), page = deferred<ReturnType<typeof response>>();
  h.requestWithMetadata.mockReturnValueOnce(page.promise); act(() => old.loadMore());
  const pending = options(1);
  if (reason === "blur") { focused = false; hook.rerender(); }
  else act(() => { AppState.currentState = "background"; for (const listener of nativeEvents.activity) listener("background"); });
  // The page read is aborted; the feed it showed stays visible but inert while it revalidates (no blank screen).
  await flush(); expect(pending.signal?.aborted).toBe(true); expect(hook.result.current.state.status).toBe("content"); expect(hook.result.current.revalidating).toBe(true);
  act(() => { old.loadMore(); old.retry(); old.acceptAuthoritative(oldItem); }); await flush(); expect(requests()).toHaveLength(2);
  if (reason === "blur") { focused = true; hook.rerender(); }
  else act(() => { AppState.currentState = "active"; for (const listener of nativeEvents.activity) listener("active"); });
  await flush(); page.resolve(response([2], null)); await flush();
  expect(contents(hook.result.current).map(item => item.id)).toEqual([id(1)]);
  expect(requests()).toHaveLength(3); expect(hook.result.current.loadMoreError).toBeNull();
});

it("does not begin the feed read after readiness resolves for an unmounted hook", async () => {
  const pending = deferred<object>(); h.request.mockReturnValueOnce(pending.promise);
  const hook = renderHook(() => usePublicContentFeed("recommend"), { wrapper });
  const requestOptions = readinessOptions(0); hook.unmount();
  pending.resolve({}); await flush(); expect(requestOptions.signal?.aborted).toBe(true); expect(requests()).toHaveLength(0);
});

it("retries a failed current page with its original cursor and retains first-page evidence", async () => {
  const hook = renderHook(() => usePublicContentFeed("recommend"), { wrapper }); await flush();
  h.requestWithMetadata.mockRejectedValueOnce(Error("page failed")); act(() => hook.result.current.loadMore()); await flush();
  expect(hook.result.current.loadMoreError?.code).toBe("CONTENT_FEED_PAGE_FAILED");
  expect(contents(hook.result.current).map(item => item.id)).toEqual([id(1)]);
  h.requestWithMetadata.mockResolvedValueOnce(response([2], null)); act(() => hook.result.current.loadMore()); await flush();
  expect(requests().map(query => query.get("cursor"))).toEqual([null, cursor, cursor]);
  expect(contents(hook.result.current).map(item => item.id)).toEqual([id(1), id(2)]);
  if (hook.result.current.state.status !== "content") throw Error("Missing current feed");
  expect(hook.result.current.state.data.presentationEvidence).toMatchObject({ requestId: "synthetic-server", scope: "public-content-feed-recommend" });
});

it("masks old results during an authority refresh and fences its previous page", async () => {
  const hook = renderHook(({ revision }) => usePublicContentFeed("recommend", revision), { initialProps: { revision: 0 }, wrapper }); await flush();
  const page = deferred<ReturnType<typeof response>>(), fresh = deferred<ReturnType<typeof response>>();
  h.requestWithMetadata.mockReturnValueOnce(page.promise).mockReturnValueOnce(fresh.promise);
  act(() => hook.result.current.loadMore()); hook.rerender({ revision: 1 });
  expect(hook.result.current.state.status).toBe("loading"); await flush();
  page.resolve(response([2], null)); await flush(); expect(hook.result.current.state.status).toBe("loading");
  fresh.resolve(response([3], null)); await flush(); expect(contents(hook.result.current).map(item => item.id)).toEqual([id(3)]);
});

it("cancels the old resume walk when its anchor changes", async () => {
  const old = deferred<ReturnType<typeof response>>();
  h.requestWithMetadata.mockResolvedValueOnce(response([1], cursor)).mockReturnValueOnce(old.promise).mockResolvedValueOnce(response([3], null));
  const hook = renderHook(({ anchor }) => usePublicContentFeed("recommend", 0, anchor), { initialProps: { anchor: id(9) }, wrapper }); await flush();
  expect(requests()).toHaveLength(2); const pending = options(1);
  hook.rerender({ anchor: id(3) }); await flush(); old.resolve(response([2], "obsolete-third-page")); await flush();
  expect(pending.signal?.aborted).toBe(true); expect(requests()).toHaveLength(3);
  expect(contents(hook.result.current).map(item => item.id)).toEqual([id(3)]);
});

it("retains the five-read and 100-work resume bound through the actual repository", async () => {
  h.requestWithMetadata.mockImplementation(async path => {
    const page = Number(new URL(path, "https://synthetic.invalid").searchParams.get("cursor") ?? 0);
    return response(Array.from({ length: 20 }, (_, index) => page * 20 + index + 1), String(page + 1));
  });
  const hook = renderHook(() => usePublicContentFeed("recommend", 0, id(999)), { wrapper }); await flush();
  expect(contents(hook.result.current)).toHaveLength(100); expect(requests()).toHaveLength(5);
  if (hook.result.current.state.status !== "content") throw Error("Missing current feed");
  expect(hook.result.current.state.data).toMatchObject({ capped: true, nextCursor: null });
  act(() => hook.result.current.loadMore()); await flush(); expect(requests()).toHaveLength(5);
});

it("keeps following authentication errors retryable without issuing an anonymous feed GET", async () => {
  h.session.status = "unverified";
  const hook = renderHook(() => usePublicContentFeed("following"), { wrapper }); await flush();
  expect(hook.result.current.state.status).toBe("error");
  if (hook.result.current.state.status !== "error") throw Error("Missing authentication error");
  expect(hook.result.current.state.error.code).toBe("AUTHENTICATION_REQUIRED");
  act(() => hook.result.current.retry()); await flush(); expect(h.request).not.toHaveBeenCalled(); expect(requests()).toHaveLength(0);
  h.session.status = "authenticated"; hook.rerender(); await flush();
  expect(firstContent(hook.result.current).id).toBe(id(1)); expect(requests().map(query => query.get("feed"))).toEqual(["following"]);
});

it("removes every unfollowed author row and binds the resulting empty feed to a usable retry", async () => {
  h.requestWithMetadata.mockResolvedValueOnce(response([1, 2], null));
  const hook = renderHook(() => usePublicContentFeed("following"), { wrapper }); await flush();
  const item = firstContent(hook.result.current);
  act(() => hook.result.current.acceptAuthoritative({ ...item, viewer: { ...item.viewer, followingAuthor: false } }));
  expect(hook.result.current.state.status).toBe("empty"); expect(contents(hook.result.current)).toEqual([]);
  act(() => hook.result.current.retry()); await flush(); expect(contents(hook.result.current).map(content => content.id)).toEqual([id(1)]);
});

it("invalidates an in-flight page when recommendation preferences change",async()=>{
 const hook=renderHook(()=>usePublicContentFeed("recommend"),{wrapper});await flush();
 const old=deferred<ReturnType<typeof response>>();h.requestWithMetadata.mockReturnValueOnce(old.promise);act(()=>hook.result.current.loadMore());
 const pending=options(1);h.session.account.preferences.version+=1;hook.rerender();await flush();
 old.resolve(response([2],null));await flush();expect(pending.signal?.aborted).toBe(true);
 expect(contents(hook.result.current).map(item=>item.id)).toEqual([id(1)]);
});
