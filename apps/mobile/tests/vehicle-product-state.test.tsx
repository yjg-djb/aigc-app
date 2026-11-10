import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useVehicleProductGeneration } from "../src/features/studio/useVehicleProductGeneration.ts";
import { useVehicleProductSelection } from "../src/features/studio/useVehicleProductSelection.ts";
import type { AgentWorkspaceClient } from "../src/features/agents/useAgentWorkspace.ts";
import type { AgentTask, AgentTerms, VehicleProductCommand, VehicleProductSource } from "../src/shared/ai/agentClient/index.ts";
import { prepareVehicleProduct } from "../src/shared/ai/agentClient/index.ts";

afterEach(cleanup);
const id = (n: number) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const terms: AgentTerms = { priceVersion: "v1", credits: 2, dispatchTtlSeconds: 300, undeliveredPolicy: "release_undelivered_v1" };
const input = { mode: "vehicle_product_v1" as const, projectId: id(1), item: { source: "favorite" as const, id: id(2) },
  vehicle: { id: id(3), sha256: "a".repeat(64), revision: "v1" }, scene: "自然光" };
const source: VehicleProductSource = { source: "favorite", id: id(2), productKey: id(4), productId: id(2), variantId: null,
  title: "车身贴膜", contentPath: `/api/ai/vehicle-product/sources/favorite/${id(2)}/content` };
function task(command: VehicleProductCommand): AgentTask { return { id: command.body.idempotencyKey, projectId: input.projectId, agent: "display", state: "queued",
  dispatchExpiresAt: null, canCancel: true, reason: null, submissionState: null, taskVersion: null, updatedAt: "2026-11-06T00:00:00Z",
  design: null, assets: [], billing: { credits: 2, priceVersion: "v1", state: "reserved", undeliveredPolicy: "release_undelivered_v1" } }; }
