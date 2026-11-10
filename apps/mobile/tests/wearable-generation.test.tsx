import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useWearableGeneration } from "../src/features/studio/useWearableGeneration.ts";
import { decodeWearableInput } from "../src/shared/ai/agentClient/wearable.ts";
import type { AgentWorkspaceClient } from "../src/features/agents/useAgentWorkspace.ts";
import type { AgentTask, AgentTerms, WearableCommand } from "../src/shared/ai/agentClient/index.ts";

afterEach(cleanup);
const id = (n: number) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const terms: AgentTerms = { priceVersion: "v1", credits: 2, dispatchTtlSeconds: 300, undeliveredPolicy: "release_undelivered_v1" };
const input = decodeWearableInput({ mode: "wearable_v1", projectId: id(1), modelId: id(2), scene: "自然光", view: "hand",
  overallGenerationId: null, items: [{ source: "favorite", id: id(3), slot: "hand" }] });
function task(command: WearableCommand): AgentTask { return { id: command.body.idempotencyKey, projectId: input.projectId, agent: "display", state: "queued",
  dispatchExpiresAt: null, canCancel: true, reason: null, submissionState: null, taskVersion: null, updatedAt: "2026-11-06T00:00:00Z",
  design: null, assets: [], billing: { credits: 2, priceVersion: "v1", state: "reserved", undeliveredPolicy: "release_undelivered_v1" } }; }
