import { act } from "react";
import { renderHook, waitFor, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { usePrivateOwnershipBlocks } from "../../src/app/features/admin/usePrivateRecovery";
import type { RecoveryApi, OwnershipBlock } from "../../src/app/features/admin/privateRecoveryApi";
import { ApiRequestError } from "../../src/app/services/httpClient";
const id = "12345678-1234-4234-8234-123456789abc";
const item: OwnershipBlock = { generationId: id, state: "needs_review", reason: "original_identity_missing", agentScope: "missing" };
const page = { items: [item], nextCursor: null };
afterEach(cleanup);
function api() { return { ownershipBlocks: vi.fn<RecoveryApi["ownershipBlocks"]>(async () => page), list: vi.fn(), read: vi.fn(), review: vi.fn() } satisfies RecoveryApi; }
it("discards a late previous page after a new read starts", async () => {
  const client = api(); let release!: (value: typeof page) => void;
  client.ownershipBlocks.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const hook = renderHook(() => usePrivateOwnershipBlocks(client));
  await waitFor(() => expect(client.ownershipBlocks).toHaveBeenCalledTimes(1));
  client.ownershipBlocks.mockResolvedValue({ items: [], nextCursor: null });
  await act(async () => hook.result.current.load());
  await act(async () => release(page));
  expect(hook.result.current.items).toEqual([]);
  expect(client.ownershipBlocks.mock.calls[0]![1].aborted).toBe(true);
});
it("clears previously rendered entries after an authorization failure", async () => {
  const client = api(), hook = renderHook(() => usePrivateOwnershipBlocks(client));
  await waitFor(() => expect(hook.result.current.items).toEqual([item]));
  client.ownershipBlocks.mockRejectedValue(new ApiRequestError("revoked", 403, "AI_PRIVATE_OPERATIONS_ADMIN_REQUIRED", null));
  await act(async () => hook.result.current.load());
  expect(hook.result.current.items).toBeNull(); expect(hook.result.current.denied).toBe(true);
});
it("aborts ownership requests on page unmount", async () => {
  const client = api(), hook = renderHook(() => usePrivateOwnershipBlocks(client));
  await waitFor(() => expect(client.ownershipBlocks).toHaveBeenCalledTimes(1));
  hook.unmount(); expect(client.ownershipBlocks.mock.calls[0]![1].aborted).toBe(true);
});
