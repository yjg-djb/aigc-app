import type {
  AgentTask,
  DisplayVehicleSelection,
  TryOnSlot,
  TryOnSourceItem,
  VehicleProductSource,
  WearableSlot,
  WearableSourceItem,
} from "../../shared/ai/agentClient/index.ts";

export type StudioStage = "idle" | "wearable" | "object" | "vehicle";

export type StudioCardSelectVisual = "selected" | "compatible" | "muted_switch" | "hidden";

export interface StudioSelectionSnapshot {
  readonly wearableItems: readonly WearableSourceItem[];
  readonly tryOnItems: readonly TryOnSourceItem[];
  readonly workId: string | null;
  readonly workSubject: "person" | "object" | "vehicle" | "unknown" | null;
  readonly sceneTask: AgentTask | undefined;
  readonly vehicleItem: VehicleProductSource | null;
  readonly vehicleChoice: DisplayVehicleSelection | null;
  readonly modelId: string | null;
}

const slotLabels: Readonly<Record<WearableSlot | TryOnSlot, string>> = {
  top: "上衣",
  bottom: "下装",
  outerwear: "外套",
  one_piece: "连衣裙",
  outerwear_bottom: "套装",
  hand: "手饰",
  ear: "耳饰",
  neck: "颈饰",
};

export function slotDisplayLabel(slot: WearableSlot | TryOnSlot | null | undefined): string {
  return slot ? slotLabels[slot] ?? "搭配" : "搭配";
}

export function resolveStudioStage(options: {
  hasVehicle: boolean;
  hasSingleWork: boolean;
  hasWearable: boolean;
}): StudioStage {
  if (options.hasVehicle) return "vehicle";
  if (options.hasSingleWork) return "object";
  if (options.hasWearable) return "wearable";
  return "idle";
}

/** Three-tier visual state for Studio lower-half card '+' controls. */
export function classifyStudioCardSelection(options: {
  activeStage: StudioStage;
  selected: boolean;
  unavailable: boolean;
  isVehicle: boolean;
  isSingleWork: boolean;
}): StudioCardSelectVisual {
  if (options.selected) return "selected";
  if (options.unavailable) return "hidden";
  if (options.activeStage === "idle") return "compatible";
  const itemStage: Exclude<StudioStage, "idle"> = options.isVehicle
    ? "vehicle"
    : options.isSingleWork
      ? "object"
      : "wearable";
  if (options.activeStage === "wearable") {
    return itemStage === "wearable" ? "compatible" : "muted_switch";
  }
  // Single-item stages (object / vehicle): any other selectable card switches the stage cleanly.
  return "muted_switch";
}
