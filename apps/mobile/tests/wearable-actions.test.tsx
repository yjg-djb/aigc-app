import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { alertCalls } from "./native-test-boundary.tsx";
import { useStudioWearableActions } from "../src/features/studio/useStudioWearableActions.ts";
import type { WearableSourceItem } from "../src/shared/ai/agentClient/index.ts";
import type { StudioSelectionSnapshot } from "../src/features/studio/studioSelectionUndo.ts";

afterEach(() => { cleanup(); alertCalls.length = 0; });
const item = (id: string, slot: WearableSourceItem["slot"]): WearableSourceItem => ({ source: "favorite", id,
  productKey: id, productId: id, variantId: null, title: id, slot, contentPath: "/private", unavailableReason: null });
const emptySnapshot = (wearableItems: readonly WearableSourceItem[]): StudioSelectionSnapshot => ({
  wearableItems, tryOnItems: [], workId: null, workSubject: null, sceneTask: undefined, vehicleItem: null, vehicleChoice: null, modelId: "model",
});

it("silently replaces a conflicting piece in 1 step without Alert popups and offers undo", () => {
  const ring = item("ring", "hand"), next = item("new", "hand"), replace = vi.fn(() => "replaced");
  const flashUndo = vi.fn();
  const snapshot = emptySnapshot([ring]);
  const options = {
    catalog: { selectedItems: [ring], getSelectedItems: () => [ring], selectionVersion: () => 1, replace },
    tryOn: { singleWork: false }, scene: { edited: vi.fn() }, enabled: true, disabled: false, modelId: "model", models: [],
    flash: vi.fn(), flashUndo, captureSnapshot: () => snapshot, dismiss: vi.fn(), openPicker: vi.fn(), openSelected: vi.fn(), selectWork: vi.fn(),
  } as unknown as Parameters<typeof useStudioWearableActions>[0];
  const hook = renderHook(() => useStudioWearableActions(options));
  act(() => hook.result.current.select(next));
  expect(alertCalls).toHaveLength(0);
  expect(replace).toHaveBeenCalledWith(next, 1);
  expect(options.scene.edited).toHaveBeenCalledOnce();
  expect(flashUndo).toHaveBeenCalledWith("已替换手饰", snapshot);
});

it("reports stale replacement cleanly if the catalog rejects the expected selection version", () => {
  const ring = item("ring", "hand"), next = item("new", "hand"), replace = vi.fn(() => "stale");
  const flashUndo = vi.fn();
  const options = {
    catalog: { selectedItems: [ring], getSelectedItems: () => [ring], selectionVersion: () => 1, replace },
    tryOn: { singleWork: false }, scene: { edited: vi.fn() }, enabled: true, disabled: false, modelId: "model", models: [],
    flash: vi.fn(), flashUndo, captureSnapshot: () => emptySnapshot([ring]), dismiss: vi.fn(), openPicker: vi.fn(), openSelected: vi.fn(), selectWork: vi.fn(),
  } as unknown as Parameters<typeof useStudioWearableActions>[0];
  const hook = renderHook(() => useStudioWearableActions(options));
  act(() => hook.result.current.select(next));
  expect(alertCalls).toHaveLength(0);
  expect(options.scene.edited).not.toHaveBeenCalled();
  expect(flashUndo).not.toHaveBeenCalled();
  expect(options.flash).toHaveBeenCalledOnce();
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
