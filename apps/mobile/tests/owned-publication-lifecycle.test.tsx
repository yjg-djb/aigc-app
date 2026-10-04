import { StrictMode, Suspense, startTransition, useLayoutEffect, type ReactNode } from "react";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMobileApiClient, type MobileApiClient, type MobileApiRequestOptions } from "../src/platform/network/apiClient";
import { AppState, nativeEvents } from "./native-test-boundary";

const boundary = vi.hoisted((): { client: MobileApiClient | null; session: { status: string; sessionBinding: string } } => ({
  client: null, session: { status: "authenticated", sessionBinding: "synthetic-publication-A" },
}));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: {
  request<T>(path: string, options?: MobileApiRequestOptions) { if (!boundary.client) throw Error("Missing client"); return boundary.client.request<T>(path, options); },
  requestWithMetadata<T>(path: string, options?: MobileApiRequestOptions) { if (!boundary.client) throw Error("Missing client"); return boundary.client.requestWithMetadata<T>(path, options); },
} }));
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => boundary.session }));
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus";
import { useOwnedContentPublications } from "../src/features/publication/useOwnedContentPublications";
import { useOwnedContentMutationController } from "../src/features/publication/useOwnedContentMutationController";
import { decodeOwnedContentPublication } from "../src/shared/content/ownedContentDecoder";

