import { useEffect, useLayoutEffect, useRef } from "react";
import type { AgentTask, SystemModel, WearableSourceItem } from "../../shared/ai/agentClient/index.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";
import { studioWearableCopy } from "../../shared/messages/studioWearable.ts";
import { assessWearableSelection, wearableSlotConflict } from "./wearableSelection.ts";
import { slotDisplayLabel, type StudioSelectionSnapshot } from "./studioSelectionUndo.ts";
import type { useWearableCatalog } from "./useWearableCatalog.ts";
import type { useStudioTryOn } from "./useStudioTryOn.ts";
import type { useStudioScene } from "./useStudioScene.ts";

/** Rhythm A: 1-step silent replacement & stage switch with instant undo support. */
export function useStudioWearableActions(options: {
  readonly catalog: ReturnType<typeof useWearableCatalog>;
  readonly tryOn: ReturnType<typeof useStudioTryOn>;
  readonly scene: ReturnType<typeof useStudioScene>;
  readonly enabled: boolean;
  readonly disabled: boolean;
  readonly modelId: string | null;
  readonly models: readonly SystemModel[];
  flash(message: string): void;
  flashUndo?(message: string, snapshot: StudioSelectionSnapshot): void;
  captureSnapshot?(): StudioSelectionSnapshot;
  onItemSelected?(): void;
  dismiss(): void;
  openPicker(): void;
  openSelected(): void;
  selectWork(task: AgentTask, switchSnapshot?: StudioSelectionSnapshot): void;
}) {
  const latest = useRef(options);
  useLayoutEffect(() => { latest.current = options; });
  useEffect(() => {
    if (options.enabled && options.tryOn.workId && options.catalog.selectedItems.length) latest.current.catalog.clear();
  }, [options.enabled, options.tryOn.workId, options.catalog.selectedItems.length]);

  function notifyUndo(current: typeof options, message: string, snapshot?: StudioSelectionSnapshot) {
    if (snapshot && current.flashUndo) current.flashUndo(message, snapshot);
    else current.flash(message);
  }

  function select(item: WearableSourceItem, switchSnapshot?: StudioSelectionSnapshot) {
    const current = latest.current;
    if (current.disabled) return;
    const selected = current.catalog.getSelectedItems();
    const result = assessWearableSelection(selected, item);
    if (result === "unavailable") {
      current.flash(item.unavailableReason === "AI_TRY_ON_VARIANT_REQUIRED" ? copy.variantRequired
        : item.unavailableReason === "AI_TRY_ON_IMAGE_UNAVAILABLE" ? copy.catalogImageUnavailable : copy.displayUnavailable);
      return;
    }
    if (result === "limit") { current.flash(studioWearableCopy.limit); return; }

    // Switching directly from a single object/scene work to wearable stage.
    if ((switchSnapshot || current.tryOn.singleWork) && result !== "remove" && current.modelId === null && !current.models[0]) {
      current.flash(copy.noModels);
      current.openPicker();
      return;
    }
    if (current.tryOn.singleWork && result !== "remove") {
      const snapshot = switchSnapshot ?? current.captureSnapshot?.();
      if (current.catalog.toggle(item) !== "add") { current.flash(copy.replaceStale); return; }
      current.tryOn.clearWork();
      current.scene.clear();
      if (current.modelId === null && current.models[0]) current.tryOn.selectModel(current.models[0].id);
      current.scene.edited();
      current.onItemSelected?.();
      notifyUndo(current, copy.switchedToWearable, snapshot);
      return;
    }

    // Same-slot garment/accessory replacement: silent 1-step swap + undo.
    if (result === "conflict") {
      const version = current.catalog.selectionVersion();
      const conflicts = selected.filter(value => value.slot !== null && item.slot !== null && wearableSlotConflict(value.slot, item.slot));
      if (!conflicts.length) { current.flash(copy.replaceStale); return; }
      const snapshot = switchSnapshot ?? current.captureSnapshot?.();
      if (current.catalog.replace(item, version) !== "replaced") { current.flash(copy.replaceStale); return; }
      current.scene.edited();
      current.onItemSelected?.();
      notifyUndo(current, copy.replacedSlot(slotDisplayLabel(item.slot)), snapshot);
      return;
    }

    if (result === "add" && current.modelId === null && current.models[0]) {
      current.tryOn.selectModel(current.models[0].id);
    }
    const outcome = current.catalog.toggle(item);
    if (outcome === "stale") { current.flash(copy.replaceStale); return; }
    if (outcome === "inactive") return;
    if (outcome !== "add" && outcome !== "remove") { current.flash(copy.displayUnavailable); return; }
    current.scene.edited();
    if (outcome === "add") current.onItemSelected?.();
    if (result === "add" && current.modelId === null && !current.models[0]) {
      current.flash(copy.noModels);
      current.openPicker();
      return;
    }
    if (result === "add" && switchSnapshot) {
      notifyUndo(current, copy.switchedToWearable, switchSnapshot);
      return;
    }
    current.dismiss();
  }

  function selectWork(task: AgentTask, switchSnapshot?: StudioSelectionSnapshot) {
    const current = latest.current;
    if (current.disabled) return;
    const selected = current.catalog.getSelectedItems();
    const snapshot = switchSnapshot ?? (selected.length ? current.captureSnapshot?.() : undefined);
    // Defer clearing wearables until the work profile resolves cleanly in selectWork.
    current.selectWork(task, snapshot);
  }

  return { select, selectWork };
}
