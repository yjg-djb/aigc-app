import { StrictMode, Suspense, startTransition, useLayoutEffect, useState, type ReactNode } from "react";
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMobileApiClient, type MobileApiClient, type MobileApiRequestOptions } from "../src/platform/network/apiClient";
import { AppState, nativeEvents } from "./native-test-boundary";

const boundary = vi.hoisted((): { client: MobileApiClient | null } => ({ client: null }));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: {
  request<T>(path: string, options?: MobileApiRequestOptions) {
    if (!boundary.client) throw Error("Missing synthetic API client");
    return boundary.client.request<T>(path, options);
  },
  requestWithMetadata<T>(path: string, options?: MobileApiRequestOptions) {
    if (!boundary.client) throw Error("Missing synthetic API client");
    return boundary.client.requestWithMetadata<T>(path, options);
  },
} }));
// The controller, typed API client, cancellation and private-image stream decoder are real.
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus";
import { MessageGenerationScreen } from "../src/features/messages/MessageGenerationScreen.tsx";
import { useAiPrivateResult } from "../src/features/create/useAiPrivateResult";

type Preview = ReturnType<typeof useAiPrivateResult>;
type ScopeProps = { binding: string; id: string };
const accountA = "synthetic-private-account-A", accountB = "synthetic-private-account-B";
const idA = "94000000-0000-4000-8000-000000000001", idB = "94000000-0000-4000-8000-000000000002";
const fetcher = vi.fn<typeof fetch>();
let focused = true, sessionBinding = accountA;
const readAccessSession = vi.fn(async () => ({ accessToken: "synthetic-token", sessionBinding }));
const recoverAccessSession = vi.fn(async () => null);
function wrapper({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value={focused}>{children}</ScreenFocusContext.Provider>; }
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
function imageResponse(marker = 1, lifetime = 120_000) {
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, marker]);
  return new Response(bytes, { status: 200, headers: { "Content-Type": "image/png", "Content-Length": String(bytes.length),
    "Cache-Control": "private, no-store", "X-AI-Result-Expires-At": new Date(Date.now() + lifetime).toISOString(), "X-Request-Id": "synthetic-preview-request" } });
}
const flush = async () => { await act(async () => { for (let i = 0; i < 100; i++) await Promise.resolve(); }); };
function calls(method: "GET" | "DELETE") { return fetcher.mock.calls.filter(([, options]) => options?.method === method); }
function requestOptions(index: number) {
  const options = fetcher.mock.calls[index]?.[1];
  if (!options) throw Error(`Missing synthetic request ${index}`);
  return options;
}
function setForeground(active: boolean) {
  act(() => { AppState.currentState = active ? "active" : "background"; for (const callback of nativeEvents.activity) callback(AppState.currentState); });
}
const initialProps: ScopeProps = { binding: accountA, id: idA };
function mount() { return renderHook(({ binding, id }: ScopeProps) => useAiPrivateResult(binding, id), { initialProps, wrapper }); }
beforeEach(() => {
  focused = true; AppState.currentState = "active"; sessionBinding = accountA;
  readAccessSession.mockClear(); recoverAccessSession.mockClear();
  fetcher.mockReset().mockImplementation(async (_input, options) => options?.method === "DELETE" ? new Response(null, { status: 204 }) : imageResponse());
  boundary.client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.invalid", timeoutMs: 12_000 },
    metadata: { platform: "ios", version: "synthetic" }, sessionProvider: { readAccessSession, recoverAccessSession },
    fetchImplementation: fetcher, privateImageFetchImplementation: fetcher });
});
afterEach(async () => { cleanup(); await flush(); expect(nativeEvents.activity.size).toBe(0); if (vi.isFakeTimers()) expect(vi.getTimerCount()).toBe(0); vi.useRealTimers(); });

