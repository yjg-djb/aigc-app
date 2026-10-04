import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MobileApiError } from "../src/platform/network/apiError";
import { useContentMutationController } from "../src/features/content/useContentMutationController";

const receipt = { requestId: "write-A", traceId: null, replayed: false };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function command(id: string) {
  return { fingerprint: id, operation: "content-like" as const, targetId: id, successMessage: id,
    mutate: vi.fn().mockResolvedValue(receipt), readAuthority: vi.fn().mockResolvedValue(true),
    authorityEvidence: () => [], acceptAuthority: vi.fn(), verifyAuthority: vi.fn() };
}
afterEach(cleanup);

it.each(["success", "network", "conflict"] as const)("lets the new account act while the old %s response cannot clear or unblock its request", async outcome => {
  const old = command("old"), next = command("new");
  const oldWrite = deferred<typeof receipt>(), newWrite = deferred<typeof receipt>();
  old.mutate.mockReturnValue(oldWrite.promise); next.mutate.mockReturnValue(newWrite.promise);
  const { result, rerender } = renderHook(({ account }) => useContentMutationController(account, "work"), { initialProps: { account: "synthetic-account-A" } });
  let oldTask!: Promise<unknown>, newTask!: Promise<unknown>;
  act(() => { oldTask = result.current.execute(old); });
  rerender({ account: "synthetic-account-B" });
  act(() => { newTask = result.current.execute(next); });
  expect(next.mutate).toHaveBeenCalledTimes(1); expect(result.current.busy).toBe(true);
  await act(async () => {
    if (outcome === "success") oldWrite.resolve(receipt);
    else oldWrite.reject(new MobileApiError({ kind: outcome === "network" ? "network" : "server", code: "OLD", message: "old", status: outcome === "conflict" ? 409 : undefined }));
    await oldTask;
  });
  expect(old.readAuthority).not.toHaveBeenCalled(); expect(old.acceptAuthority).not.toHaveBeenCalled();
  expect(result.current.busy).toBe(true);
  await act(async () => { await result.current.execute(next); });
  expect(next.mutate).toHaveBeenCalledTimes(1);
  await act(async () => { newWrite.resolve(receipt); await newTask; });
  expect(next.acceptAuthority).toHaveBeenCalledOnce(); expect(result.current.feedback.status).toBe("success");
});

it("rejects an old A response and stale callbacks after switching A to B and back to A", async () => {
  const old = command("old"), current = command("current"), read = deferred<boolean>();
  old.readAuthority.mockReturnValue(read.promise);
  const { result, rerender } = renderHook(({ account }) => useContentMutationController(account, "work"), { initialProps: { account: "synthetic-account-A" } });
  const staleExecute = result.current.execute;
  let task!: Promise<unknown>;
  await act(async () => { task = result.current.execute(old); });
  rerender({ account: "synthetic-account-B" }); rerender({ account: "synthetic-account-A" });
  expect(result.current.feedback.status).toBe("idle");
  await act(async () => { await staleExecute(current); });
  expect(current.mutate).not.toHaveBeenCalled();
  await act(async () => { read.resolve(true); await task; });
  expect(old.acceptAuthority).not.toHaveBeenCalled(); expect(result.current.feedback.status).toBe("idle");
  await act(async () => { await result.current.execute(current); });
  expect(current.acceptAuthority).toHaveBeenCalledOnce();
});

it("preserves the same retry key when other commands or reset try to replace an uncertain operation", async () => {
  const pending = command("pending"), other = command("other");
  pending.mutate.mockRejectedValueOnce(new MobileApiError({ kind: "timeout", code: "TIMEOUT", message: "unknown" })).mockResolvedValue(receipt);
  const { result } = renderHook(() => useContentMutationController("synthetic-account-A", "work"));
  await act(async () => { await result.current.execute(pending); });
  await act(async () => { result.current.reset(); await result.current.execute(other); await result.current.execute(other, true); });
  expect(other.mutate).not.toHaveBeenCalled(); expect(result.current.feedback.status).toBe("failure");
  await act(async () => { await result.current.retry(); });
  expect(pending.mutate).toHaveBeenCalledTimes(2);
  const first = pending.mutate.mock.calls[0], retry = pending.mutate.mock.calls[1];
  if (!first || !retry) throw new Error("Expected both original-command attempts");
  expect(first[0]).toEqual(expect.any(String));
  expect(retry[0]).toBe(first[0]);
  expect(retry[1]).toEqual(expect.objectContaining({ setReaction: expect.any(Function), getContentAuthority: expect.any(Function) }));
  expect(pending.acceptAuthority).toHaveBeenCalledOnce();
});

it("does not read or publish after unmount and a duplicate tap sends only once", async () => {
  const pending = command("pending"), write = deferred<typeof receipt>(); pending.mutate.mockReturnValue(write.promise);
  const { result, unmount } = renderHook(() => useContentMutationController("synthetic-account-A", "work"));
  let task!: Promise<unknown>;
  act(() => { task = result.current.execute(pending); });
  await act(async () => { await result.current.execute(pending); });
  expect(pending.mutate).toHaveBeenCalledTimes(1); unmount();
  await act(async () => { write.resolve(receipt); await task; });
  expect(pending.readAuthority).not.toHaveBeenCalled(); expect(pending.acceptAuthority).not.toHaveBeenCalled();
});

it("releases a resolved conflict after refreshing authority so the next deliberate action can proceed", async () => {
  const conflict = command("conflict"), next = command("next");
  conflict.mutate.mockRejectedValue(new MobileApiError({ kind: "server", code: "CONFLICT", message: "changed", status: 409 }));
  const { result } = renderHook(() => useContentMutationController("synthetic-account-A", "work"));
  await act(async () => { expect(await result.current.execute(conflict)).toBe("conflict-refreshed"); });
  expect(conflict.acceptAuthority).toHaveBeenCalledOnce();
  expect(result.current.feedback).toMatchObject({ status: "failure", retryPolicy: "refresh", authorityRefreshed: true });
  await act(async () => { await result.current.execute(next); });
  expect(next.acceptAuthority).toHaveBeenCalledOnce();
});
