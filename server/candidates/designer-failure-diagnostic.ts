import { createHash } from "node:crypto";
import { GUIDE_RESPONSE_DIAGNOSTICS } from "../engines/designer-guide-response.ts";

type Phase = "provider" | "validation" | "persistence";
const safeCodes = new Set(["AI_PROVIDER_INVALID_RESPONSE", "AI_DESIGNER_RESPONSE_INVALID",
  "AI_PROVIDER_TIMEOUT", "AI_PROVIDER_FAILED"]);

/** Journal only fixed enums and elapsed time. Never log a response body or error.message. */
export function designerFailureDiagnostic(turnId: string, cause: unknown, phase: Phase, elapsedMs: number) {
  const error = cause && typeof cause === "object" ? cause as Record<string, unknown> : {};
  const diagnostic = typeof error.diagnostic === "string" && GUIDE_RESPONSE_DIAGNOSTICS.some(value => value === error.diagnostic)
    ? error.diagnostic : phase === "validation" ? "design_contract_invalid"
      : phase === "persistence" ? "result_commit_unconfirmed" : "provider_result_unconfirmed";
  const status = error.statusCode;
  return { event: "designer_turn_failed", turnRef: createHash("md5").update(turnId).digest("hex").slice(0, 12),
    phase, diagnostic, code: typeof error.code === "string" && safeCodes.has(error.code) ? error.code : "AI_DESIGNER_OUTCOME_UNKNOWN",
    ...(typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599 ? { httpStatus: status } : {}),
    elapsedMs: Math.max(0, Math.round(elapsedMs)) };
}