it("does not let a loaded old account callback load the current account's different result", async () => {
  const hook = mount(); act(() => hook.result.current.load()); await flush(); expect(hook.result.current.state.phase).toBe("ready");
  const old = hook.result.current; sessionBinding = accountB; hook.rerender({ binding: accountB, id: idB });
  act(old.load); await flush(); expect(calls("GET")).toHaveLength(1); expect(hook.result.current.state.phase).toBe("idle");
});

it("does not let an old confirmed remove delete a currently confirmed different result", async () => {
  const hook = mount(); act(() => hook.result.current.askRemoval()); expect(hook.result.current.state.phase).toBe("confirming");
  const old = hook.result.current; sessionBinding = accountB; hook.rerender({ binding: accountB, id: idB });
  act(() => hook.result.current.askRemoval()); expect(hook.result.current.state.phase).toBe("confirming");
  act(old.remove); await flush(); expect(calls("DELETE")).toHaveLength(0); expect(hook.result.current.state.phase).toBe("confirming");
});

it("does not let old askRemoval replace a different result's loaded preview", async () => {
  const hook = mount(); act(() => hook.result.current.load()); await flush(); const old = hook.result.current;
  hook.rerender({ binding: accountA, id: idB }); act(() => hook.result.current.load()); await flush(); const current = hook.result.current.state;
  expect(current.phase).toBe("ready"); act(old.askRemoval); expect(hook.result.current.state).toBe(current);
});

it("does not let old cancelRemoval dismiss the current result's confirmation", () => {
  const hook = mount(); act(() => hook.result.current.askRemoval()); const old = hook.result.current;
  hook.rerender({ binding: accountA, id: idB }); act(() => hook.result.current.askRemoval()); const current = hook.result.current.state;
  expect(current.phase).toBe("confirming"); act(old.cancelRemoval); expect(hook.result.current.state).toBe(current);
});

it("does not let an old Image onError clear another result's loaded bytes", async () => {
  const hook = mount(); act(() => hook.result.current.load()); await flush(); const old = hook.result.current;
  fetcher.mockResolvedValueOnce(imageResponse(2)); hook.rerender({ binding: accountA, id: idB }); act(() => hook.result.current.load()); await flush();
  const current = hook.result.current.state; expect(current.phase).toBe("ready"); expect(current.dataUri).not.toBe(old.state.dataUri);
  act(old.imageFailed); expect(hook.result.current.state).toBe(current);
});

it("does not let a previous Image onError clear a reloaded preview of the same result", async () => {
  const hook = mount(); act(() => hook.result.current.load()); await flush(); const old = hook.result.current;
  focused = false; hook.rerender(initialProps); focused = true; hook.rerender(initialProps);
  fetcher.mockResolvedValueOnce(imageResponse(2)); act(() => hook.result.current.load()); await flush();
  const current = hook.result.current.state; expect(current.phase).toBe("ready"); expect(current.dataUri).not.toBe(old.state.dataUri);
  act(old.imageFailed); expect(hook.result.current.state).toBe(current);
});

it.each(["account", "result"] as const)("fences a real confirmed old scope after %s A-B-A", async kind => {
  const hook = mount(); act(() => hook.result.current.askRemoval()); const old = hook.result.current;
  expect(old.state.phase).toBe("confirming");
  sessionBinding = kind === "account" ? accountB : accountA;
  hook.rerender({ binding: sessionBinding, id: kind === "result" ? idB : idA });
  sessionBinding = accountA; hook.rerender(initialProps); expect(hook.result.current.state.phase).toBe("idle");
  act(old.load); await flush(); expect(calls("GET")).toHaveLength(0);
  act(() => hook.result.current.askRemoval()); const confirmation = hook.result.current.state;
  act(() => { old.remove(); old.cancelRemoval(); old.askRemoval(); }); await flush();
  expect(calls("DELETE")).toHaveLength(0); expect(hook.result.current.state).toBe(confirmation);
  act(() => hook.result.current.remove()); await flush();
  expect(calls("DELETE")).toHaveLength(1); expect(hook.result.current.state.phase).toBe("revoked");
});

