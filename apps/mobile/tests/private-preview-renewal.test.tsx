import { act, cleanup, renderHook } from "@testing-library/react";
import { startTransition, Suspense, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usePrivatePreview } from "../src/features/agents/usePrivatePreview.ts";
import type { AgentImagePreview } from "../src/shared/ai/agentClient/index.ts";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
const owner = {};
const preview = (): AgentImagePreview => ({ dataUri: "data:image/png;base64,AAAA", expiresAt: new Date(Date.now() + 60_000).toISOString() });
const flush = async () => { await act(async () => { await Promise.resolve(); }); };

it("renews valid private pixels without blanking the frame or restarting on unrelated renders", async () => {
  let finish!: (value: AgentImagePreview) => void;
  const read = vi.fn().mockResolvedValueOnce(preview()).mockImplementationOnce(() => new Promise<AgentImagePreview>(resolve => { finish = resolve; }));
  const hook = renderHook(() => usePrivatePreview(owner, "model-1", read, "failed")); await flush();
  const first = hook.result.current.preview;
  await act(() => vi.advanceTimersByTimeAsync(49_000));
  hook.rerender(); hook.rerender();
  expect(read).toHaveBeenCalledTimes(1);
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(read).toHaveBeenCalledTimes(2);
  expect(hook.result.current.preview).toBe(first);
  expect(hook.result.current.loading).toBe(false);
  await act(async () => { finish(preview()); });
  await act(() => vi.advanceTimersByTimeAsync(11_000));
  expect(hook.result.current.preview).toBeDefined();
  expect(hook.result.current.error).toBeUndefined();
});

it("clears the image at its original deadline when renewal hangs", async () => {
  const read = vi.fn().mockResolvedValueOnce(preview()).mockImplementationOnce(() => new Promise(() => {}));
  const hook = renderHook(() => usePrivatePreview(owner, "model-1", read, "failed")); await flush();
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(hook.result.current.preview).toBeUndefined();
  expect(hook.result.current.error).toBe("failed");
});

it("does not repeatedly renew a fixed-expiry image in its last seconds", async () => {
  const read = vi.fn().mockResolvedValue(preview());
  const hook = renderHook(() => usePrivatePreview(owner, "model-1", read, "failed")); await flush();
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(read).toHaveBeenCalledTimes(2);
  expect(hook.result.current.preview).toBeUndefined();
});

it("clears pixels immediately after a rejected refresh and lets the user retry", async () => {
  const read = vi.fn().mockResolvedValueOnce(preview()).mockRejectedValueOnce(Error("revoked"));
  const hook = renderHook(() => usePrivatePreview(owner, "model-1", read, "failed")); await flush();
  await act(() => vi.advanceTimersByTimeAsync(50_000));
  expect(hook.result.current.preview).toBeUndefined();
  expect(hook.result.current.error).toBe("failed");
  read.mockResolvedValueOnce(preview());
  act(() => hook.result.current.retry()); await flush();
  expect(hook.result.current.preview).toBeDefined();
});

it("keeps a valid frame during a brief network loss but never beyond its authorization deadline", async () => {
  const read = vi.fn().mockResolvedValueOnce(preview()).mockRejectedValue({ kind: "network" });
  const hook = renderHook(() => usePrivatePreview(owner, "model-1", read, "failed")); await flush();
  await act(() => vi.advanceTimersByTimeAsync(55_000));
  expect(hook.result.current.preview).toBeDefined();
  expect(read).toHaveBeenCalledTimes(3);
  await act(() => vi.advanceTimersByTimeAsync(5_000));
  expect(hook.result.current.preview).toBeUndefined();
  expect(hook.result.current.error).toBe("failed");
});

it("discards old owner bytes and late renewals on blur or account replacement", async () => {
  let finish!: (value: AgentImagePreview) => void;
  const read = vi.fn().mockResolvedValueOnce(preview()).mockImplementationOnce(() => new Promise<AgentImagePreview>(resolve => { finish = resolve; }));
  const hook = renderHook(({ identity }) => usePrivatePreview(identity, "model-1", read, "failed"), { initialProps: { identity: owner as object | null } });
  await flush(); await act(() => vi.advanceTimersByTimeAsync(50_000));
  hook.rerender({ identity: null });
  expect(hook.result.current.preview).toBeUndefined();
  await act(async () => { finish(preview()); });
  expect(hook.result.current.preview).toBeUndefined();
  expect(read.mock.calls[1]?.[0].aborted).toBe(true);
});

