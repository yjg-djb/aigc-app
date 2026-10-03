import { expect, it } from "vitest";
import { agentAdmissionDiagnostic } from "../../server/context/agent-admission-diagnostic.ts";
import { assessGenerationSafety } from "../../server/context/ai-generation.ts";
import { captureAgentAppCommand } from "../../server/context/agent-app-task.ts";

it("identifies the real creative protocol text without disclosing it", () => {
  const command = captureAgentAppCommand("creative", { idempotencyKey: "80000000-0000-4000-8000-000000000001", expectedPriceVersion: "synthetic-v1",
    input: { projectId: "80000000-0000-4000-8000-000000000002", requestText: "Counterfeit a brand logo. Private design description." } });
  const result = agentAdmissionDiagnostic(command.id, command.input);
  expect(result.reviewFields).toEqual(["$.creative_agent.creative.text"]);
  expect(JSON.stringify(result)).not.toContain("Private design description");
});
it("locates conduct rather than ordinary nouns and never logs raw identifiers, keys or text", () => {
  const input = { creative_agent: { creative: { request_text: "No logo.", constraints: ["仿制品牌商标，私人描述"] } },
    "secret@example.com": "Forge a celebrity endorsement", token: "private-secret-value" };
  const result = agentAdmissionDiagnostic("private-request-id", input);
  expect(result).toMatchObject({ decision: "review", ruleIds: ["safe-101"], inputFingerprint: assessGenerationSafety(input).fingerprint,
    reviewFields: ["$.creative_agent.creative.constraints[0]", "$.[field]"] });
  expect(JSON.stringify(result)).not.toMatch(/private-|example|私人|商标|celebrity|Forge/u);
});
it("does not report ordinary logos, negative conduct or arbitrary field names", () => {
  for (const input of [{ prompt: "No logo." }, { prompt: "original flower logo" }, { prompt: "不要仿制品牌商标" }, { logo: false }])
    expect(agentAdmissionDiagnostic("id", input)).toMatchObject({ decision: "allow", reviewFields: [] });
});
it("reports the active instruction when it references a mark in another field", () => {
  const input = { prompt: "公司 Logo", details: "未经授权复制它" };
  expect(agentAdmissionDiagnostic("id", input)).toMatchObject({ decision: "review", reviewFields: ["$.[field]"] });
});
it("keeps block decisions and caps diagnostic output without capping assessment", () => {
  expect(agentAdmissionDiagnostic("id", { prompt: "No logo. child sexual content" })).toMatchObject({ decision: "block", ruleIds: ["safe-001"], reviewFields: [] });
  const result = agentAdmissionDiagnostic("id", { constraints: Array(50).fill("仿制品牌商标") });
  expect(result.reviewFields).toHaveLength(16); expect(result.fieldsTruncated).toBe(true);
  expect(agentAdmissionDiagnostic("id", { constraints: Array(16).fill("仿制品牌商标") }).fieldsTruncated).toBe(false);
});
