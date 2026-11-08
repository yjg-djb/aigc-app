import type { TryOnItem, TryOnSlot } from "../../shared/ai/agentClient/tryOn.ts";
import { tryOnSlotsConflict } from "../../shared/ai/agentClient/tryOn.ts";

export interface SelectableGarment {
  readonly source: TryOnItem["source"];
  readonly id: string;
  /** Server identity: the same product/variant across tabs is one garment. */
  readonly garmentKey: string;
  readonly slot: TryOnSlot | null;
  readonly unavailableReason: string | null;
}
export function selectionContains(items: readonly SelectableGarment[], item: SelectableGarment): boolean {
  return items.some(prior => prior.garmentKey === item.garmentKey);
}
export function assessTryOnSelection(items: readonly SelectableGarment[], next: SelectableGarment): "remove" | "add" | "conflict" | "unavailable" | "limit" {
  if (selectionContains(items, next)) return "remove";
  if (next.unavailableReason !== null || next.slot === null) return "unavailable";
  if (items.some(item => item.slot !== null && tryOnSlotsConflict(item.slot, next.slot!))) return "conflict";
  if (items.length >= 3) return "limit";
  return "add";
}
export function conflictingTryOnItems<T extends SelectableGarment>(items: readonly T[], next: SelectableGarment): readonly T[] {
  return next.slot === null ? [] : items.filter(item => item.slot !== null && tryOnSlotsConflict(item.slot, next.slot!));
}
/** Called only after explicit confirmation and a fresh selection-version check. */
export function replaceTryOnGarment<T extends SelectableGarment>(items: readonly T[], next: T): readonly T[] {
  if (assessTryOnSelection(items, next) !== "conflict") return items;
  const conflicts = new Set(conflictingTryOnItems(items, next).map(item => item.garmentKey));
  let inserted = false;
  return Object.freeze(items.flatMap(item => {
    if (!conflicts.has(item.garmentKey)) return [item];
    if (inserted) return [];
    inserted = true; return [next];
  }));
}
/** Shared by the existing three tabs and lower-left basket; changing tabs is not a selection action. */
export function toggleTryOnGarment<T extends SelectableGarment>(items: readonly T[], next: T): readonly T[] {
  const result = assessTryOnSelection(items, next);
  if (result === "remove") return Object.freeze(items.filter(item => item.garmentKey !== next.garmentKey));
  return result === "add" ? Object.freeze([...items, next]) : items;
}
export function selectedTryOnItems(items: readonly SelectableGarment[]): readonly TryOnItem[] {
  if (!items.length || items.length > 3 || items.some(item => item.slot === null || item.unavailableReason !== null)
    || new Set(items.map(item => item.garmentKey)).size !== items.length || new Set(items.map(item => `${item.source}:${item.id}`)).size !== items.length
    || items.some((item, index) => items.slice(index + 1).some(other => item.slot !== null && other.slot !== null && tryOnSlotsConflict(item.slot, other.slot)))) {
    throw Error("AI_TRY_ON_SELECTION_INVALID");
  }
  return Object.freeze(items.map(item => Object.freeze({ source: item.source, id: item.id, slot: item.slot! })));
}
