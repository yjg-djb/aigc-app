import { StrictMode, Suspense, startTransition, useLayoutEffect, useState, type ReactNode } from "react";
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MobileApiRequestOptions } from "../src/platform/network/apiClient";
import { AppState, nativeEvents } from "./native-test-boundary";

const transport = vi.hoisted(() => ({
  request: vi.fn(),
  requestWithMetadata: vi.fn<(path: string, options?: MobileApiRequestOptions) => Promise<ReturnType<typeof response>>>(),
}));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: transport }));
// Controller, session-bound repository, decoder and screen gate are all real.
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus";
import { useAiDesignList } from "../src/features/create/useAiDesignList";

type List = ReturnType<typeof useAiDesignList>;
const accountA = "synthetic-design-account-A", accountB = "synthetic-design-account-B";
const cursor = "synthetic_next_page";
const id = (n: number) => `93000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let focused = true;
function wrapper({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value={focused}>{children}</ScreenFocusContext.Provider>; }
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
function response(start = 1, nextCursor: string | null = cursor) {
  return { status: 200, requestId: "synthetic-server-request", clientRequestId: "synthetic-client-request", traceId: "synthetic-trace",
    data: { items: Array.from({ length: 20 }, (_, index) => ({ id: id(start + index), title: `Design ${start + index}`, productType: "服装",
      status: "active", version: 1, createdAt: "2026-10-04T00:00:00.123456Z", updatedAt: "2026-10-04T00:00:00.123456Z" })), nextCursor } };
}
const flush = async () => { await act(async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); }); };
const readCount = () => transport.requestWithMetadata.mock.calls.length;
function options(index: number) {
  const value = transport.requestWithMetadata.mock.calls[index]?.[1];
  if (!value) throw Error(`Missing transport call ${index}`);
  return value;
}
function queries() { return transport.requestWithMetadata.mock.calls.map(([path]) => new URL(path, "https://synthetic.invalid").searchParams); }
function firstId(list: List) {
  const first = list.state.items[0];
  if (!first) throw Error(`Expected design item, got ${list.state.phase}`);
  return first.id;
}
function setForeground(active: boolean) {
  act(() => { AppState.currentState = active ? "active" : "background"; for (const callback of nativeEvents.activity) callback(AppState.currentState); });
}
beforeEach(() => {
  focused = true; AppState.currentState = "active";
  transport.request.mockReset().mockRejectedValue(Error("Unexpected non-list request"));
  transport.requestWithMetadata.mockReset().mockResolvedValue(response());
});
afterEach(() => { cleanup(); expect(nativeEvents.activity.size).toBe(0); expect(transport.request).not.toHaveBeenCalled(); });

it("requires a new explicit read after account A-B-A even when A had already listed", async () => {
  const hook = renderHook(({ binding }) => useAiDesignList(binding), { initialProps: { binding: accountA }, wrapper });
  expect(readCount()).toBe(0); act(() => { void hook.result.current.refresh(); }); await flush(); expect(readCount()).toBe(1);
  hook.rerender({ binding: accountB }); await flush(); expect(hook.result.current.state.phase).toBe("idle"); expect(readCount()).toBe(1);
  hook.rerender({ binding: accountA }); await flush(); expect(hook.result.current.state.phase).toBe("idle"); expect(readCount()).toBe(1);
  act(() => { void hook.result.current.refresh(); }); await flush(); expect(readCount()).toBe(2); expect(firstId(hook.result.current)).toBe(id(1));
});

it("does not let an old account refresh enable automatic reads in the new unopened account", async () => {
  const hook = renderHook(({ binding }) => useAiDesignList(binding), { initialProps: { binding: accountA }, wrapper });
  const oldRefresh = hook.result.current.refresh;
  hook.rerender({ binding: accountB }); act(() => { void oldRefresh(); }); await flush(); expect(readCount()).toBe(0);
  focused = false; hook.rerender({ binding: accountB }); focused = true; hook.rerender({ binding: accountB }); await flush();
  expect(readCount()).toBe(0); expect(hook.result.current.state.phase).toBe("idle");
});

it("treats disabled binding-null and reenabling as a new explicitly opened list", async () => {
  const hook = renderHook<List, { binding: string | null }>(({ binding }) => useAiDesignList(binding), { initialProps: { binding: accountA }, wrapper });
  act(() => { void hook.result.current.refresh(); }); await flush(); const old = hook.result.current;
  hook.rerender({ binding: null }); act(() => { void old.refresh(); void hook.result.current.refresh(); }); await flush();
  hook.rerender({ binding: accountA }); await flush(); expect(readCount()).toBe(1); expect(hook.result.current.state.phase).toBe("idle");
});

it("does not remember refresh invoked while an unopened list is hidden", async () => {
  focused = false;
  const hook = renderHook(() => useAiDesignList(accountA), { wrapper });
  act(() => { void hook.result.current.refresh(); }); await flush(); expect(readCount()).toBe(0);
  focused = true; hook.rerender(); await flush(); expect(readCount()).toBe(0); expect(hook.result.current.state.phase).toBe("idle");
});

it("does not let an invalid binding refresh start the next valid account", async () => {
  const hook = renderHook<List, { binding: string | null }>(({ binding }) => useAiDesignList(binding), { initialProps: { binding: "short" }, wrapper });
  const invalid = hook.result.current; act(() => { void invalid.refresh(); }); await flush();
  hook.rerender({ binding: accountA }); await flush(); expect(readCount()).toBe(0); expect(hook.result.current.state.phase).toBe("idle");
});

it("keeps a never-opened list idle across focus and foreground changes", async () => {
  const hook = renderHook(() => useAiDesignList(accountA), { wrapper });
  focused = false; hook.rerender(); focused = true; hook.rerender(); await flush();
  setForeground(false); setForeground(true); await flush();
  act(() => { void hook.result.current.nextPage(); }); await flush();
  expect(readCount()).toBe(0); expect(hook.result.current.state.phase).toBe("idle");
});

it("keeps StrictMode's initial setup callbacks inert and lets the committed scope explicitly read once", async () => {
  let initial: List | null = null;
  const hook = renderHook(() => {
    const list = useAiDesignList(accountA);
    useLayoutEffect(() => { initial ??= list; }, [list]);
    return list;
  }, { wrapper: ({ children }) => <StrictMode>{wrapper({ children })}</StrictMode> });
  const invokeInitial = () => { if (!initial) throw Error("Missing initial setup"); void initial.refresh(); void initial.nextPage(); };
  act(invokeInitial); await flush(); setForeground(false); setForeground(true); await flush();
  expect(readCount()).toBe(0); expect(hook.result.current.state.phase).toBe("idle");
  const pending = deferred<ReturnType<typeof response>>(); transport.requestWithMetadata.mockReturnValueOnce(pending.promise);
  act(() => { void hook.result.current.refresh(); void hook.result.current.refresh(); void hook.result.current.nextPage(); });
  expect(readCount()).toBe(1); expect(hook.result.current.state.phase).toBe("loading");
  pending.resolve(response()); await flush(); expect(firstId(hook.result.current)).toBe(id(1));
  expect(options(0).auth).toBe("required"); expect(options(0).assertSessionBinding).toBeTypeOf("function");
});

it.each(["blur", "background"] as const)("refreshes the first page after %s only for the same explicitly opened scope", async reason => {
  const hook = renderHook(() => useAiDesignList(accountA), { wrapper });
  act(() => { void hook.result.current.refresh(); }); await flush();
  transport.requestWithMetadata.mockResolvedValueOnce(response(21, "third_page"));
  act(() => { void hook.result.current.nextPage(); }); await flush();
  expect(hook.result.current.state.page).toBe(2); expect(firstId(hook.result.current)).toBe(id(21));
  if (reason === "blur") { focused = false; hook.rerender(); } else setForeground(false);
  act(() => { void hook.result.current.refresh(); void hook.result.current.nextPage(); }); await flush(); expect(readCount()).toBe(2);
  transport.requestWithMetadata.mockResolvedValueOnce(response(41, null));
  if (reason === "blur") { focused = true; hook.rerender(); } else setForeground(true);
  await flush(); expect(hook.result.current.state.page).toBe(1); expect(firstId(hook.result.current)).toBe(id(41));
  expect(queries().map(query => query.get("cursor"))).toEqual([null, cursor, null]);
  expect(hook.result.current.state.items).toHaveLength(20);
});

it.each(["resolve", "reject"] as const)("discards a paused pagination %s without clearing the current refresh lock", async outcome => {
  const hook = renderHook(() => useAiDesignList(accountA), { wrapper });
  act(() => { void hook.result.current.refresh(); }); await flush();
  const page = deferred<ReturnType<typeof response>>(), fresh = deferred<ReturnType<typeof response>>();
  transport.requestWithMetadata.mockReturnValueOnce(page.promise).mockReturnValueOnce(fresh.promise);
  act(() => { void hook.result.current.nextPage(); }); const oldOptions = options(1);
  setForeground(false); expect(oldOptions.signal?.aborted).toBe(true); setForeground(true); await flush();
  expect(readCount()).toBe(3); expect(hook.result.current.state.phase).toBe("loading");
  if (outcome === "resolve") page.resolve(response(21, null)); else page.reject(Error("obsolete page failure"));
  await flush();
  expect(hook.result.current.state.phase).toBe("loading"); expect(hook.result.current.state.failure).toBeNull();
  act(() => { void hook.result.current.refresh(); void hook.result.current.nextPage(); }); expect(readCount()).toBe(3);
  fresh.resolve(response(41, null)); await flush();
  expect(hook.result.current.state.page).toBe(1); expect(firstId(hook.result.current)).toBe(id(41));
  expect(hook.result.current.state.items).toHaveLength(20);
});

it("rejects A's old page and callbacks after A-B-A while the new A explicitly reads", async () => {
  const hook = renderHook(({ binding }) => useAiDesignList(binding), { initialProps: { binding: accountA }, wrapper });
  act(() => { void hook.result.current.refresh(); }); await flush(); const old = hook.result.current;
  const page = deferred<ReturnType<typeof response>>(), fresh = deferred<ReturnType<typeof response>>();
  transport.requestWithMetadata.mockReturnValueOnce(page.promise).mockReturnValueOnce(fresh.promise);
  act(() => { void old.nextPage(); }); const oldOptions = options(1);
  hook.rerender({ binding: accountB }); hook.rerender({ binding: accountA }); await flush();
  expect(hook.result.current.state.phase).toBe("idle"); expect(readCount()).toBe(2);
  expect(oldOptions.signal?.aborted).toBe(true); expect(() => oldOptions.assertSessionBinding?.()).toThrow();
  act(() => { void old.refresh(); void old.nextPage(); }); await flush(); expect(readCount()).toBe(2);
  act(() => { void hook.result.current.refresh(); }); expect(readCount()).toBe(3);
  page.resolve(response(21, null)); await flush(); expect(hook.result.current.state.phase).toBe("loading");
  fresh.resolve(response(41, null)); await flush(); expect(firstId(hook.result.current)).toBe(id(41));
});

it("keeps a failed next page on the current page and retries that cursor without appending", async () => {
  const hook = renderHook(() => useAiDesignList(accountA), { wrapper });
  act(() => { void hook.result.current.refresh(); }); await flush();
  transport.requestWithMetadata.mockRejectedValueOnce(Error("temporary page failure"));
  act(() => { void hook.result.current.nextPage(); }); await flush();
  expect(hook.result.current.state.phase).toBe("ready"); expect(hook.result.current.state.failure).not.toBeNull();
  expect(hook.result.current.state.page).toBe(1); expect(firstId(hook.result.current)).toBe(id(1));
  transport.requestWithMetadata.mockResolvedValueOnce(response(21, null));
  act(() => { void hook.result.current.nextPage(); }); await flush();
  expect(hook.result.current.state.failure).toBeNull(); expect(hook.result.current.state.page).toBe(2);
  expect(firstId(hook.result.current)).toBe(id(21)); expect(hook.result.current.state.items).toHaveLength(20);
  expect(queries().map(query => query.get("cursor"))).toEqual([null, cursor, cursor]);
});

it("cancels pending pagination on unmount and rejects retained operations", async () => {
  const hook = renderHook(() => useAiDesignList(accountA), { wrapper });
  act(() => { void hook.result.current.refresh(); }); await flush();
  const old = hook.result.current, page = deferred<ReturnType<typeof response>>();
  transport.requestWithMetadata.mockReturnValueOnce(page.promise); act(() => { void old.nextPage(); });
  const pending = options(1); hook.unmount(); expect(pending.signal?.aborted).toBe(true);
  act(() => { void old.refresh(); void old.nextPage(); }); page.resolve(response(21, null)); await flush();
  expect(readCount()).toBe(2); expect(() => pending.assertSessionBinding?.()).toThrow();
});

it("does not accept a malformed authoritative page and allows the current scope to retry", async () => {
  transport.requestWithMetadata.mockResolvedValueOnce({ ...response(), requestId: "" });
  const hook = renderHook(() => useAiDesignList(accountA), { wrapper });
  act(() => { void hook.result.current.refresh(); }); await flush();
  expect(hook.result.current.state.phase).toBe("unavailable"); expect(hook.result.current.state.items).toEqual([]);
  expect(hook.result.current.state.failure).toMatchObject({ code: "AI_DESIGN_PAGE_INVALID" });
  act(() => { void hook.result.current.refresh(); }); await flush(); expect(firstId(hook.result.current)).toBe(id(1));
});

it("keeps the committed account live when another account render suspends without granting listing to either replacement", async () => {
  const blocked = deferred<void>(), page = deferred<ReturnType<typeof response>>();
  let released = false, staged: List | null = null, committed: List | null = null;
  let setBinding: ((binding: string) => void) | null = null;
  const current = () => { if (!committed) throw Error("Missing committed list"); return committed; };
  function Probe({ binding }: { binding: string }) {
    const list = useAiDesignList(binding);
    useLayoutEffect(() => { committed = list; }, [list]);
    if (binding === accountB && !released) { staged = list; throw blocked.promise; }
    return <span>{binding}:{list.state.phase}</span>;
  }
  function Harness() {
    const [binding, changeBinding] = useState(accountA);
    useLayoutEffect(() => { setBinding = changeBinding; }, []);
    return <Suspense fallback={<span>waiting</span>}><Probe binding={binding} /></Suspense>;
  }
  render(<StrictMode><ScreenFocusContext.Provider value={true}><Harness /></ScreenFocusContext.Provider></StrictMode>);
  transport.requestWithMetadata.mockReturnValueOnce(page.promise); act(() => { void current().refresh(); }); const pending = options(0);
  act(() => startTransition(() => { if (!setBinding) throw Error("Missing binding setter"); setBinding(accountB); }));
  await waitFor(() => expect(staged).not.toBeNull());
  const invokeStaged = () => { if (!staged) throw Error("Missing staged list"); void staged.refresh(); void staged.nextPage(); };
  act(invokeStaged); await flush(); expect(readCount()).toBe(1); expect(pending.signal?.aborted).toBe(false);
  page.resolve(response()); await flush(); expect(firstId(current())).toBe(id(1));
  const old = current(); released = true; blocked.resolve(); await flush();
  expect(current().state.phase).toBe("idle"); expect(readCount()).toBe(1);
  act(() => { void old.refresh(); void old.nextPage(); }); setForeground(false); setForeground(true); await flush(); expect(readCount()).toBe(1);
  transport.requestWithMetadata.mockResolvedValueOnce(response(41, null)); act(() => { void current().refresh(); }); await flush();
  expect(readCount()).toBe(2); expect(firstId(current())).toBe(id(41));
});
