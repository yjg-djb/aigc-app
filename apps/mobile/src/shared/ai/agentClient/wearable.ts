import { array, choice, invalid, nullable, record, text, uuid } from "./validation.ts";
import { tryOnSources, type TryOnSource } from "./tryOn.ts";

export const wearableSlots = ["top", "bottom", "outerwear", "one_piece", "outerwear_bottom", "hand", "ear", "neck"] as const;
export type WearableSlot = typeof wearableSlots[number];
export type WearableDetail = "hand" | "ear" | "neck";
export interface WearableSourceItem {
  readonly source: TryOnSource; readonly id: string; readonly productKey: string;
  readonly productId: string | null; readonly variantId: string | null; readonly title: string;
  readonly slot: WearableSlot | null; readonly contentPath: string | null; readonly unavailableReason: string | null;
}
export const wearableContentPath = (source: TryOnSource, id: string) => `/api/ai/wearable/sources/${choice(source, tryOnSources)}/${uuid(id)}/content`;
export function decodeWearableSourceItem(value: unknown): WearableSourceItem {
  const raw = record(value, ["source", "id", "productKey", "productId", "variantId", "title", "slot", "contentPath", "unavailableReason"]);
  const source = choice(raw.source, tryOnSources), id = uuid(raw.id), slot = nullable(raw.slot, value => choice(value, wearableSlots));
  const contentPath = nullable(raw.contentPath, value => text(value, 160));
  const unavailableReason = nullable(raw.unavailableReason, value => text(value, 160));
  if (unavailableReason === null ? slot === null || contentPath !== wearableContentPath(source, id) : slot !== null || contentPath !== null) return invalid();
  return Object.freeze({ source, id, productKey: uuid(raw.productKey), productId: nullable(raw.productId, uuid),
    variantId: nullable(raw.variantId, uuid), title: text(raw.title, 500), slot, contentPath, unavailableReason });
}
export function decodeWearableSourcePage(value: unknown, source: TryOnSource, after?: string) {
  const raw = record(value, ["items", "nextAfter"]), items = array(raw.items, 50).map(decodeWearableSourceItem);
  const nextAfter = nullable(raw.nextAfter, uuid), ids = items.map(item => item.id);
  if (items.some(item => item.source !== source) || new Set(ids).size !== ids.length || ids.includes(after ?? "")
    || nextAfter !== null && nextAfter === after) return invalid();
  if (source === "work") {
    if (nextAfter !== null && (ids.includes(nextAfter) && nextAfter !== ids.at(-1)
      || items.length === 50 && nextAfter !== ids.at(-1))) return invalid();
  } else if (items.some((item, index) => after !== undefined && item.id <= after || index > 0 && item.id <= ids[index - 1]!)
    || nextAfter !== null && (after !== undefined && nextAfter <= after || items.length !== 50 || nextAfter !== ids.at(-1))) return invalid();
  return Object.freeze({ items: Object.freeze(items), nextAfter });
}