describe("vehicle product state", () => {
  it.each([["AI_VEHICLE_SOURCE_UNSUPPORTED", 409], ["AI_DISPLAY_VEHICLE_UNAVAILABLE", 409],
    ["AI_TRY_ON_VARIANT_REQUIRED", 409], ["AI_AGENT_INPUT_REVIEW_REQUIRED", 422]])("allows correcting a first %s admission rejection", async (code, status) => {
    const save = vi.fn(async (command: VehicleProductCommand) => ({ command, createdAt: "2026-11-06T00:00:00Z", expiresAt: "2026-11-07T00:00:00Z" }));
    const submit = vi.fn(async () => { throw Object.assign(Error("not admitted"), { kind: "server", code, status }); });
    const client = { accountId: id(10), saveVehicleProductDraft: save, submitVehicleProductDraft: submit } as unknown as AgentWorkspaceClient;
    const hook = renderHook(() => useVehicleProductGeneration(client, "synthetic-session-binding-a", true, terms));
    act(() => hook.result.current.start(input)); await waitFor(() => expect(hook.result.current.error).not.toBeNull());
    expect(hook.result.current).toMatchObject({ pending: null, busy: false, result: null });
    act(() => hook.result.current.start({ ...input, scene: "调整后的场景" }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]![0].body.idempotencyKey).not.toBe(save.mock.calls[0]![0].body.idempotencyKey);
  });
  it("clears an interrupted visit's busy state on return while retaining the authoritative task reference", async () => {
    const command = prepareVehicleProduct(id(10), id(12), terms, input);
    let finish!: (value: AgentTask) => void;
    const get = vi.fn(() => new Promise<AgentTask>(resolve => { finish = resolve; }));
    const client = { accountId: id(10), get } as unknown as AgentWorkspaceClient;
    const hook = renderHook(({ active }) => useVehicleProductGeneration(client, "synthetic-session-binding-a", active, terms),
      { initialProps: { active: true } });
    act(() => { expect(hook.result.current.hydrate({ task: task(command), intent: input })).toBe(true); });
    let read!: Promise<void>;
    act(() => { read = hook.result.current.refresh(); });
    expect(hook.result.current.busy).toBe(true);
    hook.rerender({ active: false });
    await act(async () => { finish({ ...task(command), state: "completed" }); await read; });
    hook.rerender({ active: true });
    await waitFor(() => expect(hook.result.current.busy).toBe(false));
    expect(hook.result.current.result?.task).toMatchObject({ id: command.body.idempotencyKey, state: "queued" });
    expect(hook.result.current.pending).toBeNull();
  });
  it("keeps the original paid command after a lost receipt", async () => {
    const save = vi.fn(async (command: VehicleProductCommand) => ({ command, createdAt: "2026-11-06T00:00:00Z", expiresAt: "2026-11-07T00:00:00Z" }));
    const submit = vi.fn(async (draft: Awaited<ReturnType<typeof save>>) => ({ item: task(draft.command), replayed: true }));
    submit.mockRejectedValueOnce(Error("network"));
    const client = { accountId: id(10), saveVehicleProductDraft: save, submitVehicleProductDraft: submit } as unknown as AgentWorkspaceClient;
    const hook = renderHook(() => useVehicleProductGeneration(client, "synthetic-session-binding-a", true, terms));
    act(() => hook.result.current.start(input)); await waitFor(() => expect(hook.result.current.error).not.toBeNull());
    const command = hook.result.current.pending!; act(() => hook.result.current.resume());
    await waitFor(() => expect(hook.result.current.result?.task.id).toBe(command.body.idempotencyKey));
    expect(save.mock.calls[1]![0]).toEqual(command); expect(submit).toHaveBeenCalledTimes(2);
  });
  it("does not select an item after its account changes", async () => {
    let finish!: (value: VehicleProductSource) => void;
    const client = { vehicleProductSource: vi.fn(() => new Promise<VehicleProductSource>(resolve => { finish = resolve; })) } as unknown as AgentWorkspaceClient;
    const hook = renderHook(({ binding }) => useVehicleProductSelection(client, binding, true), { initialProps: { binding: "one" } });
    let result!: Promise<boolean>;
    act(() => { result = hook.result.current.select("favorite", id(2)); }); hook.rerender({ binding: "two" });
    await act(async () => { finish(source); expect(await result).toBe(false); });
    expect(hook.result.current.item).toBeNull();
  });
  it("restores an unsubmitted draft and resumes with the same idempotency key", async () => {
    const command = prepareVehicleProduct(id(10), id(11), terms, input);
    const save = vi.fn(async (value: VehicleProductCommand) => ({ command: value, createdAt: "2026-11-06T00:00:00Z", expiresAt: "2026-11-07T00:00:00Z" }));
    const submit = vi.fn(async (draft: Awaited<ReturnType<typeof save>>) => ({ item: task(draft.command), replayed: false }));
    const client = { accountId: id(10), saveVehicleProductDraft: save, submitVehicleProductDraft: submit,
      get: vi.fn(async () => { throw Object.assign(Error("not admitted"), { kind: "server", status: 404 }); }) } as unknown as AgentWorkspaceClient;
    const hook = renderHook(() => useVehicleProductGeneration(client, "synthetic-session-binding-a", true, terms));
    await act(async () => { await hook.result.current.restore(command); });
    expect(hook.result.current.pending).toEqual(command);
    act(() => hook.result.current.resume()); await waitFor(() => expect(hook.result.current.result?.task.id).toBe(id(11)));
    expect(save.mock.calls[0]![0]).toEqual(command);
  });
  it("rejects a late source read after another selection changes", async () => {
    let finish!: (value: VehicleProductSource) => void;
    const client = { vehicleProductSource: vi.fn(() => new Promise<VehicleProductSource>(resolve => { finish = resolve; })) } as unknown as AgentWorkspaceClient;
    const hook = renderHook(() => useVehicleProductSelection(client, "one", true)); let result!: Promise<boolean>;
    act(() => { result = hook.result.current.select("favorite", id(2)); hook.result.current.clear(); });
    await act(async () => { finish(source); expect(await result).toBe(false); }); expect(hook.result.current.item).toBeNull();
  });
  it("does not silently select a changed catalog product", async () => {
    const client = { vehicleProductSource: vi.fn(async () => ({ ...source, productKey: id(5) })) } as unknown as AgentWorkspaceClient;
    const hook = renderHook(() => useVehicleProductSelection(client, "one", true));
    await act(async () => { expect(await hook.result.current.select("favorite", id(2), () => true, source.productKey)).toBe(false); });
    expect(hook.result.current.item).toBeNull();
  });
});
