import { StrictMode, Suspense, startTransition, useLayoutEffect, type ReactNode } from "react";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMobileApiClient, type MobileApiClient, type MobileApiRequestOptions } from "../src/platform/network/apiClient";
import { createPublicContentRepository, type PublicContentRepository } from "../src/shared/content/publicContentRepository";
import { decodePublicContent } from "../src/shared/content/publicContentDecoder";
import { AppState, nativeEvents } from "./native-test-boundary";

const boundary = vi.hoisted((): { client: MobileApiClient | null } => ({ client: null }));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: {
  request<T>(path: string, options?: MobileApiRequestOptions) { if (!boundary.client) throw Error("Missing typed client"); return boundary.client.request<T>(path, options); },
  requestWithMetadata<T>(path: string, options?: MobileApiRequestOptions) { if (!boundary.client) throw Error("Missing typed client"); return boundary.client.requestWithMetadata<T>(path, options); },
} }));
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => ({ status: "authenticated", sessionBinding: activeBinding, busy: false }) }));
vi.mock("../src/shared/config/mobileRuntime", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 12000 } }));
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus";
import { useContentMutationController } from "../src/features/content/useContentMutationController";
import { usePublicContentActions } from "../src/features/content/usePublicContentActions";
import { usePublicContentComments } from "../src/features/content/usePublicContentComments";

