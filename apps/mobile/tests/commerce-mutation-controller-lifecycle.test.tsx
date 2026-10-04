import { StrictMode, useMemo } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MobileApiError } from "../src/platform/network/apiError.ts";
import type { CommerceCartSnapshot } from "../src/shared/commerce/commerceTypes.ts";
import type { CommerceMutationRepository } from "../src/shared/commerce/commerceSessionRepository.ts";
import { useCommerceMutationController } from "../src/features/commerce/useCommerceMutationController.ts";

const api = vi.hoisted(() => ({ request: vi.fn(), requestWithMetadata: vi.fn() }));
vi.mock("../src/shared/api/mobileApi.ts", () => ({ mobileApi: api }));
vi.mock("../src/shared/config/mobileRuntime.ts", () => ({ mobileApiConfiguration: { status: "configured", baseUrl: "https://synthetic.invalid" } }));

const accountA = "synthetic-commerce-controller-account-A";
const accountB = "synthetic-commerce-controller-account-B";
const authority: CommerceCartSnapshot = { items: [], version: "synthetic-server-version" };
const accepted = vi.fn<(value: typeof authority) => void>();
const receiverScope = {};
function useTestController(binding: string) {
  const receiver = useMemo(() => ({ resource: "cart" as const, sessionBinding: binding, scope: receiverScope, isCurrent: () => true,
    accept: (value: typeof authority) => { accepted(value); return true; } }), [binding]);
  return useCommerceMutationController(binding, receiver);
}
type Authority = typeof authority;
type Controller = ReturnType<typeof useTestController>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

// Synthetic command outcomes isolate the real hook's ownership and ordering.
// Repository session fencing remains real; receipt/authority decoders have separate contracts.
function command(fingerprint = "synthetic-cart-add") {
  return {
    fingerprint,
    operation: "commerce-cart-add" as const,
    targetId: "synthetic-product",
    successMessage: "synthetic confirmed write",
    mutate: vi.fn<(key: string, repository: CommerceMutationRepository) => Promise<void>>().mockResolvedValue(undefined),
    readAuthority: vi.fn<(repository: CommerceMutationRepository) => Promise<Authority>>().mockResolvedValue(authority),
    verifyAuthority: vi.fn<(value: Authority) => void>(),
    acceptAuthority: vi.fn<(value: Authority) => void>(),
  };
}

function start(controller: Controller, input: ReturnType<typeof command>) {
  let result!: ReturnType<Controller["execute"]>;
  act(() => { result = controller.execute(input); });
  return result;
}

beforeEach(() => { accepted.mockReset(); api.request.mockReset(); api.requestWithMetadata.mockReset(); });
afterEach(cleanup);

it("survives StrictMode replay and confirms one write only after authority verification", async () => {
  const write = deferred<void>(), read = deferred<Authority>(), input = command();
  input.mutate.mockReturnValueOnce(write.promise); input.readAuthority.mockReturnValueOnce(read.promise);
  const view = renderHook(() => useTestController(accountA), { wrapper: StrictMode });
  const pending = start(view.result.current, input);
  expect(view.result.current.busy).toBe(true);
  await expect(view.result.current.execute(command("duplicate"))).resolves.toBe("failure");
  expect(input.readAuthority).not.toHaveBeenCalled();
  await act(async () => write.resolve(undefined));
  expect(input.readAuthority).toHaveBeenCalledTimes(1);
  expect(view.result.current.feedback.status).toBe("submitting");
  expect(accepted).not.toHaveBeenCalled();
  await act(async () => { read.resolve(authority); expect(await pending).toBe("success"); });
  expect(input.mutate).toHaveBeenCalledTimes(1);
  expect(input.verifyAuthority).toHaveBeenCalledExactlyOnceWith(authority);
  expect(accepted).toHaveBeenCalledExactlyOnceWith(authority);
  expect(input.verifyAuthority.mock.invocationCallOrder[0]).toBeLessThan(accepted.mock.invocationCallOrder[0]!);
  expect(view.result.current.feedback.status).toBe("success");
  expect(view.result.current.busy).toBe(false);
});

it.each(["mutation", "authority"] as const)("invalidates callbacks and delayed %s completion on unmount", async phase => {
  const gate = deferred<void>(), input = command();
  if (phase === "mutation") input.mutate.mockImplementationOnce(() => gate.promise);
  else input.readAuthority.mockImplementationOnce(async () => { await gate.promise; return authority; });
  const view = renderHook(() => useTestController(accountA));
  const retained = view.result.current, pending = start(retained, input);
  await act(async () => { await Promise.resolve(); });
  view.unmount();
  expect(retained.reset()).toBe(false);
  await expect(retained.retry()).resolves.toBe("failure");
  const later = command("after-unmount");
  await expect(retained.execute(later)).resolves.toBe("failure");
  await act(async () => { gate.resolve(undefined); expect(await pending).toBe("failure"); });
  expect(input.readAuthority).toHaveBeenCalledTimes(phase === "mutation" ? 0 : 1);
  expect(input.verifyAuthority).not.toHaveBeenCalled();
  expect(accepted).not.toHaveBeenCalled();
  expect(later.mutate).not.toHaveBeenCalled();
});