it("keeps old callbacks inert after unmount and remount of the identical account/result", async () => {
  const first = mount(); act(() => first.result.current.load()); await flush(); const oldReady = first.result.current;
  act(() => first.result.current.askRemoval()); const oldConfirmation = first.result.current; first.unmount();
  const next = mount(); act(() => next.result.current.load()); await flush(); const ready = next.result.current.state;
  act(() => { oldReady.load(); oldReady.askRemoval(); oldReady.imageFailed(); }); await flush();
  expect(next.result.current.state).toBe(ready); expect(calls("GET")).toHaveLength(2);
  act(() => next.result.current.askRemoval()); const confirmation = next.result.current.state;
  act(() => { oldConfirmation.remove(); oldConfirmation.cancelRemoval(); }); await flush();
  expect(next.result.current.state).toBe(confirmation); expect(calls("DELETE")).toHaveLength(0);
});

it.each(["blur", "background"] as const)("clears preview bytes on %s and requires an explicit reload without reviving confirmation", async reason => {
  const hook = mount(); expect(fetcher).not.toHaveBeenCalled(); act(() => hook.result.current.load()); await flush(); const old = hook.result.current;
  if (reason === "blur") { focused = false; hook.rerender(initialProps); } else setForeground(false);
  expect(hook.result.current.state.dataUri).toBeNull();
  act(() => { old.load(); old.askRemoval(); old.remove(); old.cancelRemoval(); old.imageFailed(); }); await flush();
  if (reason === "blur") { focused = true; hook.rerender(initialProps); } else setForeground(true);
  await flush(); expect(hook.result.current.state.phase).toBe("paused"); expect(hook.result.current.state.dataUri).toBeNull();
  expect(calls("GET")).toHaveLength(1); expect(calls("DELETE")).toHaveLength(0);
  act(() => hook.result.current.load()); await flush(); expect(hook.result.current.state.phase).toBe("ready"); expect(calls("GET")).toHaveLength(2);
});

it("checks native foreground before a delayed AppState notification can update the visible ref", async () => {
  const hook = mount(); act(() => hook.result.current.load()); await flush(); const ready = hook.result.current.state;
  AppState.currentState = "background";
  act(() => { hook.result.current.load(); hook.result.current.askRemoval(); hook.result.current.imageFailed(); }); await flush();
  expect(hook.result.current.state).toBe(ready); expect(calls("GET")).toHaveLength(1); expect(calls("DELETE")).toHaveLength(0);
  setForeground(false); expect(hook.result.current.state.dataUri).toBeNull();
});

it.each(["resolve", "reject"] as const)("discards a late private-read %s after the result changes", async outcome => {
  const delayed = deferred<Response>(); fetcher.mockReturnValueOnce(delayed.promise);
  const hook = mount(); act(() => hook.result.current.load()); await flush(); const oldRequest = requestOptions(0);
  hook.rerender({ binding: accountA, id: idB }); expect(oldRequest.signal?.aborted).toBe(true);
  fetcher.mockResolvedValueOnce(imageResponse(2)); act(() => hook.result.current.load()); await flush(); const current = hook.result.current.state;
  expect(current.phase).toBe("ready");
  if (outcome === "resolve") delayed.resolve(imageResponse(1)); else delayed.reject(Error("obsolete stream failure"));
  await flush(); expect(hook.result.current.state).toBe(current); expect(calls("GET")).toHaveLength(2);
});

it("cancels a pending private read on unmount and ignores its response", async () => {
  const delayed = deferred<Response>(); fetcher.mockReturnValueOnce(delayed.promise);
  const hook = mount(); act(() => hook.result.current.load()); await flush(); const old = hook.result.current, pending = requestOptions(0);
  hook.unmount(); expect(pending.signal?.aborted).toBe(true);
  act(() => { old.load(); old.askRemoval(); old.remove(); old.cancelRemoval(); old.imageFailed(); });
  delayed.resolve(imageResponse()); await flush(); expect(calls("GET")).toHaveLength(1); expect(calls("DELETE")).toHaveLength(0);
});

