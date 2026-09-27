import { createHash } from "node:crypto";
import { assessGenerationSafety } from "./ai-generation.ts";
import { generationIpReviewPattern, generationIpReviewText } from "./ai-generation-safety-text.ts";

// Values and arbitrary user-selected keys never appear in logs. Paths use only known protocol keys.
const keys = new Set(["creative_agent", "creative", "text", "request_text", "product_type", "constraints", "title", "preferences",
  "styles", "colors", "elements", "scenes", "base_brief", "revision_instruction", "designer_origin", "brief",
  "designelements", "style", "usecase", "display_agent", "selection", "scene", "headline", "prompt"]);
export function agentAdmissionDiagnostic(id: string, input: Readonly<Record<string, unknown>>) {
  const assessment = assessGenerationSafety(input), fields = new Set<string>();
  let remaining = 5000;
  function visit(value: unknown, path: string, depth: number) {
    if (--remaining < 0 || depth > 12 || fields.size >= 16) return;
    if (typeof value === "string") { if (generationIpReviewPattern.test(value)) fields.add(path); }
    else if (Array.isArray(value)) value.forEach((item, index) => visit(item, `${path}[${index}]`, depth + 1));
    else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) {
      if (generationIpReviewPattern.test(key)) fields.add(`${path}.[field-name]`);
      visit(item, `${path}.${keys.has(key) ? key : "[field]"}`, depth + 1);
    }
  }
  // Use the same whole-input normalization as the gate, including cross-field risk.
  if (assessment.decision === "review") visit(JSON.parse(generationIpReviewText(input)), "$", 0);
  return { event: "agent_admission_refused", requestRef: createHash("sha256").update(id).digest("hex").slice(0, 16),
    decision: assessment.decision, policyVersion: assessment.policyVersion, ruleIds: assessment.ruleIds,
    inputFingerprint: assessment.fingerprint, reviewFields: [...fields], fieldsTruncated: remaining < 0 || fields.size >= 16 };
}