const id = (n: number) => `99000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const evidence = { requestId: "synthetic-authority", traceId: null };
const fetcher = vi.fn<typeof fetch>();
let focused = true;
function wire(version = 2, deleted = false) {
  return { id: id(1), title: `Publication ${version}`, body: "Synthetic publication", kind: "scene",
    creation_status: "published", publication_status: deleted ? "deleted" : "published", moderation_status: "active",
    visibility: deleted ? "private" : "public", publication_version: version, policy_decision: "allow", review_note: null,
    cover_asset_ref: null, video_asset_ref: null, related_product_ids: [],
    published_at: deleted ? null : "2026-10-05T00:00:00.000Z", created_at: "2026-10-04T00:00:00.000Z", updated_at: "2026-10-05T00:00:00.000Z" };
}
function page(version = 2, deleted = false) {
  return new Response(JSON.stringify({ items: [wire(version, deleted)], next_cursor: "synthetic_cursor" }),
    { status: 200, headers: { "Content-Type": "application/json", "X-Request-Id": "synthetic-server" } });
}
function response(value: unknown, status = 200, key?: string) {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "X-Request-Id": "synthetic-server",
    ...(key ? { "X-Idempotency-Key": key, "X-Idempotency-Replayed": "false" } : {}) } });
}
function deferred<T>() {
  let resolve: ((value: T) => void) | undefined, reject: ((reason: unknown) => void) | undefined;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve(value: T) { if (!resolve) throw Error("Missing resolver"); resolve(value); },
    reject(reason: unknown) { if (!reject) throw Error("Missing rejecter"); reject(reason); } };
}
function useCombinedPublication() {
  const list = useOwnedContentPublications();
  const mutation = useOwnedContentMutationController({ sessionBinding: list.session.sessionBinding,
    acceptAuthority: list.acceptAuthoritative, refreshAuthority: list.retry });
  return { list, mutation };
}
function wrapper({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value={focused}>{children}</ScreenFocusContext.Provider>; }
async function flush() { await act(async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); }); }
function first(hook: ReturnType<typeof useOwnedContentPublications>) {
  if (hook.state.status !== "content") throw Error(`Expected content, got ${hook.state.status}`);
  const item = hook.state.items[0]; if (!item) throw Error("Expected first publication"); return item;
}
beforeEach(() => {
  focused = true; AppState.currentState = "active"; boundary.session.sessionBinding = "synthetic-publication-A";
  fetcher.mockReset().mockImplementation(async () => page());
  boundary.client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 12000 },
    metadata: { platform: "ios", version: "synthetic-phase30" }, sessionProvider: {
      readAccessSession: async () => ({ accessToken: "synthetic-token", sessionBinding: boundary.session.sessionBinding }), recoverAccessSession: async () => null,
    }, fetchImplementation: fetcher });
});
afterEach(() => { cleanup(); expect(nativeEvents.activity.size).toBe(0); });

it("does not revive a previous account-A authority callback after A-B-A and undo withdrawal", async () => {
  const hook = renderHook(() => useOwnedContentPublications(), { wrapper }); await flush();
  const staleAccept = hook.result.current.acceptAuthoritative, original = first(hook.result.current);
  boundary.session.sessionBinding = "synthetic-publication-B"; hook.rerender(); await flush();
  fetcher.mockImplementation(async () => page(3, true));
  boundary.session.sessionBinding = "synthetic-publication-A"; hook.rerender(); await flush();
  expect(first(hook.result.current).publicationStatus).toBe("deleted");
  act(() => staleAccept(original, evidence));
  expect(first(hook.result.current)).toMatchObject({ publicationStatus: "deleted", publicationVersion: 3 });
});

it("does not let old retry or pagination callbacks issue reads for the returned account-A visit", async () => {
  const hook = renderHook(() => useOwnedContentPublications(), { wrapper }); await flush();
  const staleRetry = hook.result.current.retry, staleMore = hook.result.current.loadMore;
  boundary.session.sessionBinding = "synthetic-publication-B"; hook.rerender(); await flush();
  boundary.session.sessionBinding = "synthetic-publication-A"; hook.rerender(); await flush();
  fetcher.mockClear(); act(() => { staleMore(); staleRetry(); }); await flush();
  expect(fetcher).not.toHaveBeenCalled();
});

it("does not invalidate current pagination with an old account's authority callback", async () => {
  const hook = renderHook(() => useOwnedContentPublications(), { wrapper }); await flush();
  const stale = hook.result.current.acceptAuthoritative, original = first(hook.result.current);
  boundary.session.sessionBinding = "synthetic-publication-B"; hook.rerender(); await flush();
  let finish: ((value: Response) => void) | undefined;
  fetcher.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
  act(() => hook.result.current.loadMore()); await flush();
  act(() => stale(original, evidence));
  if (!finish) throw Error("Expected pending page");
  finish(new Response(JSON.stringify({ items: [], next_cursor: null }), { status: 200,
    headers: { "Content-Type": "application/json", "X-Request-Id": "synthetic-server" } })); await flush();
  expect(hook.result.current.pageFailure).toBeNull();
  expect(hook.result.current.state).toMatchObject({ status: "content", nextCursor: null });
});

it("keeps a current authoritative withdrawal when an old callback from the same visit carries a lower version", async () => {
  const hook = renderHook(() => useOwnedContentPublications(), { wrapper }); await flush();
  const old = first(hook.result.current), accept = hook.result.current.acceptAuthoritative;
  act(() => accept(decodeOwnedContentPublication(wire(3, true)), evidence));
  act(() => accept(old, evidence));
  expect(first(hook.result.current)).toMatchObject({ publicationStatus: "deleted", publicationVersion: 3 });
});

it("keeps a proved withdrawal that finishes before the older first list response", async () => {
  const initial = deferred<Response>();
  fetcher.mockImplementationOnce(() => initial.promise).mockImplementation(async (_url, options) =>
    response(wire(3, true), 200, new Headers(options?.headers).get("Idempotency-Key") ?? undefined));
  const hook = renderHook(useCombinedPublication, { wrapper }); await flush();
  expect(hook.result.current.list.state.status).toBe("loading");
  await act(async () => { await hook.result.current.mutation.withdraw({ creationId: id(1), expectedVersion: 2, reason: "Synthetic withdrawal" }); });
  expect(hook.result.current.mutation.feedback.status).toBe("success");
  expect(hook.result.current.list.state.status).toBe("loading");
  await act(async () => { initial.resolve(page(2)); }); await flush();
  expect(first(hook.result.current.list)).toMatchObject({ publicationVersion: 3, publicationStatus: "deleted" });
  expect(fetcher.mock.calls.map(([, options]) => options?.method)).toEqual(["GET", "DELETE", "GET"]);
});

it("merges a proved new private draft while the first list is still loading", async () => {
  const initial = deferred<Response>();
  const draft = { ...wire(0), title: "My new draft", body: "Original story", kind: "design", creation_status: "draft",
    publication_status: "draft", visibility: "private", published_at: null, updated_at: "2026-10-04T00:00:00.000Z" };
  fetcher.mockImplementationOnce(() => initial.promise).mockImplementation(async (_url, options) =>
    response(draft, options?.method === "POST" ? 201 : 200, new Headers(options?.headers).get("Idempotency-Key") ?? undefined));
  const hook = renderHook(useCombinedPublication, { wrapper }); await flush();
  await act(async () => { await hook.result.current.mutation.createDraft({ title: draft.title, body: draft.body }); });
  expect(hook.result.current.mutation.feedback.status).toBe("success");
  expect(hook.result.current.list.state.status).toBe("loading");
  await act(async () => { initial.resolve(response({ items: [], next_cursor: null })); }); await flush();
  expect(first(hook.result.current.list)).toMatchObject({ title: draft.title, publicationStatus: "draft", visibility: "private" });
  expect(fetcher.mock.calls.map(([, options]) => options?.method)).toEqual(["GET", "POST", "GET"]);
});

it("does not hide first-list failure behind a successful mutation and preserves its authority during explicit read retry", async () => {
  const initial = deferred<Response>();
  fetcher.mockImplementationOnce(() => initial.promise).mockImplementation(async (_url, options) =>
    response(wire(3, true), 200, new Headers(options?.headers).get("Idempotency-Key") ?? undefined));
  const hook = renderHook(useCombinedPublication, { wrapper }); await flush();
  await act(async () => { await hook.result.current.mutation.withdraw({ creationId: id(1), expectedVersion: 2, reason: "Synthetic withdrawal" }); });
  await act(async () => { initial.reject(new TypeError("Synthetic first read failed")); }); await flush();
  expect(hook.result.current.list.state.status).toBe("offline");
  expect(hook.result.current.mutation.feedback.status).toBe("success");
  fetcher.mockImplementationOnce(async () => page(2));
  act(() => hook.result.current.list.retry()); await flush();
  expect(first(hook.result.current.list)).toMatchObject({ publicationVersion: 3, publicationStatus: "deleted" });
  expect(fetcher.mock.calls.filter(([, options]) => options?.method !== "GET")).toHaveLength(1);
});

it("locks pagination synchronously and preserves the previous page on transport failure", async () => {
  const hook = renderHook(() => useOwnedContentPublications(), { wrapper }); await flush();
  fetcher.mockRejectedValueOnce(new TypeError("Synthetic page failed"));
  act(() => { const more = hook.result.current.loadMore; more(); more(); }); await flush();
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(first(hook.result.current).publicationVersion).toBe(2);
  expect(hook.result.current.pageFailure?.code).toBe("NETWORK_UNAVAILABLE");
  expect(hook.result.current.loadingMore).toBe(false);
});

it("does not let an old page response or finally unlock returned-account pagination", async () => {
  const oldPage = deferred<Response>(), newPage = deferred<Response>();
  const hook = renderHook(() => useOwnedContentPublications(), { wrapper }); await flush();
  fetcher.mockImplementationOnce(() => oldPage.promise);
  act(() => hook.result.current.loadMore()); await flush();
  boundary.session.sessionBinding = "synthetic-publication-B"; hook.rerender(); await flush();
  boundary.session.sessionBinding = "synthetic-publication-A"; hook.rerender(); await flush();
  fetcher.mockImplementationOnce(() => newPage.promise);
  act(() => hook.result.current.loadMore()); await flush();
  await act(async () => { oldPage.resolve(response({ items: [{ ...wire(), id: id(2) }], next_cursor: null })); }); await flush();
  expect(hook.result.current.loadingMore).toBe(true);
  const count = fetcher.mock.calls.length; act(() => hook.result.current.loadMore()); await flush(); expect(fetcher).toHaveBeenCalledTimes(count);
  await act(async () => { newPage.resolve(response({ items: [], next_cursor: null })); }); await flush();
  expect(hook.result.current.state).toMatchObject({ status: "content", nextCursor: null });
  expect(hook.result.current.loadingMore).toBe(false);
});

it("invalidates a current page when current authoritative withdrawal arrives without losing that authority", async () => {
  const pending = deferred<Response>();
  const hook = renderHook(() => useOwnedContentPublications(), { wrapper }); await flush();
  fetcher.mockImplementationOnce(() => pending.promise);
  act(() => hook.result.current.loadMore()); await flush();
  act(() => hook.result.current.acceptAuthoritative(decodeOwnedContentPublication(wire(3, true)), evidence));
  await act(async () => { pending.resolve(response({ items: [{ ...wire(), id: id(2) }], next_cursor: null })); }); await flush();
  expect(hook.result.current.pageFailure?.code).toBe("OWNED_CONTENT_PAGE_SUPERSEDED");
  expect(first(hook.result.current)).toMatchObject({ publicationVersion: 3, publicationStatus: "deleted" });
});

it("ignores stale hidden callbacks after returning and refreshes only the current visible first page", async () => {
  const hook = renderHook(() => useOwnedContentPublications(), { wrapper }); await flush();
  const old = hook.result.current;
  focused = false; hook.rerender(); await flush(); const hidden = hook.result.current;
  fetcher.mockImplementation(async () => page(3, true)); focused = true; hook.rerender(); await flush();
  const count = fetcher.mock.calls.length;
  act(() => { old.retry(); old.loadMore(); old.acceptAuthoritative(decodeOwnedContentPublication(wire()), evidence); hidden.retry(); hidden.loadMore(); }); await flush();
  expect(fetcher).toHaveBeenCalledTimes(count);
  expect(first(hook.result.current)).toMatchObject({ publicationVersion: 3, publicationStatus: "deleted" });
});

it("keeps a ready account-A owner through an uncommitted Suspense account change", async () => {
  const committed = vi.fn<(value: ReturnType<typeof useOwnedContentPublications>) => void>();
  const attempted = vi.fn<(value: ReturnType<typeof useOwnedContentPublications>) => void>();
  const never = new Promise<never>(() => undefined);
  function Consumer({ waiting }: { waiting: boolean }) {
    const value = useOwnedContentPublications();
    useLayoutEffect(() => { committed(value); }, [value]);
    if (waiting) { attempted(value); throw never; }
    return null;
  }
  const tree = (waiting: boolean) => <StrictMode><Suspense fallback={<span>Waiting</span>}><Consumer waiting={waiting} /></Suspense></StrictMode>;
  const view = render(tree(false)); await flush();
  const current = () => { const value = committed.mock.lastCall?.[0]; if (!value) throw Error("Missing current list"); return value; };
  const previous = current();
  boundary.session.sessionBinding = "synthetic-publication-B";
  await act(async () => { startTransition(() => view.rerender(tree(true))); });
  const uncommitted = () => { const value = attempted.mock.lastCall?.[0]; if (!value) throw Error("Missing suspended list"); return value; };
  const count = fetcher.mock.calls.length;
  act(() => { uncommitted().retry(); uncommitted().loadMore(); uncommitted().acceptAuthoritative(decodeOwnedContentPublication(wire(3, true)), evidence); });
  await flush(); expect(fetcher).toHaveBeenCalledTimes(count);
  boundary.session.sessionBinding = "synthetic-publication-A";
  act(() => previous.acceptAuthoritative(decodeOwnedContentPublication(wire(3, true)), evidence)); await flush();
  expect(first(current())).toMatchObject({ publicationVersion: 3, publicationStatus: "deleted" });
});

it.each(["pending_review", "rejected"])("accepts the server's same-version %s review or appeal progression", async initialStatus => {
  const initial = { ...wire(), creation_status: "completed", publication_status: initialStatus, policy_decision: "review",
    published_at: null, review_note: initialStatus === "rejected" ? "Original rejection" : null };
  fetcher.mockImplementation(async () => response({ items: [initial], next_cursor: null }));
  const hook = renderHook(() => useOwnedContentPublications(), { wrapper }); await flush();
  const approved = { ...initial, creation_status: "published", publication_status: "published", review_note: initialStatus === "rejected" ? initial.review_note : "Approved",
    published_at: "2026-10-05T00:01:00.000Z", updated_at: "2026-10-05T00:01:00.000Z" };
  act(() => hook.result.current.acceptAuthoritative(decodeOwnedContentPublication(approved), evidence));
  expect(first(hook.result.current)).toMatchObject({ publicationVersion: 2, publicationStatus: "published" });
  act(() => hook.result.current.acceptAuthoritative(decodeOwnedContentPublication(initial), evidence));
  expect(first(hook.result.current).publicationStatus).toBe("published");
});

it("accepts later platform moderation and refuses a same-time contradictory state", async () => {
  const hook = renderHook(() => useOwnedContentPublications(), { wrapper }); await flush();
  const hidden = { ...wire(), moderation_status: "hidden", updated_at: "2026-10-05T00:01:00.000Z" };
  act(() => hook.result.current.acceptAuthoritative(decodeOwnedContentPublication(hidden), evidence));
  expect(first(hook.result.current).moderationStatus).toBe("hidden");
  act(() => hook.result.current.acceptAuthoritative(decodeOwnedContentPublication({ ...hidden, moderation_status: "active" }), evidence));
  expect(first(hook.result.current).moderationStatus).toBe("hidden");
  act(() => hook.result.current.acceptAuthoritative(decodeOwnedContentPublication({ ...hidden, moderation_status: "active", updated_at: "2026-10-05T00:02:00.000Z" }), evidence));
  expect(first(hook.result.current).moderationStatus).toBe("active");
});

it("keeps the existing cursor continuity refusal instead of replacing overlapping pages", async () => {
  const hook = renderHook(() => useOwnedContentPublications(), { wrapper }); await flush();
  fetcher.mockImplementationOnce(async () => response({ items: [wire()], next_cursor: null }));
  act(() => hook.result.current.loadMore()); await flush();
  expect(hook.result.current.pageFailure?.code).toBe("OWNED_CONTENT_PAGE_CONTINUITY_INVALID");
  expect(hook.result.current.state).toMatchObject({ status: "content", items: [expect.objectContaining({ id: id(1) })] });
});

it("stops pagination at the existing 100-work cap and bounds accepted additions", async () => {
  let pageNumber = 0;
  fetcher.mockImplementation(async () => {
    const offset = pageNumber++ * 20;
    return response({ items: Array.from({ length: 20 }, (_, index) => ({ ...wire(), id: id(offset + index + 1) })), next_cursor: `cursor_${pageNumber}` });
  });
  const hook = renderHook(() => useOwnedContentPublications(), { wrapper }); await flush();
  for (let pageIndex = 0; pageIndex < 4; pageIndex++) { act(() => hook.result.current.loadMore()); await flush(); }
  expect(hook.result.current.state).toMatchObject({ status: "content", capped: true, nextCursor: null });
  const state = hook.result.current.state; if (state.status !== "content") throw Error("Expected loaded window");
  expect(state.items).toHaveLength(100); expect(fetcher).toHaveBeenCalledTimes(5);
  act(() => { hook.result.current.loadMore(); hook.result.current.acceptAuthoritative(decodeOwnedContentPublication({ ...wire(), id: id(101) }), evidence); }); await flush();
  const updated = hook.result.current.state; if (updated.status !== "content") throw Error("Expected updated window");
  expect(updated.items).toHaveLength(100); expect(fetcher).toHaveBeenCalledTimes(5);
});

it("allows explicit retry from an empty state without adopting callbacks from a replaced ready lease", async () => {
  fetcher.mockImplementationOnce(async () => response({ items: [], next_cursor: null }));
  const hook = renderHook(() => useOwnedContentPublications(), { wrapper }); await flush();
  expect(hook.result.current.state.status).toBe("empty");
  const stale = hook.result.current; act(() => stale.retry()); await flush();
  expect(first(hook.result.current).id).toBe(id(1));
  const count = fetcher.mock.calls.length; act(() => { stale.retry(); stale.loadMore(); }); await flush();
  expect(fetcher).toHaveBeenCalledTimes(count);
});

it("invalidates a valid ready lease across same-account Suspense hide/reveal", async () => {
  const committed = vi.fn<(value: ReturnType<typeof useOwnedContentPublications>) => void>();
  const never = new Promise<never>(() => undefined);
  function Consumer({ hidden }: { hidden: boolean }) {
    const value = useOwnedContentPublications();
    useLayoutEffect(() => { committed(value); }, [value]);
    if (hidden) throw never;
    return null;
  }
  const tree = (hidden: boolean) => <StrictMode><Suspense fallback={<span>Hidden</span>}><Consumer hidden={hidden} /></Suspense></StrictMode>;
  const view = render(tree(false)); await flush();
  const current = () => { const value = committed.mock.lastCall?.[0]; if (!value) throw Error("Missing ready list"); return value; };
  const stale = current(), publication = first(stale);
  view.rerender(tree(true)); fetcher.mockImplementation(async () => page(3, true)); view.rerender(tree(false)); await flush();
  const count = fetcher.mock.calls.length;
  act(() => { stale.retry(); stale.loadMore(); stale.acceptAuthoritative(publication, evidence); }); await flush();
  expect(fetcher).toHaveBeenCalledTimes(count); expect(first(current()).publicationStatus).toBe("deleted");
});

it("uses verified mutation memory only for versions, preserving first and next page membership on retry", async () => {
  fetcher.mockImplementation(async (request, options) => {
    const url = new URL(request instanceof Request ? request.url : request.toString());
    if (url.pathname.endsWith("/mine")) {
      const second = url.searchParams.has("cursor"), offset = second ? 20 : 0;
      return response({ items: Array.from({ length: 20 }, (_, index) => ({ ...wire(2), id: id(offset + index + 1) })), next_cursor: second ? null : "next_20" });
    }
    const targetId = url.pathname.split("/").at(-1); if (!targetId) throw Error("Missing requested work");
    return response({ ...wire(3, true), id: targetId }, 200, new Headers(options?.headers).get("Idempotency-Key") ?? undefined);
  });
  const hook = renderHook(useCombinedPublication, { wrapper }); await flush();
  act(() => hook.result.current.list.loadMore()); await flush();
  for (let index = 1; index <= 40; index++) {
    await act(async () => { await hook.result.current.mutation.withdraw({ creationId: id(index), expectedVersion: 2, reason: "Synthetic withdrawal" }); });
    expect(hook.result.current.mutation.feedback.status).toBe("success");
  }
  act(() => hook.result.current.list.retry()); await flush();
  const firstPage = hook.result.current.list.state; if (firstPage.status !== "content") throw Error("Expected first server page");
  expect(firstPage.items).toHaveLength(20);
  expect(firstPage.items.every(item => item.publicationVersion === 3 && item.publicationStatus === "deleted")).toBe(true);
  act(() => hook.result.current.list.loadMore()); await flush();
  const bothPages = hook.result.current.list.state; if (bothPages.status !== "content") throw Error("Expected both server pages");
  expect(bothPages.items).toHaveLength(40);
  expect(bothPages.items.every(item => item.publicationVersion === 3 && item.publicationStatus === "deleted")).toBe(true);
  expect(hook.result.current.list.pageFailure).toBeNull();
  expect(bothPages.nextCursor).toBeNull();
});