it.each([10_000, 120_000])("expires a preview within min(server lifetime %i, 60 seconds) without automatic loading", async serverLifetime => {
  vi.useFakeTimers(); vi.setSystemTime("2026-10-04T00:00:00Z"); fetcher.mockResolvedValueOnce(imageResponse(1, serverLifetime));
  const hook = mount(); act(() => hook.result.current.load()); await flush(); expect(hook.result.current.state.phase).toBe("ready");
  await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(serverLifetime, 60_000) - 1); });
  expect(hook.result.current.state.phase).toBe("ready");
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(hook.result.current.state).toEqual({ phase: "paused", dataUri: null }); expect(calls("GET")).toHaveLength(1);
});

it("does not let the old result expiry timer clear the newer result", async () => {
  vi.useFakeTimers(); vi.setSystemTime("2026-10-04T00:00:00Z");
  const hook = mount(); act(() => hook.result.current.load()); await flush();
  await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
  hook.rerender({ binding: accountA, id: idB }); act(() => hook.result.current.load()); await flush(); const current = hook.result.current.state;
  await act(async () => { await vi.advanceTimersByTimeAsync(40_000); }); expect(hook.result.current.state).toBe(current);
  await act(async () => { await vi.advanceTimersByTimeAsync(20_000); }); expect(hook.result.current.state).toEqual({ phase: "paused", dataUri: null });
});

it("accepts only the current preview's Image error while a plain rerender preserves its callback", async () => {
  const hook = mount(); act(() => hook.result.current.load()); await flush(); const current = hook.result.current;
  hook.rerender(initialProps); act(current.imageFailed); expect(hook.result.current.state).toEqual({ phase: "error", dataUri: null });
  act(() => hook.result.current.load()); await flush(); const fresh = hook.result.current.state;
  act(current.imageFailed); expect(hook.result.current.state).toBe(fresh);
});

it("requires confirmation and never automatically deletes after returning from the background", async () => {
  const hook = mount(); act(() => hook.result.current.remove()); await flush(); expect(calls("DELETE")).toHaveLength(0);
  act(() => hook.result.current.askRemoval()); expect(hook.result.current.state.phase).toBe("confirming");
  act(() => hook.result.current.cancelRemoval()); act(() => hook.result.current.remove()); await flush(); expect(calls("DELETE")).toHaveLength(0);
  act(() => hook.result.current.askRemoval()); setForeground(false); setForeground(true); await flush();
  expect(hook.result.current.state.phase).toBe("paused"); expect(calls("DELETE")).toHaveLength(0);
  act(() => hook.result.current.remove()); await flush(); expect(calls("DELETE")).toHaveLength(0);
  act(() => hook.result.current.askRemoval()); act(() => { hook.result.current.remove(); hook.result.current.remove(); }); await flush();
  expect(calls("DELETE")).toHaveLength(1); expect(hook.result.current.state.phase).toBe("revoked");
});

