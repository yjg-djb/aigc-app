import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useDisplayRecommendation } from "../src/features/studio/useDisplayRecommendation.ts";
import type { AgentWorkspaceClient } from "../src/features/agents/useAgentWorkspace.ts";

afterEach(cleanup);
const profile = { version: 1 as const, source: "work" as const, id: "80000000-0000-4000-8000-000000000001", subject: "vehicle" as const,
  placement: "vehicle_body" as const, selectionRoute: "single_work" as const, garmentSlot: null };
const client = (read: (...args: unknown[]) => Promise<unknown>) => ({ displayProductProfile: read } as unknown as AgentWorkspaceClient);

it("returns an owned recommendation and exposes its current revision", async () => {
  const read = vi.fn(async () => profile), owner = client(read), hook = renderHook(() => useDisplayRecommendation(owner, true));
  let result: Awaited<ReturnType<typeof hook.result.current.read>> | undefined;
  await act(async () => { result = await hook.result.current.read("work", profile.id); });
  expect(result).toMatchObject({ status: "ready", profile });
  if (result?.status === "ready") expect(hook.result.current.isCurrent(result.revision)).toBe(true);
  expect(read).toHaveBeenCalledWith("work", profile.id, expect.any(AbortSignal));
});

it("rejects a delayed recommendation after the screen loses focus or the account changes", async () => {
  let release!: (value: typeof profile) => void;
  const old = client(() => new Promise(resolve => { release = resolve; })), next = client(async () => profile);
  const hook = renderHook(({ owner, active }) => useDisplayRecommendation(owner, active), { initialProps: { owner: old, active: true } });
  let pending!: Promise<Awaited<ReturnType<typeof hook.result.current.read>>>;
  act(() => { pending = hook.result.current.read("work", profile.id); });
  hook.rerender({ owner: next, active: false });
  await act(async () => { release(profile); expect((await pending).status).toBe("cancelled"); });
  expect(hook.result.current.loading).toBe(false);
});

it("reports an actual read failure and does not accept a concurrent request", async () => {
  let reject!: (value: Error) => void;
  const owner = client(() => new Promise((_resolve, fail) => { reject = fail; }));
  const hook = renderHook(() => useDisplayRecommendation(owner, true));
  let first!: Promise<Awaited<ReturnType<typeof hook.result.current.read>>>;
  act(() => { first = hook.result.current.read("work", profile.id); });
  expect((await hook.result.current.read("work", profile.id)).status).toBe("cancelled");
  await act(async () => { reject(Error("offline")); expect((await first).status).toBe("failed"); });
  expect(hook.result.current.loading).toBe(false);
});
