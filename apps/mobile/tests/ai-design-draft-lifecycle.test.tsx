import { StrictMode, Suspense, startTransition, useLayoutEffect, type ReactNode } from "react";
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MobileApiRequestOptions } from "../src/platform/network/apiClient";
import { AppState, nativeEvents } from "./native-test-boundary";

const transport = vi.hoisted(() => ({ request: vi.fn(), requestWithMetadata: vi.fn() }));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: transport }));
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus";
import { useAiDesignDraft } from "../src/features/create/useAiDesignDraft";

const accountA = "synthetic-draft-account-A", accountB = "synthetic-draft-account-B";
const id = "80000000-0000-4000-8000-000000000023", time = "2026-09-06T00:00:00.000Z";
const input = { template: { title: "测试作品", productType: "服装" }, manufacturingProfile: { fabric: "cotton" } };
const session = (version = 1) => ({ sessionId: id, currentStage: "intent", status: "active", ...input, intent: {}, strategies: [], finalDesign: {}, generationJob: null, version, createdAt: time, updatedAt: time });
const metadata = (data: unknown, options?: MobileApiRequestOptions, status = 200) => ({ data, status,
  clientRequestId: "synthetic-client", requestId: "synthetic-server", traceId: "synthetic-trace",
  idempotencyKey: options?.idempotencyKey ?? null, idempotencyReplayed: options?.idempotencyKey ? false : null });