it.each(["network", "unauthorized", "unconfirmed"] as const)("keeps a %s deletion unknown until an explicit same-target retry receives 204", async failure => {
  const hook = mount();
  if (failure === "network") fetcher.mockRejectedValueOnce(Error("synthetic delete failed"));
  else fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ code: "SYNTHETIC_UNCONFIRMED" }), { status: failure === "unauthorized" ? 401 : 200, headers: { "Content-Type": "application/json" } }));
  act(() => hook.result.current.askRemoval()); act(() => hook.result.current.remove()); await flush();
  expect(hook.result.current.state.phase).toBe("unknown"); expect(calls("DELETE")).toHaveLength(1); expect(recoverAccessSession).not.toHaveBeenCalled();
  setForeground(false); setForeground(true); await flush();
  act(() => { hook.result.current.load(); hook.result.current.cancelRemoval(); hook.result.current.askRemoval(); }); await flush();
  expect(hook.result.current.state.phase).toBe("unknown"); expect(calls("GET")).toHaveLength(0); expect(calls("DELETE")).toHaveLength(1);
  act(() => hook.result.current.remove()); await flush();
  expect(hook.result.current.state).toEqual({ phase: "revoked", dataUri: null });
  expect(calls("DELETE").map(([url]) => String(url))).toEqual(Array(2).fill(`https://synthetic.invalid/api/ai/private-results/${idA}`));
});

it("does not apply an old deletion completion to a new result", async () => {
  const delayed = deferred<Response>(); fetcher.mockReturnValueOnce(delayed.promise);
  const hook = mount(); act(() => hook.result.current.askRemoval()); act(() => hook.result.current.remove()); await flush(); const pending = requestOptions(0);
  hook.rerender({ binding: accountA, id: idB }); expect(pending.signal?.aborted).toBe(true);
  act(() => hook.result.current.load()); await flush(); const current = hook.result.current.state;
  delayed.resolve(new Response(null, { status: 204 })); await flush();
  expect(current.phase).toBe("ready"); expect(hook.result.current.state).toBe(current); expect(calls("DELETE")).toHaveLength(1);
});

it("keeps StrictMode's initial null-scope callbacks inert while the actual committed controller remains usable", async () => {
  let initial: Preview | null = null;
  const hook = renderHook(() => {
    const result = useAiPrivateResult(accountA, idA);
    useLayoutEffect(() => { initial ??= result; }, [result]);
    return result;
  }, { wrapper: ({ children }) => <StrictMode>{wrapper({ children })}</StrictMode> });
  const invokeInitial = () => { if (!initial) throw Error("Missing initial setup"); initial.load(); initial.askRemoval(); initial.remove(); initial.cancelRemoval(); initial.imageFailed(); };
  act(invokeInitial); await flush(); expect(fetcher).not.toHaveBeenCalled(); expect(hook.result.current.state.phase).toBe("idle");
  act(() => { hook.result.current.load(); hook.result.current.load(); }); await flush();
  expect(calls("GET")).toHaveLength(1); expect(hook.result.current.state.phase).toBe("ready"); expect(nativeEvents.activity.size).toBe(2);
});

it("does not let a suspended uncommitted result operate the still-visible result", async () => {
  const blocked = deferred<void>(); let released = false, staged: Preview | null = null, committed: Preview | null = null;
  let setId: ((id: string) => void) | null = null;
  const current = () => { if (!committed) throw Error("Missing committed preview"); return committed; };
  function Probe({ id }: { id: string }) {
    const result = useAiPrivateResult(accountA, id);
    useLayoutEffect(() => { committed = result; }, [result]);
    if (id === idB && !released) { staged = result; throw blocked.promise; }
    return <span>{id}:{result.state.phase}</span>;
  }
  function Harness() {
    const [id, changeId] = useState(idA); useLayoutEffect(() => { setId = changeId; }, []);
    return <Suspense fallback={<span>waiting</span>}><Probe id={id} /></Suspense>;
  }
  render(<StrictMode><ScreenFocusContext.Provider value={true}><Harness /></ScreenFocusContext.Provider></StrictMode>);
  act(() => current().load()); await flush(); const ready = current().state;
  act(() => startTransition(() => { if (!setId) throw Error("Missing result setter"); setId(idB); }));
  await waitFor(() => expect(staged).not.toBeNull());
  const invokeStaged = () => { if (!staged) throw Error("Missing uncommitted preview"); staged.load(); staged.askRemoval(); staged.remove(); staged.cancelRemoval(); staged.imageFailed(); };
  act(invokeStaged); await flush(); expect(current().state).toBe(ready); expect(calls("GET")).toHaveLength(1); expect(calls("DELETE")).toHaveLength(0);
  fetcher.mockResolvedValueOnce(imageResponse(2)); act(() => current().load()); await flush(); expect(current().state.phase).toBe("ready"); expect(current().state.dataUri).not.toBe(ready.dataUri);
  const old = current(); released = true; blocked.resolve(); await flush(); expect(current().state.phase).toBe("idle");
  act(() => current().askRemoval()); const confirmation = current().state;
  act(() => { old.remove(); old.cancelRemoval(); old.imageFailed(); }); await flush(); expect(current().state).toBe(confirmation); expect(calls("DELETE")).toHaveLength(0);
});

