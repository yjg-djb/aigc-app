import { tryOnSlotFromClues, type TryOnSlot, type TryOnSource } from "./display-try-on.ts";

export type DisplaySubject = "person" | "vehicle" | "object" | "unknown";
export type DisplayPlacement = "apparel" | "hand" | "ear" | "vehicle_body" | "vehicle_window" | "object" | "unknown";
export interface DisplayProductProfile {
  readonly version: 1;
  readonly source: TryOnSource;
  readonly id: string;
  /** A recommendation, not evidence that a model successfully generated the product. */
  readonly subject: DisplaySubject;
  readonly placement: DisplayPlacement;
  readonly selectionRoute: "try_on" | "single_work" | "unavailable";
  readonly garmentSlot: TryOnSlot | null;
}
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const exact: Readonly<Record<string, readonly [DisplaySubject, DisplayPlacement]>> = {
  "category.vehicle_wrap.body_wrap": ["vehicle", "vehicle_body"],
  "category.vehicle_wrap.window_film": ["vehicle", "vehicle_window"],
  "category.jewelry.ring": ["person", "hand"],
  "category.jewelry.wedding_ring": ["person", "hand"],
  "category.jewelry.earwear": ["person", "ear"],
};
const catalogTypes: Readonly<Record<string, readonly [DisplaySubject, DisplayPlacement]>> = {
  "车身改色膜": ["vehicle", "vehicle_body"], "汽车改色膜": ["vehicle", "vehicle_body"], "body_wrap": ["vehicle", "vehicle_body"],
  "汽车玻璃膜": ["vehicle", "vehicle_window"], "汽车车窗膜": ["vehicle", "vehicle_window"], "window_film": ["vehicle", "vehicle_window"],
  "戒指": ["person", "hand"], "ring": ["person", "hand"], "耳环": ["person", "ear"], "earring": ["person", "ear"],
};
/** Classify only exact governed metadata; ambiguous or contradictory evidence stays unknown. */
export function displayProductProfile(input: { source: TryOnSource; id: string; brief?: unknown; attributes?: unknown; category?: unknown; garmentSlot: TryOnSlot | null; canSelectGarment: boolean }): DisplayProductProfile {
  const brief = record(input.brief), capability = record(brief.category_capability), fingerprint = record(brief.identity_fingerprint);
  const attrs = input.source === "work" ? record(brief.catalog_attributes) : record(input.attributes);
  const fingerprintId = typeof fingerprint.specialist_skill_id === "string" ? fingerprint.specialist_skill_id : "";
  const capabilityId = typeof capability.specialist_skill_id === "string" ? capability.specialist_skill_id : "";
  const parts = (fingerprintId || capabilityId).split(".");
  const workConflict = !!fingerprintId && !!capabilityId && fingerprintId !== capabilityId
    || parts[0] === "category" && ((typeof capability.family === "string" && capability.family !== parts[1])
      || (typeof capability.subcategory === "string" && capability.subcategory !== parts[2]));
  const specialistId = fingerprintId || capabilityId;
  const specialist = input.source === "work" && !workConflict && Object.hasOwn(exact, specialistId) ? exact[specialistId] : undefined;
  const productType = typeof attrs.product_type === "string" ? attrs.product_type.trim().toLowerCase() : "";
  const catalog = input.source !== "work" && Object.hasOwn(catalogTypes, productType) ? catalogTypes[productType] : undefined;
  const categorySlot = tryOnSlotFromClues(attrs.try_on_slot ?? brief.try_on_slot, attrs.product_type, brief.product_type, fingerprint.product_form, input.category);
  const explicit = specialist ?? catalog;
  const contradiction = workConflict || !!explicit && (!!categorySlot || !!input.garmentSlot);
  const [subject, placement] = contradiction ? ["unknown", "unknown"] as const : explicit ?? (input.garmentSlot || categorySlot ? ["person", "apparel"] as const : ["unknown", "unknown"] as const);
  const selectionRoute = input.canSelectGarment && input.garmentSlot && !contradiction ? "try_on" : input.source === "work" ? "single_work" : "unavailable";
  return Object.freeze({ version: 1, source: input.source, id: input.id, subject, placement, selectionRoute, garmentSlot: selectionRoute === "try_on" ? input.garmentSlot : null });
}
