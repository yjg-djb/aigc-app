import { StrictMode, Suspense, startTransition, useLayoutEffect, type ReactNode } from "react";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMobileApiClient, type MobileApiClient, type MobileApiRequestOptions } from "../src/platform/network/apiClient";
import { AppState, nativeEvents } from "./native-test-boundary";

const boundary = vi.hoisted((): { client: MobileApiClient | null } => ({ client: null }));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: {
  request<T>(path: string, options?: MobileApiRequestOptions) { if (!boundary.client) throw Error("Missing client"); return boundary.client.request<T>(path, options); },
  requestWithMetadata<T>(path: string, options?: MobileApiRequestOptions) { if (!boundary.client) throw Error("Missing client"); return boundary.client.requestWithMetadata<T>(path, options); },
} }));
vi.mock("../src/platform/auth/MobileSessionProvider", () => ({ useMobileSession: () => ({ status: "authenticated", sessionBinding: activeBinding }) }));
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus";
import { useOwnedContentMutationController } from "../src/features/publication/useOwnedContentMutationController";

const id = (n: number) => `99000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const binding = "synthetic-publication-A";
let activeBinding = binding;
let focused = true;
const fetcher = vi.fn<typeof fetch>();
const acceptAuthority = vi.fn(), refreshAuthority = vi.fn();
const withdraw = { creationId: id(1), expectedVersion: 2, reason: "Synthetic withdrawal" };
beforeEach(() => {
  activeBinding = binding;
  focused = true; AppState.currentState = "active"; acceptAuthority.mockReset(); refreshAuthority.mockReset();
  fetcher.mockReset().mockRejectedValue(new TypeError("Synthetic uncertain transport"));
  boundary.client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 12000 },
    metadata: { platform: "ios", version: "synthetic-phase30" }, sessionProvider: {
      readAccessSession: async () => ({ accessToken: `synthetic-token-${activeBinding}`, sessionBinding: activeBinding }), recoverAccessSession: async () => null,
    }, fetchImplementation: fetcher });
});
afterEach(() => { cleanup(); expect(nativeEvents.activity.size).toBe(0); });
function wrapper({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value={focused}>{children}</ScreenFocusContext.Provider>; }
function controller() { return renderHook(({ account }) => useOwnedContentMutationController({ sessionBinding: account, acceptAuthority, refreshAuthority }), { initialProps: { account: binding }, wrapper }); }
async function flush() { await act(async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); }); }
function keys() { return fetcher.mock.calls.map(([, options]) => new Headers(options?.headers).get("Idempotency-Key")); }
function deferred<T>() {
  let resolve: ((value: T) => void) | undefined;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve(value: T) { if (!resolve) throw Error("Missing deferred resolver"); resolve(value); } };
}
function wire() {
  return { id: withdraw.creationId, title: "Synthetic publication", body: "Body", kind: "scene",
    creation_status: "published", publication_status: "deleted", moderation_status: "active", visibility: "private",
    publication_version: 3, policy_decision: "allow", review_note: null as string | null, cover_asset_ref: null, video_asset_ref: null,
    related_product_ids: [], published_at: null as string | null, created_at: "2026-10-04T00:00:00.000Z", updated_at: "2026-10-05T00:00:00.000Z" };
}
function receipt(key: string, overrides: Partial<ReturnType<typeof wire>> = {}, status = 200) {
  return new Response(JSON.stringify({ ...wire(), ...overrides }),
  { status, headers: { "Content-Type": "application/json", "X-Request-Id": "synthetic-server", "X-Idempotency-Key": key, "X-Idempotency-Replayed": "false" } });
}

function failure(status: number) {
  return new Response(JSON.stringify({ code: "SYNTHETIC_REJECTED", message: "Synthetic rejected operation" }),
    { status, headers: { "Content-Type": "application/json", "X-Request-Id": "synthetic-rejection" } });
}

it("confirms a valid withdrawal only after a matching authoritative GET", async () => {
  fetcher.mockImplementation(async (_url, options) => receipt(new Headers(options?.headers).get("Idempotency-Key") ?? ""));
  const hook = controller();
  await act(async () => { await hook.result.current.withdraw(withdraw); });
  expect(fetcher.mock.calls.map(([, options]) => options?.method)).toEqual(["DELETE", "GET"]);
  expect(hook.result.current).toMatchObject({ payloadLocked: false, feedback: { status: "success" } });
});

it("keeps an uncertain withdrawal's original key when another work is withdrawn before retry", async () => {
  const hook = controller(); await act(async () => { await hook.result.current.withdraw(withdraw); });
  expect(hook.result.current).toMatchObject({ payloadLocked: true, feedback: { status: "failure", retryPolicy: "same-key" } });
  const original = keys()[0]; expect(original).toBeTruthy();
  await act(async () => { await hook.result.current.withdraw({ ...withdraw, creationId: id(2) }); });
  expect(fetcher).toHaveBeenCalledTimes(1);
  await act(async () => { await hook.result.current.retry(); });
  expect(keys()).toEqual([original, original]);
  expect(fetcher.mock.calls.map(([input]) => new URL(input instanceof Request ? input.url : input.toString()).pathname))
    .toEqual([`/api/content/publications/${id(1)}`, `/api/content/publications/${id(1)}`]);
});

it("cannot dismiss an uncertain write and silently admit another publication command", async () => {
  const hook = controller(); await act(async () => { await hook.result.current.withdraw(withdraw); });
  const original = keys()[0];
  act(() => hook.result.current.reset());
  await act(async () => { await hook.result.current.createDraft({ title: "Other draft", body: "Synthetic body" }); });
  expect(fetcher).toHaveBeenCalledTimes(1); expect(hook.result.current.payloadLocked).toBe(true);
  await act(async () => { await hook.result.current.retry(); });
  expect(keys()).toEqual([original, original]);
});

it.each([false, true])("rejects old account-A write callbacks after switching account (returnToA=%s)", async returnToA => {
  const hook = controller(), staleWithdraw = hook.result.current.withdraw;
  activeBinding = "synthetic-publication-B"; hook.rerender({ account: activeBinding });
  if (returnToA) { activeBinding = binding; hook.rerender({ account: activeBinding }); }
  await act(async () => { await staleWithdraw(withdraw); });
  expect(fetcher).not.toHaveBeenCalled();
  expect(hook.result.current).toMatchObject({ payloadLocked: false, feedback: { status: "idle" } });
});

it("does not follow a previous account's valid write receipt with a GET using the new account credential", async () => {
  const delayed = deferred<Response>(), started = deferred<void>();
  fetcher.mockImplementationOnce(async () => { started.resolve(); return delayed.promise; });
  const hook = controller(); let pending: Promise<void> | undefined;
  await act(async () => { pending = hook.result.current.withdraw(withdraw); await started.promise; });
  const originalKey = keys()[0]; if (!originalKey) throw Error("Missing write key");
  activeBinding = "synthetic-publication-B"; hook.rerender({ account: activeBinding });
  await act(async () => { delayed.resolve(receipt(originalKey)); await pending; });
  expect(fetcher.mock.calls.map(([, options]) => options?.method)).toEqual(["DELETE"]);
  expect(hook.result.current).toMatchObject({ payloadLocked: false, feedback: { status: "idle" } });
});

it("does not follow an old visit's valid receipt with a GET after the account returns A-B-A", async () => {
  const delayed = deferred<Response>(), started = deferred<void>();
  fetcher.mockImplementationOnce(async () => { started.resolve(); return delayed.promise; });
  const hook = controller(); let pending: Promise<void> | undefined;
  await act(async () => { pending = hook.result.current.withdraw(withdraw); await started.promise; });
  const originalKey = keys()[0]; if (!originalKey) throw Error("Missing write key");
  activeBinding = "synthetic-publication-B"; hook.rerender({ account: activeBinding });
  activeBinding = binding; hook.rerender({ account: activeBinding });
  await act(async () => { delayed.resolve(receipt(originalKey)); await pending; });
  expect(fetcher.mock.calls.map(([, options]) => options?.method)).toEqual(["DELETE"]);
  expect(hook.result.current).toMatchObject({ payloadLocked: false, feedback: { status: "idle" } });
});

it("does not issue a receipt follow-up GET after the submitting controller unmounts", async () => {
  const delayed = deferred<Response>(), started = deferred<void>();
  fetcher.mockImplementationOnce(async () => { started.resolve(); return delayed.promise; });
  const hook = controller(); let pending: Promise<void> | undefined;
  await act(async () => { pending = hook.result.current.withdraw(withdraw); await started.promise; });
  const originalKey = keys()[0]; if (!originalKey) throw Error("Missing write key");
  hook.unmount();
  await act(async () => { delayed.resolve(receipt(originalKey)); await pending; });
  expect(fetcher.mock.calls.map(([, options]) => options?.method)).toEqual(["DELETE"]);
});

it("does not let a previous account's pending request block or clear the current account's uncertainty", async () => {
  const delayed = deferred<Response>(), started = deferred<void>();
  fetcher.mockImplementationOnce(async () => { started.resolve(); return delayed.promise; });
  const hook = controller(); let pending: Promise<void> | undefined;
  await act(async () => { pending = hook.result.current.withdraw(withdraw); await started.promise; });
  activeBinding = "synthetic-publication-B"; hook.rerender({ account: activeBinding });
  await act(async () => { await hook.result.current.withdraw({ ...withdraw, creationId: id(2) }); });
  const callsBeforeOldFinishes = fetcher.mock.calls.length;
  await act(async () => { delayed.resolve(new Response(JSON.stringify({ code: "SYNTHETIC_OLD_CONFLICT", message: "old" }),
    { status: 409, headers: { "Content-Type": "application/json" } })); await pending; });
  expect(callsBeforeOldFinishes).toBe(2);
  expect(hook.result.current).toMatchObject({ payloadLocked: true, feedback: { status: "failure", retryPolicy: "same-key" } });
  const previous = keys(); await act(async () => { await hook.result.current.retry(); });
  expect(keys()).toEqual([...previous, previous[1]]);
});

it("retries the immutable original withdrawal payload when the caller mutates its input object", async () => {
  const input = { ...withdraw }, hook = controller();
  await act(async () => { await hook.result.current.withdraw(input); });
  const originalKey = keys()[0];
  input.creationId = id(2); input.expectedVersion = 9; input.reason = "A later unrelated withdrawal";
  await act(async () => { await hook.result.current.retry(); });
  expect(keys()).toEqual([originalKey, originalKey]);
  expect(fetcher.mock.calls.map(([url]) => new URL(url instanceof Request ? url.url : url.toString()).pathname))
    .toEqual([`/api/content/publications/${id(1)}`, `/api/content/publications/${id(1)}`]);
  expect(fetcher.mock.calls.map(([, options]) => options?.body)).toEqual([
    JSON.stringify({ expected_version: 2, reason: withdraw.reason, idempotency_key: originalKey }),
    JSON.stringify({ expected_version: 2, reason: withdraw.reason, idempotency_key: originalKey }),
  ]);
});

it("retains a verified receipt and retries only GET when authority was temporarily unavailable", async () => {
  fetcher.mockImplementationOnce(async (_url, options) => receipt(new Headers(options?.headers).get("Idempotency-Key") ?? ""));
  const hook = controller(); await act(async () => { await hook.result.current.withdraw(withdraw); });
  expect(hook.result.current).toMatchObject({ payloadLocked: true, feedback: { status: "failure" } });
  fetcher.mockImplementation(async () => receipt(""));
  await act(async () => { await hook.result.current.retry(); });
  expect(fetcher.mock.calls.map(([, options]) => options?.method)).toEqual(["DELETE", "GET", "GET"]);
  expect(hook.result.current).toMatchObject({ payloadLocked: false, feedback: { status: "success" } });
});

it.each([403, 409])("does not discard a previously uncertain command after a later %s rejection", async status => {
  const hook = controller(); await act(async () => { await hook.result.current.withdraw(withdraw); });
  const originalKey = keys()[0];
  fetcher.mockImplementationOnce(async () => failure(status));
  await act(async () => { await hook.result.current.retry(); });
  expect(hook.result.current.payloadLocked).toBe(true);
  const callCount = fetcher.mock.calls.length;
  await act(async () => { await hook.result.current.withdraw({ ...withdraw, creationId: id(2) }); });
  expect(fetcher).toHaveBeenCalledTimes(callCount);
  await act(async () => { await hook.result.current.retry(); });
  const writeKeys = fetcher.mock.calls.filter(([, options]) => options?.method === "DELETE")
    .map(([, options]) => new Headers(options?.headers).get("Idempotency-Key"));
  expect(writeKeys).toEqual([originalKey, originalKey, originalKey]);
});

it("admits only one synchronous withdrawal and preserves its key", async () => {
  const delayed = deferred<Response>(), started = deferred<void>();
  fetcher.mockImplementationOnce(async () => { started.resolve(); return delayed.promise; });
  const hook = controller(); let first: Promise<void> | undefined;
  await act(async () => { const submit = hook.result.current.withdraw; first = submit(withdraw); await submit(withdraw); await started.promise; });
  expect(fetcher).toHaveBeenCalledTimes(1);
  const key = keys()[0]; if (!key) throw Error("Missing first key");
  await act(async () => { delayed.resolve(receipt(key)); await first; });
  expect(hook.result.current.payloadLocked).toBe(true);
  fetcher.mockImplementation(async () => receipt(""));
  await act(async () => { await hook.result.current.retry(); });
  expect(fetcher.mock.calls.map(([, options]) => options?.method)).toEqual(["DELETE", "GET", "GET"]);
});

it("allows a fresh operation after a definite first refusal while keeping the refusal visible", async () => {
  fetcher.mockImplementationOnce(async () => failure(403));
  const hook = controller(); await act(async () => { await hook.result.current.withdraw(withdraw); });
  expect(hook.result.current).toMatchObject({ payloadLocked: false, feedback: { status: "failure", retryPolicy: "none" } });
  await act(async () => { await hook.result.current.withdraw({ ...withdraw, creationId: id(2) }); });
  expect(fetcher).toHaveBeenCalledTimes(2); expect(keys()[1]).not.toBe(keys()[0]);
});

it("refreshes an initial version conflict through the same typed account without claiming write success", async () => {
  fetcher.mockImplementationOnce(async () => failure(409)).mockImplementationOnce(async () => receipt(""));
  const hook = controller(); await act(async () => { await hook.result.current.withdraw(withdraw); });
  expect(fetcher.mock.calls.map(([, options]) => options?.method)).toEqual(["DELETE", "GET"]);
  expect(acceptAuthority).toHaveBeenCalledOnce();
  expect(hook.result.current).toMatchObject({ payloadLocked: false, feedback: { status: "failure", retryPolicy: "refresh", authorityRefreshed: true } });
});

it.each([
  { name: "higher publication version", next: { publication_version: 4, title: "Later edit", updated_at: "2026-10-05T00:01:00.000Z" } },
  { name: "later moderation", next: { moderation_status: "hidden", updated_at: "2026-10-05T00:01:00.000Z" } },
])("releases the proved operation for verified $name with refreshed failure feedback", async ({ next }) => {
  fetcher.mockImplementationOnce(async (_url, options) => receipt(new Headers(options?.headers).get("Idempotency-Key") ?? ""))
    .mockImplementationOnce(async () => receipt("", next));
  const hook = controller(); await act(async () => { await hook.result.current.withdraw(withdraw); });
  expect(fetcher.mock.calls.map(([, options]) => options?.method)).toEqual(["DELETE", "GET"]);
  expect(acceptAuthority).toHaveBeenCalledOnce();
  expect(hook.result.current).toMatchObject({ payloadLocked: false, feedback: { status: "failure", code: "OWNED_CONTENT_AUTHORITY_ADVANCED", authorityRefreshed: true } });
  act(() => hook.result.current.reset()); expect(hook.result.current.feedback.status).toBe("idle");
});

it.each(["published", "rejected"])("accepts a same-version platform review reaching %s after a proved pending publication", async publicationStatus => {
  const input = { creationId: id(1), expectedVersion: 2, kind: "scene" as const, title: "Reviewed work", body: "Review me" };
  const original = { title: input.title, body: input.body, publication_status: "pending_review", visibility: "public", creation_status: "completed", policy_decision: "review" };
  fetcher.mockImplementationOnce(async (_url, options) => receipt(new Headers(options?.headers).get("Idempotency-Key") ?? "", original))
    .mockImplementationOnce(async () => receipt("", { ...original, publication_status: publicationStatus,
      creation_status: publicationStatus === "published" ? "published" : "completed", review_note: "Platform decision",
      published_at: publicationStatus === "published" ? "2026-10-05T00:01:00.000Z" : null, updated_at: "2026-10-05T00:01:00.000Z" }));
  const hook = controller(); await act(async () => { await hook.result.current.publish(input); });
  expect(fetcher.mock.calls.map(([, options]) => options?.method)).toEqual(["PATCH", "GET"]);
  expect(hook.result.current).toMatchObject({ payloadLocked: false, feedback: { status: "failure", authorityRefreshed: true } });
});

it.each([
  { name: "older version", next: { publication_version: 2 } },
  { name: "same-version changed content", next: { title: "Contradictory edit", updated_at: "2026-10-05T00:01:00.000Z" } },
  { name: "same-version resurrection", next: { publication_status: "published", visibility: "public", published_at: "2026-10-05T00:01:00.000Z", updated_at: "2026-10-05T00:01:00.000Z" } },
  { name: "same timestamp conflicting moderation", next: { moderation_status: "hidden" } },
])("keeps the exact receipt locked for $name and restores using GET only", async ({ next }) => {
  fetcher.mockImplementationOnce(async (_url, options) => receipt(new Headers(options?.headers).get("Idempotency-Key") ?? ""))
    .mockImplementationOnce(async () => receipt("", next));
  const hook = controller(); await act(async () => { await hook.result.current.withdraw(withdraw); });
  expect(hook.result.current).toMatchObject({ payloadLocked: true, feedback: { status: "failure", retryPolicy: "same-key" } });
  expect(acceptAuthority).not.toHaveBeenCalled();
  fetcher.mockImplementationOnce(async () => receipt(""));
  await act(async () => { await hook.result.current.retry(); });
  expect(fetcher.mock.calls.map(([, options]) => options?.method)).toEqual(["DELETE", "GET", "GET"]);
  expect(hook.result.current).toMatchObject({ payloadLocked: false, feedback: { status: "success" } });
});

it("does not treat an ADVANCED error code without a valid receipt as authority proof", async () => {
  const hook = controller(); await act(async () => { await hook.result.current.withdraw(withdraw); });
  fetcher.mockImplementationOnce(async () => new Response(JSON.stringify({ code: "OWNED_CONTENT_AUTHORITY_ADVANCED", message: "Synthetic refusal" }),
    { status: 409, headers: { "Content-Type": "application/json" } }));
  await act(async () => { await hook.result.current.retry(); });
  expect(hook.result.current.payloadLocked).toBe(true);
  expect(fetcher.mock.calls.map(([, options]) => options?.method)).toEqual(["DELETE", "DELETE"]);
  expect(acceptAuthority).not.toHaveBeenCalled();
});

it("rejects a cross-key receipt and explicitly retries the unchanged original key", async () => {
  fetcher.mockImplementationOnce(async () => receipt(id(50)));
  const hook = controller(); await act(async () => { await hook.result.current.withdraw(withdraw); });
  expect(fetcher).toHaveBeenCalledTimes(1); expect(hook.result.current.payloadLocked).toBe(true);
  await act(async () => { await hook.result.current.retry(); });
  expect(keys()[1]).toBe(keys()[0]); expect(acceptAuthority).not.toHaveBeenCalled();
});

it("retains the original uncertain intent across focus loss, never auto-writes, and rejects old visibility callbacks", async () => {
  const hook = controller(); await act(async () => { await hook.result.current.withdraw(withdraw); });
  const oldRetry = hook.result.current.retry, originalKey = keys()[0];
  focused = false; hook.rerender({ account: binding }); await flush();
  const hiddenWithdraw = hook.result.current.withdraw;
  focused = true; hook.rerender({ account: binding }); await flush();
  expect(fetcher).toHaveBeenCalledTimes(1);
  await act(async () => { await oldRetry(); await hiddenWithdraw({ ...withdraw, creationId: id(2) }); });
  expect(fetcher).toHaveBeenCalledTimes(1); expect(hook.result.current.payloadLocked).toBe(true);
  await act(async () => { await hook.result.current.retry(); });
  expect(keys()).toEqual([originalKey, originalKey]);
});

it("aborts observation on background while preserving the original intent for explicit foreground retry", async () => {
  const delayed = deferred<Response>(), started = deferred<void>();
  fetcher.mockImplementationOnce(async () => { started.resolve(); return delayed.promise; });
  const hook = controller(); let pending: Promise<void> | undefined;
  await act(async () => { pending = hook.result.current.withdraw(withdraw); await started.promise; });
  const originalKey = keys()[0]; if (!originalKey) throw Error("Missing original key");
  await act(async () => { AppState.currentState = "background"; for (const listener of nativeEvents.activity) listener("background"); });
  await act(async () => { await pending; });
  expect(hook.result.current.payloadLocked).toBe(true);
  await act(async () => { AppState.currentState = "active"; for (const listener of nativeEvents.activity) listener("active"); });
  expect(fetcher).toHaveBeenCalledTimes(1);
  fetcher.mockImplementation(async (_url, options) => receipt(new Headers(options?.headers).get("Idempotency-Key") ?? ""));
  await act(async () => { await hook.result.current.retry(); delayed.resolve(receipt(originalKey)); });
  expect(keys().filter(Boolean)).toEqual([originalKey, originalKey]);
  expect(fetcher.mock.calls.map(([, options]) => options?.method)).toEqual(["DELETE", "DELETE", "GET"]);
  expect(hook.result.current.feedback.status).toBe("success");
});

it("preserves the pending operation across same-account Suspense hide/reveal without reviving the hidden lease", async () => {
  const committed = vi.fn<(value: ReturnType<typeof useOwnedContentMutationController>) => void>();
  const never = new Promise<never>(() => undefined);
  function Consumer({ hidden }: { hidden: boolean }) {
    const value = useOwnedContentMutationController({ sessionBinding: binding, acceptAuthority, refreshAuthority });
    useLayoutEffect(() => { committed(value); }, [value]);
    if (hidden) throw never;
    return null;
  }
  const tree = (hidden: boolean) => <Suspense fallback={<span>Hidden</span>}><Consumer hidden={hidden} /></Suspense>;
  const view = render(tree(false));
  const current = () => { const value = committed.mock.lastCall?.[0]; if (!value) throw Error("Missing controller"); return value; };
  await act(async () => { await current().withdraw(withdraw); });
  const oldRetry = current().retry, originalKey = keys()[0];
  view.rerender(tree(true)); view.rerender(tree(false)); await flush();
  expect(current().payloadLocked).toBe(true);
  await act(async () => { await oldRetry(); }); expect(fetcher).toHaveBeenCalledTimes(1);
  await act(async () => { await current().retry(); }); expect(keys()).toEqual([originalKey, originalKey]);
});

it("does not adopt callbacks from an uncommitted account transition", async () => {
  const committed = vi.fn<(value: ReturnType<typeof useOwnedContentMutationController>) => void>();
  const attempted = vi.fn<(value: ReturnType<typeof useOwnedContentMutationController>) => void>();
  const never = new Promise<never>(() => undefined);
  function Consumer({ account, suspended }: { account: string; suspended: boolean }) {
    const value = useOwnedContentMutationController({ sessionBinding: account, acceptAuthority, refreshAuthority });
    useLayoutEffect(() => { committed(value); }, [value]);
    if (suspended) { attempted(value); throw never; }
    return null;
  }
  const tree = (account: string, suspended: boolean) => <StrictMode><Suspense fallback={<span>Waiting</span>}><Consumer account={account} suspended={suspended} /></Suspense></StrictMode>;
  const view = render(tree(binding, false));
  await act(async () => { startTransition(() => view.rerender(tree("synthetic-publication-B", true))); });
  const staged = () => { const value = attempted.mock.lastCall?.[0]; if (!value) throw Error("Expected suspended render"); return value; };
  const live = () => { const value = committed.mock.lastCall?.[0]; if (!value) throw Error("Expected committed render"); return value; };
  await act(async () => { await staged().withdraw(withdraw); }); expect(fetcher).not.toHaveBeenCalled();
  await act(async () => { await live().withdraw(withdraw); });
  expect(fetcher).toHaveBeenCalledTimes(1); expect(keys()[0]).toBeTruthy();
});
