import { describe, expect, it } from "vitest";
import { chooseComposition, conceptBrief, designZones } from "../../server/context/design-zones.ts";
import { compileDesignerGeneration } from "../../server/context/designer-generation.ts";
import type { DesignerSession } from "../../server/context/designer-session.ts";
import { DESIGNER_GUIDE_INSTRUCTIONS } from "../../server/engines/designer-guide-prompt.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";

const photo = { url: "https://staging.fcztcx.com/selected-concept-fixture.png", sha256: "a".repeat(64), mime_type: "image/png" };
const band = { kind: "band", center_x: 675, center_y: 545, radius_x: 400, radius_y: 255,
  letter_height_px: 40, letter_height_mm: 2, max_arc_degrees: 60, max_characters: 12, processes: ["激光刻字"], photo };
const zones = designZones([{ ...band, option: "内侧", side: "inner" }, { ...band, option: "外侧", side: "outer" }]);
const editableAttributes = [
  { label: "刻字位置", options: ["内侧", "外侧"] },
  { label: "刻字字体", options: ["无衬线", "手写", "衬线"] },
  { label: "工艺", options: ["激光刻字"] },
];
function session(moves: string[], prompt = "在戒指外侧用手写字体刻上平安，保留戒指原样"): DesignerSession {
  return {
    id: "80000000-0000-4000-8000-000000000071", projectId: "80000000-0000-4000-8000-000000000071",
    template: { id: "ring", title: "交叠开口戒指", productType: "戒指", productId: null, storeId: null, storeName: null },
    attributes: {}, version: 2, status: "idle", messages: [], failureCode: null, updatedAt: "2026-11-10T00:00:00Z", latestGeneration: null,
    design: { ...designerGuide(), brief: { style: "简约", colors: ["银色"], constraints: ["保留戒指原样"],
      personalization: ["刻字：旧字", "纪念礼物"], designElements: ["位置：内侧", "刻字字体：无衬线", "工艺：激光刻字", "风格：简约"] },
    concepts: [{ id: "selected", title: "手写温柔刻字", summary: "手写字体更亲昵", palette: ["银色"], designMoves: moves,
      generationPrompt: prompt }], generationPrompt: "在戒指内侧用无衬线字体刻上旧字" },
  };
}
const input = { idempotencyKey: "80000000-0000-4000-8000-000000000072", expectedVersion: 2,
  expectedPriceVersion: "synthetic", conceptId: "selected" };
function decision(value: DesignerSession, overrides: Partial<Parameters<typeof chooseComposition>[0]> = {}) {
  return chooseComposition({ zones, allowedProcesses: ["激光刻字"], editableAttributes, attributes: value.attributes,
    brief: conceptBrief(value.design!, input.conceptId), generationPrompt: String(value.design!.concepts[0]!.generationPrompt),
    productType: "戒指", briefSawAttributes: true, requireExplicitLetteringFont: true, ...overrides });
}

describe("selected engraving direction keeps one executable design", () => {
  it("preserves the selected text, position and font in both the compiler and the composition decision", () => {
    const value = session(["风格：温柔", "刻字：平安", "位置：外侧", "刻字字体：手写", "工艺：激光刻字"]);
    expect(conceptBrief(value.design!, "selected")).toMatchObject({ style: "温柔", personalization: ["纪念礼物", "刻字：平安"],
      designElements: ["风格：温柔", "位置：外侧", "刻字字体：手写", "工艺：激光刻字"] });
    // Handwriting is not installed; it must not silently become Chinese sans.
    expect(decision(value)).toEqual({ fallback: "FONT_NOT_INSTALLED" });
    const command = compileDesignerGeneration(value, input);
    expect(command.input).toMatchObject({ designer_origin: { brief: conceptBrief(value.design!, "selected") },
      creative_agent: { creative: { text: value.design!.concepts[0]!.generationPrompt,
        preferences: { styles: ["温柔"], elements: expect.arrayContaining(["位置：外侧", "刻字字体：手写"]) } } } });
    expect(command.input.creative_agent).not.toHaveProperty("image");
  });

  it("applies supported exact choices even without a style tag and carries the same command to the engine", () => {
    const value = session(["刻字：平安", "位置：外侧", "刻字字体：无衬线", "工艺：激光刻字"], "在外侧用无衬线刻上平安");
    const chosen = decision(value);
    expect(chosen).toMatchObject({ command: { zone: { option: "外侧" }, lettering: { text: "平安", font: "smiley-sans" } } });
    if (!("command" in chosen)) throw new Error("Expected a supported composition");
    expect(compileDesignerGeneration(value, input, undefined, undefined, chosen.command).input)
      .toMatchObject({ creative_agent: { image: { composition: chosen.command } },
        designer_origin: { brief: { personalization: ["纪念礼物", "刻字：平安"] } } });
  });

  it("keeps legacy selected prompts without guessing a font from their title or inheriting the first direction's font", () => {
    const value = session(["风格：温柔", "位置：外侧", "刻字：平安"]);
    expect(decision(value)).toEqual({ fallback: "LETTERING_FONT_UNSPECIFIED" });
    const command = compileDesignerGeneration(value, input);
    expect(command.input.creative_agent).not.toHaveProperty("image");
    expect(JSON.stringify(command.input)).toContain(String(value.design!.concepts[0]!.generationPrompt));
    expect(JSON.stringify(command.input)).not.toContain("刻字字体：无衬线");
    expect(decision(value, { attributes: { "定制·刻字字体": "无衬线" } }))
      .toMatchObject({ command: { lettering: { font: "smiley-sans" } } });
  });

  it("never relocates a trusted unmeasured position and never lets a stale brief override current choices", () => {
    const value = session(["刻字：平安", "位置：戒面", "刻字字体：手写"]);
    const attributes = { "定制·刻字位置": "内侧", "定制·刻字字体": "无衬线" };
    expect(decision(value, { attributes })).toEqual({ fallback: "POSITION_NOT_MEASURED" });
    expect(decision(value, { attributes, briefSawAttributes: false }))
      .toMatchObject({ command: { zone: { option: "内侧" }, lettering: { font: "smiley-sans" } } });
  });

  it("validates trusted font and process tags against the current manufacturing choices", () => {
    expect(decision(session(["刻字：平安", "位置：内侧", "刻字字体：未知字体"]))).toEqual({ fallback: "FONT_NOT_ALLOWED" });
    expect(decision(session(["刻字：平安", "位置：内侧", "刻字字体：无衬线", "工艺：UV 打印"])))
      .toEqual({ fallback: "PROCESS_NOT_ALLOWED" });
    const value = session(["刻字：平安", "位置：内侧", "刻字字体：无衬线", "工艺：激光刻字"]);
    expect(decision(value, { editableAttributes: [{ label: "工艺", options: ["UV 打印"] }] }))
      .toEqual({ fallback: "PROCESS_NOT_ALLOWED" });
  });

  it("instructs the designer to make each direction's engraving choices explicit and consistent", () => {
    expect(DESIGNER_GUIDE_INSTRUCTIONS).toContain("每个刻字方向必须把可执行的选择完整写入该方向自己的 designMoves");
    expect(DESIGNER_GUIDE_INSTRUCTIONS).toContain("刻字字体：");
    expect(DESIGNER_GUIDE_INSTRUCTIONS).toContain("每个方向自己的 generationPrompt 必须与自己的这些条目一致");
    expect(DESIGNER_GUIDE_INSTRUCTIONS).toContain("不能虚构字体");
  });
});
