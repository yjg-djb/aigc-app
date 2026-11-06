import { displayProductProfile } from "./display-product-profile.ts";
import { tryOnSlot, type TryOnSlot, type TryOnSource } from "./display-try-on.ts";
import type { WearableSlot } from "./wearable-display.ts";

type ProfileInput = { readonly source: TryOnSource; readonly id: string; readonly brief?: unknown;
  readonly attributes?: unknown; readonly category?: unknown; readonly garmentSlot: TryOnSlot | null;
  readonly canSelectGarment: boolean };
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value)
  ? value as Record<string, unknown> : {};
const exact: Readonly<Record<string, WearableSlot>> = Object.freeze({
  "category.jewelry.ring": "hand", "category.jewelry.wedding_ring": "hand",
  "category.jewelry.earwear": "ear", "category.jewelry.necklace": "neck",
});
const catalog: Readonly<Record<string, WearableSlot>> = Object.freeze({
  "戒指": "hand", "婚戒": "hand", ring: "hand", "耳环": "ear", "耳饰": "ear", earring: "ear",
  "项链": "neck", "吊坠": "neck", necklace: "neck", pendant: "neck",
});
/** This is a recommendation only; admission must independently authorize and freeze the source. */
export function wearableProductPlacement(input: ProfileInput): WearableSlot | null {
  const old = displayProductProfile(input);
  const brief = record(input.brief), capability = record(brief.category_capability), fingerprint = record(brief.identity_fingerprint);
  const attrs = input.source === "work" ? record(brief.catalog_attributes) : record(input.attributes);
  if (old.subject === "person" && old.placement === "apparel") {
    const clues = [capability.specialist_skill_id, fingerprint.specialist_skill_id, attrs.product_type, brief.product_type];
    if (clues.some(value => typeof value === "string" && (Object.hasOwn(exact, value)
      || Object.hasOwn(catalog, value.trim().toLowerCase())))) return null;
    return input.garmentSlot;
  }
  let placement: WearableSlot | undefined;
  if (input.source === "work") {
    const identity = typeof fingerprint.specialist_skill_id === "string" ? fingerprint.specialist_skill_id : "";
    const specialist = typeof capability.specialist_skill_id === "string" ? capability.specialist_skill_id : "";
    const id = identity || specialist;
    placement = Object.hasOwn(exact, id) ? exact[id] : undefined;
    const subcategory = id.split(".")[2];
    if (!placement || identity && specialist && identity !== specialist
      || capability.family != null && capability.family !== "jewelry"
      || capability.subcategory != null && capability.subcategory !== subcategory) return null;
  } else {
    const type = typeof attrs.product_type === "string" ? attrs.product_type.trim().toLowerCase() : "";
    placement = Object.hasOwn(catalog, type) ? catalog[type] : undefined;
  }
  if (!placement || input.garmentSlot || attrs.try_on_slot != null || brief.try_on_slot != null) return null;
  const clues = [attrs.product_type, brief.product_type, fingerprint.product_form, input.category];
  for (const clue of clues) {
    if (tryOnSlot(undefined, clue)) return null;
    if (typeof clue === "string") {
      const key = clue.trim().toLowerCase();
      const inferred = Object.hasOwn(catalog, key) ? catalog[key] : undefined;
      if (inferred && inferred !== placement) return null;
    }
  }
  return placement;
}