type Draft = ReturnType<typeof useAiDesignDraft>;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(accept => { resolve = accept; });
  return { promise, resolve };
}
const flush = async () => { await act(async () => { for (let turn = 0; turn < 50; turn++) await Promise.resolve(); }); };
const posts = () => transport.requestWithMetadata.mock.calls.filter(([, options]) => options?.method === "POST");
const lookups = () => transport.requestWithMetadata.mock.calls.filter(([path]) => path.includes("/by-idempotency/"));
let focused = true;
function Focus({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value={focused}>{children}</ScreenFocusContext.Provider>; }
function activity(state: "active" | "background") {
  act(() => { AppState.currentState = state; nativeEvents.activity.forEach(listener => listener(state)); });
}
beforeEach(() => { focused = true; AppState.currentState = "active"; transport.request.mockReset(); transport.requestWithMetadata.mockReset(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function pendingCreation() {
  const write = deferred<ReturnType<typeof metadata>>();
  transport.requestWithMetadata.mockImplementation((path: string, options?: MobileApiRequestOptions) => {
    if (options?.method === "POST") return write.promise;
    return Promise.resolve(metadata({ idempotencyKey: path.split("/").at(-1), session: session() }));
  });
  transport.request.mockResolvedValue(session());
  return write;
}
const blockedOperations: readonly [string, (draft: Draft) => ReturnType<Draft["refresh"]>][] = [
  ["create", draft => draft.createDraft(input)], ["restore", draft => draft.restore(id)],
  ["intent", draft => draft.saveIntent("重复保存")], ["refresh", draft => draft.refresh()],
  ["retry", draft => draft.retryUnconfirmed()], ["lookup", draft => draft.readUnconfirmedCreation()],
];

it.each(blockedOperations)("retains the real creation in flight when a second %s is blocked before a fast focus return", async (_name, blocked) => {
  pendingCreation();
  const hook = renderHook(() => useAiDesignDraft(accountA), { wrapper: Focus });
  let first: ReturnType<Draft["createDraft"]>;
  act(() => { first = hook.result.current.createDraft(input); }); await flush();
  const key = hook.result.current.state.pending?.key;
  expect(key).toBeTruthy(); expect(posts()).toHaveLength(1);
  let second: ReturnType<Draft["refresh"]>;
  act(() => { second = blocked(hook.result.current); });
  expect(await second).toBe("blocked");
  focused = false; hook.rerender(); focused = true; hook.rerender(); await flush(); await first;
  expect(lookups()).toHaveLength(1);
  expect(lookups()[0]![0]).toContain(`/by-idempotency/${key}`);
  expect(posts()).toHaveLength(1);
  expect(hook.result.current.state).toMatchObject({ phase: "ready", sessionId: id, pending: null, lastResolution: "creation-lookup-verified" });
});

it("waits for the real pending write across an immediate background/foreground pair", async () => {
  pendingCreation();
  const hook = renderHook(() => useAiDesignDraft(accountA), { wrapper: Focus });
  act(() => { void hook.result.current.createDraft(input); }); await flush();
  act(() => { void hook.result.current.refresh(); });
  activity("background"); activity("active"); await flush();
  expect(lookups()).toHaveLength(1); expect(posts()).toHaveLength(1);
  expect(hook.result.current.state.phase).toBe("ready");
});

it("rereads a restored session after a blocked operation and immediate focus return", async () => {
  transport.request.mockImplementationOnce(() => new Promise(() => undefined)).mockResolvedValue(session());
  const hook = renderHook(() => useAiDesignDraft(accountA), { wrapper: Focus });
  act(() => { void hook.result.current.restore(id); }); await flush();
  act(() => { void hook.result.current.saveIntent("busy read"); });
  focused = false; hook.rerender(); focused = true; hook.rerender(); await flush();
  expect(transport.request).toHaveBeenCalledTimes(2);
  expect(hook.result.current.state).toMatchObject({ phase: "ready", sessionId: id });
  expect(transport.requestWithMetadata).not.toHaveBeenCalled();
});

it("rereads authority after an interrupted intent without automatically replaying the intent", async () => {
  transport.request.mockResolvedValue(session());
  transport.requestWithMetadata.mockImplementation(() => new Promise(() => undefined));
  const hook = renderHook(() => useAiDesignDraft(accountA), { wrapper: Focus });
  await act(async () => { await hook.result.current.restore(id); });
  act(() => { void hook.result.current.saveIntent("保留原设计要求"); }); await flush();
  const key = hook.result.current.state.pending?.key;
  act(() => { void hook.result.current.restore(id); });
  focused = false; hook.rerender(); focused = true; hook.rerender(); await flush();
  expect(transport.request).toHaveBeenCalledTimes(2); expect(posts()).toHaveLength(1);
  expect(hook.result.current.state.pending).toMatchObject({ operation: "intent", key });
  expect(hook.result.current.state.phase).toBe("unconfirmed");
});

it("continues waiting when a valid explicit read starts as the old operation settles", async () => {
  const explicitRead = deferred<ReturnType<typeof session>>();
  transport.request.mockImplementationOnce(() => new Promise(() => undefined)).mockImplementationOnce(() => explicitRead.promise).mockResolvedValue(session(3));
  const hook = renderHook(() => useAiDesignDraft(accountA), { wrapper: Focus });
  let first: ReturnType<Draft["restore"]>;
  act(() => { first = hook.result.current.restore(id); }); await flush();
  void first!.then(() => hook.result.current.refresh());
  focused = false; hook.rerender(); focused = true; hook.rerender(); await flush();
  expect(transport.request).toHaveBeenCalledTimes(2);
  await act(async () => explicitRead.resolve(session(2))); await flush();
  expect(transport.request).toHaveBeenCalledTimes(3);
  expect(hook.result.current.state.session?.version).toBe(3);
  expect(transport.requestWithMetadata).not.toHaveBeenCalled();
});

it.each(["blur", "account", "unmount"] as const)("cancels the old resume wait after a second %s", async change => {
  pendingCreation();
  const hook = renderHook(({ owner }) => useAiDesignDraft(owner), { initialProps: { owner: accountA }, wrapper: Focus });
  act(() => { void hook.result.current.createDraft(input); }); await flush();
  const key = hook.result.current.state.pending?.key, old = hook.result.current;
  focused = false; hook.rerender({ owner: accountA }); focused = true; hook.rerender({ owner: accountA });
  if (change === "blur") { focused = false; hook.rerender({ owner: accountA }); }
  else if (change === "account") { hook.rerender({ owner: accountB }); hook.rerender({ owner: accountA }); }
  else hook.unmount();
  await flush();
  expect(lookups()).toHaveLength(0); expect(posts()).toHaveLength(1);
  act(() => { void old.refresh(); void old.retryUnconfirmed(); }); await flush();
  expect(lookups()).toHaveLength(0); expect(posts()).toHaveLength(1);
  if (change === "blur") {
    expect(hook.result.current.state.pending?.key).toBe(key);
    focused = true; hook.rerender({ owner: accountA }); await flush();
    expect(lookups()).toHaveLength(1); expect(hook.result.current.state.phase).toBe("ready");
  } else if (change === "account") expect(hook.result.current.state.sessionId).toBeNull();
});

it("restarts an interrupted automatic lookup on the next return without replaying a POST", async () => {
  const firstLookup = deferred<ReturnType<typeof metadata>>();
  transport.requestWithMetadata.mockRejectedValueOnce(Error("synthetic lost receipt"))
    .mockImplementationOnce(() => firstLookup.promise)
    .mockImplementation((path: string) => Promise.resolve(metadata({ idempotencyKey: path.split("/").at(-1), session: session() })));
  const hook = renderHook(() => useAiDesignDraft(accountA), { wrapper: Focus });
  await act(async () => { await hook.result.current.createDraft(input); });
  const key = hook.result.current.state.pending?.key;
  focused = false; hook.rerender(); focused = true; hook.rerender(); await flush();
  expect(lookups()).toHaveLength(1);
  focused = false; hook.rerender(); focused = true; hook.rerender(); await flush();
  expect(lookups()).toHaveLength(2); expect(posts()).toHaveLength(1);
  expect(lookups().every(([path]) => path.endsWith(key))).toBe(true);
  expect(hook.result.current.state.phase).toBe("ready");
  await act(async () => firstLookup.resolve(metadata({ idempotencyKey: "wrong", session: session(9) })));
  expect(hook.result.current.state.session?.version).toBe(1);
});

it("keeps an unverified creation pending and retries only on explicit action with the original key", async () => {
  pendingCreation();
  const hook = renderHook(() => useAiDesignDraft(accountA), { wrapper: Focus });
  act(() => { void hook.result.current.createDraft(input); }); await flush();
  const key = hook.result.current.state.pending?.key;
  transport.requestWithMetadata.mockResolvedValue(metadata({ idempotencyKey: "wrong", session: session() }));
  focused = false; hook.rerender(); focused = true; hook.rerender(); await flush();
  expect(hook.result.current.state.phase).toBe("unconfirmed"); expect(hook.result.current.state.pending?.key).toBe(key);
  expect(posts()).toHaveLength(1); expect(lookups()).toHaveLength(1);
  transport.requestWithMetadata.mockImplementation((_path: string, options?: MobileApiRequestOptions) => Promise.resolve(metadata(session(), options, 201)));
  await act(async () => { await hook.result.current.retryUnconfirmed(); });
  expect(posts()).toHaveLength(2); expect(posts()[1]![1].idempotencyKey).toBe(key);
  expect(hook.result.current.state.phase).toBe("ready");
});

it("does not mount-write under StrictMode and keeps initial unbound callbacks inert", async () => {
  const observed = vi.fn<(value: Draft) => void>();
  transport.request.mockResolvedValue(session());
  transport.requestWithMetadata.mockImplementation((_path: string, options?: MobileApiRequestOptions) => Promise.resolve(metadata(session(), options, 201)));
  const hook = renderHook(() => {
    const draft = useAiDesignDraft(accountA);
    useLayoutEffect(() => { observed(draft); }, [draft]);
    return draft;
  }, { wrapper: ({ children }) => <StrictMode><Focus>{children}</Focus></StrictMode> });
  expect(transport.requestWithMetadata).not.toHaveBeenCalled(); expect(transport.request).not.toHaveBeenCalled();
  act(() => { void observed.mock.calls[0]![0].createDraft(input); }); await flush();
  expect(transport.requestWithMetadata).not.toHaveBeenCalled();
  await act(async () => { await hook.result.current.createDraft(input); });
  expect(posts()).toHaveLength(1); expect(hook.result.current.state.phase).toBe("ready");
});

it("does not let a completed controller's callbacks affect a same-account remount's pending creation", async () => {
  transport.request.mockResolvedValue(session());
  transport.requestWithMetadata.mockImplementation((_path: string, options?: MobileApiRequestOptions) => Promise.resolve(metadata(session(), options, 201)));
  const first = renderHook(() => useAiDesignDraft(accountA), { wrapper: Focus });
  await act(async () => { await first.result.current.createDraft(input); });
  expect(first.result.current.state).toMatchObject({ phase: "ready", sessionId: id });
  const old = first.result.current;
  first.unmount();
  const newWrite = deferred<ReturnType<typeof metadata>>(), newId = "80000000-0000-4000-8000-000000000024";
  const newSession = { ...session(), sessionId: newId };
  transport.request.mockResolvedValue(newSession);
  transport.requestWithMetadata.mockImplementation(() => newWrite.promise);
  const second = renderHook(() => useAiDesignDraft(accountA), { wrapper: Focus });
  expect(second.result.current.state.sessionId).toBeNull();
  act(() => { void second.result.current.createDraft(input); }); await flush();
  const newKey = second.result.current.state.pending?.key;
  const writes = posts().length, reads = transport.request.mock.calls.length;
  await act(async () => { await old.refresh(); await old.retryUnconfirmed(); await old.createDraft(input); await old.saveIntent("old controller"); });
  expect(old.useLatestVersion()).toBe(false);
  expect(posts()).toHaveLength(writes); expect(transport.request).toHaveBeenCalledTimes(reads);
  expect(second.result.current.state).toMatchObject({ phase: "writing", sessionId: null, pending: { key: newKey } });
  await act(async () => newWrite.resolve(metadata(newSession, posts().at(-1)![1], 201))); await flush();
  expect(second.result.current.state).toMatchObject({ phase: "ready", sessionId: newId, pending: null });
});

it("does not let a suspended account replacement disturb the current draft's authority", async () => {
  const pending = pendingCreation(), blocked = new Promise<never>(() => undefined);
  const observed = vi.fn<(owner: string, value: Draft) => void>();
  const current = () => observed.mock.calls.findLast(([owner]) => owner === accountA)![1];
  function Probe({ owner }: { owner: string }) {
    const draft = useAiDesignDraft(owner); observed(owner, draft);
    if (owner === accountB) throw blocked;
    return <div data-testid="session">{draft.state.sessionId ?? "empty"}</div>;
  }
  const tree = (owner: string) => <Suspense fallback={<div>replacement pending</div>}><Focus><Probe owner={owner} /></Focus></Suspense>;
  const view = render(tree(accountA));
  act(() => { void current().createDraft(input); }); await flush();
  act(() => startTransition(() => view.rerender(tree(accountB))));
  const uncommitted = observed.mock.calls.findLast(([owner]) => owner === accountB)![1];
  act(() => { void uncommitted.createDraft(input); });
  expect(posts()).toHaveLength(1);
  await act(async () => pending.resolve(metadata(session(), posts()[0]![1], 201))); await flush();
  await waitFor(() => expect(view.getByTestId("session").textContent).toBe(id));
  expect(transport.request).toHaveBeenCalledTimes(1); expect(posts()).toHaveLength(1);
  act(() => startTransition(() => view.rerender(tree(accountA)))); await flush();
  expect(current().state.phase).toBe("ready");
});
