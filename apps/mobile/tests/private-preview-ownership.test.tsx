import { act, cleanup, renderHook } from "@testing-library/react";
import { startTransition, StrictMode, Suspense, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usePrivatePreview } from "../src/features/agents/usePrivatePreview.ts";
import type { AgentImagePreview } from "../src/shared/ai/agentClient/index.ts";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
const preview = (): AgentImagePreview => ({ dataUri: "data:image/png;base64,AAAA", expiresAt: new Date(Date.now() + 60_000).toISOString() });
const flush = async () => { await act(async () => { await Promise.resolve(); }); };

it.each(["owner", "key", "blur"] as const)("old image and retry callbacks cannot clear or reload a replacement after %s changes", async changed => {
  const owner = {}, replacement = {};
  const read = vi.fn(async () => preview());
  const hook = renderHook(({ identity, imageKey }) => usePrivatePreview(identity, imageKey, read, "failed"), {
    initialProps: { identity: owner as object | null, imageKey: "first" },
  });
  await flush(); const old = hook.result.current;
  hook.rerender({ identity: changed === "owner" ? replacement : changed === "blur" ? null : owner, imageKey: changed === "key" ? "second" : "first" });
  await flush();
  if (changed === "blur") { hook.rerender({ identity: owner, imageKey: "first" }); await flush(); }
  const current = hook.result.current.preview, reads = read.mock.calls.length;
  expect(current).toBeDefined();
  act(() => old.onImageError());
  expect(hook.result.current.preview).toBe(current);
  act(() => old.retry()); await flush();
  expect(read).toHaveBeenCalledTimes(reads);
  expect(hook.result.current.preview).toBe(current);
});

it.each(["owner", "key"] as const)("an old %s callback stays expired after A to B to A", async changed => {
  const owner = {}, other = {};
  const read = vi.fn(async () => preview());
  const hook = renderHook(({ identity, imageKey }) => usePrivatePreview(identity, imageKey, read, "failed"), { initialProps: { identity: owner, imageKey: "first" } });
  await flush(); const old = hook.result.current;
  hook.rerender({ identity: changed === "owner" ? other : owner, imageKey: changed === "key" ? "second" : "first" }); await flush();
  hook.rerender({ identity: owner, imageKey: "first" }); await flush();
  const current = hook.result.current.preview;
  act(() => { old.onImageError(); old.retry(); }); await flush();
  expect(hook.result.current.preview).toBe(current);
  expect(read).toHaveBeenCalledTimes(3);
});

it("a late image error cannot revoke a renewed grant even when its data URI is identical", async () => {
  const owner = {}, read = vi.fn(async () => preview());
  const hook = renderHook(() => usePrivatePreview(owner, "first", read, "failed"));
  await flush(); const old = hook.result.current;
  await act(() => vi.advanceTimersByTimeAsync(50_000));
  const current = hook.result.current.preview;
  expect(current?.dataUri).toBe(old.preview?.dataUri);
  expect(current?.expiresAt).not.toBe(old.preview?.expiresAt);
  act(() => old.onImageError());
  expect(hook.result.current.preview).toBe(current);
  act(() => old.retry()); await flush();
  expect(read).toHaveBeenCalledTimes(2);
});

it("the previous retry callback cannot restart the replacement request while it retains the same frame", async () => {
  let finish!: (value: AgentImagePreview) => void;
  const owner = {}, read = vi.fn().mockResolvedValueOnce(preview()).mockImplementationOnce(() => new Promise<AgentImagePreview>(resolve => { finish = resolve; }));
  const hook = renderHook(() => usePrivatePreview(owner, "first", read, "failed"));
  await flush(); const old = hook.result.current;
  act(() => old.retry()); await flush();
  expect(hook.result.current.preview).toBe(old.preview);
  act(() => old.retry()); await flush();
  expect(read).toHaveBeenCalledTimes(2);
  const next = preview(); await act(async () => finish(next));
  expect(hook.result.current.preview).toBe(next);
});

