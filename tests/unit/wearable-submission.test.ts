import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { captureWearableIntent } from "../../server/context/wearable-display.ts";
import { validateWearableSubmission } from "../../server/context/wearable-submission.ts";

const id = (n: number) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ref = (name: string) => ({ url: `https://assets.example/${name}`, mime_type: "image/png", content_sha256: "a".repeat(64) });
function setup(detail = false) {
  const intent = captureWearableIntent({ mode: "wearable_v1", projectId: id(1), modelId: id(2), scene: "自然光",
    items: [{ source: "work", id: id(3), slot: "top" }, { source: "favorite", id: id(4), slot: "hand" }],
    view: detail ? "hand" : "overall", overallGenerationId: detail ? id(5) : null });
  const body = { user_id: id(10), project_id: intent.projectId, wearable: { contract_version: "wearable_display_v1",
    person: ref("person"), items: [{ item_id: id(6), slot: "top", image: ref("top") }, { item_id: id(7), slot: "hand", image: ref("ring") }],
    scene: intent.scene, view: intent.view, ...(detail ? { overall_anchor: ref("overall") } : {}) } };
  const pack = (requestBody: string) => ({ scopeHash: "a".repeat(64), idempotencyKey: id(20), intentJson: JSON.stringify(intent),
    requestBody, requestFingerprint: createHash("sha256").update(requestBody).digest("hex"), designReferenceExpiresAt: "2026-11-06T12:00:00Z" });
  return { intent, body, pack };
}
describe("wearable dispatch byte validation", () => {
  it.each([false, true])("accepts only the canonical owned request (detail=%s)", detail => {
    const x = setup(detail);
    expect(validateWearableSubmission(x.pack(JSON.stringify(x.body)), id(10))).toEqual(x.intent);
    expect(() => validateWearableSubmission(x.pack(JSON.stringify(x.body)), id(11))).toThrow();
  });
  it("rejects changed hashes, unsafe URLs, duplicates and mismatched slots", () => {
    const x = setup(), packed = x.pack(JSON.stringify(x.body));
    expect(() => validateWearableSubmission({ ...packed, requestFingerprint: "b".repeat(64) }, id(10))).toThrow();
    const unsafe = structuredClone(x.body); unsafe.wearable.items[0]!.image.url = "http://bad.invalid";
    expect(() => validateWearableSubmission(x.pack(JSON.stringify(unsafe)), id(10))).toThrow();
    const duplicates = structuredClone(x.body); duplicates.wearable.items[1]!.item_id = duplicates.wearable.items[0]!.item_id;
    expect(() => validateWearableSubmission(x.pack(JSON.stringify(duplicates)), id(10))).toThrow();
    const wrongSlot = structuredClone(x.body); wrongSlot.wearable.items[1]!.slot = "ear";
    expect(() => validateWearableSubmission(x.pack(JSON.stringify(wrongSlot)), id(10))).toThrow();
  });
});