const id = (n: number) => `98000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const binding = "synthetic-public-interaction-A";
let activeBinding = binding, focused = true;
const fetcher = vi.fn<typeof fetch>(), accept = vi.fn();
const wire = (contentId = id(1), liked = false) => ({ id: contentId, kind: "scene", title: "Synthetic public content", body: "Body",
  cover_url: null, video_url: null, author: { id: id(8), name: "Synthetic author", avatar_url: null }, related_product_ids: [],
  publication_version: 1, published_at: "2026-10-05T00:00:00Z", like_count: liked ? 1 : 0, save_count: 0, comment_count: 1,
  share_count: 0, viewer_liked: liked, viewer_saved: false, viewer_following: false });
const comment = () => ({ id: id(9), creation_id: id(1), parent_id: null, author: { id: id(8), name: "Synthetic author", avatar_url: null },
  body: "Original comment", moderation_status: "active", presentation_state: "active", viewer_can_delete: true, created_at: "2026-10-05T00:00:00Z" });
function response(value: unknown, status = 200, key?: string) {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "X-Request-Id": "synthetic-response",
    ...(key ? { "X-Idempotency-Key": key, "X-Idempotency-Replayed": "false" } : {}) } });
}
const keyFrom = (options?: RequestInit) => new Headers(options?.headers).get("Idempotency-Key") ?? "";
const methods = () => fetcher.mock.calls.map(([, options]) => options?.method);
const keys = () => fetcher.mock.calls.filter(([, options]) => options?.method !== "GET").map(([, options]) => keyFrom(options));
const rejected = (status: number) => response({ code: "SYNTHETIC_REFUSAL", message: "Synthetic refusal" }, status);
function deferred<T>() {
  let finish: ((value: T) => void) | undefined;
  const promise = new Promise<T>(resolve => { finish = resolve; });
  return { promise, resolve(value: T) { if (!finish) throw Error("Missing deferred resolver"); finish(value); } };
}
function wrapper({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value={focused}>{children}</ScreenFocusContext.Provider>; }
function actions() { return renderHook(({ contentId }) => usePublicContentActions(decodePublicContent(wire(contentId)), accept), { initialProps: { contentId: id(1) }, wrapper }); }
async function flush() { await act(async () => { for (let index = 0; index < 35; index++) await Promise.resolve(); }); }
function successful(_url: RequestInfo | URL, options?: RequestInit) {
  return Promise.resolve(options?.method === "GET" ? response(wire(id(1), true)) : response({ kind: "like", active: true }, 200, keyFrom(options)));
}
beforeEach(() => {
  activeBinding = binding; focused = true; AppState.currentState = "active"; accept.mockReset();
  fetcher.mockReset().mockRejectedValue(new TypeError("Synthetic uncertain transport"));
  boundary.client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 12000 },
    metadata: { platform: "ios", version: "synthetic-phase33" }, sessionProvider: {
      readAccessSession: async () => ({ accessToken: `synthetic-token-${activeBinding}`, sessionBinding: activeBinding }), recoverAccessSession: async () => null,
    }, fetchImplementation: fetcher });
});
afterEach(() => { cleanup(); expect(nativeEvents.activity.size).toBe(0); });

it("confirms an interaction only after matching typed receipt and authority", async () => {
  fetcher.mockImplementation(successful); const hook = actions();
  await act(async () => { expect(await hook.result.current.toggleLike()).toBe("success"); });
  expect(methods()).toEqual(["PUT", "GET"]); expect(accept).toHaveBeenCalledOnce();
});

it("uses only GET after a verified write receipt and failed authority read", async () => {
  fetcher.mockImplementationOnce(successful); const hook = actions();
  await act(async () => { await hook.result.current.toggleLike(); });
  expect(methods()).toEqual(["PUT", "GET"]);
  fetcher.mockImplementation(successful);
  await act(async () => { expect(await hook.result.current.mutation.retry()).toBe("success"); });
  expect(methods()).toEqual(["PUT", "GET", "GET"]); expect(accept).toHaveBeenCalledOnce();
});

it.each([403, 409])("retains an unknown original key after a later %s and blocks replacing it", async status => {
  const hook = actions(); await act(async () => { await hook.result.current.toggleLike(); });
  const originalKey = keys()[0]; expect(originalKey).toBeTruthy();
  fetcher.mockImplementationOnce(async () => rejected(status));
  await act(async () => { await hook.result.current.mutation.retry(); });
  expect(hook.result.current.mutation.feedback).toMatchObject({ status: "failure", retryPolicy: "same-key" });
  const before = fetcher.mock.calls.length;
  await act(async () => { hook.result.current.mutation.reset(); await hook.result.current.toggleSave(); });
  expect(fetcher).toHaveBeenCalledTimes(before);
  await act(async () => { await hook.result.current.mutation.retry(); });
  expect(keys()).toEqual([originalKey, originalKey, originalKey]);
});

it.each([403, 409])("retains the receipt through authority %s and never rewrites on retry", async status => {
  fetcher.mockImplementationOnce(successful).mockImplementationOnce(async () => rejected(status));
  const hook = actions(); await act(async () => { await hook.result.current.toggleLike(); });
  expect(hook.result.current.mutation.feedback).toMatchObject({ status: "failure", retryPolicy: "same-key" });
  fetcher.mockImplementation(successful);
  await act(async () => { await hook.result.current.mutation.retry(); });
  expect(methods()).toEqual(["PUT", "GET", "GET"]);
});

it.each([403, 409])("keeps a definite first %s refusal recoverable without claiming success", async status => {
  fetcher.mockImplementationOnce(async () => rejected(status)).mockImplementation(successful);
  const hook = actions(); await act(async () => { await hook.result.current.toggleLike(); });
  expect(hook.result.current.mutation.feedback).toMatchObject({ status: "failure", retryPolicy: status === 409 ? "refresh" : "none" });
  await act(async () => { await hook.result.current.toggleLike(); });
  expect(keys()).toHaveLength(2); expect(keys()[1]).not.toBe(keys()[0]);
  expect(hook.result.current.mutation.feedback.status).toBe("success");
});

it("does not release an unknown comment when another create request is offered", async () => {
  fetcher.mockImplementation(async (_url, options) => {
    if (options?.method === "GET") return response({ items: [], next_cursor: null });
    throw new TypeError("Synthetic lost comment receipt");
  });
  const hook = renderHook(() => usePublicContentComments(id(1), true, accept), { wrapper }); await flush();
  await act(async () => { await hook.result.current.createComment("Original comment"); });
  fetcher.mockImplementation(async (_url, options) => options?.method === "GET" ? response(wire()) : rejected(403));
  await act(async () => { await hook.result.current.mutation.retry(); });
  const before = keys().length;
  await act(async () => { hook.result.current.mutation.reset(); await hook.result.current.createComment("Other comment"); });
  expect(keys()).toHaveLength(before); expect(hook.result.current.mutation.feedback).toMatchObject({ retryPolicy: "same-key" });
});

it("recovers a comment receipt using its exact comment ID and only authoritative GETs", async () => {
  let authorityFails = true;
  fetcher.mockImplementation(async (url, options) => {
    if (options?.method === "POST") return response(comment(), 201, keyFrom(options));
    if (new URL(String(url)).pathname.endsWith("/comments")) return response({ items: [comment()], next_cursor: null });
    if (authorityFails) throw new TypeError("Synthetic authority failure");
    return response(wire());
  });
  const hook = renderHook(() => usePublicContentComments(id(1), true, accept), { wrapper }); await flush();
  await act(async () => { await hook.result.current.createComment("Original comment"); });
  authorityFails = false;
  await act(async () => { await hook.result.current.mutation.retry(); });
  expect(methods().filter(method => method === "POST")).toHaveLength(1);
  expect(hook.result.current.mutation.feedback.status).toBe("success"); expect(accept).toHaveBeenCalledOnce();
});

it("preserves pending through focus loss but never revives old or hidden callbacks", async () => {
  const hook = actions(); await act(async () => { await hook.result.current.toggleLike(); });
  const oldRetry = hook.result.current.mutation.retry, originalKey = keys()[0];
  focused = false; hook.rerender({ contentId: id(1) }); const hidden = hook.result.current.toggleLike;
  focused = true; hook.rerender({ contentId: id(1) });
  await act(async () => { await oldRetry(); await hidden(); });
  expect(keys()).toEqual([originalKey]);
  await act(async () => { await hook.result.current.mutation.retry(); }); expect(keys()).toEqual([originalKey, originalKey]);
});

it("does not submit through a hidden comment drawer callback after reopening", async () => {
  fetcher.mockImplementation(async () => response({ items: [], next_cursor: null }));
  const hook = renderHook(({ visible }) => usePublicContentComments(id(1), visible, accept), { initialProps: { visible: false }, wrapper });
  const hidden = hook.result.current.createComment;
  hook.rerender({ visible: true }); await flush();
  await act(async () => { await hidden("Original comment"); });
  expect(methods().filter(method => method !== "GET")).toHaveLength(0);
});

it("does not send after credentials change before the matching React account commit", async () => {
  const hook = actions(); activeBinding = "synthetic-public-interaction-B";
  await act(async () => { await hook.result.current.toggleLike(); });
  expect(fetcher).not.toHaveBeenCalled(); expect(accept).not.toHaveBeenCalled();
});

it("rejects retained effective account callbacks after A-B-A", async () => {
  const hook = actions(), old = hook.result.current.toggleLike;
  activeBinding = "synthetic-public-interaction-B"; hook.rerender({ contentId: id(1) });
  activeBinding = binding; hook.rerender({ contentId: id(1) });
  await act(async () => { await old(); }); expect(fetcher).not.toHaveBeenCalled();
  await act(async () => { await hook.result.current.toggleLike(); }); expect(fetcher).toHaveBeenCalledOnce();
});

it("does not read authority after an old account receipt arrives", async () => {
  const delayed = deferred<Response>(), started = deferred<void>();
  fetcher.mockImplementationOnce(async () => { started.resolve(); return delayed.promise; });
  const hook = actions(); let task: Promise<unknown> | undefined;
  await act(async () => { task = hook.result.current.toggleLike(); await started.promise; });
  const key = keys()[0]; if (!key) throw Error("Missing original key");
  activeBinding = "synthetic-public-interaction-B"; hook.rerender({ contentId: id(1) });
  await act(async () => { delayed.resolve(response({ kind: "like", active: true }, 200, key)); await task; });
  expect(methods()).toEqual(["PUT"]); expect(accept).not.toHaveBeenCalled();
});

it("requires the exact retained command rather than a caller-supplied matching fingerprint", async () => {
  if (!boundary.client) throw Error("Missing client"); const repository = createPublicContentRepository(boundary.client);
  const build = (desired: boolean) => ({ fingerprint: "caller-collision", operation: "content-like" as const, targetId: id(1), successMessage: "Saved",
    mutate: (key: string, current: PublicContentRepository = repository) => current.setReaction(id(1), "like", desired, key),
    readAuthority: (current: PublicContentRepository = repository) => current.getContentAuthority(id(1)),
    authorityEvidence: () => [], acceptAuthority: accept, verifyAuthority: () => undefined });
  const hook = renderHook(() => useContentMutationController(binding, id(1)), { wrapper });
  await act(async () => { await hook.result.current.execute(build(true)); });
  await act(async () => { await hook.result.current.execute(build(false), true); });
  expect(fetcher).toHaveBeenCalledOnce();
  await act(async () => { await hook.result.current.retry(); });
  expect(keys()[1]).toBe(keys()[0]);
  expect(fetcher.mock.calls.map(([, options]) => JSON.parse(String(options?.body)).active)).toEqual([true, true]);
});

it("keeps a pending command across committed Suspense hide/reveal without reviving the old scope", async () => {
  const committed = vi.fn<(value: ReturnType<typeof usePublicContentActions>) => void>();
  const never = new Promise<never>(() => undefined);
  function Consumer({ hidden }: { hidden: boolean }) {
    const value = usePublicContentActions(decodePublicContent(wire()), accept);
    useLayoutEffect(() => { committed(value); }, [value]);
    if (hidden) throw never;
    return null;
  }
  const tree = (hidden: boolean) => <Suspense fallback={<span>Hidden</span>}><Consumer hidden={hidden} /></Suspense>;
  const view = render(tree(false));
  const current = () => { const value = committed.mock.lastCall?.[0]; if (!value) throw Error("No committed controller"); return value; };
  await act(async () => { await current().toggleLike(); }); const old = current().mutation.retry, originalKey = keys()[0];
  view.rerender(tree(true)); view.rerender(tree(false)); await flush();
  await act(async () => { await old(); }); expect(keys()).toEqual([originalKey]);
  await act(async () => { await current().mutation.retry(); }); expect(keys()).toEqual([originalKey, originalKey]);
});

it("leaves a committed scope usable when an account transition never commits", async () => {
  const committed = vi.fn<(value: ReturnType<typeof useContentMutationController>) => void>();
  const attempted = vi.fn<(value: ReturnType<typeof useContentMutationController>) => void>();
  const never = new Promise<never>(() => undefined);
  if (!boundary.client) throw Error("Missing client"); const repository = createPublicContentRepository(boundary.client);
  const command = { fingerprint: "like", operation: "content-like" as const, targetId: id(1), successMessage: "Saved",
    mutate: (key: string, current: PublicContentRepository = repository) => current.setReaction(id(1), "like", true, key),
    readAuthority: (current: PublicContentRepository = repository) => current.getContentAuthority(id(1)),
    authorityEvidence: () => [], acceptAuthority: accept, verifyAuthority: () => undefined };
  function Consumer({ account, suspended }: { account: string; suspended: boolean }) {
    const value = useContentMutationController(account, id(1));
    useLayoutEffect(() => { committed(value); }, [value]);
    if (suspended) { attempted(value); throw never; }
    return null;
  }
  const tree = (account: string, suspended: boolean) => <StrictMode><Suspense fallback={<span>Waiting</span>}><Consumer account={account} suspended={suspended} /></Suspense></StrictMode>;
  const view = render(tree(binding, false));
  await act(async () => { startTransition(() => view.rerender(tree("synthetic-public-interaction-B", true))); });
  const staged = attempted.mock.lastCall?.[0], live = committed.mock.lastCall?.[0]; if (!staged || !live) throw Error("Missing captured renders");
  await act(async () => { await staged.execute(command); }); expect(fetcher).not.toHaveBeenCalled();
  await act(async () => { await live.execute(command); }); expect(fetcher).toHaveBeenCalledOnce();
});

it.each(["success", "failure"] as const)("does not replace mutation-confirmed comments with an older initial read %s", async outcome => {
  const initial = deferred<Response>(), started = deferred<void>();
  fetcher.mockImplementationOnce(async () => { started.resolve(); return initial.promise; }).mockImplementation(async (url, options) => {
    if (options?.method === "POST") return response(comment(), 201, keyFrom(options));
    return response(new URL(String(url)).pathname.endsWith("/comments") ? { items: [comment()], next_cursor: null } : wire());
  });
  const hook = renderHook(() => usePublicContentComments(id(1), true, accept), { wrapper });
  await act(async () => { await started.promise; });
  await act(async () => { await hook.result.current.createComment("Original comment"); });
  expect(hook.result.current.mutation.feedback.status).toBe("success");
  await act(async () => { initial.resolve(outcome === "success" ? response({ items: [], next_cursor: null }) : rejected(503)); });
  expect(hook.result.current.state).toMatchObject({ status: "content", data: { items: [{ id: id(9) }] } });
  act(() => hook.result.current.retryRead()); await flush();
  expect(hook.result.current.state).toMatchObject({ status: "content", data: { items: [{ id: id(9) }] } });
});

it("reports a known interaction's changed current authority without a second read or false desired success", async () => {
  fetcher.mockImplementationOnce(successful).mockImplementation(async () => response(wire(id(1), false)));
  const hook = actions();
  await act(async () => { expect(await hook.result.current.toggleLike()).toBe("conflict-refreshed"); });
  expect(methods()).toEqual(["PUT", "GET"]);
  expect(hook.result.current.mutation.feedback).toMatchObject({ status: "failure", code: "CONTENT_AUTHORITY_MISMATCH", authorityRefreshed: true });
  expect(accept).toHaveBeenCalledWith(expect.objectContaining({ viewer: expect.objectContaining({ liked: false }) }));
  fetcher.mockImplementation(successful);
  await act(async () => { await hook.result.current.toggleLike(); }); expect(keys()).toHaveLength(2);
});

it("does not adopt a transport error named AUTHORITY_MISMATCH as a successful authority read", async () => {
  fetcher.mockImplementationOnce(successful).mockImplementationOnce(async () => response({ code: "CONTENT_AUTHORITY_MISMATCH", message: "No authority returned" }, 409));
  const hook = actions(); await act(async () => { await hook.result.current.toggleLike(); });
  expect(accept).not.toHaveBeenCalled(); expect(methods()).toEqual(["PUT", "GET"]);
  fetcher.mockImplementation(successful); await act(async () => { await hook.result.current.mutation.retry(); });
  expect(methods()).toEqual(["PUT", "GET", "GET"]);
});

it("leaves no submitting feedback when a first conflict refresh is interrupted by focus loss", async () => {
  const delayed = deferred<Response>(), started = deferred<void>();
  fetcher.mockImplementationOnce(async () => rejected(409)).mockImplementationOnce(async () => { started.resolve(); return delayed.promise; });
  const hook = actions(); let task: Promise<unknown> | undefined;
  await act(async () => { task = hook.result.current.toggleLike(); await started.promise; });
  focused = false; hook.rerender({ contentId: id(1) });
  focused = true; hook.rerender({ contentId: id(1) }); await flush();
  expect(hook.result.current.mutation.busy).toBe(false);
  fetcher.mockImplementation(successful);
  await act(async () => { await hook.result.current.toggleLike(); }); expect(keys()).toHaveLength(2);
  await act(async () => { delayed.resolve(response(wire())); await task; });
  expect(hook.result.current.mutation.feedback.status).toBe("success");
});

it("preserves configured-origin relative cover and avatar URLs in read-only receipt recovery", async () => {
  fetcher.mockImplementationOnce(successful); const hook = actions();
  await act(async () => { await hook.result.current.toggleLike(); });
  fetcher.mockImplementation(async () => response({ ...wire(id(1), true), cover_url: "/synthetic-cover.png",
    author: { ...wire().author, avatar_url: "/synthetic-avatar.png" } }));
  await act(async () => { await hook.result.current.mutation.retry(); });
  expect(hook.result.current.mutation.feedback.status).toBe("success");
  expect(accept).toHaveBeenCalledWith(expect.objectContaining({ coverUrl: "https://synthetic.invalid/synthetic-cover.png",
    author: expect.objectContaining({ avatarUrl: "https://synthetic.invalid/synthetic-avatar.png" }) }));
  expect(methods()).toEqual(["PUT", "GET", "GET"]);
});

it("freezes the original interaction target and desired value when retrying the captured command", async () => {
  const model = { ...decodePublicContent(wire()), viewer: { liked: false, saved: false, followingAuthor: false } };
  const hook = renderHook(() => usePublicContentActions(model, accept), { wrapper });
  await act(async () => { await hook.result.current.toggleLike(); });
  model.id = id(2); model.viewer.liked = true;
  await act(async () => { await hook.result.current.mutation.retry(); });
  expect(keys()[1]).toBe(keys()[0]);
  expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
    `/api/content/creations/${id(1)}/reactions/like`, `/api/content/creations/${id(1)}/reactions/like`,
  ]);
  expect(fetcher.mock.calls.map(([, options]) => JSON.parse(String(options?.body)).active)).toEqual([true, true]);
});

it.each(["wrong key", "missing request metadata", "wrong desired value"])("retains an unverified %s receipt and retries the original write key", async fault => {
  fetcher.mockImplementationOnce(async (_url, options) => fault === "missing request metadata"
    ? new Response(JSON.stringify({ kind: "like", active: true }), { status: 200, headers: { "Content-Type": "application/json" } })
    : response({ kind: "like", active: fault !== "wrong desired value" }, 200, fault === "wrong key" ? id(99) : keyFrom(options)));
  const hook = actions(); await act(async () => { await hook.result.current.toggleLike(); });
  expect(methods()).toEqual(["PUT"]); expect(accept).not.toHaveBeenCalled();
  fetcher.mockImplementation(successful); await act(async () => { await hook.result.current.mutation.retry(); });
  expect(methods()).toEqual(["PUT", "PUT", "GET"]); expect(keys()[1]).toBe(keys()[0]);
});

it.each(["wrong target", "missing metadata"])("retains a valid receipt when authority has %s and retries only GET", async fault => {
  fetcher.mockImplementationOnce(successful).mockImplementationOnce(async () => fault === "wrong target"
    ? response(wire(id(2), false)) : new Response(JSON.stringify(wire(id(1), false)), { status: 200, headers: { "Content-Type": "application/json" } }));
  const hook = actions(); await act(async () => { await hook.result.current.toggleLike(); });
  expect(accept).not.toHaveBeenCalled();
  expect(hook.result.current.mutation.feedback).toMatchObject({ status: "failure", retryPolicy: "same-key" });
  fetcher.mockImplementation(successful); await act(async () => { await hook.result.current.mutation.retry(); });
  expect(methods()).toEqual(["PUT", "GET", "GET"]);
});

it("retains a comment receipt whose exact ID is absent from the bounded authority list", async () => {
  let includeOriginal = false;
  fetcher.mockImplementation(async (url, options) => {
    if (options?.method === "POST") return response(comment(), 201, keyFrom(options));
    return response(new URL(String(url)).pathname.endsWith("/comments")
      ? { items: includeOriginal ? [comment()] : [], next_cursor: null } : wire());
  });
  const hook = renderHook(() => usePublicContentComments(id(1), true, accept), { wrapper }); await flush();
  await act(async () => { await hook.result.current.createComment("Original comment"); });
  expect(accept).not.toHaveBeenCalled();
  expect(hook.result.current.mutation.feedback).toMatchObject({ status: "failure", retryPolicy: "same-key", code: "CONTENT_COMMENT_AUTHORITY_MISMATCH" });
  includeOriginal = true; await act(async () => { await hook.result.current.mutation.retry(); });
  expect(methods().filter(method => method === "POST")).toHaveLength(1);
  expect(hook.result.current.mutation.feedback.status).toBe("success");
});

it("permits only one same-frame command and never automatically writes after background recovery", async () => {
  const delayed = deferred<Response>(), started = deferred<void>();
  fetcher.mockImplementationOnce(async () => { started.resolve(); return delayed.promise; });
  const hook = actions(); let task: Promise<unknown> | undefined;
  await act(async () => { const submit = hook.result.current.toggleLike; task = submit(); await submit(); await started.promise; });
  expect(fetcher).toHaveBeenCalledOnce(); const originalKey = keys()[0]; if (!originalKey) throw Error("Missing key");
  await act(async () => { AppState.currentState = "background"; for (const listener of nativeEvents.activity) listener("background"); });
  await act(async () => { await task; });
  const hidden = hook.result.current.mutation.retry;
  await act(async () => { AppState.currentState = "active"; for (const listener of nativeEvents.activity) listener("active"); });
  await act(async () => { await hidden(); }); expect(fetcher).toHaveBeenCalledOnce();
  fetcher.mockImplementation(successful);
  await act(async () => { await hook.result.current.mutation.retry(); delayed.resolve(response({ kind: "like", active: true }, 200, originalKey)); });
  expect(methods()).toEqual(["PUT", "PUT", "GET"]); expect(keys()).toEqual([originalKey, originalKey]);
});

it("rejects an old effective execute callback after a successful scope is hidden and revealed", async () => {
  const committed = vi.fn<(value: ReturnType<typeof usePublicContentActions>) => void>(), never = new Promise<never>(() => undefined);
  function Consumer({ suspended }: { suspended: boolean }) {
    const value = usePublicContentActions(decodePublicContent(wire()), accept);
    useLayoutEffect(() => { committed(value); }, [value]);
    if (suspended) throw never;
    return null;
  }
  const tree = (suspended: boolean) => <StrictMode><Suspense fallback={<span>Hidden</span>}><Consumer suspended={suspended} /></Suspense></StrictMode>;
  const view = render(tree(false)), current = () => { const value = committed.mock.lastCall?.[0]; if (!value) throw Error("No live controller"); return value; };
  fetcher.mockImplementation(successful); await act(async () => { await current().toggleLike(); });
  const old = current().toggleLike;
  view.rerender(tree(true)); view.rerender(tree(false)); await flush();
  await act(async () => { await old(); }); expect(keys()).toHaveLength(1);
  await act(async () => { await current().toggleLike(); }); expect(keys()).toHaveLength(2);
});

it("does not let an old finally clear the next account's active command", async () => {
  const old = deferred<Response>(), next = deferred<Response>(), firstStarted = deferred<void>(), nextStarted = deferred<void>();
  fetcher.mockImplementationOnce(async () => { firstStarted.resolve(); return old.promise; })
    .mockImplementationOnce(async () => { nextStarted.resolve(); return next.promise; });
  const hook = actions(); let oldTask: Promise<unknown> | undefined, nextTask: Promise<unknown> | undefined;
  await act(async () => { oldTask = hook.result.current.toggleLike(); await firstStarted.promise; });
  activeBinding = "synthetic-public-interaction-B"; hook.rerender({ contentId: id(1) });
  await act(async () => { nextTask = hook.result.current.toggleLike(); await nextStarted.promise; });
  await act(async () => { old.resolve(rejected(409)); await oldTask; });
  expect(hook.result.current.mutation.busy).toBe(true);
  await act(async () => { await hook.result.current.toggleLike(); }); expect(keys()).toHaveLength(2);
  const nextKey = keys()[1]; if (!nextKey) throw Error("Missing next key");
  fetcher.mockImplementation(successful);
  await act(async () => { next.resolve(response({ kind: "like", active: true }, 200, nextKey)); await nextTask; });
  expect(hook.result.current.mutation.feedback.status).toBe("success");
});

it("never follows an unmounted write with an authoritative request", async () => {
  const delayed = deferred<Response>(), started = deferred<void>();
  fetcher.mockImplementationOnce(async () => { started.resolve(); return delayed.promise; });
  const hook = actions(); let task: Promise<unknown> | undefined;
  await act(async () => { task = hook.result.current.toggleLike(); await started.promise; });
  const key = keys()[0]; if (!key) throw Error("Missing key"); hook.unmount();
  await act(async () => { delayed.resolve(response({ kind: "like", active: true }, 200, key)); await task; });
  expect(methods()).toEqual(["PUT"]); expect(accept).not.toHaveBeenCalled();
});

it("keeps an unknown command after authentication refusal while exposing sign-in feedback", async () => {
  const hook = actions(); await act(async () => { await hook.result.current.toggleLike(); });
  const originalKey = keys()[0]; fetcher.mockImplementationOnce(async () => rejected(401));
  await act(async () => { await hook.result.current.mutation.retry(); });
  expect(hook.result.current.mutation.feedback).toMatchObject({ status: "failure", retryPolicy: "sign-in" });
  const before = fetcher.mock.calls.length;
  await act(async () => { hook.result.current.mutation.reset(); await hook.result.current.toggleSave(); });
  expect(fetcher).toHaveBeenCalledTimes(before);
  fetcher.mockImplementation(successful); await act(async () => { await hook.result.current.mutation.retry(); });
  expect(keys()).toEqual([originalKey, originalKey, originalKey]);
});

it("preserves a verified receipt across focus loss and explicitly resumes only its authority GET", async () => {
  fetcher.mockImplementationOnce(successful); const hook = actions();
  await act(async () => { await hook.result.current.toggleLike(); });
  focused = false; hook.rerender({ contentId: id(1) }); focused = true; hook.rerender({ contentId: id(1) });
  expect(methods()).toEqual(["PUT", "GET"]);
  fetcher.mockImplementation(successful); await act(async () => { await hook.result.current.mutation.retry(); });
  expect(methods()).toEqual(["PUT", "GET", "GET"]); expect(hook.result.current.mutation.feedback.status).toBe("success");
});

it("restores same-key recovery after the comment login action's close-and-reopen visibility boundary", async () => {
  let writeMode: "unknown" | "unauthorized" | "confirmed" = "unknown";
  fetcher.mockImplementation(async (url, options) => {
    if (options?.method === "POST") {
      if (writeMode === "unknown") throw new TypeError("Synthetic uncertain comment");
      return writeMode === "unauthorized" ? rejected(401) : response(comment(), 201, keyFrom(options));
    }
    return response(new URL(String(url)).pathname.endsWith("/comments") ? { items: [comment()], next_cursor: null } : wire());
  });
  const hook = renderHook(({ visible }) => usePublicContentComments(id(1), visible, accept), { initialProps: { visible: true }, wrapper }); await flush();
  await act(async () => { await hook.result.current.createComment("Original comment"); });
  const originalKey = keys()[0]; writeMode = "unauthorized";
  await act(async () => { await hook.result.current.mutation.retry(); });
  expect(hook.result.current.mutation.feedback).toMatchObject({ status: "failure", retryPolicy: "sign-in" });
  // PublicContentCommentsSheet closes before invoking its login action. This
  // models that real visibility transition, not a complete login UI/device flow.
  hook.rerender({ visible: false }); hook.rerender({ visible: true }); await flush();
  expect(hook.result.current.mutation.feedback).toMatchObject({ status: "failure", retryPolicy: "same-key" });
  expect(keys()).toEqual([originalKey, originalKey]); writeMode = "confirmed";
  await act(async () => { await hook.result.current.mutation.retry(); });
  expect(keys()).toEqual([originalKey, originalKey, originalKey]);
  expect(hook.result.current.mutation.feedback.status).toBe("success");
});

it("discards an old unauthorized pending command when successful sign-in installs a new binding", async () => {
  const hook = actions(); await act(async () => { await hook.result.current.toggleLike(); });
  fetcher.mockImplementationOnce(async () => rejected(401));
  await act(async () => { await hook.result.current.mutation.retry(); });
  const oldRetry = hook.result.current.mutation.retry, originalKey = keys()[0];
  expect(hook.result.current.mutation.feedback).toMatchObject({ retryPolicy: "sign-in" });
  // mobileOidcAdapter's successful sign-in uses its new request.state binding.
  // This assertion covers controller isolation at that boundary, not native OIDC.
  activeBinding = "synthetic-public-interaction-new-login"; hook.rerender({ contentId: id(1) });
  expect(hook.result.current.mutation.feedback.status).toBe("idle");
  await act(async () => { await oldRetry(); }); expect(keys()).toEqual([originalKey, originalKey]);
  fetcher.mockImplementation(successful); await act(async () => { await hook.result.current.toggleLike(); });
  expect(keys()).toHaveLength(3); expect(keys()[2]).not.toBe(originalKey);
  expect(hook.result.current.mutation.feedback.status).toBe("success");
});
