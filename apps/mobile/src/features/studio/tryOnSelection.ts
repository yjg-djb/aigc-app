import type { TryOnItem, TryOnSlot } from "../../shared/ai/agentClient/tryOn.ts";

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
/** Shared by the existing three tabs and lower-left basket; changing tabs is not a selection action. */
export function toggleTryOnGarment<T extends SelectableGarment>(items: readonly T[], next: T): readonly T[] {
  if (selectionContains(items, next)) return Object.freeze(items.filter(item => item.garmentKey !== next.garmentKey));
  if (next.unavailableReason !== null || next.slot === null) return items;
  return Object.freeze([...items.filter(item => item.slot !== next.slot
    && !(next.slot === "one_piece" && (item.slot === "top" || item.slot === "bottom"))
    && !(item.slot === "one_piece" && (next.slot === "top" || next.slot === "bottom"))), next]);
}
export function selectedTryOnItems(items: readonly SelectableGarment[]): readonly TryOnItem[] {
  if (!items.length || items.length > 3 || items.some(item => item.slot === null || item.unavailableReason !== null)) {
    throw Error("AI_TRY_ON_SELECTION_INVALID");
  }
  return Object.freeze(items.map(item => Object.freeze({ source: item.source, id: item.id, slot: item.slot! })));
}
