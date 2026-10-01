import { array, choice, invalid, nullable, record, text, uuid } from "./validation.ts";

export const tryOnSlots = ["top", "bottom", "outerwear", "one_piece", "outerwear_bottom"] as const;
export const tryOnSources = ["work", "favorite", "cart"] as const;
export type TryOnSlot = typeof tryOnSlots[number];
export function tryOnSlotsConflict(a: TryOnSlot, b: TryOnSlot): boolean {
  const coverage = { top: ["top"], bottom: ["bottom"], outerwear: ["outerwear"],
    one_piece: ["top", "bottom"], outerwear_bottom: ["outerwear", "bottom"] } as const;
  return coverage[a].some(position => (coverage[b] as readonly string[]).includes(position));
}
export type TryOnSource = typeof tryOnSources[number];
export interface TryOnItem {
  readonly source: TryOnSource;
  readonly id: string;
  readonly slot: TryOnSlot;
}
export interface TryOnInput {
  readonly projectId: string;
  readonly mode: "try_on";
  readonly modelId: string;
  readonly items: readonly TryOnItem[];
  readonly scene: string;
}
export interface TryOnSourceItem {
  readonly source: TryOnSource;
  readonly id: string;
  readonly garmentKey: string;
  readonly productId: string | null;
  readonly variantId: string | null;
  readonly title: string;
  readonly slot: TryOnSlot | null;
  readonly contentPath: string | null;
  readonly unavailableReason: string | null;
}
export const tryOnContentPath = (source: TryOnSource, id: string) => `/api/ai/try-on/sources/${choice(source, tryOnSources)}/${uuid(id)}/content`;
export function decodeTryOnSourceItem(value: unknown): TryOnSourceItem {
  const raw = record(value, ["source", "id", "garmentKey", "productId", "variantId", "title", "slot", "contentPath", "unavailableReason"]);
  const source = choice(raw.source, tryOnSources), id = uuid(raw.id), slot = nullable(raw.slot, value => choice(value, tryOnSlots));
  const contentPath = nullable(raw.contentPath, value => text(value, 160));
  const unavailableReason = nullable(raw.unavailableReason, value => text(value, 160));
  if (contentPath !== null && contentPath !== tryOnContentPath(source, id)
    || unavailableReason === null && (slot === null || contentPath === null)) return invalid();
  return Object.freeze({ source, id, garmentKey: uuid(raw.garmentKey), productId: nullable(raw.productId, uuid),
    variantId: nullable(raw.variantId, uuid), title: text(raw.title, 500), slot, contentPath, unavailableReason });
}
export function decodeTryOnSourcePage(value: unknown, source: TryOnSource, after?: string) {
  const raw = record(value, ["items", "nextAfter"]);
  const items = array(raw.items, 50).map(decodeTryOnSourceItem), nextAfter = nullable(raw.nextAfter, uuid);
  const ids = items.map(item => item.id);
  if (items.some(item => item.source !== source) || new Set(ids).size !== ids.length || ids.includes(after ?? "")
    || nextAfter !== null && nextAfter === after) return invalid();
  if (source === "work") {
    // Work order belongs to completed_at DESC, id DESC on the server. Its UUID cursor
    // identifies a scanned row, not a lexical boundary; filtered rows may be absent.
    // A visible boundary must be the last item, and a full page has no filtered rows.
    if (nextAfter !== null && (ids.includes(nextAfter) && nextAfter !== ids.at(-1)
      || items.length === 50 && nextAfter !== ids.at(-1))) return invalid();
  } else {
    // Favorites and cart retain their UUID-ascending, unfiltered pagination contract.
    if (items.some((item, index) => after !== undefined && item.id <= after || index > 0 && item.id <= ids[index - 1]!)
      || nextAfter !== null && (after !== undefined && nextAfter <= after || items.length !== 50 || nextAfter !== ids.at(-1))) return invalid();
  }
  return Object.freeze({ items: Object.freeze(items), nextAfter });
}

/** Only source IDs enter a durable draft. URLs, photo bytes and client product claims do not. */
export function decodeTryOnInput(value: unknown): TryOnInput {
  const raw = record(value, ["projectId", "mode", "modelId", "items", "scene"]);
  if (raw.mode !== "try_on") return invalid();
  const items = array(raw.items, 3).map(value => {
    const item = record(value, ["source", "id", "slot"]);
    return Object.freeze({ source: choice(item.source, tryOnSources), id: uuid(item.id), slot: choice(item.slot, tryOnSlots) });
  }).sort((a, b) => tryOnSlots.indexOf(a.slot) - tryOnSlots.indexOf(b.slot));
  const slots = items.map(item => item.slot);
  if (!items.length || new Set(items.map(item => `${item.source}:${item.id}`)).size !== items.length
    || new Set(slots).size !== slots.length
    || slots.some((slot, index) => slots.slice(index + 1).some(other => tryOnSlotsConflict(slot, other)))) {
    return invalid("AI_TRY_ON_SELECTION_INVALID");
  }
  return Object.freeze({ projectId: uuid(raw.projectId), mode: "try_on", modelId: uuid(raw.modelId),
    items: Object.freeze(items), scene: text(raw.scene, 1000).trim() });
}
