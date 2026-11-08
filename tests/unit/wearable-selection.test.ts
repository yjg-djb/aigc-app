import { describe, expect, it } from "vitest";
import { assessWearableSelection, replaceWearableConflict, toggleWearable, wearableViewChoices, type SelectableWearable } from "../../apps/mobile/src/features/studio/wearableSelection.ts";

function item(id: string, slot: SelectableWearable["slot"], productKey = id): SelectableWearable {
  return { source: "favorite", id, productKey, slot, unavailableReason: null };
}
describe("wearable selection", () => {
  it.each([["hand", "hand"], ["ear", "ear"], ["neck", "neck"]] as const)("opens a single %s at its wearing area", (slot, primary) => {
    expect(wearableViewChoices([item("1", slot)])).toEqual({ primary, details: [] });
  });
  it("keeps the first product and provides details only for selected jewelry", () => {
    const chosen = [item("shirt", "top"), item("ring", "hand"), item("earring", "ear")];
    expect(wearableViewChoices(chosen)).toEqual({ primary: "overall", details: ["hand", "ear"] });
    expect(toggleWearable(chosen, item("necklace", "neck")).map(item => item.id)).toEqual(["shirt", "ring", "earring", "necklace"]);
  });
  it("detects same-area and clothing overlaps before adding", () => {
    const chosen = [item("shirt", "top"), item("ring", "hand")];
    expect(assessWearableSelection(chosen, item("other-ring", "hand"))).toBe("conflict");
    expect(toggleWearable(chosen, item("other-ring", "hand"))).toBe(chosen);
    expect(replaceWearableConflict(chosen, item("other-ring", "hand")).map(item => item.id)).toEqual(["shirt", "other-ring"]);
    expect(assessWearableSelection(chosen, item("dress", "one_piece"))).toBe("conflict");
  });
  it("deduplicates the same product across tabs and rejects unavailable items", () => {
    const chosen = [item("favorite", "hand", "shared")];
    expect(assessWearableSelection(chosen, { ...item("cart", "hand", "shared"), source: "cart" })).toBe("remove");
    expect(assessWearableSelection(chosen, { ...item("bad", "neck"), unavailableReason: "removed" })).toBe("unavailable");
    expect(assessWearableSelection(chosen, item("favorite", "ear", "changed"))).toBe("unavailable");
    expect(() => wearableViewChoices([item("a", "hand"), item("b", "hand")])).toThrow();
  });
});
