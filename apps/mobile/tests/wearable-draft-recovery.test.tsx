import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useWearableDraftRecovery } from "../src/features/studio/useWearableDraftRecovery.ts";
import type { AgentWorkspaceClient } from "../src/features/agents/useAgentWorkspace.ts";

afterEach(cleanup);
const dependencies = () => ({ catalog: { cancelRestore: vi.fn() }, generation: { acknowledgeRecovery: vi.fn() }, tryOn: {} }) as unknown as {
  catalog: Parameters<typeof useWearableDraftRecovery>[3]; generation: Parameters<typeof useWearableDraftRecovery>[4];
  tryOn: Parameters<typeof useWearableDraftRecovery>[5] };
it("keeps generation blocked and exposes recovery failure instead of assuming no draft", async () => {
  const client = { wearableDrafts: vi.fn(async () => { throw Object.assign(Error("offline"), { kind: "network" }); }) } as unknown as AgentWorkspaceClient;
  const deps = dependencies(), hook = renderHook(() => useWearableDraftRecovery(client, "owner-a", true, deps.catalog, deps.generation, deps.tryOn));
  await waitFor(() => expect(hook.result.current.error).not.toBeNull());
  expect(hook.result.current.loading).toBe(false);
});
it("ignores a prior account's delayed draft response", async () => {
  let finish!: (value: { items: never[]; nextAfter: null }) => void;
  const first = { wearableDrafts: vi.fn(() => new Promise(resolve => { finish = resolve; })) } as unknown as AgentWorkspaceClient;
  const second = { wearableDrafts: vi.fn(async () => ({ items: [], nextAfter: null })) } as unknown as AgentWorkspaceClient;
  const deps = dependencies(), hook = renderHook(({ client, binding }) => useWearableDraftRecovery(client, binding, true, deps.catalog, deps.generation, deps.tryOn),
    { initialProps: { client: first, binding: "owner-a" } });
  hook.rerender({ client: second, binding: "owner-b" });
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  await act(async () => finish({ items: [], nextAfter: null }));
  expect(hook.result.current.error).toBeNull(); expect(deps.catalog.cancelRestore).toHaveBeenCalled();
});
