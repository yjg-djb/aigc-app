/**
 * Whether one creative asset review lets its bytes be delivered. A passed review always does. Since 2026-10-20 an
 * unpassed review of a design placed on the store's photo (a composition result) may also be delivered when the engine
 * recorded it as accepted with deviations; this re-checks, from the review itself, everything that must still block:
 * unusable output, no review, a broken or unproducible product, a far-off result and any finding about exact text.
 * Mirrors ImageAssetReview.blocking_reasons in the engine (app/schemas/image_generation.py). Never a safety decision:
 * content moderation stays the separate review port.
 */
const DEVIATION_MIN_INTENT = 0.5;
const TEXT_ACCURACY_TERMS = ["刻字", "文字", "字母", "字样", "拼写", "engrav", "letter", "text"];

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function texts(value: unknown, max: number): string[] | null {
  return Array.isArray(value) && value.length <= max && value.every(item => typeof item === "string") ? value as string[] : null;
}

export function agentReviewDeliverable(review: Record<string, unknown>, output: Record<string, unknown>): boolean {
  const quality = record(review.quality), visual = record(review.visual_review);
  if (record(output.quality)?.passed !== true || quality?.passed !== true || !visual || visual.reviewed !== true) return false;
  if (review.delivery === undefined && review.deviations === undefined) return visual.passed === true;
  const deviations = texts(review.deviations, 3), missing = texts(visual.missing_requirements, 30), violations = texts(visual.violations, 30);
  if (review.delivery !== "accepted_with_deviations" || !deviations || !missing || !violations || visual.passed !== false
    || record(output.composition)?.format !== "ido-composition-v1") return false;
  const findings = [...missing, ...violations].join(" ").toLowerCase();
  return visual.product_structure_valid === true && visual.manufacturing_plausible === true
    && typeof visual.user_intent_score === "number" && visual.user_intent_score >= DEVIATION_MIN_INTENT
    && !TEXT_ACCURACY_TERMS.some(term => findings.includes(term));
}
