import { tryOnSlot, tryOnSlotFromClues, type TryOnSlot } from "./display-try-on.ts";

const canonicalType: Readonly<Record<TryOnSlot, string>> = {
  top: "上衣", bottom: "裤子", outerwear: "外套", one_piece: "连体衣",
  outerwear_bottom: "滑雪夹克与长裤两件套",
};
const record = (value: unknown): Readonly<Record<string, unknown>> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** Only repository-owned catalog fields may refine a broad product category.
 * Keep specific categories and refuse to guess when governed clues conflict.
 * The resulting type is frozen in the generation command, not read back from
 * a mutable product when a saved work is later selected for display. */
export function designerGenerationProductType(category: string, catalogAttributes: unknown, metadata: unknown): string {
  const attributes = record(catalogAttributes), legacy = record(metadata);
  const slot = tryOnSlotFromClues(attributes.try_on_slot ?? legacy.try_on_slot, attributes.product_type, category);
  if (!slot || tryOnSlot(undefined, category)) return category;
  return canonicalType[slot];
}
