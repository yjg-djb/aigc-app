import { describe, expect, it } from "vitest";
import { captureWearableIntent } from "../../server/context/wearable-display.ts";
import { verifyWearableArtifact } from "../../server/integrations/wearable-artifact-review.ts";

const id = (n: number) => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const image = (name: string) => ({ url: `https://assets.example/${name}`, mime_type: "image/png", content_sha256: "a".repeat(64) });
function setup(detail = false) {
  const intent = captureWearableIntent({ mode: "wearable_v1", projectId: id(1), modelId: id(2), scene: "自然光",
    items: [{ source: "work", id: id(3), slot: "top" }, { source: "favorite", id: id(4), slot: "hand" }],
    view: detail ? "hand" : "overall", overallGenerationId: detail ? id(5) : null });
  const wearable = { contract_version: "wearable_display_v1", person: image("person"), scene: intent.scene, view: intent.view,
    items: [{ item_id: id(6), slot: "top", image: image("top") }, { item_id: id(7), slot: "hand", image: image("ring") }],
    ...(detail ? { overall_anchor: image("overall") } : {}) };
  const proof = { view: intent.view, subject_evidence_sufficient: true, subject_consistent: true,
    anchor_evidence_sufficient: true, anchor_consistent: true,
    items: wearable.items.filter(item => !detail || item.slot === "hand").map(item => ({ item_id: item.item_id, slot: item.slot,
      present: true, correct_placement: true, evidence_sufficient: true, design_preserved: true, fidelity_score: 0.95 })) };
  return { intent, body: JSON.stringify({ project_id: intent.projectId, wearable }), result: { wearable: structuredClone(wearable) },
    review: { product_fidelity_score: 0.95, wearable: proof } };
}
describe("wearable publication review", () => {
  it.each([false, true])("accepts complete matching evidence (detail=%s)", detail => {
    const x = setup(detail);
    expect(() => verifyWearableArtifact(x.intent, x.body, x.result, x.review)).not.toThrow();
  });
  it("rejects a different source, changed item, or unverified person", () => {
    const a = setup(); a.result.wearable.items[1]!.image.content_sha256 = "b".repeat(64);
    expect(() => verifyWearableArtifact(a.intent, a.body, a.result, a.review)).toThrow();
    const b = setup(); b.review.wearable.items[0]!.design_preserved = false;
    expect(() => verifyWearableArtifact(b.intent, b.body, b.result, b.review)).toThrow();
    const c = setup(); c.review.wearable.subject_evidence_sufficient = false;
    expect(() => verifyWearableArtifact(c.intent, c.body, c.result, c.review)).toThrow();
  });
  it("rejects duplicate or missing item evidence and low fidelity", () => {
    const a = setup(); a.review.wearable.items[1]!.item_id = a.review.wearable.items[0]!.item_id;
    expect(() => verifyWearableArtifact(a.intent, a.body, a.result, a.review)).toThrow();
    const b = setup(); b.review.wearable.items[0]!.fidelity_score = 0.79;
    expect(() => verifyWearableArtifact(b.intent, b.body, b.result, b.review)).toThrow();
    const c = setup(); c.review.wearable.items.pop();
    expect(() => verifyWearableArtifact(c.intent, c.body, c.result, c.review)).toThrow();
  });
  it("requires the same overall result for a detail", () => {
    const a = setup(true); a.result.wearable.overall_anchor!.content_sha256 = "b".repeat(64);
    expect(() => verifyWearableArtifact(a.intent, a.body, a.result, a.review)).toThrow();
    const b = setup(true); b.review.wearable.anchor_consistent = false;
    expect(() => verifyWearableArtifact(b.intent, b.body, b.result, b.review)).toThrow();
  });
  it("enforces each confirmed work's stricter review threshold", () => {
    const x = setup(), body = JSON.parse(x.body);
    const fingerprint = { fingerprint_version: "1.0", specialist_skill_id: "category.apparel.top", product_form: "shirt",
      locked_requirements: [], silhouette_locks: [], construction_locks: [], palette: [], materials: [], design_elements: [],
      placements: [], protected_zones: [], required_views: [], allowed_presentation_changes: [], forbidden_presentation_changes: [] };
    body.wearable.items[0].design_brief = { identity_fingerprint: fingerprint,
      category_capability: { professional_contract: { presentation: { profile_id: "presentation.apparel.top" },
        review: { min_presentation_fidelity: 0.97 } } } };
    const result = { wearable: structuredClone(body.wearable) };
    expect(() => verifyWearableArtifact(x.intent, JSON.stringify(body), result, x.review)).toThrow();
    x.review.product_fidelity_score = 0.98;
    x.review.wearable.items.forEach(item => { item.fidelity_score = 0.98; });
    expect(() => verifyWearableArtifact(x.intent, JSON.stringify(body), result, x.review)).not.toThrow();
  });
});
