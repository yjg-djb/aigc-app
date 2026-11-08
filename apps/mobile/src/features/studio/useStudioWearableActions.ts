import { useEffect, useLayoutEffect, useRef } from "react";
import { Alert } from "react-native";
import type { AgentTask, SystemModel, WearableSourceItem } from "../../shared/ai/agentClient/index.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";
import { studioWearableCopy } from "../../shared/messages/studioWearable.ts";
import { assessWearableSelection, wearableSlotConflict } from "./wearableSelection.ts";
import type { useWearableCatalog } from "./useWearableCatalog.ts";
import type { useStudioTryOn } from "./useStudioTryOn.ts";
import type { useStudioScene } from "./useStudioScene.ts";

/** Existing confirmation pattern; no selection conflict silently removes another item. */
export function useStudioWearableActions(options: { readonly catalog: ReturnType<typeof useWearableCatalog>;
  readonly tryOn: ReturnType<typeof useStudioTryOn>; readonly scene: ReturnType<typeof useStudioScene>;
  readonly enabled: boolean; readonly disabled: boolean; readonly modelId: string | null; readonly models: readonly SystemModel[];
  flash(message: string): void; dismiss(): void; openPicker(): void; openSelected(): void;
  selectWork(task: AgentTask): void;
}) {
  const latest = useRef(options); useLayoutEffect(() => { latest.current = options; });
  useEffect(() => {
    if (options.enabled && options.tryOn.workId && options.catalog.selectedItems.length) latest.current.catalog.clear();
  }, [options.enabled, options.tryOn.workId, options.catalog.selectedItems.length]);
  function select(item: WearableSourceItem) {
    const current = latest.current;
    if (current.disabled) return;
    const selected = current.catalog.getSelectedItems(), result = assessWearableSelection(selected, item);
    if (result === "unavailable") { current.flash(item.unavailableReason === "AI_TRY_ON_VARIANT_REQUIRED" ? copy.variantRequired
      : item.unavailableReason === "AI_TRY_ON_IMAGE_UNAVAILABLE" ? copy.catalogImageUnavailable : copy.displayUnavailable); return; }
    if (result === "limit") { current.flash(studioWearableCopy.limit); return; }
    if (current.tryOn.singleWork && result !== "remove") {
      const workId = current.tryOn.workId, version = current.catalog.selectionVersion();
      current.flash(copy.displayConflict);
      Alert.alert(copy.replaceTitle, copy.replaceDetail(`「${copy.design}」`, `「${item.title}」`), [
        { text: copy.replaceCancel, style: "cancel", onPress: current.dismiss },
        { text: copy.viewSelected, onPress: () => { latest.current.dismiss(); latest.current.openSelected(); } },
        { text: copy.replaceConfirm, onPress: () => {
          const now = latest.current;
          if (now.disabled || now.tryOn.workId !== workId || now.catalog.selectionVersion() !== version) { now.flash(copy.replaceStale); return; }
          if (now.catalog.toggle(item) !== "add") { now.flash(copy.replaceStale); return; }
          now.tryOn.clearWork(); now.scene.clear();
          if (now.modelId === null && now.models[0]) now.tryOn.selectModel(now.models[0].id);
          now.dismiss(); now.scene.edited();
          if (now.modelId === null && !now.models[0]) { now.flash(copy.noModels); now.openPicker(); }
        } },
      ]); return;
    }
    if (result === "conflict") {
      const version = current.catalog.selectionVersion();
      const conflicts = selected.filter(value => value.slot !== null && item.slot !== null && wearableSlotConflict(value.slot, item.slot));
      if (!conflicts.length) { current.flash(copy.replaceStale); return; }
      current.flash(copy.displayConflict);
      Alert.alert(copy.replaceTitle, copy.replaceDetail(conflicts.map(value => `「${value.title}」`).join("、"), `「${item.title}」`), [
        { text: copy.replaceCancel, style: "cancel", onPress: current.dismiss },
        { text: copy.viewSelected, onPress: () => { latest.current.dismiss(); latest.current.openSelected(); } },
        { text: copy.replaceConfirm, onPress: () => {
          const now = latest.current;
          if (now.disabled || now.catalog.replace(item, version) !== "replaced") { now.flash(copy.replaceStale); return; }
          now.dismiss(); now.scene.edited();
        } },
      ]); return;
    }
    if (result === "add" && current.modelId === null) {
      if (current.models[0]) current.tryOn.selectModel(current.models[0].id);
    }
    const outcome = current.catalog.toggle(item);
    if (outcome === "stale") { current.flash(copy.replaceStale); return; }
    if (outcome === "inactive") return;
    if (outcome !== "add" && outcome !== "remove") { current.flash(copy.displayUnavailable); return; }
    current.dismiss(); current.scene.edited();
    if (result === "add" && current.modelId === null && !current.models[0]) { current.flash(copy.noModels); current.openPicker(); }
  }
  function selectWork(task: AgentTask) {
    const current = latest.current;
    if (current.disabled) return;
    const selected = current.catalog.getSelectedItems();
    if (!selected.length) { current.selectWork(task); return; }
    const version = current.catalog.selectionVersion(), names = selected.map(value => `「${value.title}」`).join("、");
    current.flash(copy.displayConflict);
    Alert.alert(copy.replaceTitle, copy.replaceDetail(names, `「${copy.design}」`), [
      { text: copy.replaceCancel, style: "cancel", onPress: current.dismiss },
      { text: copy.viewSelected, onPress: () => { latest.current.dismiss(); latest.current.openSelected(); } },
      { text: copy.replaceConfirm, onPress: () => {
        const now = latest.current;
        if (now.disabled || now.catalog.selectionVersion() !== version) { now.flash(copy.replaceStale); return; }
        // The screen clears the old selection only after the work is actually resolved.
        now.dismiss(); now.selectWork(task);
      } },
    ]);
  }
  return { select, selectWork };
}
