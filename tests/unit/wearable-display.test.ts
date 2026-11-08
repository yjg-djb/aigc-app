import { describe, expect, it } from "vitest";
import { captureWearableIntent, verifyWearableOverall, wearableSlotsConflict, wearableSnapshotSha256, wearableViews } from "../../server/context/wearable-display.ts";

const id = (n: number) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const input = (slots: string[], view = "overall", parent: string | null = null) => ({
  mode: "wearable_v1", projectId: id(1), modelId: id(2), scene: "自然光", view, overallGenerationId: parent,
  items: slots.map((slot, index) => ({ source: "work", id: id(index + 3), slot })),
});

describe("wearable display intent", () => {
  it.each(["hand", "ear", "neck"] as const)("opens a single %s item as a close-up", slot => {
    expect(wearableViews([slot])).toEqual({ primary: slot, details: [] });
    expect(captureWearableIntent(input([slot], slot)).view).toBe(slot);
    expect(() => captureWearableIntent(input([slot]))).toThrow();
  });
  it("opens a mixed outfit overall and offers only selected jewelry areas", () => {
    expect(wearableViews(["top", "bottom", "hand", "ear"])).toEqual({ primary: "overall", details: ["hand", "ear"] });
    const item = captureWearableIntent(input(["top", "bottom", "hand", "ear"]));
    expect(item.items.map(item => item.slot)).toEqual(["top", "bottom", "hand", "ear"]);
    expect(Object.isFrozen(item.items)).toBe(true);
    expect(captureWearableIntent(input(["top", "hand"], "hand", id(30))).overallGenerationId).toBe(id(30));
    expect(() => captureWearableIntent(input(["top", "hand"], "hand"))).toThrow();
    expect(() => captureWearableIntent(input(["top", "hand"], "neck", id(30)))).toThrow();
    expect(() => captureWearableIntent(input(["top", "hand"], "overall", id(30)))).toThrow();
  });
  it("rejects duplicated positions and overlapping clothing while allowing jewelry and apparel", () => {
    expect(wearableSlotsConflict("hand", "top")).toBe(false);
    expect(wearableSlotsConflict("one_piece", "bottom")).toBe(true);
    expect(() => captureWearableIntent(input(["top", "top"]))).toThrow();
    expect(() => captureWearableIntent(input(["one_piece", "bottom"]))).toThrow();
    expect(() => captureWearableIntent(input(["outerwear_bottom", "outerwear"]))).toThrow();
  });
  it("rejects client URLs, extra fields, duplicates and incomplete intent", () => {
    expect(() => captureWearableIntent({ ...input(["hand"], "hand"), url: "https://example.invalid" })).toThrow();
    const duplicated = input(["top", "hand"]);
    duplicated.items[1]!.id = duplicated.items[0]!.id;
    expect(() => captureWearableIntent(duplicated)).toThrow();
    expect(() => captureWearableIntent({ ...input(["hand"], "hand"), overallGenerationId: undefined })).toThrow();
  });
  it("binds a detail to the owned, reviewed overall result and unchanged source bytes", () => {
    const original = captureWearableIntent(input(["top", "hand"]));
    const detail = captureWearableIntent(input(["top", "hand"], "hand", id(30)));
    const snapshot = "b".repeat(64);
    const parent = { userId: id(10), generationId: id(30), status: "completed" as const, reviewPassed: true,
      resultSha256: "a".repeat(64), sourceSnapshotSha256: snapshot, intent: original };
    expect(() => verifyWearableOverall(detail, id(10), parent, snapshot)).not.toThrow();
    expect(() => verifyWearableOverall(detail, id(11), parent, snapshot)).toThrow();
    expect(() => verifyWearableOverall(detail, id(10), { ...parent, reviewPassed: false }, snapshot)).toThrow();
    expect(() => verifyWearableOverall(detail, id(10), parent, "c".repeat(64))).toThrow();
    expect(() => verifyWearableOverall({ ...detail, modelId: id(20) }, id(10), parent, snapshot)).toThrow();
    expect(() => verifyWearableOverall({ ...detail, scene: "changed" }, id(10), parent, snapshot)).toThrow();
    expect(() => verifyWearableOverall(detail, id(10), { ...parent, intent: captureWearableIntent(input(["bottom", "hand"])) }, snapshot)).toThrow();
  });
  it("freezes the authorized model and product bytes, rejecting cross-tab duplicates", () => {
    const intent = captureWearableIntent(input(["top", "hand"]));
    const sources = intent.items.map((item, index) => ({ ...item, productKey: id(index + 40),
      contentSha256: "a".repeat(64), snapshotSha256: "d".repeat(64) }));
    const digest = wearableSnapshotSha256(intent, "b".repeat(64), sources);
    expect(digest).toMatch(/^[a-f0-9]{64}$/u);
    expect(wearableSnapshotSha256(intent, "c".repeat(64), sources)).not.toBe(digest);
    expect(wearableSnapshotSha256(intent, "b".repeat(64), [sources[0]!, { ...sources[1]!, contentSha256: "c".repeat(64) }])).not.toBe(digest);
    expect(wearableSnapshotSha256(intent, "b".repeat(64), [sources[0]!, { ...sources[1]!, snapshotSha256: "e".repeat(64) }])).not.toBe(digest);
    expect(() => wearableSnapshotSha256(intent, "b".repeat(64), [sources[0]!, { ...sources[1]!, productKey: sources[0]!.productKey }])).toThrow();
    expect(() => wearableSnapshotSha256(intent, "b".repeat(64), [...sources].reverse())).toThrow();
  });
});