describe("wearable generation recovery", () => {
  it.each([
    ["AI_WEARABLE_INPUT_INVALID", 400], ["AI_WEARABLE_ITEM_CONFLICT", 409], ["AI_WEARABLE_ANCHOR_CHANGED", 409],
    ["AI_TRY_ON_VARIANT_REQUIRED", 409], ["AI_TRY_ON_SOURCE_UNAVAILABLE", 404], ["AI_PERSON_PHOTO_CONTENT_INVALID", 422],
    ["AI_AGENT_INPUT_REVIEW_REQUIRED", 422], ["AI_OPERATIONS_PAUSED", 503],
    ["AI_TRY_ON_SOURCE_CHECK_TIMEOUT", 503], ["AI_TRY_ON_SOURCE_CHECK_UNAVAILABLE", 503],
  ])("releases a first confirmed %s rejection so the selection can be corrected", async (code, status) => {
    const save = vi.fn(async (command: WearableCommand) => ({ command, createdAt: "2026-11-06T00:00:00Z", expiresAt: "2026-11-07T00:00:00Z" }));
    const submit = vi.fn(async () => { throw Object.assign(Error("not admitted"), { kind: "server", code, status }); });
    const client = { accountId: id(10), saveWearableDraft: save, submitWearableDraft: submit } as unknown as AgentWorkspaceClient;
    const hook = renderHook(() => useWearableGeneration(client, "synthetic-session-binding-a", true, terms));
    act(() => hook.result.current.start(input)); await waitFor(() => expect(hook.result.current.error).not.toBeNull());
    expect(hook.result.current).toMatchObject({ pending: null, busy: false, result: null });
    act(() => hook.result.current.start({ ...input, scene: "调整后的场景" }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]![0].body.idempotencyKey).not.toBe(save.mock.calls[0]![0].body.idempotencyKey);
  });
  it("retains a lost wearable command when a later source rejection cannot disprove its earlier admission", async () => {
    const save = vi.fn(async (command: WearableCommand) => ({ command, createdAt: "2026-11-06T00:00:00Z", expiresAt: "2026-11-07T00:00:00Z" }));
    const submit = vi.fn(async () => { throw Object.assign(Error("source changed"), { kind: "server", code: "AI_TRY_ON_SOURCE_CHANGED", status: 409 }); });
    submit.mockRejectedValueOnce(Error("lost receipt"));
    const client = { accountId: id(10), saveWearableDraft: save, submitWearableDraft: submit } as unknown as AgentWorkspaceClient;
    const hook = renderHook(() => useWearableGeneration(client, "synthetic-session-binding-a", true, terms));
    act(() => hook.result.current.start(input)); await waitFor(() => expect(hook.result.current.error).not.toBeNull());
    const command = hook.result.current.pending!; act(() => hook.result.current.resume());
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2)); await waitFor(() => expect(hook.result.current.busy).toBe(false));
    expect(hook.result.current.pending).toEqual(command);
  });
  it("saves first, retains the original key after a lost receipt, and retries the same draft", async () => {
    const save = vi.fn(async (command: WearableCommand) => ({ command, createdAt: "2026-11-06T00:00:00Z", expiresAt: "2026-11-07T00:00:00Z" }));
    const submit = vi.fn(async (draft: Awaited<ReturnType<typeof save>>) => ({ item: task(draft.command), replayed: true }));
    submit.mockRejectedValueOnce(Error("synthetic network failure"));
    const client = { accountId: id(10), saveWearableDraft: save, submitWearableDraft: submit } as unknown as AgentWorkspaceClient;
    const hook = renderHook(() => useWearableGeneration(client, "synthetic-session-binding-a", true, terms));
    act(() => hook.result.current.start(input));
    await waitFor(() => expect(hook.result.current.error).not.toBeNull());
    const command = hook.result.current.pending!;
    expect(command.body.input).toEqual(input); expect(save).toHaveBeenCalledTimes(1);
    act(() => hook.result.current.resume());
    await waitFor(() => expect(hook.result.current.result?.task.id).toBe(command.body.idempotencyKey));
    expect(save).toHaveBeenCalledTimes(2); expect(save.mock.calls[1]![0]).toEqual(command);
    expect(hook.result.current.pending).toBeNull();
  });
  it("does not apply a late result after the account changes", async () => {
    let finish!: (value: { command: WearableCommand; createdAt: string; expiresAt: string }) => void;
    const save = vi.fn((command: WearableCommand) => {
      expect(command.accountId).toBe(id(10));
      return new Promise<{ command: WearableCommand; createdAt: string; expiresAt: string }>(resolve => { finish = resolve; });
    });
    const client = { accountId: id(10), saveWearableDraft: save, submitWearableDraft: vi.fn() } as unknown as AgentWorkspaceClient;
    const hook = renderHook(({ binding }) => useWearableGeneration(client, binding, true, terms),
      { initialProps: { binding: "synthetic-session-binding-a" } });
    act(() => hook.result.current.start(input));
    const command = save.mock.calls[0]![0];
    hook.rerender({ binding: "synthetic-session-binding-b" });
    await act(async () => finish({ command, createdAt: "2026-11-06T00:00:00Z", expiresAt: "2026-11-07T00:00:00Z" }));
    expect(hook.result.current.pending).toBeNull(); expect(hook.result.current.result).toBeNull();
  });
  it("keeps an uncertain earlier submission even when a later retry reports changed pricing", async () => {
    const save = vi.fn(async (command: WearableCommand) => ({ command, createdAt: "2026-11-06T00:00:00Z", expiresAt: "2026-11-07T00:00:00Z" }));
    const submit = vi.fn(async () => { throw Error("synthetic network failure"); });
    const client = { accountId: id(10), saveWearableDraft: save, submitWearableDraft: submit } as unknown as AgentWorkspaceClient;
    const hook = renderHook(() => useWearableGeneration(client, "synthetic-session-binding-a", true, terms));
    act(() => hook.result.current.start(input)); await waitFor(() => expect(hook.result.current.error).not.toBeNull());
    const first = hook.result.current.pending!;
    save.mockRejectedValueOnce(Object.assign(Error("price"), { kind: "server", status: 409, code: "AI_AGENT_APP_PRICE_CHANGED" }));
    act(() => hook.result.current.resume());
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(hook.result.current.busy).toBe(false));
    expect(hook.result.current.pending).toEqual(first);
  });
  it("requires recovery when another device has an unsubmitted draft", async () => {
    const save = vi.fn(async (command: WearableCommand) => { expect(command.accountId).toBe(id(10)); throw Object.assign(Error("draft"),
      { kind: "server", status: 409, code: "AI_WEARABLE_DRAFT_UNRESOLVED" }); });
    const client = { accountId: id(10), saveWearableDraft: save } as unknown as AgentWorkspaceClient;
    const hook = renderHook(() => useWearableGeneration(client, "synthetic-session-binding-a", true, terms));
    act(() => hook.result.current.start(input));
    await waitFor(() => expect(hook.result.current.recoveryRequired).toBe(true));
    expect(hook.result.current.pending).toBeNull();
    act(() => hook.result.current.start(input)); expect(save).toHaveBeenCalledTimes(1);
    act(() => hook.result.current.acknowledgeRecovery());
    act(() => hook.result.current.start(input)); await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  });
  it("keeps the overall result when a detail completes and switches cached views without new submissions", async () => {
    const save = vi.fn(async (command: WearableCommand) => ({ command, createdAt: "2026-11-06T00:00:00Z", expiresAt: "2026-11-07T00:00:00Z" }));
    const submit = vi.fn(async (draft: Awaited<ReturnType<typeof save>>) => ({ item: { ...task(draft.command), state: "completed" as const,
      canCancel: false, billing: { ...task(draft.command).billing, state: "charged" as const } }, replayed: false }));
    const client = { accountId: id(10), saveWearableDraft: save, submitWearableDraft: submit } as unknown as AgentWorkspaceClient;
    const hook = renderHook(() => useWearableGeneration(client, "synthetic-session-binding-a", true, terms));
    const mixed = decodeWearableInput({ ...input, view: "overall", items: [{ source: "favorite", id: id(3), slot: "hand" },
      { source: "work", id: id(4), slot: "top" }] });
    act(() => hook.result.current.start(mixed));
    await waitFor(() => expect(hook.result.current.views.overall?.task.state).toBe("completed"));
    const parent = hook.result.current.views.overall!.task.id;
    act(() => hook.result.current.start(decodeWearableInput({ ...mixed, view: "hand", overallGenerationId: parent })));
    await waitFor(() => expect(hook.result.current.views.hand?.task.state).toBe("completed"));
    act(() => { expect(hook.result.current.selectView("overall")).toBe(true); });
    expect(hook.result.current.result?.task.id).toBe(parent);
    act(() => { expect(hook.result.current.selectView("hand")).toBe(true); });
    expect(hook.result.current.result?.intent.overallGenerationId).toBe(parent);
    expect(submit).toHaveBeenCalledTimes(2);
  });
});
