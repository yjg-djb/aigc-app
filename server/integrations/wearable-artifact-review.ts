import { displayResultError } from "../context/display-agent-result.ts";
import { displayIdentityDigest } from "../context/display-agent-command.ts";
import { privateResultId } from "../context/ai-private-result.ts";
import { captureWearableIntent, type WearableIntent } from "../context/wearable-display.ts";

const obj = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw displayResultError();
  return value as Record<string, unknown>;
};
function sameImage(left: unknown, right: unknown): void {
  const a = obj(left), b = obj(right);
  if (typeof a.url !== "string" || a.url !== b.url || a.mime_type !== b.mime_type
    || !["image/png", "image/jpeg", "image/webp"].includes(String(a.mime_type))
    || typeof a.content_sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(a.content_sha256)
    || a.content_sha256 !== b.content_sha256) throw displayResultError();
}
/** Independent publication gate: compare against submitted references, never only the engine's pass flag. */
export function verifyWearableArtifact(intentValue: WearableIntent, submissionBody: string, resultValue: unknown, reviewValue: unknown): void {
  const intent = captureWearableIntent(intentValue), body = obj(JSON.parse(submissionBody));
  const expected = obj(body.wearable), result = obj(resultValue), actual = obj(result.wearable), review = obj(reviewValue);
  if (body.project_id !== intent.projectId || expected.contract_version !== "wearable_display_v1" || actual.contract_version !== expected.contract_version
    || expected.view !== intent.view || actual.view !== expected.view || expected.scene !== intent.scene || actual.scene !== expected.scene
    || !Array.isArray(expected.items) || !Array.isArray(actual.items) || expected.items.length !== intent.items.length
    || actual.items.length !== expected.items.length) throw displayResultError();
  sameImage(expected.person, actual.person);
  if (intent.overallGenerationId === null) {
    if (expected.overall_anchor != null || actual.overall_anchor != null) throw displayResultError();
  } else sameImage(expected.overall_anchor, actual.overall_anchor);
  const selected: Array<{ id: string; slot: string }> = [];
  let minimum = 0.8;
  for (const [index, raw] of expected.items.entries()) {
    const source = obj(raw), received = obj(actual.items[index]);
    const id = privateResultId(source.item_id);
    if (received.item_id !== id || received.slot !== source.slot || source.slot !== intent.items[index]!.slot) throw displayResultError();
    sameImage(source.image, received.image);
    if (source.design_brief != null) {
      const brief = obj(source.design_brief), other = obj(received.design_brief);
      if (displayIdentityDigest(JSON.stringify(brief.identity_fingerprint)) !== displayIdentityDigest(JSON.stringify(other.identity_fingerprint))) throw displayResultError();
      const capability = brief.category_capability == null ? null : obj(brief.category_capability);
      const contract = capability?.professional_contract == null ? null : obj(capability.professional_contract);
      const presentation = contract?.presentation == null ? null : obj(contract.presentation);
      if (presentation?.profile_id) {
        const rules = obj(contract!.review), score = rules.min_presentation_fidelity;
        if (typeof score !== "number" || !Number.isFinite(score) || score < 0 || score > 1) throw displayResultError();
        minimum = Math.max(minimum, score);
      }
    } else if (received.design_brief != null) throw displayResultError();
    if (intent.view === "overall" || intent.view === source.slot) selected.push({ id, slot: String(source.slot) });
  }
  const proof = obj(review.wearable);
  if (proof.view !== intent.view || proof.subject_evidence_sufficient !== true || proof.subject_consistent !== true
    || intent.overallGenerationId !== null && (proof.anchor_evidence_sufficient !== true || proof.anchor_consistent !== true)
    || !Array.isArray(proof.items) || proof.items.length !== selected.length
    || typeof review.product_fidelity_score !== "number" || !Number.isFinite(review.product_fidelity_score)
    || review.product_fidelity_score < minimum || review.product_fidelity_score > 1) throw displayResultError();
  const evidence = proof.items.map(obj);
  if (new Set(evidence.map(item => item.item_id)).size !== selected.length) throw displayResultError();
  for (const expectedItem of selected) {
    const item = evidence.find(value => value.item_id === expectedItem.id);
    if (!item || item.slot !== expectedItem.slot || item.present !== true || item.correct_placement !== true
      || item.evidence_sufficient !== true || item.design_preserved !== true || typeof item.fidelity_score !== "number"
      || !Number.isFinite(item.fidelity_score) || item.fidelity_score < minimum || item.fidelity_score > 1) throw displayResultError();
  }
}
