// @vitest-environment node
import { describe, expect, it } from "vitest";
import { colourOf, TEXT_FONTS, textCommand } from "../../server/context/design-text.ts";
import { chooseComposition } from "../../server/context/design-zones.ts";
import { resolveManufacturingConstraints } from "../../server/context/manufacturing-constraints.ts";
import { DESIGNER_GUIDE_INSTRUCTIONS } from "../../server/engines/designer-guide-prompt.ts";

const PHOTO = { url: "https://staging.fcztcx.com/mobile-candidate/static/experience-catalog-v1/tshirt-01.png", sha256: "a".repeat(64) };
const FRONT = { kind: "area", option: "正面居中", view: "front", center_x: 640, center_y: 600, max_width_cm: 28, max_height_cm: 30,
  px_per_cm: 10, processes: ["数码直喷", "电脑刺绣"], photo: PHOTO };
const value = resolveManufacturingConstraints({ template: { status: "active", fixed_attributes: [], editable_attributes: [{ label: "图案位置", options: ["正面居中"] }],
  manufacturing_rules: { allowed_processes: ["数码直喷", "电脑刺绣"], required_materials: [], design_zones: [FRONT] } },
  profile: { status: "active", materials: [], process: ["数码直喷", "电脑刺绣"], limitations: [] }, category: null });
const decide = (designElements: string[]) => chooseComposition({ zones: value.designZones!, allowedProcesses: value.allowedProcesses,
  editableAttributes: value.editableAttributes, attributes: { "定制·图案位置": "正面居中" }, brief: { designElements }, generationPrompt: "", productType: "T恤" });

describe("text typeset by the engine", () => {
  it("maps the brief's words to the engine contract: exact text, a face that has every character, colour and effect", () => {
    // Live 2026-10-19: "两个粗体数字7，左右错位重影，主数字深灰，叠影浅灰" came back with an 8.
    expect(textCommand({ text: "“77”", font: "现代无衬线", color: "深灰", effect: "错位重影，浅灰" }))
      .toEqual({ text: "77", font: "inter", color: [62, 62, 66], effect: "offset", effect_color: [192, 192, 197] });
    expect(textCommand({ text: "一生一世", font: "运动窄体", color: "朱红", effect: "描边" }))
      .toEqual({ text: "一生一世", font: "smiley-sans", color: [222, 62, 40], effect: "outline" });  // Only smiley-sans has Chinese.
    expect(textCommand({ text: "TEAM IDO", font: null, color: null, effect: null }))
      .toEqual({ text: "TEAM IDO", font: "inter", color: [34, 34, 38], effect: "none" });
    expect(textCommand({ text: "A".repeat(25), font: null, color: null, effect: null })).toEqual({ fallback: "TEXT_TOO_LONG" });
    expect(textCommand({ text: "\u0007", font: null, color: null, effect: null })).toEqual({ fallback: "TEXT_INVALID" });
    expect(colourOf("酒红色")).toEqual([120, 20, 42]);
    expect(colourOf("荧光黄")).toEqual([230, 250, 40]);
    expect(Object.values(TEXT_FONTS).map(face => face.id).sort()).toEqual(["bebas-neue", "inter", "oswald", "smiley-sans"]);
  });

  it("typesets a text-only design and keeps a picture with text on the drawn path, its words spelled out", () => {
    const text = decide(["文字：77", "字体：现代无衬线", "文字颜色：深灰", "文字效果：错位重影，浅灰"]);
    expect(text).toMatchObject({ command: { zone: { option: "正面居中" }, process: "数码直喷",
      text: { text: "77", font: "inter", effect: "offset" } } });
    if (!("command" in text)) throw new Error(text.fallback);
    const command = text.command;
    if (!command.text) throw new Error("Expected an exact text composition");
    expect(command).not.toHaveProperty("artwork");
    // Exactly the engine's CompositionText keys (extra fields are forbidden there).
    expect(Object.keys(command.text).sort()).toEqual(["color", "effect", "effect_color", "font", "text"]);
    const both = decide(["图案：一只回头的老虎", "文字：TIGER"]);
    if (!("command" in both)) throw new Error(both.fallback);
    if (!both.command.artwork) throw new Error("Expected a drawn artwork composition");
    expect(both.command.text).toBeUndefined();
    expect(both.command.artwork.prompt).toContain("图案中的文字必须是“TIGER”");
    expect(decide(["文字：" + "字".repeat(30)])).toEqual({ fallback: "TEXT_TOO_LONG" });
  });

  it("tells the designer to write the exact words and which faces exist", () => {
    expect(DESIGNER_GUIDE_INSTRUCTIONS).toMatch(/“文字：”.*最多 24 个字.*现代无衬线、运动窄体、海报标题体、潮流中文体.*错位重影 或 描边/su);
  });
});
