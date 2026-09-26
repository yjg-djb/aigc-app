import { describe, expect, it } from "vitest";
import { parseDesignerGuideResponse } from "../../server/engines/designer-guide-response.ts";
import { designerFailureDiagnostic } from "../../server/candidates/designer-failure-diagnostic.ts";
import { createProviderAiEngine } from "../../server/engines/provider-ai-engine.ts";
import { designerGuide, designerResponse } from "../fixtures/designer-guide.ts";

const completed = () => designerResponse(JSON.stringify(designerGuide()));
describe("designer provider completion contract", () => {
  it("reads only the completed assistant output, even when reasoning has text", () => {
    const value = completed();
    expect(parseDesignerGuideResponse({ ...value, output: [
      { type: "reasoning", content: [{ text: "not the design" }] }, ...value.output,
    ] })).toMatchObject(designerGuide());
  });
  it.each([
    ["output_limit", { ...completed(), status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }],
    ["response_incomplete", { ...completed(), status: "incomplete" }],
    ["response_failed", { ...completed(), status: "failed", error: { message: "private vendor detail" } }],
    ["response_envelope_invalid", { ...completed(), status: "queued" }],
    ["response_envelope_invalid", { ...completed(), output: [null, { type: "message", content: [] }] }],
    ["output_missing", { ...completed(), output: [] }],
    ["output_missing", { ...completed(), output: [...completed().output, ...completed().output] }],
    ["output_json_invalid", designerResponse("```json\n{}\n```")],
    ["output_schema_invalid", designerResponse("{}")],
    ["output_too_large", designerResponse("x".repeat(128 * 1024 + 1))],
    ["response_refused", { ...completed(), output: [{ type: "message", status: "completed", role: "assistant",
      content: [{ type: "refusal", refusal: "private vendor detail" }] }] }],
  ])("rejects %s without exposing the provider body", (diagnostic, response) => {
    try { parseDesignerGuideResponse(response as Record<string, unknown>); expect.fail("must reject"); }
    catch (error) {
      expect(error).toMatchObject({ code: "AI_PROVIDER_INVALID_RESPONSE", statusCode: 502, diagnostic });
      expect(String(error)).not.toContain("private vendor detail");
    }
  });
  it("does not retry or downgrade the schema when provider format support fails", async () => {
    let calls = 0;
    const engine = createProviderAiEngine({ imageProvider: "doubao", imageModel: "test-image", textModel: "test-designer",
      textApiKey: "synthetic", allowDemo: false }, { resolveHostname: async () => [], fetch: async () => {
        calls++; return new Response(JSON.stringify({ error: { message: "unsupported format" } }), { status: 400 });
      } });
    await expect(engine.guide({ prompt: "设计一件蓝色夹克" })).rejects.toMatchObject({ code: "AI_PROVIDER_FAILED", statusCode: 400 });
    expect(calls).toBe(1);
  });
  it("journals only allowlisted diagnostics, a pseudonym and duration", () => {
    const secret = "https://private.invalid?token=secret";
    const result = designerFailureDiagnostic("synthetic-turn", { message: secret, diagnostic: secret, code: secret, statusCode: secret }, "provider", 12.4);
    expect(result).toMatchObject({ diagnostic: "provider_result_unconfirmed", code: "AI_DESIGNER_OUTCOME_UNKNOWN", elapsedMs: 12 });
    expect(result.turnRef).toMatch(/^[a-f0-9]{12}$/u);
    expect(JSON.stringify(result)).not.toMatch(/private|secret|synthetic-turn/u);
    expect(designerFailureDiagnostic("synthetic-turn", { diagnostic: "output_limit", code: "AI_PROVIDER_INVALID_RESPONSE", statusCode: 502 }, "provider", 21))
      .toMatchObject({ diagnostic: "output_limit", httpStatus: 502 });
    expect(designerFailureDiagnostic("synthetic-turn", Error(secret), "persistence", 30).diagnostic).toBe("result_commit_unconfirmed");
  });
});
