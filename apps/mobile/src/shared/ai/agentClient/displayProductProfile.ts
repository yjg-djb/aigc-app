import { choice, invalid, nullable, record, uuid } from "./validation.ts";
import { tryOnSlots, tryOnSources, type TryOnSlot, type TryOnSource } from "./tryOn.ts";

export interface DisplayProductProfile {
  readonly version: 1; readonly source: TryOnSource; readonly id: string;
  readonly subject: "person" | "vehicle" | "object" | "unknown";
  readonly placement: "apparel" | "hand" | "ear" | "vehicle_body" | "vehicle_window" | "object" | "unknown";
  readonly selectionRoute: "try_on" | "single_work" | "unavailable";
  readonly garmentSlot: TryOnSlot | null;
}
export function decodeDisplayProductProfile(value: unknown, expectedSource: TryOnSource, expectedId: string): DisplayProductProfile {
  const raw = record(value, ["version", "source", "id", "subject", "placement", "selectionRoute", "garmentSlot"]);
  const source = choice(raw.source, tryOnSources), id = uuid(raw.id);
  const subject = choice(raw.subject, ["person", "vehicle", "object", "unknown"] as const);
  const placement = choice(raw.placement, ["apparel", "hand", "ear", "vehicle_body", "vehicle_window", "object", "unknown"] as const);
  const selectionRoute = choice(raw.selectionRoute, ["try_on", "single_work", "unavailable"] as const);
  const garmentSlot = nullable(raw.garmentSlot, value => choice(value, tryOnSlots));
  const placements = { person: ["apparel", "hand", "ear"], vehicle: ["vehicle_body", "vehicle_window"], object: ["object"], unknown: ["unknown"] } as const;
  if (raw.version !== 1 || source !== expectedSource || id !== expectedId || !(placements[subject] as readonly string[]).includes(placement)
    || (selectionRoute === "try_on") !== (garmentSlot !== null) || selectionRoute === "try_on" && (subject !== "person" || placement !== "apparel")
    || selectionRoute === "single_work" && source !== "work") return invalid("AI_DISPLAY_PROFILE_INVALID");
  return Object.freeze({ version: 1, source, id, subject, placement, selectionRoute, garmentSlot });
}