it("keeps callbacks from uncommitted and hidden focus snapshots inactive after return", async () => {
  const blocked = deferred<void>(); let released = false, staged: Preview | null = null, committed: Preview | null = null;
  let setFocus: ((active: boolean) => void) | null = null;
  const current = () => { if (!committed) throw Error("Missing committed preview"); return committed; };
  function Probe({ active }: { active: boolean }) {
    const result = useAiPrivateResult(accountA, idA);
    useLayoutEffect(() => { committed = result; }, [result]);
    if (!active && !released) { staged = result; throw blocked.promise; }
    return <span>{result.state.phase}</span>;
  }
  function Harness() {
    const [active, changeFocus] = useState(true); useLayoutEffect(() => { setFocus = changeFocus; }, []);
    return <Suspense fallback={<span>waiting</span>}><ScreenFocusContext.Provider value={active}><Probe active={active} /></ScreenFocusContext.Provider></Suspense>;
  }
  render(<Harness />); act(() => current().load()); await flush(); const ready = current().state;
  act(() => startTransition(() => { if (!setFocus) throw Error("Missing focus setter"); setFocus(false); }));
  await waitFor(() => expect(staged).not.toBeNull());
  const invokeStaged = () => { if (!staged) throw Error("Missing uncommitted hidden preview"); staged.load(); staged.askRemoval(); staged.imageFailed(); };
  act(invokeStaged); await flush(); expect(calls("GET")).toHaveLength(1); expect(current().state).toBe(ready);
  released = true; blocked.resolve(); await flush(); const hidden = current(); expect(hidden.state.dataUri).toBeNull();
  act(() => { if (!setFocus) throw Error("Missing focus setter"); setFocus(true); }); await flush();
  const returned = current().state; expect(returned.phase).toBe("paused");
  act(() => { hidden.load(); hidden.askRemoval(); hidden.remove(); hidden.cancelRemoval(); hidden.imageFailed(); }); await flush();
  expect(current().state).toBe(returned); expect(calls("GET")).toHaveLength(1); expect(calls("DELETE")).toHaveLength(0);
  act(() => current().load()); await flush(); expect(current().state.phase).toBe("ready"); expect(calls("GET")).toHaveLength(2);
});

it("auto-loads a notification preview once the real result controller connects", async () => {
  const page = <MessageGenerationScreen binding={accountA} id={idA} onBack={() => undefined} />;
  const view = render(<ScreenFocusContext.Provider value={false}>{page}</ScreenFocusContext.Provider>);
  expect(calls("GET")).toHaveLength(0);
  view.rerender(<ScreenFocusContext.Provider value={true}><MessageGenerationScreen binding={accountA} id={idB} onBack={() => undefined} /></ScreenFocusContext.Provider>);
  await view.findByText("生成结果已就绪");
  expect(calls("GET")).toHaveLength(1);
  expect(view.queryByText("正在加载预览")).toBeNull();
  view.rerender(<ScreenFocusContext.Provider value={true}><MessageGenerationScreen binding={accountA} id={idB} onBack={() => undefined} /></ScreenFocusContext.Provider>);
  await flush();
  expect(calls("GET")).toHaveLength(1);
});
