import { array, choice, invalid, nullable, record, text, uuid } from "./validation.ts";
import { tryOnSlotsConflict, tryOnSources, type TryOnSlot, type TryOnSource } from "./tryOn.ts";

export const wearableSlots = ["top", "bottom", "outerwear", "one_piece", "outerwear_bottom", "hand", "ear", "neck"] as const;
export type WearableSlot = typeof wearableSlots[number];
export type WearableDetail = "hand" | "ear" | "neck";
export type WearableView = "overall" | WearableDetail;
export interface WearableInput {
  readonly mode: "wearable_v1"; readonly projectId: string; readonly modelId: string;
  readonly items: readonly Readonly<{ source: TryOnSource; id: string; slot: WearableSlot }>[];
  readonly scene: string; readonly view: WearableView; readonly overallGenerationId: string | null;
}
const details = ["hand", "ear", "neck"] as const;
const isDetail = (slot: WearableSlot): slot is WearableDetail => (details as readonly string[]).includes(slot);
function conflicts(a: WearableSlot, b: WearableSlot) {
  return isDetail(a) || isDetail(b) ? a === b : tryOnSlotsConflict(a as TryOnSlot, b as TryOnSlot);
}
/** Keep product order: the first product determines the selected scene. */
export function decodeWearableInput(value: unknown): WearableInput {
  const raw = record(value, ["mode", "projectId", "modelId", "items", "scene", "view", "overallGenerationId"]);
  if (raw.mode !== "wearable_v1") return invalid();
  const items = array(raw.items, 6).map(value => {
    const item = record(value, ["source", "id", "slot"]);
    return Object.freeze({ source: choice(item.source, tryOnSources), id: uuid(item.id), slot: choice(item.slot, wearableSlots) });
  });
  if (!items.length || new Set(items.map(item => `${item.source}:${item.id}`)).size !== items.length
    || items.some((item, index) => items.slice(index + 1).some(other => conflicts(item.slot, other.slot)))) return invalid("AI_WEARABLE_SELECTION_INVALID");
  const view = choice(raw.view, ["overall", ...details]), parent = nullable(raw.overallGenerationId, uuid);
  const first = items[0]!, primary: WearableView = items.length === 1 && isDetail(first.slot) ? first.slot : "overall";
  if (view === primary ? parent !== null : parent === null || view === "overall" || !items.some(item => item.slot === view)) return invalid();
  return Object.freeze({ mode: "wearable_v1", projectId: uuid(raw.projectId), modelId: uuid(raw.modelId),
    items: Object.freeze(items), scene: text(raw.scene, 1000), view, overallGenerationId: parent });
}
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