it("keeps the still-authorized image during manual retry and atomically replaces it", async () => {
  let finish!: (value: AgentImagePreview) => void;
  const read = vi.fn().mockResolvedValueOnce(preview()).mockImplementationOnce(() => new Promise<AgentImagePreview>(resolve => { finish = resolve; }));
  const hook = renderHook(() => usePrivatePreview(owner, "model-1", read, "failed")); await flush();
  const first = hook.result.current.preview;
  await act(() => vi.advanceTimersByTimeAsync(10000)); act(() => hook.result.current.retry()); await flush();
  expect(hook.result.current.preview).toBe(first); expect(hook.result.current.loading).toBe(false);
  const replacement = { ...preview(), dataUri: "data:image/png;base64,BBBB" };
  await act(async () => finish(replacement));
  expect(hook.result.current.preview).toBe(replacement);
});

it("manual retries cannot extend retained bytes beyond their original authorization", async () => {
  const read = vi.fn().mockResolvedValueOnce(preview()).mockRejectedValue({ kind: "network" });
  const hook = renderHook(() => usePrivatePreview(owner, "model-1", read, "failed")); await flush();
  await act(() => vi.advanceTimersByTimeAsync(10000)); act(() => hook.result.current.retry()); await flush();
  expect(hook.result.current.preview).toBeDefined();
  await act(() => vi.advanceTimersByTimeAsync(49999)); expect(hook.result.current.preview).toBeDefined();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(hook.result.current.preview).toBeUndefined(); expect(hook.result.current.error).toBe("failed");
});

it("a rejected manual retry revokes the previously valid frame immediately", async () => {
  const read = vi.fn().mockResolvedValueOnce(preview()).mockRejectedValue({ kind: "authentication" });
  const hook = renderHook(() => usePrivatePreview(owner, "model-1", read, "failed")); await flush();
  act(() => hook.result.current.retry()); await flush();
  expect(hook.result.current.preview).toBeUndefined(); expect(hook.result.current.error).toBe("failed");
});

it("uses the latest committed reader for renewal without restarting a valid frame", async () => {
  const firstRead = vi.fn().mockResolvedValue(preview());
  const committedRead = vi.fn().mockImplementation(async () => ({ ...preview(), dataUri: "data:image/png;base64,BBBB" }));
  const hook = renderHook(({ revision }) => usePrivatePreview(owner, "model-1", signal => revision === 0 ? firstRead(signal) : committedRead(signal), "failed"), { initialProps: { revision: 0 } });
  await flush(); const first = hook.result.current.preview;
  hook.rerender({ revision: 1 });
  expect(committedRead).not.toHaveBeenCalled();
  expect(hook.result.current.preview).toBe(first);
  await act(() => vi.advanceTimersByTimeAsync(50_000));
  expect(firstRead).toHaveBeenCalledTimes(1);
  expect(committedRead).toHaveBeenCalledTimes(1);
  expect(hook.result.current.preview?.dataUri).toBe("data:image/png;base64,BBBB");
});

it("does not publish a suspended render's reader to the committed image renewal", async () => {
  const committedRead = vi.fn().mockImplementation(async () => preview());
  const suspendedRead = vi.fn().mockImplementation(async () => ({ ...preview(), dataUri: "data:image/png;base64,BBBB" }));
  const pendingRender = new Promise<never>(() => {});
  const hook = renderHook(({ suspended }) => {
    const state = usePrivatePreview(owner, "model-1", suspended ? suspendedRead : committedRead, "failed");
    if (suspended) throw pendingRender;
    return state;
  }, { initialProps: { suspended: false }, wrapper: ({ children }: { children: ReactNode }) => <Suspense fallback={null}>{children}</Suspense> });
  await flush();
  act(() => startTransition(() => hook.rerender({ suspended: true })));
  await act(() => vi.advanceTimersByTimeAsync(50_000));
  expect(committedRead).toHaveBeenCalledTimes(2);
  expect(suspendedRead).not.toHaveBeenCalled();
});

it.each(["owner", "key"] as const)("rejects a late previous renewal after changing the %s", async changed => {
  let finish!: (value: AgentImagePreview) => void;
  const replacement = { ...preview(), dataUri: "data:image/png;base64,BBBB" };
  const read = vi.fn().mockResolvedValueOnce(preview())
    .mockImplementationOnce(() => new Promise<AgentImagePreview>(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(replacement);
  const hook = renderHook(({ identity, imageKey }) => usePrivatePreview(identity, imageKey, read, "failed"), { initialProps: { identity: owner, imageKey: "model-1" } });
  await flush(); await act(() => vi.advanceTimersByTimeAsync(50_000));
  hook.rerender({ identity: changed === "owner" ? {} : owner, imageKey: changed === "key" ? "model-2" : "model-1" });
  expect(hook.result.current.preview).toBeUndefined();
  expect(read.mock.calls[1]?.[0].aborted).toBe(true);
  await flush(); expect(hook.result.current.preview).toBe(replacement);
  await act(async () => finish(preview()));
  expect(hook.result.current.preview).toBe(replacement);
});
