import { StrictMode, Suspense, startTransition, type ReactNode } from "react";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MobileApiRequestOptions } from "../src/platform/network/apiClient";
import { AppState, nativeEvents } from "./native-test-boundary";

const transport = vi.hoisted(() => ({
  request: vi.fn<(path: string, options?: MobileApiRequestOptions) => Promise<unknown>>(),
  requestWithMetadata: vi.fn(),
}));
vi.mock("../src/shared/api/mobileApi", () => ({ mobileApi: transport }));
import { ScreenFocusContext } from "../src/platform/navigation/ScreenFocus";
import { useAiTaskRecovery } from "../src/features/create/useAiTaskRecovery";

const accountA = "synthetic-task-account-A", accountB = "synthetic-task-account-B";
const idA = "80000000-0000-4000-8000-000000000021", idB = "80000000-0000-4000-8000-000000000022";
const time = "2026-09-06T00:00:00.000Z";
const job = (generationId = idA, status: "queued" | "failed" = "failed") => ({
  generationId, status, mode: "live", model: "synthetic-model", imageUrl: null,
  errorMessage: status === "failed" ? "synthetic provider failure" : null, retryable: true, attemptCount: 0,
  createdAt: time, updatedAt: time, startedAt: null, cancelRequestedAt: null,
  completedAt: status === "failed" ? time : null,
  billing: { estimatedCredits: 4, priceVersion: "synthetic-v1", failurePolicy: "provider_invoked" },
});
type Recovery = ReturnType<typeof useAiTaskRecovery>;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(accept => { resolve = accept; });
  return { promise, resolve };
}
const flush = async () => { await act(async () => { for (let turn = 0; turn < 60; turn++) await Promise.resolve(); }); };
let focused = true;
function Focus({ children }: { children: ReactNode }) { return <ScreenFocusContext.Provider value={focused}>{children}</ScreenFocusContext.Provider>; }
function activity(state: "active" | "background") {
  act(() => { AppState.currentState = state; nativeEvents.activity.forEach(listener => listener(state)); });
}
beforeEach(() => { focused = true; AppState.currentState = "active"; transport.request.mockReset(); transport.requestWithMetadata.mockReset(); });
afterEach(() => {
  cleanup(); vi.useRealTimers(); vi.restoreAllMocks();
  expect(transport.requestWithMetadata).not.toHaveBeenCalled();
  expect(transport.request.mock.calls.every(([, options]) => !options?.method || options.method === "GET")).toBe(true);
});

it.each(["focus", "foreground", "visible"] as const)("retains the real initial read after a blocked resume and immediate %s return", async surface => {
  transport.request.mockImplementationOnce(() => new Promise(() => undefined)).mockResolvedValue(job());
  const hook = renderHook(({ visible }) => useAiTaskRecovery(accountA, visible), { initialProps: { visible: true }, wrapper: Focus });
  act(() => hook.result.current.openTask(idA)); await flush();
  act(() => hook.result.current.resume());
  if (surface === "focus") { focused = false; hook.rerender({ visible: true }); focused = true; hook.rerender({ visible: true }); }
  else if (surface === "foreground") { activity("background"); activity("active"); }
  else { hook.rerender({ visible: false }); hook.rerender({ visible: true }); }
  await flush();
  expect(transport.request).toHaveBeenCalledTimes(2);
  expect(hook.result.current.state).toMatchObject({ phase: "terminal", generationId: idA, job: { id: idA, status: "failed" } });
});

it("allows explicit resume to interrupt the observation timer without waiting for the poll promise", async () => {
  vi.useFakeTimers(); transport.request.mockResolvedValueOnce(job(idA, "queued")).mockResolvedValue(job());
  const hook = renderHook(() => useAiTaskRecovery(accountA), { wrapper: Focus });
  act(() => hook.result.current.openTask(idA)); await flush();
  expect(hook.result.current.state.phase).toBe("observing");
  act(() => hook.result.current.resume()); await flush();
  expect(transport.request).toHaveBeenCalledTimes(2); expect(hook.result.current.state.phase).toBe("terminal");
  await act(async () => { await vi.advanceTimersByTimeAsync(120000); });
  expect(transport.request).toHaveBeenCalledTimes(2);
});

