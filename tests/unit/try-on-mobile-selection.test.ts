import { describe, expect, it } from "vitest";
import { decodeTryOnInput } from "../../apps/mobile/src/shared/ai/agentClient/tryOn.ts";
import { prepareTryOn, restoreCreateCommand } from "../../apps/mobile/src/shared/ai/agentClient/commands.ts";
import { assessTryOnSelection, replaceTryOnGarment, selectedTryOnItems, toggleTryOnGarment, type SelectableGarment } from "../../apps/mobile/src/features/studio/tryOnSelection.ts";
const ids = Array.from({ length: 10 }, (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`);
const top: SelectableGarment = { source: "work", id: ids[0]!, slot: "top", garmentKey: ids[0]!, unavailableReason: null };
const bottom: SelectableGarment = { source: "favorite", id: ids[1]!, slot: "bottom", garmentKey: ids[1]!, unavailableReason: null };
const input = { mode: "try_on" as const, projectId: ids[8]!, modelId: ids[9]!, items: selectedTryOnItems([top]), scene: "自然光下的灰色摄影棚" };
describe("same-person try-on selection", () => {
  it("accepts a single garment and preserves work + favorite + cart in one outfit", () => {
    expect(decodeTryOnInput(input).items).toHaveLength(1);
    const outer = { ...top, id: ids[2]!, garmentKey: ids[2]!, source: "cart" as const, slot: "outerwear" as const };
    const selected = toggleTryOnGarment(toggleTryOnGarment([top], bottom), outer);
    expect(decodeTryOnInput({ ...input, items: selectedTryOnItems(selected) }).items.map(item => item.source)).toEqual(["work", "favorite", "cart"]);
  });
  // Since dc7727da2/c1bef2d11 a same-slot conflict is never replaced silently: toggling reports "conflict" and keeps the
  // selection; the studio replaces only after explicit confirmation (replaceTryOnGarment), in the conflicting item's place.
  it("deduplicates the same garment across tabs and replaces the same clothing slot only on confirmation", () => {
    expect(toggleTryOnGarment([top, bottom], { ...top, source: "cart" }).map(item => item.id)).toEqual([bottom.id]);
    const replacement = { ...top, id: ids[3]!, garmentKey: ids[3]! };
    expect(assessTryOnSelection([top, bottom], replacement)).toBe("conflict");
    expect(toggleTryOnGarment([top, bottom], replacement).map(item => item.id)).toEqual([top.id, bottom.id]);
    expect(replaceTryOnGarment([top, bottom], replacement).map(item => item.id)).toEqual([replacement.id, bottom.id]);
  });
  it("replaces tops and bottoms with a one-piece while preserving the outer layer, on confirmation", () => {
    const outer = { ...top, id: ids[2]!, garmentKey: ids[2]!, slot: "outerwear" as const };
    const dress = { ...top, id: ids[3]!, garmentKey: ids[3]!, slot: "one_piece" as const };
    expect(toggleTryOnGarment([top, bottom, outer], dress).map(item => item.slot)).toEqual(["top", "bottom", "outerwear"]);
    expect(replaceTryOnGarment([top, bottom, outer], dress).map(item => item.slot)).toEqual(["one_piece", "outerwear"]);
    expect(replaceTryOnGarment([dress, outer], bottom).map(item => item.slot)).toEqual(["bottom", "outerwear"]);
  });
  it("does not select unready/unclassified source images", () => {
    expect(toggleTryOnGarment([top], { ...bottom, unavailableReason: "image_unavailable" })).toEqual([top]);
    expect(toggleTryOnGarment([top], { ...bottom, slot: null })).toEqual([top]);
    expect(() => selectedTryOnItems([{ ...bottom, unavailableReason: "image_unavailable" }])).toThrow();
  });
  it("rejects client-injected URLs, missing person, duplicate slots and conflicting full outfits", () => {
    for (const mutation of [
      { modelId: null }, { items: [] }, { items: [{ source: "cart", id: ids[0], slot: "top", url: "https://wrong.example/image" }] },
      { items: [{ source: "work", id: ids[0], slot: "top" }, { source: "favorite", id: ids[1], slot: "top" }] },
      { items: [{ source: "work", id: ids[0], slot: "one_piece" }, { source: "favorite", id: ids[1], slot: "bottom" }] },
    ]) expect(() => decodeTryOnInput({ ...input, ...mutation })).toThrow();
  });
  it("persists one exact command for retries without inventing a design confirmation", () => {
    const terms = { priceVersion: "display-v1", credits: 1, dispatchTtlSeconds: 300, undeliveredPolicy: "hold_for_review_v1" as const };
    const saved = prepareTryOn(ids[4]!, ids[5]!, terms, input);
    expect(restoreCreateCommand(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    expect(JSON.stringify(saved)).not.toContain("confirmationId");
    expect(JSON.stringify(saved)).not.toContain("data:");
  });
});
