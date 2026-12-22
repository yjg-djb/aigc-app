import { useLayoutEffect, useRef } from "react";
import type { AgentTask, TryOnSourceItem, WearableSourceItem } from "../../shared/ai/agentClient/index.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";
import type { StudioSelectionSnapshot } from "./studioSelectionUndo.ts";
import type { useVehicleProductSelection } from "./useVehicleProductSelection.ts";
import type { useStudioTryOn } from "./useStudioTryOn.ts";
import type { useStudioScene } from "./useStudioScene.ts";

type Item = TryOnSourceItem | WearableSourceItem;
type Catalog = { getSelectedItems(): readonly Item[]; selectionVersion(): number; clear(): void };
const key = (item: Item) => "productKey" in item ? item.productKey : item.garmentKey;

/** Rhythm A: 1-step cross-stage vehicle product switching with instant undo support. */
export function useVehicleProductActions(options: {
  readonly catalog: Catalog;
  readonly selection: ReturnType<typeof useVehicleProductSelection>;
  readonly tryOn: ReturnType<typeof useStudioTryOn>;
  readonly scene: ReturnType<typeof useStudioScene>;
  readonly disabled: boolean;
  flash(message: string): void;
  flashUndo?(message: string, snapshot: StudioSelectionSnapshot): void;
  captureSnapshot?(): StudioSelectionSnapshot;
  onStageSwitched?(): void;
  dismiss(): void;
  openSelected(): void;
  selectItem(item: Item, switchSnapshot?: StudioSelectionSnapshot): void;
  selectWork(task: AgentTask, switchSnapshot?: StudioSelectionSnapshot): void;
}) {
  const latest = useRef(options);
  const busy = useRef(false);
  useLayoutEffect(() => { latest.current = options; });

  async function applyVehicle(
    item: Item,
    version: number,
    selectedVersion: number,
    work: string | null,
    snapshot: StudioSelectionSnapshot | undefined,
    previousWasVehicle: boolean,
  ) {
    const start = latest.current;
    if (busy.current) return;
    busy.current = true;
    try {
      const ok = await start.selection.select(item.source, item.id, () => {
        const now = latest.current;
        return !now.disabled && now.catalog.selectionVersion() === version && now.selection.version() === selectedVersion && now.tryOn.workId === work;
      }, key(item));
      if (!ok) { latest.current.flash(copy.replaceStale); return; }
      const now = latest.current;
      now.catalog.clear();
      if (now.tryOn.workId) now.tryOn.clearWork();
      now.scene.clear();
      now.onStageSwitched?.();
      if (snapshot && now.flashUndo) {
        now.flashUndo(previousWasVehicle ? copy.switchedVehicleItem : copy.switchedToVehicle, snapshot);
      } else {
        now.dismiss();
      }
    } catch { latest.current.flash(copy.sourceUnavailable); }
    finally { busy.current = false; }
  }

  function select(item: Item) {
    const current = latest.current;
    if (current.disabled || busy.current) return;
    const selectedVehicle = current.selection.current().item;
    if (item.unavailableReason === "AI_VEHICLE_PRODUCT_READY") {
      if (selectedVehicle?.productKey === key(item)) {
        current.selection.clear();
        current.scene.edited();
        current.dismiss();
        return;
      }
      const version = current.catalog.selectionVersion();
      const selectedVersion = current.selection.version();
      const work = current.tryOn.workId;
      const hadPrevious = Boolean(selectedVehicle || current.catalog.getSelectedItems().length || work);
      const snapshot = hadPrevious ? current.captureSnapshot?.() : undefined;
      void applyVehicle(item, version, selectedVersion, work, snapshot, Boolean(selectedVehicle));
      return;
    }
    if (!selectedVehicle || item.unavailableReason !== null || item.slot === null) {
      current.selectItem(item);
      return;
    }
    // Switching from a vehicle product to a wearable item in 1 step + undo.
    const snapshot = current.captureSnapshot?.();
    // Only the successful item callback may release the vehicle. A rejected selection leaves it intact.
    current.selectItem(item, snapshot);
  }

  function selectWork(task: AgentTask) {
    const current = latest.current;
    const selectedVehicle = current.selection.current().item;
    if (current.disabled || busy.current) return;
    if (!selectedVehicle) { current.selectWork(task); return; }
    // Pass snapshot and let onWorkApplied clear the vehicle atomically after profile resolution.
    const snapshot = current.captureSnapshot?.();
    current.selectWork(task, snapshot);
  }

  return { select, selectWork };
}