it("allows resume during an old poll GET and retains the new initial read after the old poll finally", async () => {
  vi.useFakeTimers();
  const oldPoll = deferred<unknown>(), nextRead = deferred<unknown>();
  transport.request.mockResolvedValueOnce(job(idA, "queued")).mockImplementationOnce(() => oldPoll.promise)
    .mockImplementationOnce(() => nextRead.promise).mockResolvedValue(job());
  const hook = renderHook(() => useAiTaskRecovery(accountA), { wrapper: Focus });
  act(() => hook.result.current.openTask(idA)); await flush();
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(transport.request).toHaveBeenCalledTimes(2);
  act(() => { hook.result.current.pause(); hook.result.current.resume(); }); await flush();
  expect(transport.request).toHaveBeenCalledTimes(3); expect(hook.result.current.state.phase).toBe("reading");
  await act(async () => oldPoll.resolve(job())); await flush();
  expect(hook.result.current.state.phase).toBe("reading");
  act(() => hook.result.current.resume());
  focused = false; hook.rerender(); focused = true; hook.rerender(); await flush();
  expect(transport.request).toHaveBeenCalledTimes(4); expect(hook.result.current.state.phase).toBe("terminal");
  await act(async () => nextRead.resolve(job(idA, "queued"))); await flush();
  expect(hook.result.current.state.phase).toBe("terminal");
});

const oldActions: readonly [string, (recovery: Recovery) => void][] = [
  ["openTask", recovery => recovery.openTask(idB)], ["resume", recovery => recovery.resume()],
  ["pause", recovery => recovery.pause()], ["clear", recovery => recovery.clear()],
];
it.each(oldActions)("rejects a previously effective %s callback after an account A-B-A replacement", async (_name, oldAction) => {
  transport.request.mockImplementation(path => Promise.resolve(job(path.endsWith(idB) ? idB : idA)));
  const hook = renderHook(({ owner }) => useAiTaskRecovery(owner), { initialProps: { owner: accountA }, wrapper: Focus });
  act(() => hook.result.current.openTask(idA)); await flush();
  expect(hook.result.current.state.phase).toBe("terminal"); const old = hook.result.current;
  hook.rerender({ owner: accountB }); act(() => hook.result.current.openTask(idB)); await flush();
  hook.rerender({ owner: accountA }); const current = deferred<unknown>(); transport.request.mockImplementation(() => current.promise);
  act(() => hook.result.current.openTask(idA)); await flush();
  expect(hook.result.current.state.phase).toBe("reading");
  act(() => oldAction(old)); await flush();
  expect(transport.request).toHaveBeenCalledTimes(3); expect(hook.result.current.state).toMatchObject({ phase: "reading", generationId: idA });
  await act(async () => current.resolve(job())); await flush();
  expect(hook.result.current.state).toMatchObject({ phase: "terminal", generationId: idA });
  act(() => oldAction(old)); await flush(); expect(transport.request).toHaveBeenCalledTimes(3);
});

it.each(oldActions)("rejects a previously effective %s callback after a task A-B-A replacement", async (_name, oldAction) => {
  transport.request.mockImplementation(path => Promise.resolve(job(path.endsWith(idB) ? idB : idA)));
  const hook = renderHook(() => useAiTaskRecovery(accountA), { wrapper: Focus });
  act(() => hook.result.current.openTask(idA)); await flush();
  expect(hook.result.current.state.phase).toBe("terminal"); const old = hook.result.current;
  act(() => hook.result.current.openTask(idB)); await flush();
  const current = deferred<unknown>(); transport.request.mockImplementation(() => current.promise);
  act(() => hook.result.current.openTask(idA)); await flush();
  act(() => oldAction(old)); await flush();
  expect(transport.request).toHaveBeenCalledTimes(3); expect(hook.result.current.state).toMatchObject({ phase: "reading", generationId: idA });
  await act(async () => current.resolve(job())); await flush();
  expect(hook.result.current.state).toMatchObject({ phase: "terminal", generationId: idA });
  act(() => oldAction(old)); await flush(); expect(transport.request).toHaveBeenCalledTimes(3);
});

it("invalidates effective callbacks on clear and keeps a late old task response out of its replacement", async () => {
  const late = deferred<unknown>();
  transport.request.mockImplementationOnce(() => late.promise).mockResolvedValue(job(idB));
  const hook = renderHook(() => useAiTaskRecovery(accountA), { wrapper: Focus });
  act(() => hook.result.current.openTask(idA)); await flush(); const old = hook.result.current;
  expect(old.state).toMatchObject({ phase: "reading", generationId: idA });
  act(() => hook.result.current.clear()); expect(hook.result.current.state.phase).toBe("idle");
  act(() => hook.result.current.openTask(idB)); await flush();
  for (const [, invoke] of oldActions) act(() => invoke(old)); await flush();
  expect(transport.request).toHaveBeenCalledTimes(2); expect(hook.result.current.state).toMatchObject({ phase: "terminal", generationId: idB });
  await act(async () => late.resolve(job())); await flush();
  expect(hook.result.current.state).toMatchObject({ phase: "terminal", generationId: idB });
});