it("does not revive old callbacks or authority after A to B to A", async () => {
  const read = deferred<Authority>(), input = command(); input.readAuthority.mockReturnValueOnce(read.promise);
  const view = renderHook(({ binding }) => useTestController(binding), { initialProps: { binding: accountA } });
  const retained = view.result.current, pending = start(retained, input);
  await act(async () => { await Promise.resolve(); });
  view.rerender({ binding: accountB }); view.rerender({ binding: accountA });
  expect(retained.reset()).toBe(false);
  await expect(retained.execute(command("obsolete"))).resolves.toBe("failure");
  await expect(retained.retry()).resolves.toBe("failure");
  await act(async () => { read.resolve(authority); expect(await pending).toBe("failure"); });
  expect(input.verifyAuthority).not.toHaveBeenCalled(); expect(accepted).not.toHaveBeenCalled();
  expect(view.result.current.feedback.status).toBe("idle");
  const fresh = command("fresh-A");
  await act(async () => { expect(await view.result.current.execute(fresh)).toBe("success"); });
  expect(accepted).toHaveBeenCalledExactlyOnceWith(authority);
});

it("an old finally cannot clear the next account's in-flight ticket", async () => {
  const oldWrite = deferred<void>(), newWrite = deferred<void>();
  const old = command("old-A"), fresh = command("fresh-B"), duplicate = command("second-B");
  old.mutate.mockReturnValueOnce(oldWrite.promise); fresh.mutate.mockReturnValueOnce(newWrite.promise);
  const view = renderHook(({ binding }) => useTestController(binding), { initialProps: { binding: accountA } });
  const oldPending = start(view.result.current, old);
  view.rerender({ binding: accountB });
  const freshPending = start(view.result.current, fresh);
  await act(async () => { oldWrite.resolve(undefined); expect(await oldPending).toBe("failure"); });
  expect(view.result.current.busy).toBe(true);
  expect(view.result.current.reset()).toBe(false);
  await expect(view.result.current.execute(duplicate)).resolves.toBe("failure");
  expect(duplicate.mutate).not.toHaveBeenCalled(); expect(old.readAuthority).not.toHaveBeenCalled();
  await act(async () => { newWrite.resolve(undefined); expect(await freshPending).toBe("success"); });
  expect(fresh.mutate).toHaveBeenCalledTimes(1); expect(accepted).toHaveBeenCalledTimes(1);
});

it("the real repository from an obsolete scope cannot send after returning to the same account", async () => {
  const write = deferred<void>(), input = command(); input.mutate.mockReturnValueOnce(write.promise);
  const view = renderHook(({ binding }) => useTestController(binding), { initialProps: { binding: accountA } });
  const pending = start(view.result.current, input);
  const repository = input.mutate.mock.calls[0]![1];
  view.rerender({ binding: accountB }); view.rerender({ binding: accountA });
  await expect(repository.listAddresses()).rejects.toMatchObject({ code: "COMMERCE_MUTATION_SESSION_CHANGED" });
  expect(api.request).not.toHaveBeenCalled(); expect(api.requestWithMetadata).not.toHaveBeenCalled();
  await act(async () => { write.resolve(undefined); expect(await pending).toBe("failure"); });
});

it("retains the original command and key after an unknown result and blocks replacement writes", async () => {
  const input = command(), replacement = command("replacement");
  input.mutate.mockRejectedValueOnce(new MobileApiError({ kind: "network", code: "OFFLINE", message: "synthetic lost response" }));
  const view = renderHook(() => useTestController(accountA), { wrapper: StrictMode });
  await act(async () => { expect(await view.result.current.execute(input)).toBe("failure"); });
  const originalKey = input.mutate.mock.calls[0]![0];
  expect(input.readAuthority).not.toHaveBeenCalled(); expect(view.result.current.canRetrySameKey).toBe(true);
  expect(view.result.current.reset()).toBe(false);
  await expect(view.result.current.execute(replacement)).resolves.toBe("failure");
  expect(replacement.mutate).not.toHaveBeenCalled();
  await act(async () => { expect(await view.result.current.retry()).toBe("success"); });
  expect(input.mutate.mock.calls.map(([key]) => key)).toEqual([originalKey, originalKey]);
  expect(accepted).toHaveBeenCalledExactlyOnceWith(authority);
  expect(view.result.current.canRetrySameKey).toBe(false);
  const next = command();
  await act(async () => { expect(await view.result.current.execute(next)).toBe("success"); });
  expect(next.mutate.mock.calls[0]![0]).not.toBe(originalKey);
});

it("does not publish success when the authoritative GET fails after a verified write", async () => {
  const input = command();
  input.readAuthority.mockRejectedValueOnce(new MobileApiError({ kind: "server", status: 500, code: "READ_FAILED", message: "synthetic read failure" }));
  const view = renderHook(() => useTestController(accountA));
  await act(async () => { expect(await view.result.current.execute(input)).toBe("failure"); });
  expect(view.result.current.feedback).toMatchObject({ status: "failure", retryPolicy: "same-key" });
  expect(input.verifyAuthority).not.toHaveBeenCalled(); expect(accepted).not.toHaveBeenCalled();
  const originalKey = input.mutate.mock.calls[0]![0];
  await act(async () => { expect(await view.result.current.retry()).toBe("success"); });
  expect(input.mutate.mock.calls.map(([key]) => key)).toEqual([originalKey]);
  expect(input.verifyAuthority).toHaveBeenCalledExactlyOnceWith(authority);
  expect(accepted).toHaveBeenCalledExactlyOnceWith(authority);
});
