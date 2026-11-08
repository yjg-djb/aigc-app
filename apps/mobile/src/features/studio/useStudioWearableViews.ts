import { useLayoutEffect, useRef } from "react";
import { Alert } from "react-native";
import type { WearableView } from "../../shared/ai/agentClient/index.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";
import { studioWearableCopy } from "../../shared/messages/studioWearable.ts";
import type { useWearableCatalog } from "./useWearableCatalog.ts";
import type { useWearableGeneration } from "./useWearableGeneration.ts";
import { matchesWearableDetail, wearableDetailIntent } from "./wearableDisplayState.ts";

/** A newly generated detail needs explicit cost confirmation; cached views are free to revisit. */
export function useStudioWearableViews(options: { readonly catalog: ReturnType<typeof useWearableCatalog>;
  readonly generation: ReturnType<typeof useWearableGeneration>; readonly modelId: string | null;
  readonly scene: string; readonly credits: number | undefined; readonly disabled: boolean; flash(message: string): void }) {
  const latest = useRef(options); useLayoutEffect(() => { latest.current = options; });
  function select(view: WearableView) {
    const current = latest.current;
    if (current.disabled) return;
    const overall = current.generation.views.overall, cached = current.generation.views[view], items = current.catalog.getSelectedItems();
    if (!overall) return;
    if (view === "overall") {
      if (!overall.task.assets.some(asset => asset.kind === "model_display" && Date.parse(asset.expiresAt) > Date.now())) {
        current.flash(copy.sourceUnavailable); return;
      }
      current.generation.selectView(view); return;
    }
    if (cached && matchesWearableDetail(cached, overall, items, current.modelId, current.scene)
      && cached.task.state === "completed" && cached.task.assets.some(asset => Date.parse(asset.expiresAt) > Date.now())) {
      current.generation.selectView(view); return;
    }
    if (current.credits === undefined) { current.flash(copy.feePending); return; }
    let intent;
    try { intent = wearableDetailIntent(overall, items, current.modelId, current.scene, view, Date.now()); }
    catch { current.flash(copy.replaceStale); return; }
    const version = current.catalog.selectionVersion(), parent = overall.task.id, credits = current.credits;
    Alert.alert(studioWearableCopy.detailTitle(studioWearableCopy[view]), studioWearableCopy.detailCost(studioWearableCopy[view], credits), [
      { text: copy.replaceCancel, style: "cancel" },
      { text: studioWearableCopy.generateDetail, onPress: () => {
        const now = latest.current;
        if (now.disabled || now.catalog.selectionVersion() !== version || now.generation.views.overall?.task.id !== parent
          || now.credits !== credits) { now.flash(copy.replaceStale); return; }
        try {
          const fresh = wearableDetailIntent(now.generation.views.overall, now.catalog.getSelectedItems(), now.modelId, now.scene, view, Date.now());
          if (JSON.stringify(fresh) !== JSON.stringify(intent)) { now.flash(copy.replaceStale); return; }
          now.generation.start(fresh);
        } catch { now.flash(copy.replaceStale); }
      } },
    ]);
  }
  return { select };
}