it.each(["blur", "account", "task", "unmount"] as const)("cancels an old recovery waiter after a second %s change", async change => {
  transport.request.mockImplementationOnce(() => new Promise(() => undefined)).mockResolvedValue(job(idB));
  const hook = renderHook(({ owner }) => useAiTaskRecovery(owner), { initialProps: { owner: accountA }, wrapper: Focus });
  act(() => hook.result.current.openTask(idA)); await flush(); const old = hook.result.current;
  focused = false; hook.rerender({ owner: accountA }); focused = true; hook.rerender({ owner: accountA });
  if (change === "blur") { focused = false; hook.rerender({ owner: accountA }); }
  else if (change === "account") { hook.rerender({ owner: accountB }); hook.rerender({ owner: accountA }); }
  else if (change === "task") act(() => hook.result.current.openTask(idB));
  else hook.unmount();
  await flush();
  expect(transport.request).toHaveBeenCalledTimes(change === "task" ? 2 : 1);
  if (change !== "blur") {
    for (const [, invoke] of oldActions) act(() => invoke(old)); await flush();
    expect(transport.request).toHaveBeenCalledTimes(change === "task" ? 2 : 1);
  }
  if (change === "blur") {
    transport.request.mockResolvedValue(job()); focused = true; hook.rerender({ owner: accountA }); await flush();
    expect(transport.request).toHaveBeenCalledTimes(2); expect(hook.result.current.state.phase).toBe("terminal");
  }
});

it("recovers an interrupted automatic GET on the next return and ignores its late result", async () => {
  const automatic = deferred<unknown>();
  transport.request.mockResolvedValueOnce(job()).mockImplementationOnce(() => automatic.promise).mockResolvedValue(job());
  const hook = renderHook(() => useAiTaskRecovery(accountA), { wrapper: Focus });
  act(() => hook.result.current.openTask(idA)); await flush();
  focused = false; hook.rerender(); focused = true; hook.rerender(); await flush();
  expect(transport.request).toHaveBeenCalledTimes(2);
  focused = false; hook.rerender(); focused = true; hook.rerender(); await flush();
  expect(transport.request).toHaveBeenCalledTimes(3); expect(hook.result.current.state.phase).toBe("terminal");
  await act(async () => automatic.resolve(job(idA, "queued"))); await flush();
  expect(hook.result.current.state.phase).toBe("terminal");
});

it.each(["pause", "clear"] as const)("respects an explicit %s issued while the return recovery is still waiting", async stop => {
  transport.request.mockImplementationOnce(() => new Promise(() => undefined)).mockResolvedValue(job());
  const hook = renderHook(() => useAiTaskRecovery(accountA), { wrapper: Focus });
  act(() => hook.result.current.openTask(idA)); await flush();
  focused = false; hook.rerender(); focused = true; hook.rerender();
  act(() => hook.result.current[stop]()); await flush();
  expect(transport.request).toHaveBeenCalledTimes(1);
  expect(hook.result.current.state.phase).toBe(stop === "clear" ? "idle" : "paused");
  if (stop === "pause") {
    act(() => hook.result.current.resume()); await flush();
    expect(transport.request).toHaveBeenCalledTimes(2); expect(hook.result.current.state.phase).toBe("terminal");
  }
});

