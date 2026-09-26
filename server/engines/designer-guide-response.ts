import { normalizeAiGuideResult } from "../context/ai-guide.ts";

const string = { type: "string" } as const;
const strings = { type: "array", items: string } as const;
function object(properties: Readonly<Record<string, unknown>>) {
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}

// Ark Responses text.format. Business limits and cross-field rules are still
// enforced locally; keep the provider schema in its basic supported subset.
export const DESIGNER_GUIDE_FORMAT = {
  type: "json_schema", name: "product_designer_guide", strict: true,
  schema: object({
    status: { type: "string", enum: ["needs_clarification", "ready_to_generate"] },
    reply: string, nextQuestion: string, missingFields: strings,
    brief: object({ theme: string, style: string, colors: strings, personalization: strings,
      useCase: string, constraints: strings, designElements: strings }),
    concepts: { type: "array", items: object({ id: string, title: string, summary: string,
      keywords: strings, palette: strings, designMoves: strings, generationPrompt: string }) },
    generationPrompt: string,
  }),
} as const;

export const GUIDE_RESPONSE_DIAGNOSTICS = ["output_limit", "response_incomplete", "response_failed",
  "response_envelope_invalid", "response_refused", "output_missing", "output_too_large",
  "output_json_invalid", "output_schema_invalid"] as const;
type GuideResponseDiagnostic = typeof GUIDE_RESPONSE_DIAGNOSTICS[number];
function invalid(diagnostic: GuideResponseDiagnostic): never {
  throw Object.assign(new Error("AI 文本 Provider 未返回完整有效的设计回复"), {
    code: "AI_PROVIDER_INVALID_RESPONSE", statusCode: 502, expose: true, diagnostic,
  });
}
function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function parseDesignerGuideResponse(payload: Readonly<Record<string, unknown>>) {
  if (payload.status === "incomplete") {
    invalid(record(payload.incomplete_details)?.reason === "max_output_tokens" ? "output_limit" : "response_incomplete");
  }
  if (payload.status === "failed" || payload.error != null) invalid("response_failed");
  if (payload.status !== "completed" || !Array.isArray(payload.output)) invalid("response_envelope_invalid");
  // Reasoning/tool items are not user-facing text and must never be concatenated
  // into the design. A complete assistant message is the sole result source.
  const messages = payload.output.map(record).filter(item => item?.type === "message");
  if (messages.length !== 1) invalid("output_missing");
  const message = messages[0]!;
  if (message.role !== "assistant" || message.status !== "completed" || !Array.isArray(message.content)) invalid("response_envelope_invalid");
  let text = "";
  for (const value of message.content) {
    const part = record(value);
    if (part?.type === "refusal") invalid("response_refused");
    if (part?.type !== "output_text" || typeof part.text !== "string") invalid("response_envelope_invalid");
    text += part.text;
    if (text.length > 128 * 1024) invalid("output_too_large");
  }
  if (!text.trim()) invalid("output_missing");
  let result: unknown;
  try { result = JSON.parse(text); } catch { invalid("output_json_invalid"); }
  try { return normalizeAiGuideResult(result, "live", payload.id); }
  catch { invalid("output_schema_invalid"); }
}