it("callbacks retained during a disabled preview cannot clear or restart a later active preview", async () => {
  const owner = {}, read = vi.fn(async () => preview());
  const hook = renderHook(({ identity }) => usePrivatePreview(identity, "first", read, "failed"), { initialProps: { identity: null as object | null } });
  const disabled = hook.result.current;
  hook.rerender({ identity: owner }); await flush();
  const current = hook.result.current.preview;
  act(() => { disabled.onImageError(); disabled.retry(); }); await flush();
  expect(hook.result.current.preview).toBe(current);
  expect(read).toHaveBeenCalledTimes(1);
});

it("uncommitted replacement callbacks cannot affect the committed preview or its renewal", async () => {
  const owner = {}, replacement = {}, read = vi.fn(async () => preview());
  const waiting = new Promise<never>(() => {});
  let uncommitted: ReturnType<typeof usePrivatePreview> | undefined;
  const hook = renderHook(({ suspended }) => {
    const result = usePrivatePreview(suspended ? replacement : owner, suspended ? "second" : "first", read, "failed");
    if (suspended) { uncommitted = result; throw waiting; }
    return result;
  }, { initialProps: { suspended: false }, wrapper: ({ children }: { children: ReactNode }) => <Suspense fallback={null}>{children}</Suspense> });
  await flush(); const current = hook.result.current.preview;
  act(() => startTransition(() => hook.rerender({ suspended: true })));
  expect(uncommitted).toBeDefined();
  act(() => { uncommitted?.onImageError(); uncommitted?.retry(); }); await flush();
  expect(hook.result.current.preview).toBe(current);
  expect(read).toHaveBeenCalledTimes(1);
  await act(() => vi.advanceTimersByTimeAsync(50_000));
  expect(read).toHaveBeenCalledTimes(2);
  expect(hook.result.current.preview).toBeDefined();
});

it("current callbacks remain effective under StrictMode and disposed callbacks cannot affect a remount", async () => {
  const owner = {}, read = vi.fn(async () => preview());
  const wrapper = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;
  const first = renderHook(() => usePrivatePreview(owner, "first", read, "failed"), { wrapper }); await flush();
  act(() => first.result.current.onImageError());
  expect(first.result.current.error).toBe("failed");
  act(() => first.result.current.retry()); await flush();
  expect(first.result.current.preview).toBeDefined();
  const old = first.result.current; first.unmount();
  const second = renderHook(() => usePrivatePreview(owner, "first", read, "failed"), { wrapper }); await flush();
  const current = second.result.current.preview, reads = read.mock.calls.length;
  act(() => { old.onImageError(); old.retry(); }); await flush();
  expect(second.result.current.preview).toBe(current);
  expect(read).toHaveBeenCalledTimes(reads);
  second.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["onImageError", "retry"] as const)("rejects old %s after a renewal resolves but before React commits its new frame", async operation => {
  let finish!: (value: AgentImagePreview) => void;
  const owner = {}, read = vi.fn().mockResolvedValueOnce(preview()).mockImplementationOnce(() => new Promise<AgentImagePreview>(resolve => { finish = resolve; }));
  const hook = renderHook(() => usePrivatePreview(owner, "first", read, "failed"));
  await flush(); const old = hook.result.current;
  await act(() => vi.advanceTimersByTimeAsync(50_000));
  const next = preview();
  await act(async () => { finish(next); await Promise.resolve(); old[operation](); });
  expect(hook.result.current.preview).toBe(next);
  expect(read).toHaveBeenCalledTimes(2);
});

it("a save-triggered retry while the first image is loading waits for that request", async () => {
  let finish!: (value: AgentImagePreview) => void;
  const owner = {}, read = vi.fn(() => new Promise<AgentImagePreview>(resolve => { finish = resolve; }));
  const hook = renderHook(() => usePrivatePreview(owner, "first", read, "failed"));
  expect(hook.result.current.loading).toBe(true);
  act(() => hook.result.current.retry()); await flush();
  expect(read).toHaveBeenCalledTimes(1);
  const next = preview(); await act(async () => finish(next));
  expect(hook.result.current.preview).toBe(next);
});
