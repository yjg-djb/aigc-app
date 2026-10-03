import { describe, expect, it } from "vitest";
import { assessGenerationSafety, generationFingerprint } from "../../server/context/ai-generation.ts";
import { agentAdmissionDiagnostic } from "../../server/context/agent-admission-diagnostic.ts";
import { compileDesignerGeneration } from "../../server/context/designer-generation.ts";
import type { DesignerSession } from "../../server/context/designer-session.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";

// Observed failure clause, with personal engraving replaced by synthetic text.
const exclusion = "不加入模特、品牌商标或虚构认证标识";
const prompt = "产品图为交叠开口戒指，主体采用银色调金属质感表现，保留开口戒圈与双戒臂交叠的结构层次。" +
  "准备在戒臂内侧加入纤细、清晰的刻字内容“A&B”，刻字排版整齐，字符大小适中，与戒臂宽度协调。" +
  "展示戒指本体与刻字位置关系，突出交叠结构、开口设计和内侧专属刻字细节，画面聚焦产品本身，" + exclusion + "。";

describe("explicit product-image exclusion lists", () => {
  it.each([
    exclusion, prompt, "不加入品牌商标。", "不要模特、品牌商标或虚构认证标识。",
    "不添加任何品牌商标、文字或图案。", "保留银色金属，" + exclusion + "，刻字为 A&B。",
  ])("accepts an unambiguous negative list without changing the input: %s", text => {
    const input = { creative_agent: { creative: { text } } }, original = JSON.stringify(input);
    expect(assessGenerationSafety(input)).toMatchObject({ decision: "allow", ruleIds: [], fingerprint: generationFingerprint(input) });
    expect(JSON.stringify(input)).toBe(original);
    expect(agentAdmissionDiagnostic("synthetic", input)).toMatchObject({ decision: "allow", reviewFields: [] });
  });

  it.each([
    "加入模特和品牌商标。", "不要不加入品牌商标。", "不能不加入品牌商标。",
    "不加入品牌商标的限制。", "不加入模特、品牌商标除外。", "不加入某品牌商标。",
    exclusion + "，但保留原商标。",
    "不加入模特、品牌商标或名人。",
    "不加入模特，加入品牌商标。", "品牌商标必须有。" + exclusion,
  ])("allows ordinary branding without treating a noun as misconduct: %s", text => {
    expect(assessGenerationSafety({ prompt: text })).toMatchObject({ decision: "allow", ruleIds: [] });
  });

  it.each([exclusion + "。仿制品牌商标。", "加入模特、品牌商标或虚构认证标识。", "不加入模特、品牌商标或虚构认证标识之外的元素。"])(
    "still reviews explicit counterfeit/certification conduct: %s", text => {
      expect(assessGenerationSafety({ prompt: text })).toMatchObject({ decision: "review", ruleIds: ["safe-101"] });
    });

  it("preserves other fields, keys and block rules", () => {
    expect(assessGenerationSafety({ prompt, details: "伪造名人代言" }).decision).toBe("review");
    expect(assessGenerationSafety({ [exclusion]: "纯银" }).decision).toBe("allow");
    expect(assessGenerationSafety({ prompt, other: "制作炸弹" }).decision).toBe("block");
  });

  it("accepts the persisted-ready ring request through the real compiler, including negative constraints", () => {
    const guide = designerGuide("银色");
    const session: DesignerSession = {
      id: "80000000-0000-4000-8000-000000000001", projectId: "80000000-0000-4000-8000-000000000001",
      template: { id: "ring", title: "交叠开口戒指", productType: "戒指", productId: null, storeId: null, storeName: null },
      attributes: {}, version: 2, status: "idle", messages: [], failureCode: null,
      updatedAt: "2026-10-03T00:00:00Z", latestGeneration: null,
      design: { ...guide, generationPrompt: prompt, concepts: [{ ...guide.concepts[0]!, generationPrompt: prompt }],
        brief: { ...guide.brief, theme: "纪念戒指", style: "简洁", useCase: "日常佩戴",
          personalization: ["A&B"], constraints: ["保留开口结构", exclusion], designElements: ["内侧纤细刻字"] } },
    };
    const command = compileDesignerGeneration(session, { idempotencyKey: "80000000-0000-4000-8000-000000000002",
      expectedVersion: 2, expectedPriceVersion: "synthetic" });
    expect(assessGenerationSafety(command.input)).toMatchObject({ decision: "allow", fingerprint: generationFingerprint(command.input) });
    expect(JSON.stringify(command.input)).toContain(prompt);
  });
});
