import { useLayoutEffect, useRef } from "react";
import { Alert } from "react-native";
import type { AgentTask, TryOnSourceItem, WearableSourceItem } from "../../shared/ai/agentClient/index.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";
import type { useVehicleProductSelection } from "./useVehicleProductSelection.ts";
import type { useStudioTryOn } from "./useStudioTryOn.ts";
import type { useStudioScene } from "./useStudioScene.ts";

type Item = TryOnSourceItem | WearableSourceItem;
type Catalog = { getSelectedItems(): readonly Item[]; selectionVersion(): number; clear(): void };
const key = (item: Item) => "productKey" in item ? item.productKey : item.garmentKey;

/** The first product owns the scene; replacements always use the existing confirmation. */
export function useVehicleProductActions(options: { readonly catalog: Catalog; readonly selection: ReturnType<typeof useVehicleProductSelection>;
  readonly tryOn: ReturnType<typeof useStudioTryOn>; readonly scene: ReturnType<typeof useStudioScene>; readonly disabled: boolean;
  flash(message: string): void; dismiss(): void; openSelected(): void; selectItem(item: Item): void; selectWork(task: AgentTask): void }) {
  const latest = useRef(options), busy = useRef(false); useLayoutEffect(() => { latest.current = options; });
  async function applyVehicle(item: Item, version: number, selectedVersion: number, work: string | null) {
    const start = latest.current;
    if (busy.current) return; busy.current = true;
    try {
      const ok = await start.selection.select(item.source, item.id, () => {
        const now = latest.current;
        return !now.disabled && now.catalog.selectionVersion() === version && now.selection.version() === selectedVersion && now.tryOn.workId === work;
      }, key(item));
      if (!ok) { latest.current.flash(copy.replaceStale); return; }
      const now = latest.current; now.catalog.clear(); if (now.tryOn.workId) now.tryOn.clearWork(); now.scene.clear(); now.dismiss();
    } catch { latest.current.flash(copy.sourceUnavailable); }
    finally { busy.current = false; }
  }
  function confirmReplacement(title: string, accept: () => void) {
    const current = latest.current, selected = current.selection.current().item;
    current.flash(copy.displayConflict);
    Alert.alert(copy.replaceTitle, copy.replaceDetail(`「${selected?.title ?? copy.design}」`, `「${title}」`), [
      { text: copy.replaceCancel, style: "cancel", onPress: current.dismiss },
      { text: copy.viewSelected, onPress: () => { latest.current.dismiss(); latest.current.openSelected(); } },
      { text: copy.replaceConfirm, onPress: accept },
    ]);
  }
  function select(item: Item) {
    const current = latest.current;
    if (current.disabled || busy.current) return;
    const selectedVehicle = current.selection.current().item;
    if (item.unavailableReason === "AI_VEHICLE_PRODUCT_READY") {
      if (selectedVehicle?.productKey === key(item)) { current.selection.clear(); current.scene.edited(); current.dismiss(); return; }
      const version = current.catalog.selectionVersion(), selectedVersion = current.selection.version(), work = current.tryOn.workId;
      const previous = selectedVehicle ? `「${selectedVehicle.title}」` : (current.catalog.getSelectedItems().map(value => `「${value.title}」`).join("、") || (work ? `「${copy.design}」` : ""));
      if (!previous) { void applyVehicle(item, version, selectedVersion, work); return; }
      current.flash(copy.displayConflict);
      Alert.alert(copy.replaceTitle, copy.replaceDetail(previous, `「${item.title}」`), [
        { text: copy.replaceCancel, style: "cancel", onPress: current.dismiss },
        { text: copy.viewSelected, onPress: () => { latest.current.dismiss(); latest.current.openSelected(); } },
        { text: copy.replaceConfirm, onPress: () => { void applyVehicle(item, version, selectedVersion, work); } },
      ]); return;
    }
    if (!selectedVehicle || item.unavailableReason !== null || item.slot === null) { current.selectItem(item); return; }
    const version = current.selection.version(), catalogVersion = current.catalog.selectionVersion();
    confirmReplacement(item.title, () => {
      const now = latest.current;
      if (now.disabled || now.selection.version() !== version || now.catalog.selectionVersion() !== catalogVersion) { now.flash(copy.replaceStale); return; }
      now.selection.clear(); now.selectItem(item);
    });
  }
  function selectWork(task: AgentTask) {
    const current = latest.current, selectedVehicle = current.selection.current().item;
    if (current.disabled || busy.current) return;
    if (!selectedVehicle) { current.selectWork(task); return; }
    const version = current.selection.version(), catalogVersion = current.catalog.selectionVersion();
    confirmReplacement(copy.design, () => {
      const now = latest.current;
      if (now.disabled || now.selection.version() !== version || now.catalog.selectionVersion() !== catalogVersion) { now.flash(copy.replaceStale); return; }
      now.selection.clear(); now.selectWork(task);
    });
  }
  return { select, selectWork };
}
