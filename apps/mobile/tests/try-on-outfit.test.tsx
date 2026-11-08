import { describe, expect, it } from "vitest";
import { decodeTryOnInput, decodeTryOnSourceItem, type TryOnSlot } from "../src/shared/ai/agentClient/tryOn.ts";
import { assessTryOnSelection, replaceTryOnGarment, selectedTryOnItems, toggleTryOnGarment } from "../src/features/studio/tryOnSelection.ts";

const ids = ["6de6fa0c-55c7-47b5-9f35-c414c2e0777c", "d8f91716-536a-5625-abbc-cb78a64c033c", "adc2e9b9-e656-4a05-ba88-d1b16746edd9"];
const garment = (slot: TryOnSlot, index: number) => ({ source: "work" as const, id: ids[index]!, garmentKey: ids[index]!, slot, unavailableReason: null });
describe("confirmed two-piece studio selection", () => {
  it("accepts the server outfit without changing its source identity", () => {
    const source = decodeTryOnSourceItem({ ...garment("outerwear_bottom", 0), productId: null, variantId: null,
      title: "熔岩雪脊滑雪服", contentPath: `/api/ai/try-on/sources/work/${ids[0]}/content` });
    const input = decodeTryOnInput({ mode: "try_on", projectId: ids[2], modelId: ids[1], scene: "灰色摄影棚",
      items: [{ source: source.source, id: source.id, slot: source.slot }] });
    expect(input.items).toEqual([{ source: "work", id: ids[0], slot: "outerwear_bottom" }]);
  });
  it("rejects an outfit layered with a second pair of trousers", () => {
    expect(() => decodeTryOnInput({ mode: "try_on", projectId: ids[2], modelId: ids[1], scene: "棚拍",
      items: [{ source: "work", id: ids[0], slot: "outerwear_bottom" }, { source: "cart", id: ids[1], slot: "bottom" }] })).toThrow();
  });
  it("rejects overlapping garments without silently replacing any selection", () => {
    const top = garment("top", 1), bottom = garment("bottom", 2), outfit = garment("outerwear_bottom", 0);
    expect(toggleTryOnGarment([top, bottom], outfit)).toEqual([top, bottom]);
    expect(toggleTryOnGarment([top, outfit], outfit)).toEqual([top]);
    expect(toggleTryOnGarment([top, outfit], bottom)).toEqual([top, outfit]);
  });
  it("replaces only overlapping positions and retains the earliest unaffected item", () => {
    const top = garment("top", 1), bottom = garment("bottom", 2), outfit = garment("outerwear_bottom", 0);
    expect(replaceTryOnGarment([top, bottom], outfit)).toEqual([top, outfit]);
    expect(replaceTryOnGarment([bottom, top], outfit)).toEqual([outfit, top]);
    expect(replaceTryOnGarment([top], bottom)).toEqual([top]);
  });
  it("never admits unavailable or excess items and validates the final selection", () => {
    const top = garment("top", 0), bottom = garment("bottom", 1), coat = garment("outerwear", 2);
    const next = { ...coat, id: "fourth", garmentKey: "fourth", slot: "outerwear" as const };
    expect(assessTryOnSelection([top], { ...bottom, slot: null, unavailableReason: "AI_TRY_ON_SLOT_UNAVAILABLE" })).toBe("unavailable");
    expect(assessTryOnSelection([top, bottom, coat], next)).toBe("conflict");
    expect(assessTryOnSelection([top, bottom, coat], top)).toBe("remove");
    expect(() => selectedTryOnItems([top, { ...top, id: "another", garmentKey: "another" }])).toThrow("AI_TRY_ON_SELECTION_INVALID");
    expect(() => selectedTryOnItems([top, top])).toThrow("AI_TRY_ON_SELECTION_INVALID");
  });
});
