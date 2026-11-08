import { describe, expect, it } from "vitest";
import { displayProductProfile } from "../../server/context/display-product-profile.ts";

const id = "80000000-0000-4000-8000-000000000001";
const work = (specialist: string, override: Record<string, unknown> = {}) => ({ source: "work" as const, id, garmentSlot: null,
  canSelectGarment: false, brief: { identity_fingerprint: { specialist_skill_id: specialist },
    category_capability: { specialist_skill_id: specialist }, ...override } });

describe("product-led display recommendations", () => {
  it.each([
    ["category.vehicle_wrap.body_wrap", "vehicle", "vehicle_body"],
    ["category.vehicle_wrap.window_film", "vehicle", "vehicle_window"],
    ["category.jewelry.ring", "person", "hand"],
    ["category.jewelry.earwear", "person", "ear"],
  ] as const)("uses governed specialist %s without claiming that generation was verified", (specialist, subject, placement) => {
    expect(displayProductProfile(work(specialist))).toEqual({ version: 1, source: "work", id, subject, placement, selectionRoute: "single_work", garmentSlot: null });
  });
  it("does not infer car film from an ambiguous free-form name or product category", () => {
    expect(displayProductProfile({ source: "favorite", id, attributes: { product_type: "汽车贴膜" }, category: "汽车贴膜", garmentSlot: null, canSelectGarment: false }))
      .toMatchObject({ subject: "unknown", placement: "unknown", selectionRoute: "unavailable" });
    expect(displayProductProfile(work("unknown", { title: "汽车贴膜" }))).toMatchObject({ subject: "unknown", placement: "unknown" });
  });
  it("recognizes exact catalog metadata but does not pretend that favorite jewelry or film is selectable", () => {
    expect(displayProductProfile({ source: "favorite", id, attributes: { product_type: "汽车玻璃膜" }, garmentSlot: null, canSelectGarment: false }))
      .toMatchObject({ subject: "vehicle", placement: "vehicle_window", selectionRoute: "unavailable" });
    expect(displayProductProfile({ source: "cart", id, attributes: { product_type: "戒指" }, garmentSlot: null, canSelectGarment: false }))
      .toMatchObject({ subject: "person", placement: "hand", selectionRoute: "unavailable" });
  });
  it("uses clothing slots only when the existing service can actually resolve the source", () => {
    const base = { source: "favorite" as const, id, attributes: { product_type: "T恤" } };
    expect(displayProductProfile({ ...base, garmentSlot: "top", canSelectGarment: true }))
      .toMatchObject({ subject: "person", placement: "apparel", selectionRoute: "try_on", garmentSlot: "top" });
    expect(displayProductProfile({ ...base, garmentSlot: null, canSelectGarment: false }))
      .toMatchObject({ subject: "person", placement: "apparel", selectionRoute: "unavailable", garmentSlot: null });
  });
  it("keeps contradictory specialist or garment evidence unknown", () => {
    expect(displayProductProfile(work("category.vehicle_wrap.body_wrap", { category_capability: { specialist_skill_id: "category.jewelry.ring" } })))
      .toMatchObject({ subject: "unknown", placement: "unknown" });
    expect(displayProductProfile(work("category.vehicle_wrap.body_wrap", { category_capability: { specialist_skill_id: "category.vehicle_wrap.body_wrap", family: "jewelry", subcategory: "ring" } })))
      .toMatchObject({ subject: "unknown", placement: "unknown" });
    expect(displayProductProfile(work("category.vehicle_wrap.body_wrap", { product_type: "shirt" })))
      .toMatchObject({ subject: "unknown", placement: "unknown" });
    expect(displayProductProfile({ ...work("category.vehicle_wrap.body_wrap"), garmentSlot: "top", canSelectGarment: true }))
      .toMatchObject({ subject: "unknown", placement: "unknown", selectionRoute: "single_work" });
  });
});
