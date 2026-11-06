import { tryOnSlotsConflict, type TryOnSlot, type TryOnSource } from "../../shared/ai/agentClient/tryOn.ts";

export const wearableSlots = ["top", "bottom", "outerwear", "one_piece", "outerwear_bottom", "hand", "ear", "neck"] as const;
export type WearableSlot = typeof wearableSlots[number];
export type WearableDetail = "hand" | "ear" | "neck";
export interface SelectableWearable {
  readonly source: TryOnSource;
  readonly id: string;
  readonly productKey: string;
  readonly slot: WearableSlot | null;
  readonly unavailableReason: string | null;
}
const details: readonly WearableDetail[] = ["hand", "ear", "neck"];
const isDetail = (slot: WearableSlot): slot is WearableDetail => (details as readonly string[]).includes(slot);
export function wearableSlotConflict(a: WearableSlot, b: WearableSlot): boolean {
  if (isDetail(a) || isDetail(b)) return a === b;
  return tryOnSlotsConflict(a as TryOnSlot, b as TryOnSlot);
}
export function assessWearableSelection(items: readonly SelectableWearable[], next: SelectableWearable): "remove" | "add" | "conflict" | "unavailable" | "limit" {
  if (items.some(item => item.productKey === next.productKey)) return "remove";
  if (items.some(item => item.source === next.source && item.id === next.id)) return "unavailable";
  if (next.unavailableReason !== null || next.slot === null) return "unavailable";
  if (items.some(item => item.slot !== null && wearableSlotConflict(item.slot, next.slot!))) return "conflict";
  return items.length >= 6 ? "limit" : "add";
}
/** Replacing a conflict requires the screen's existing explicit confirmation. */
export function replaceWearableConflict<T extends SelectableWearable>(items: readonly T[], next: T): readonly T[] {
  if (assessWearableSelection(items, next) !== "conflict" || next.slot === null) return items;
  let inserted = false;
  return Object.freeze(items.flatMap(item => {
    if (item.slot === null || !wearableSlotConflict(item.slot, next.slot!)) return [item];
    if (inserted) return [];
    inserted = true; return [next];
  }));
}
export function toggleWearable<T extends SelectableWearable>(items: readonly T[], next: T): readonly T[] {
  const result = assessWearableSelection(items, next);
  if (result === "remove") return Object.freeze(items.filter(item => item.productKey !== next.productKey));
  return result === "add" ? Object.freeze([...items, next]) : items;
}
export function wearableViewChoices(items: readonly SelectableWearable[]): Readonly<{ primary: "overall" | WearableDetail; details: readonly WearableDetail[] }> {
  if (!items.length || items.length > 6 || items.some(item => item.slot === null || item.unavailableReason !== null)
    || new Set(items.map(item => item.productKey)).size !== items.length
    || new Set(items.map(item => `${item.source}:${item.id}`)).size !== items.length
    || items.some((item, index) => items.slice(index + 1).some(other => item.slot !== null && other.slot !== null && wearableSlotConflict(item.slot, other.slot))))
    throw Error("AI_WEARABLE_SELECTION_INVALID");
  const slots = items.map(item => item.slot!);
  if (slots.length === 1 && isDetail(slots[0]!)) return Object.freeze({ primary: slots[0]!, details: Object.freeze([]) });
  return Object.freeze({ primary: "overall", details: Object.freeze(details.filter(slot => slots.includes(slot))) });
}
