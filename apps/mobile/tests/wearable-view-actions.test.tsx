import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { alertCalls } from "./native-test-boundary.tsx";
import { useStudioWearableViews } from "../src/features/studio/useStudioWearableViews.ts";
import { decodeWearableInput } from "../src/shared/ai/agentClient/wearable.ts";
import type { AgentTask } from "../src/shared/ai/agentClient/index.ts";

afterEach(() => { cleanup(); alertCalls.length = 0; });
const id = (n: number) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const items = [{ source: "favorite" as const, id: id(1), slot: "top" as const, productKey: id(8), unavailableReason: null },
  { source: "favorite" as const, id: id(2), slot: "hand" as const, productKey: id(9), unavailableReason: null }];
const intent = decodeWearableInput({ mode: "wearable_v1", projectId: id(3), modelId: id(4), scene: "自然光", view: "overall",
  overallGenerationId: null, items: items.map(({ source, id, slot }) => ({ source, id, slot })) });
const task: AgentTask = { id: id(5), agent: "display", projectId: id(3), state: "completed", dispatchExpiresAt: null, canCancel: false,
  reason: null, submissionState: "bound", taskVersion: 3, updatedAt: "2026-11-06T00:00:00Z", design: null,
  billing: { credits: 2, priceVersion: "v1", state: "charged", undeliveredPolicy: "release_undelivered_v1" },
  assets: [{ id: id(6), kind: "model_display", contentPath: "/private", expiresAt: new Date(Date.now() + 60000).toISOString() }] };
it("does not submit when the selection changes while the cost confirmation is open", () => {
  let version = 1;
  const start = vi.fn(), flash = vi.fn();
  const input = { catalog: { getSelectedItems: () => items, selectionVersion: () => version },
    generation: { views: { overall: { task, intent } }, start }, modelId: id(4), scene: "自然光", credits: 2, disabled: false, flash } as unknown as Parameters<typeof useStudioWearableViews>[0];
  const hook = renderHook(() => useStudioWearableViews(input));
  act(() => hook.result.current.select("hand")); expect(start).not.toHaveBeenCalled();
  version++; act(() => alertCalls[0]!.at(-1)?.onPress?.());
  expect(start).not.toHaveBeenCalled(); expect(flash).toHaveBeenCalledOnce();
});
it("reopens a matching cached detail without asking to generate or spending again", () => {
  const selectView = vi.fn(), start = vi.fn();
  const detail = { task: { ...task, id: id(10) }, intent: decodeWearableInput({ ...intent, view: "hand", overallGenerationId: task.id }) };
  const input = { catalog: { getSelectedItems: () => items, selectionVersion: () => 1 },
    generation: { views: { overall: { task, intent }, hand: detail }, selectView, start }, modelId: id(4), scene: "自然光", credits: 2, disabled: false, flash: vi.fn() } as unknown as Parameters<typeof useStudioWearableViews>[0];
  const hook = renderHook(() => useStudioWearableViews(input));
  act(() => hook.result.current.select("hand"));
  expect(selectView).toHaveBeenCalledWith("hand"); expect(start).not.toHaveBeenCalled(); expect(alertCalls).toHaveLength(0);
});