it("keeps the six-poll limit and never writes or restarts merely because observation pauses", async () => {
  vi.useFakeTimers(); transport.request.mockResolvedValue(job(idA, "queued"));
  const hook = renderHook(() => useAiTaskRecovery(accountA), { wrapper: Focus });
  act(() => hook.result.current.openTask(idA)); await flush();
  await act(async () => { await vi.advanceTimersByTimeAsync(120000); });
  expect(transport.request).toHaveBeenCalledTimes(7);
  expect(hook.result.current.state).toMatchObject({ phase: "paused", pauseReason: "attempt-limit", job: { status: "queued" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(120000); }); expect(transport.request).toHaveBeenCalledTimes(7);
});

it("does not restart the six-poll budget after an explicit resume supersedes a waiting focus return", async () => {
  vi.useFakeTimers();
  const oldPoll = deferred<unknown>();
  transport.request.mockResolvedValueOnce(job(idA, "queued")).mockImplementationOnce(() => oldPoll.promise).mockResolvedValue(job(idA, "queued"));
  const hook = renderHook(() => useAiTaskRecovery(accountA), { wrapper: Focus });
  act(() => hook.result.current.openTask(idA)); await flush();
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(transport.request).toHaveBeenCalledTimes(2);
  focused = false; hook.rerender(); focused = true; hook.rerender();
  act(() => hook.result.current.resume()); await flush();
  expect(transport.request).toHaveBeenCalledTimes(3);
  await act(async () => { await vi.advanceTimersByTimeAsync(120000); });
  expect(transport.request).toHaveBeenCalledTimes(9);
  expect(hook.result.current.state).toMatchObject({ phase: "paused", pauseReason: "attempt-limit" });
  await act(async () => oldPoll.resolve(job())); await flush();
  await act(async () => { await vi.advanceTimersByTimeAsync(120000); });
  expect(transport.request).toHaveBeenCalledTimes(9);
});

it("rejects hidden actions and does not adopt callbacks rendered while visibility was false", async () => {
  transport.request.mockImplementation(path => Promise.resolve(job(path.endsWith(idB) ? idB : idA)));
  const hook = renderHook(({ visible }) => useAiTaskRecovery(accountA, visible), { initialProps: { visible: true }, wrapper: Focus });
  act(() => hook.result.current.openTask(idA)); await flush();
  hook.rerender({ visible: false }); const hidden = hook.result.current;
  for (const [, invoke] of oldActions) act(() => invoke(hidden)); await flush();
  expect(transport.request).toHaveBeenCalledTimes(1); expect(hook.result.current.state.generationId).toBe(idA);
  hook.rerender({ visible: true }); await flush(); const count = transport.request.mock.calls.length;
  for (const [, invoke] of oldActions) act(() => invoke(hidden)); await flush();
  expect(transport.request).toHaveBeenCalledTimes(count); expect(hook.result.current.state.generationId).toBe(idA);
});

it("mounts StrictMode without reads and isolates callbacks of a genuinely observed scope after remount", async () => {
  transport.request.mockResolvedValue(job());
  const wrapper = ({ children }: { children: ReactNode }) => <StrictMode><Focus>{children}</Focus></StrictMode>;
  const first = renderHook(() => useAiTaskRecovery(accountA), { wrapper });
  expect(transport.request).not.toHaveBeenCalled();
  act(() => first.result.current.openTask(idA)); await flush();
  expect(first.result.current.state.phase).toBe("terminal"); const old = first.result.current; first.unmount();
  const next = deferred<unknown>(); transport.request.mockImplementation(() => next.promise);
  const second = renderHook(() => useAiTaskRecovery(accountA), { wrapper });
  act(() => second.result.current.openTask(idB)); await flush();
  for (const [, invoke] of oldActions) act(() => invoke(old)); await flush();
  expect(transport.request).toHaveBeenCalledTimes(2); expect(second.result.current.state).toMatchObject({ phase: "reading", generationId: idB });
  await act(async () => next.resolve(job(idB))); await flush(); expect(second.result.current.state.phase).toBe("terminal");
});

it.each([["account", accountB, true], ["visibility", accountA, false]] as const)("does not let an uncommitted Suspense %s render operate the committed task", async (_name, nextOwner, nextVisible) => {
  const read = deferred<unknown>(), blocked = new Promise<never>(() => undefined);
  transport.request.mockImplementation(() => read.promise);
  const observed = vi.fn<(owner: string, visible: boolean, value: Recovery) => void>();
  const current = () => observed.mock.calls.findLast(([owner, visible]) => owner === accountA && visible)![2];
  function Probe({ owner, visible }: { owner: string; visible: boolean }) {
    const recovery = useAiTaskRecovery(owner, visible); observed(owner, visible, recovery);
    if (owner === accountB || !visible) throw blocked;
    return <div data-testid="task">{recovery.state.generationId ?? "empty"}</div>;
  }
  const tree = (owner: string, visible = true) => <Suspense fallback={<div>pending replacement</div>}><Focus><Probe owner={owner} visible={visible} /></Focus></Suspense>;
  const view = render(tree(accountA));
  act(() => current().openTask(idA)); await flush();
  act(() => startTransition(() => view.rerender(tree(nextOwner, nextVisible))));
  const uncommitted = observed.mock.calls.findLast(([owner, visible]) => owner === nextOwner && visible === nextVisible)![2];
  for (const [, invoke] of oldActions) act(() => invoke(uncommitted)); await flush();
  expect(transport.request).toHaveBeenCalledTimes(1);
  await act(async () => read.resolve(job())); await flush();
  expect(view.getByTestId("task").textContent).toBe(idA);
  act(() => startTransition(() => view.rerender(tree(accountA)))); await flush();
  expect(current().state).toMatchObject({ phase: "terminal", generationId: idA });
});
