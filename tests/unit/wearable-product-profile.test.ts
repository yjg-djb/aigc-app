import { describe, expect, it } from "vitest";
import { wearableProductPlacement } from "../../server/context/wearable-product-profile.ts";

const id = "80000000-0000-4000-8000-000000000001";
const work = (kind: string) => ({ source: "work" as const, id, garmentSlot: null, canSelectGarment: false,
  brief: { identity_fingerprint: { specialist_skill_id: `category.jewelry.${kind}` },
    category_capability: { specialist_skill_id: `category.jewelry.${kind}`, family: "jewelry", subcategory: kind } } });
describe("versioned wearable placement recommendations", () => {
  it.each([["ring", "hand"], ["wedding_ring", "hand"], ["earwear", "ear"], ["necklace", "neck"]] as const)(
    "recognizes verified %s as %s", (kind, placement) => expect(wearableProductPlacement(work(kind))).toBe(placement));
  it.each([["戒指", "hand"], ["耳环", "ear"], ["项链", "neck"], ["pendant", "neck"]] as const)(
    "recognizes exact catalog type %s", (product_type, placement) => expect(wearableProductPlacement({
    source: "favorite", id, garmentSlot: null, canSelectGarment: false, attributes: { product_type },
  })).toBe(placement));
  it("does not infer or accept contradictory category or slot evidence", () => {
    expect(wearableProductPlacement({ ...work("necklace"), garmentSlot: "top", canSelectGarment: true })).toBeNull();
    expect(wearableProductPlacement({ ...work("necklace"), category: "T恤" })).toBeNull();
    expect(wearableProductPlacement({ ...work("necklace"), brief: { ...work("necklace").brief,
      category_capability: { specialist_skill_id: "category.jewelry.ring", family: "jewelry", subcategory: "ring" } } })).toBeNull();
    expect(wearableProductPlacement({ source: "cart", id, garmentSlot: null, canSelectGarment: false,
      attributes: { product_type: "项链", try_on_slot: "top" } })).toBeNull();
    expect(wearableProductPlacement({ source: "cart", id, garmentSlot: null, canSelectGarment: false,
      attributes: { product_type: "精美项链" } })).toBeNull();
    expect(wearableProductPlacement({ source: "cart", id, garmentSlot: null, canSelectGarment: false,
      attributes: { product_type: "constructor" } })).toBeNull();
  });
  it("preserves the already-resolved apparel slot", () => {
    expect(wearableProductPlacement({ source: "favorite", id, garmentSlot: "top", canSelectGarment: true,
      attributes: { product_type: "T恤" } })).toBe("top");
  });
});
