import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useWearableAvailability } from "../src/features/studio/useWearableAvailability.ts";
import type { AgentWorkspaceClient } from "../src/features/agents/useAgentWorkspace.ts";

afterEach(cleanup);
it.each([[true, "available"], [false, "legacy"]] as const)("recognizes explicit capability or an older server", async (enabled, expected) => {
  const client = { wearableAvailability: vi.fn(async () => {
    if (!enabled) throw Object.assign(Error("older server"), { status: 404 }); return { available: true };
  }) } as unknown as AgentWorkspaceClient;
  const hook = renderHook(() => useWearableAvailability(client, "owner", true));
  await waitFor(() => expect(hook.result.current.status).toBe(expected));
});
it("keeps a network or capability failure visible rather than treating it as an older server", async () => {
  const client = { wearableAvailability: vi.fn(async () => { throw Object.assign(Error("offline"), { kind: "network" }); }) } as unknown as AgentWorkspaceClient;
  const hook = renderHook(() => useWearableAvailability(client, "owner", true));
  await waitFor(() => expect(hook.result.current.status).toBe("error"));
  expect(hook.result.current.error).not.toBeNull();
});
