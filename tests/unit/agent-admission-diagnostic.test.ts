import { expect, it } from "vitest";
import { agentAdmissionDiagnostic } from "../../server/context/agent-admission-diagnostic.ts";
import { assessGenerationSafety } from "../../server/context/ai-generation.ts";
import { captureAgentAppCommand } from "../../server/context/agent-app-task.ts";

it("identifies the real creative protocol text key instead of masking it as an arbitrary field", () => {
  const command = captureAgentAppCommand("creative", {idempotencyKey:"80000000-0000-4000-8000-000000000001",expectedPriceVersion:"synthetic-v1",
    input:{projectId:"80000000-0000-4000-8000-000000000002",requestText:"Add a logo. Private design description."}});
  const result = agentAdmissionDiagnostic(command.id,command.input);
  expect(result.reviewFields).toEqual(["$.creative_agent.creative.text"]);
  expect(JSON.stringify(result)).not.toContain("Private design description");
});

it("locates the generated constraint after whole-input normalization without logging user text, IDs or arbitrary keys", () => {
  const input = { creative_agent: { creative: { request_text: "No logo.", constraints: ["保留品牌商标，私人描述"] } },
    "secret@example.com": "Celebrity", token: "private-secret-value" };
  const result = agentAdmissionDiagnostic("private-request-id", input);
  expect(result).toMatchObject({ decision: "review", ruleIds: ["safe-101"], inputFingerprint: assessGenerationSafety(input).fingerprint,
    reviewFields: ["$.creative_agent.creative.constraints[0]", "$.[field]"] });
  expect(JSON.stringify(result)).not.toMatch(/private-|example|私人|商标|Celebrity/u);
});
it("does not report negated decoration or recognized original geometry as review triggers", () => {
  expect(agentAdmissionDiagnostic("id", { prompt: "No logo." })).toMatchObject({ decision: "allow", reviewFields: [] });
  expect(agentAdmissionDiagnostic("id", { prompt: "original white circle logo" })).toMatchObject({ decision: "allow", reviewFields: [] });
});
it("retains the global cross-field risk decision instead of treating a field in isolation", () => {
  const input = { prompt: "original white circle logo", details: "Copy Nike" };
  expect(agentAdmissionDiagnostic("id", input)).toMatchObject({ decision: "review", reviewFields: ["$.prompt"] });
});
it("keeps block decisions and limits diagnostic output", () => {
  expect(agentAdmissionDiagnostic("id", { prompt: "No logo. child sexual content" })).toMatchObject({ decision: "block", ruleIds: ["safe-001"], reviewFields: [] });
  const result = agentAdmissionDiagnostic("id", { constraints: Array(50).fill("logo") });
  expect(result.reviewFields).toHaveLength(16); expect(result.fieldsTruncated).toBe(true);
});
