import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { alertCalls } from "./native-test-boundary.tsx";
import { useStudioWearableActions } from "../src/features/studio/useStudioWearableActions.ts";
import type { WearableSourceItem } from "../src/shared/ai/agentClient/index.ts";

afterEach(() => { cleanup(); alertCalls.length = 0; });
const item = (id: string, slot: WearableSourceItem["slot"]): WearableSourceItem => ({ source: "favorite", id,
  productKey: id, productId: id, variantId: null, title: id, slot, contentPath: "/private", unavailableReason: null });
it("requires explicit confirmation before replacing a conflicting piece", () => {
  const ring = item("ring", "hand"), next = item("new", "hand"), replace = vi.fn(() => "replaced");
  const options = { catalog: { selectedItems: [ring], getSelectedItems: () => [ring], selectionVersion: () => 1, replace },
    tryOn: { singleWork: false }, scene: { edited: vi.fn() }, enabled: true, disabled: false, modelId: "model", models: [],
    flash: vi.fn(), dismiss: vi.fn(), openPicker: vi.fn(), openSelected: vi.fn(), selectWork: vi.fn() } as unknown as Parameters<typeof useStudioWearableActions>[0];
  const hook = renderHook(() => useStudioWearableActions(options));
  act(() => hook.result.current.select(next));
  expect(replace).not.toHaveBeenCalled(); expect(alertCalls).toHaveLength(1);
  act(() => alertCalls[0]!.at(-1)?.onPress?.());
  expect(replace).toHaveBeenCalledWith(next, 1);
});
it("refuses replacement if selection has changed while the confirmation is open", () => {
  let version = 1;
  const ring = item("ring", "hand"), next = item("new", "hand"), replace = vi.fn((_item, expected) => expected === version ? "replaced" : "stale");
  const options = { catalog: { selectedItems: [ring], getSelectedItems: () => [ring], selectionVersion: () => version, replace },
    tryOn: { singleWork: false }, scene: { edited: vi.fn() }, enabled: true, disabled: false, modelId: "model", models: [],
    flash: vi.fn(), dismiss: vi.fn(), openPicker: vi.fn(), openSelected: vi.fn(), selectWork: vi.fn() } as unknown as Parameters<typeof useStudioWearableActions>[0];
  const hook = renderHook(() => useStudioWearableActions(options));
  act(() => hook.result.current.select(next)); version++;
  act(() => alertCalls[0]!.at(-1)?.onPress?.());
  expect(options.scene.edited).not.toHaveBeenCalled(); expect(options.flash).toHaveBeenCalledTimes(2);
});
it("keeps the first product selected when the user still needs to choose a person", () => {
  const ring = item("ring", "hand"), toggle = vi.fn(() => "add"), openPicker = vi.fn();
  const options = { catalog: { selectedItems: [], getSelectedItems: () => [], selectionVersion: () => 1, toggle },
    tryOn: { singleWork: false, workId: null }, scene: { edited: vi.fn() }, enabled: true, disabled: false, modelId: null, models: [],
    flash: vi.fn(), dismiss: vi.fn(), openPicker, openSelected: vi.fn(), selectWork: vi.fn() } as unknown as Parameters<typeof useStudioWearableActions>[0];
  const hook = renderHook(() => useStudioWearableActions(options));
  act(() => hook.result.current.select(ring));
  expect(toggle).toHaveBeenCalledWith(ring); expect(openPicker).toHaveBeenCalledOnce();
});
