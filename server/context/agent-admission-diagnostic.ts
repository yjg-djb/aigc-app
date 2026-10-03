import { createHash } from "node:crypto";
import { assessGenerationSafety } from "./ai-generation.ts";
import { generationSafetyFindings } from "./ai-generation-safety-text.ts";

// The same findings drive the gate and diagnostics. No input text, arbitrary
// field names or raw request identifiers can enter this bounded public record.
export function agentAdmissionDiagnostic(id: string, input: Readonly<Record<string, unknown>>) {
  const assessment = assessGenerationSafety(input);
  const fields = assessment.decision === "review"
    ? [...new Set(generationSafetyFindings(input).filter(value => value.decision === "review").map(value => value.field))] : [];
  return { event: "agent_admission_refused", requestRef: createHash("sha256").update(id).digest("hex").slice(0, 16),
    decision: assessment.decision, policyVersion: assessment.policyVersion, ruleIds: assessment.ruleIds,
    inputFingerprint: assessment.fingerprint, reviewFields: fields.slice(0, 16), fieldsTruncated: fields.length > 16 };
}
