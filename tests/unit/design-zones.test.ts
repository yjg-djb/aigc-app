import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { assessGenerationSafety } from "../../server/context/ai-generation.ts";
import { captureCreativeAgentCommand } from "../../server/context/creative-agent-task.ts";
import { captureAgentPrivateBinding } from "../../server/context/creative-agent-private-result.ts";
import { captureAgentSubmission, type AgentSubmission } from "../../server/context/creative-agent-submission.ts";
import type { CreativeAgentTask } from "../../server/context/creative-agent-task.ts";
import { chooseComposition, conceptBrief, designZones, zoneGeometryIssue } from "../../server/context/design-zones.ts";
import { compileDesignerGeneration } from "../../server/context/designer-generation.ts";
import type { DesignerSession } from "../../server/context/designer-session.ts";
import { compositionLimitsView, manufacturingGuideView, resolveManufacturingConstraints } from "../../server/context/manufacturing-constraints.ts";
import { DESIGN_QUALITY_LINE, DESIGN_STYLES, designStyleOptions } from "../../server/context/design-styles.ts";
import { DESIGNER_GUIDE_INSTRUCTIONS } from "../../server/engines/designer-guide-prompt.ts";
import { normalizeProductTemplate, type ManagedProduct, type ManufacturingProfile } from "../../server/context/merchant-catalog.ts";
import { createCreativeAgentArtifactAdapter } from "../../server/integrations/creative-agent-artifact-adapter.ts";
import { reviewedDesignWire } from "../fixtures/creative-agent-reviewed-design.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";

const PHOTO = { url: "https://staging.fcztcx.com/mobile-candidate/static/experience-catalog-v1/tshirt-01.png", sha256: "a".repeat(64) };
const CHEST = { kind: "area", option: "左胸", view: "front", center_x: 812, center_y: 405, max_width_cm: 8, max_height_cm: 6,
  px_per_cm: 16.24, processes: ["数码直喷", "电脑刺绣"], photo: PHOTO };
const BACK = { ...CHEST, option: "后背", view: "back", center_x: 640, center_y: 600, max_width_cm: 30, max_height_cm: 40,
  photo: { url: "https://staging.fcztcx.com/mobile-candidate/static/experience-catalog-v1/tshirt-01-back.png", sha256: "b".repeat(64) } };
const BAND = { kind: "band", option: "外侧", side: "outer", center_x: 675, center_y: 545, radius_x: 400, radius_y: 255,
  letter_height_px: 40, letter_height_mm: 2, max_arc_degrees: 60, max_characters: 12, processes: ["激光刻字"], photo: PHOTO };
const EDITABLE = [{ label: "图案位置", options: ["左胸", "正面居中", "后背", "袖口"] }];

function rows(zones: unknown[], editable = EDITABLE, processes = ["数码直喷", "热转印", "电脑刺绣"]) {
  return { template: { status: "active", fixed_attributes: [{ label: "版型", value: "原款" }], editable_attributes: editable,
    manufacturing_rules: { allowed_processes: processes, required_materials: ["纯棉"], forbidden_changes: ["版型"], quality_checks: ["色牢度"], design_zones: zones } },
    profile: { status: "active", materials: ["纯棉"], process: ["数码直喷", "热转印", "电脑刺绣", "激光刻字"], limitations: ["不改版型"] }, category: null };
}

describe("store design zones", () => {
  it("keeps only well-formed zones on the store's own photo origin, pinned by digest", () => {
    const prodPhoto = { url: "https://api.fcztcx.com/app-api/api/store-assets/sample.png", sha256: "c".repeat(64) };
    const zones = designZones([CHEST,
      { ...CHEST, option: "后背", photo: prodPhoto },
      { ...CHEST, photo: { ...PHOTO, url: "https://api.fcztcx.com.invalid/x.png" } },
      { ...CHEST, photo: { ...PHOTO, url: "https://elsewhere.example/x.png" } },
      { ...CHEST, photo: { ...PHOTO, sha256: "nope" } }, { ...CHEST, processes: ["激光刻字"] }, { ...CHEST, center_x: Number.NaN }, "x"]);
    expect(zones).toHaveLength(2);
    expect(zones[0]).toMatchObject({ kind: "area", option: "左胸", photo: PHOTO });
    expect(zones[1]).toMatchObject({ kind: "area", option: "后背", photo: prodPhoto });
    expect(zones[0]!.geometry).not.toHaveProperty("photo");
    // A generated back view says so; the flag must be a boolean and is kept only when true.
    const marked = designZones([{ ...CHEST, photo: { ...PHOTO, provenance_marked: true } }, { ...CHEST, photo: { ...PHOTO, provenance_marked: "yes" } },
      { ...CHEST, photo: { ...PHOTO, provenance_marked: false } }]);
    expect(marked.map(zone => zone.photo.provenance_marked)).toEqual([true, undefined]);
  });

  it("resolves zones only at positions and with processes the template still offers; the designer sees no pixels", () => {
    const value = resolveManufacturingConstraints(rows([CHEST, { ...CHEST, option: "领口" }]));
    expect(value.designZones?.map(zone => zone.option)).toEqual(["左胸"]);
    const view = manufacturingGuideView(value)!;
    expect(view.compositionPositions).toEqual(["左胸"]);
    expect(JSON.stringify(view)).not.toContain("center_x");
    expect(resolveManufacturingConstraints(rows([])).designZones).toBeUndefined();  // Unchanged shape without zones.
  });
});

describe("what the designer is told about each position", () => {
  it("gets each measured position's size limit, outside the boundary a turn is compared against", () => {
    // Live 2026-10-19: the designer promised "30×40 厘米" on a 28×30 zone.
    const value = resolveManufacturingConstraints(rows([CHEST, BACK, { ...CHEST, max_width_cm: 9 }]));
    expect(compositionLimitsView(value)).toEqual([{ position: "左胸", maxWidthCm: 8, maxHeightCm: 6 }, { position: "后背", maxWidthCm: 30, maxHeightCm: 40 }]);
    const resized = resolveManufacturingConstraints(rows([{ ...CHEST, max_width_cm: 10 }, BACK]));
    expect(manufacturingGuideView(resized)).toEqual(manufacturingGuideView(value));  // A store resizing never stales a turn.
    expect(JSON.stringify(compositionLimitsView(value))).not.toMatch(/px|center|photo|url/u);
    expect(compositionLimitsView(resolveManufacturingConstraints(rows([])))).toEqual([]);
    expect(DESIGNER_GUIDE_INSTRUCTIONS).toContain("compositionLimits");
  });

  it("declines unlicensed famous characters and offers an original lookalike", () => {
    expect(DESIGNER_GUIDE_INSTRUCTIONS).toMatch(/受版权或商标保护的知名形象.*licensedCharacters.*未获授权.*原创形象/su);
  });
});

describe("composition decision", () => {
  const value = resolveManufacturingConstraints(rows([CHEST, BACK]));
  const decide = (brief: Record<string, unknown>, attributes: Record<string, string> = {}, prompt = "") => chooseComposition({
    zones: value.designZones!, allowedProcesses: value.allowedProcesses, editableAttributes: value.editableAttributes,
    attributes, brief, generationPrompt: prompt, productType: "T恤" });

  it("places the motif at the position and process the user chose", () => {
    const decision = decide({ designElements: ["图案：两座相连的山峰线条，约 8 厘米"], colors: ["墨蓝"], style: "简约" },
      { "定制·图案位置": "后背", "定制·工艺": "电脑刺绣" });
    expect("command" in decision && decision.command).toMatchObject({ process: "电脑刺绣", photo: BACK.photo,
      zone: { option: "后背", kind: "area", processes: ["数码直喷", "电脑刺绣"] },
      artwork: { background: "white", width_cm: 8 }, render: { prompt: expect.stringContaining("电脑刺绣") } });
    const command = (decision as { command: { artwork: { prompt: string } } }).command;
    expect(command.artwork.prompt).toContain("两座相连的山峰线条");
    expect(command.artwork.prompt).toContain("不要画衣服");
  });

  it("asks for the look the process can make: flat for embroidery, the requested style for a print", () => {
    const prompt = (process: string) => (decide({ designElements: ["图案：大猩猩脸部正面大图，写实高清"], style: "写实" },
      { "定制·图案位置": "后背", "定制·工艺": process }) as { command: { artwork: { prompt: string } } }).command.artwork.prompt;
    expect(prompt("数码直喷")).toContain("可以写实");
    expect(prompt("数码直喷")).not.toMatch(/扁平|平面图案|没有阴影、边框和渐变/u);  // A realistic print was impossible before.
    expect(prompt("电脑刺绣")).toContain("最多 6 种颜色");
    for (const process of ["数码直喷", "电脑刺绣"]) expect(prompt(process)).toContain("背景是纯白色，背景上没有投影、边框或任何场景");
  });

  it("draws a dark motif on white even when it has light accents", () => {
    // Live 2026-10-19: "米白" teeth on a black gorilla chose a black ground, and keying cut the face away.
    const gorilla = decide({ designElements: ["图案：大猩猩脸部正面，牙齿区域米白提亮"], colors: ["黑色", "深棕色", "灰色"] }, { "定制·图案位置": "后背" });
    expect(gorilla).toMatchObject({ command: { artwork: { background: "white" } } });
    expect((gorilla as { command: { artwork: { prompt: string } } }).command.artwork.prompt).toContain("背景是纯白色");
  });

  it("uses a dark background for light inks, and the position the brief names without a choice", () => {
    const decision = decide({ designElements: ["图案：白色五角星"], colors: ["白色"] }, {}, "在后背印白色五角星");
    expect(decision).toMatchObject({ command: { zone: { option: "后背" }, artwork: { background: "black" }, process: "数码直喷" } });
  });

  it("places the motif where the designer's position line says when it saw the current choices", () => {
    // Live 2026-10-19: the user asked for "正面居中", the designer agreed, but a stale "左胸" choice placed a
    // small chest print; the review rejected it twice ("不是要求的正面居中大图").
    const brief = { designElements: ["图案：九尾狐人物大图", "位置：后背"], colors: ["粉色"] };
    const stale = { "定制·图案位置": "左胸" };
    const seen = chooseComposition({ zones: value.designZones!, allowedProcesses: value.allowedProcesses, editableAttributes: value.editableAttributes,
      attributes: stale, brief, generationPrompt: "", productType: "T恤", briefSawAttributes: true });
    expect(seen).toMatchObject({ command: { zone: { option: "后背" } } });
    expect((seen as { command: { artwork: { prompt: string } } }).command.artwork.prompt).not.toContain("后背");  // The motif only.
    // Choices the designer did not see keep the user's own choice; a trusted unmeasured position never moves elsewhere.
    expect(decide(brief, stale)).toMatchObject({ command: { zone: { option: "左胸" } } });
    expect(chooseComposition({ zones: value.designZones!, allowedProcesses: value.allowedProcesses, editableAttributes: value.editableAttributes,
      attributes: stale, brief: { ...brief, designElements: ["图案：九尾狐", "位置：袖口"] }, generationPrompt: "", productType: "T恤",
      briefSawAttributes: true })).toEqual({ fallback: "POSITION_NOT_MEASURED" });
  });

  it("falls back to the whole-image path instead of guessing", () => {
    expect(decide({ designElements: ["山峰线条"] })).toEqual({ fallback: "BRIEF_HAS_NO_COMPOSITION" });
    // The user chose a position the store offers but has not measured: never move the design elsewhere.
    expect(decide({ designElements: ["图案：山峰"] }, { "定制·图案位置": "袖口" })).toEqual({ fallback: "POSITION_NOT_MEASURED" });
    expect(decide({ personalization: ["刻字：Ruby"] })).toEqual({ fallback: "NO_ZONE_FOR_DESIGN_KIND" });
    expect(chooseComposition({ zones: [], allowedProcesses: [], editableAttributes: [], attributes: {}, brief: {}, generationPrompt: "",
      productType: "T恤" })).toEqual({ fallback: "NO_DESIGN_ZONES" });
  });

  it("letters only with an installed face that has the script, within the zone's character limit", () => {
    const ring = resolveManufacturingConstraints(rows([BAND], [{ label: "刻字位置", options: ["内侧", "外侧"] }], ["激光刻字"]));
    const letter = (text: string, attributes: Record<string, string> = {}) => chooseComposition({ zones: ring.designZones!,
      allowedProcesses: ring.allowedProcesses, editableAttributes: ring.editableAttributes, attributes,
      brief: { personalization: [`刻字：${text}`] }, generationPrompt: "", productType: "戒指" });
    expect(letter("Ruby")).toMatchObject({ command: { lettering: { text: "Ruby", font: "builtin-latin" }, process: "激光刻字" } });
    expect(letter("爱你")).toMatchObject({ command: { lettering: { text: "爱你", font: "smiley-sans" } } });
    expect(letter("平安Ab12", { "定制·刻字字体": "无衬线" })).toMatchObject({ command: { lettering: { text: "平安Ab12", font: "smiley-sans" } } });
    expect(letter("爱你", { "定制·刻字字体": "手写" })).toEqual({ fallback: "FONT_NOT_INSTALLED" });
    expect(letter("爱你", { "定制·刻字字体": "衬线" })).toEqual({ fallback: "FONT_NOT_INSTALLED" });
    expect(letter("爱你", { "定制·刻字字体": "中文无衬线" })).toEqual({ fallback: "FONT_NOT_INSTALLED" });
    expect(letter("Café")).toEqual({ fallback: "FONT_LACKS_SCRIPT" });
    expect(letter("🙂")).toEqual({ fallback: "FONT_LACKS_SCRIPT" });
    expect(letter("爱".repeat(13))).toEqual({ fallback: "LETTERING_TOO_LONG" });
    expect(letter("Ruby", { "定制·刻字字体": "手写" })).toEqual({ fallback: "FONT_NOT_INSTALLED" });
    expect(letter("A".repeat(13))).toEqual({ fallback: "LETTERING_TOO_LONG" });
  });
});

describe("design style library", () => {
  const value = resolveManufacturingConstraints(rows([CHEST, BACK]));
  const decide = (brief: Record<string, unknown>, process: string) => chooseComposition({ zones: value.designZones!,
    allowedProcesses: value.allowedProcesses, editableAttributes: value.editableAttributes,
    attributes: { "定制·图案位置": "后背", "定制·工艺": process }, brief, generationPrompt: "", productType: "T恤" }) as
    { command: { artwork: { prompt: string; negative_prompt: string } } };

  it("offers the designer only styles a measured area zone's process can make, outside the compared boundary", () => {
    const names = (processes: string[]) => designStyleOptions(resolveManufacturingConstraints(rows([{ ...CHEST, processes }], EDITABLE, processes)))
      .map(option => option.name);
    expect(names(["数码直喷", "电脑刺绣"])).toEqual(DESIGN_STYLES.map(style => style.name));
    expect(names(["电脑刺绣"])).toEqual(["极简线描", "复古徽章", "几何拼色", "扁平插画", "新中式"]);  // No watercolour in thread.
    expect(designStyleOptions(value)[0]).toEqual({ name: "极简线描", summary: expect.any(String), processes: ["数码直喷", "电脑刺绣"], maxColors: 2 });
    expect(designStyleOptions(value).find(option => option.name === "水彩晕染")).not.toHaveProperty("maxColors");
    expect(designStyleOptions(resolveManufacturingConstraints(rows([])))).toEqual([]);
    expect(designStyleOptions(resolveManufacturingConstraints(rows([BAND], [{ label: "刻字位置", options: ["外侧"] }], ["激光刻字"])))).toEqual([]);
    expect(manufacturingGuideView(value)).not.toHaveProperty("styleOptions");
    expect(DESIGNER_GUIDE_INSTRUCTIONS).toMatch(/styleOptions.*maxColors.*不能和用户明确要的颜色.*“风格：”.*不要把用户的风格改成库里的/su);
  });

  it("expands a chosen library style into its tested recipe and avoid words, keeping every colour the brief asks for", () => {
    const { prompt, negative_prompt } = decide({ designElements: ["图案：一只回头的老虎", "风格：极简线描"], style: "极简线描",
      colors: ["墨黑", "朱红", "金色"] }, "数码直喷").command.artwork;
    expect(prompt).toContain("极简单线描插画");
    expect(prompt).toContain("配色：墨黑、朱红、金色。");
    expect(prompt).not.toContain("全图最多");
    expect(prompt).toContain(DESIGN_QUALITY_LINE);
    expect(prompt).not.toContain("可以写实");
    expect(negative_prompt).toMatch(/剪贴画.*阴影，渐变/u);
  });

  it("never caps a requested rainbow to the style's usual colour count", () => {
    // Live 2026-10-20: "全图最多 4 种颜色" with 几何拼色 dropped blue and yellow from a rainbow butterfly; review failed twice.
    const { prompt } = decide({ designElements: ["图案：一只大蝴蝶，翅膀采用彩虹渐变分色", "风格：几何拼色"], style: "几何拼色",
      colors: ["曜黑", "彩虹色（红/橙/黄/绿/蓝/紫）"] }, "数码直喷").command.artwork;
    expect(prompt).toContain("彩虹色（红/橙/黄/绿/蓝/紫）");
    expect(prompt).not.toMatch(/最多 \d 种颜色/u);
  });

  it("keeps the user's own style words, and a style the chosen process cannot make", () => {
    const own = decide({ designElements: ["图案：霓虹城市里的猫"], style: "赛博朋克" }, "数码直喷").command.artwork.prompt;
    expect(own).toContain("风格：赛博朋克。");
    expect(own).not.toContain("全图最多");
    const thread = decide({ designElements: ["图案：一束野花", "风格：水彩晕染"], style: "水彩晕染" }, "电脑刺绣").command.artwork.prompt;
    expect(thread).not.toContain("通透的水彩色层");
    expect(thread).toContain("最多 6 种颜色");
  });

  it("draws a chosen direction with its own style, and keeps the brief when no direction or style is given", () => {
    const design = { brief: { designElements: ["图案：一只回头的老虎", "风格：极简线描"], style: "极简线描" },
      concepts: [{ id: "direction-1", designMoves: ["风格：极简线描"] }, { id: "direction-2", designMoves: ["风格：复古徽章", "粗描边"] }, { id: "direction-3", designMoves: ["粗描边"] }] };
    expect(conceptBrief(design, "direction-2")).toEqual({ designElements: ["图案：一只回头的老虎", "风格：复古徽章"], style: "复古徽章" });
    expect(conceptBrief(design, "direction-3")).toBe(design.brief);
    expect(conceptBrief(design)).toBe(design.brief);
    const prompt = decide(conceptBrief(design, "direction-2"), "数码直喷").command.artwork.prompt;
    expect(prompt).toContain("复古徽章设计");
    expect(prompt).not.toContain("极简单线描插画");
    expect(DESIGNER_GUIDE_INSTRUCTIONS).toMatch(/2 到 3 个风格明显不同的方向让用户挑.*designMoves 第一项写“风格：”.*系统会等用户选定后再出图/su);
  });

  it("stays inside the engine's prompt limits for every style and a long motif", () => {
    for (const style of DESIGN_STYLES) {
      const { prompt, negative_prompt } = decide({ designElements: [`图案：${"山".repeat(300)}`, `风格：${style.name}`], style: style.name,
        colors: ["一", "二", "三", "四", "五", "六"] }, "数码直喷").command.artwork;
      expect(prompt.length).toBeLessThanOrEqual(2000);
      expect(prompt).toContain(style.recipe);
      expect(negative_prompt.length).toBeLessThanOrEqual(1000);
    }
  });
});

describe("generation command carries the composition to the engine", () => {
  const guide = designerGuide("墨蓝");
  const session: DesignerSession = {
    id: "80000000-0000-4000-8000-000000000021", projectId: "80000000-0000-4000-8000-000000000021",
    template: { id: "tee", title: "云白重磅T恤", productType: "T恤", productId: null, storeId: null, storeName: null },
    attributes: { "定制·图案位置": "左胸" }, version: 2, status: "idle", messages: [], failureCode: null, updatedAt: "2026-10-18T00:00:00Z",
    latestGeneration: null, design: { ...guide, brief: { ...guide.brief, designElements: ["图案：山峰线条"] } },
  };
  it("adds image.composition and keeps the body the engine receives", () => {
    const value = resolveManufacturingConstraints(rows([CHEST]));
    const decision = chooseComposition({ zones: value.designZones!, allowedProcesses: value.allowedProcesses, editableAttributes: value.editableAttributes,
      attributes: session.attributes, brief: session.design!.brief, generationPrompt: "", productType: "T恤" });
    const composition = "command" in decision ? decision.command : undefined;
    const command = compileDesignerGeneration(session, { idempotencyKey: "80000000-0000-4000-8000-000000000022", expectedVersion: 2,
      expectedPriceVersion: "synthetic" }, undefined, value, composition);
    const upstream = command.input.creative_agent as Record<string, unknown>;
    expect(upstream.image).toEqual({ composition });
    expect(JSON.parse(captureCreativeAgentCommand(randomUUID(), upstream).body).image).toEqual({ composition });
    expect(assessGenerationSafety(command.input)).toMatchObject({ decision: "allow" });
    const plain = compileDesignerGeneration(session, { idempotencyKey: "80000000-0000-4000-8000-000000000022", expectedVersion: 2,
      expectedPriceVersion: "synthetic" }, undefined, value);
    expect((plain.input.creative_agent as Record<string, unknown>).image).toBeUndefined();  // Unchanged without zones.
  });
});

describe("store console template save", () => {
  const product: ManagedProduct = { id: randomUUID(), store_id: randomUUID(), name: "云白重磅T恤", category: "T恤", category_id: null,
    status: "active", customizable: true, variants: [] };
  const profile: ManufacturingProfile = { id: "p", store_id: product.store_id, equipment: ["直喷机"], materials: ["纯棉"],
    process: ["数码直喷", "电脑刺绣"], limitations: ["不改版型"], quality_checks: ["色牢度"], status: "active", version: 1,
    created_at: "2026-10-18T00:00:00Z", updated_at: "2026-10-18T00:00:00Z" };
  const body = (zones?: unknown) => ({ title: "模板", base_model: "原款", status: "active",
    fixed_attributes: [{ key: "fit", label: "版型", value: "原款" }],
    editable_attributes: [{ key: "pos", label: "图案位置", options: ["左胸", "后背"] }],
    manufacturing_rules: { allowed_processes: ["数码直喷", "电脑刺绣"], required_materials: ["纯棉"], forbidden_changes: ["版型"],
      quality_checks: ["色牢度"], ...(zones === undefined ? {} : { design_zones: zones }) } });

  it("stores valid zones as submitted, omits the key when none are sent, refuses inconsistent zones", () => {
    expect(normalizeProductTemplate(body([CHEST]), product, profile).manufacturing_rules.design_zones).toEqual([CHEST]);
    expect(normalizeProductTemplate(body(), product, profile).manufacturing_rules).not.toHaveProperty("design_zones");
    expect(normalizeProductTemplate(body([]), product, profile).manufacturing_rules.design_zones).toEqual([]);  // Explicit clear.
    for (const bad of [[{ ...CHEST, option: "领口" }], [{ ...CHEST, processes: ["热转印"] }], [CHEST, CHEST], [{ ...CHEST, photo: null }]]) {
      expect(() => normalizeProductTemplate(body(bad), product, profile)).toThrow("设计区域");
    }
    // A store-drawn zone the engine would refuse is refused at save time, with the field named.
    expect(() => normalizeProductTemplate(body([{ ...CHEST, max_width_cm: 80 }]), product, profile)).toThrow("max_width_cm");
  });

  it("mirrors the engine's zone contract: no extra fields, the same ranges, integer keep-clear boxes", () => {
    expect(zoneGeometryIssue(CHEST)).toBeNull();
    expect(zoneGeometryIssue(BAND)).toBeNull();
    expect(zoneGeometryIssue({ ...CHEST, avoid: [{ left: 700, top: 415, right: 855, bottom: 590 }], max_colors: 6, rotate_degrees: -10 })).toBeNull();
    const cases: [Record<string, unknown>, string][] = [
      [{ ...CHEST, colour: "red" }, "colour"], [{ ...CHEST, view: "side" }, "view"], [{ ...CHEST, px_per_cm: 1 }, "px_per_cm"],
      [{ ...CHEST, max_height_cm: 0 }, "max_height_cm"], [{ ...CHEST, rotate_degrees: 60 }, "rotate_degrees"],
      [{ ...CHEST, avoid: [{ left: 1.5, top: 0, right: 9, bottom: 9 }] }, "avoid"], [{ ...CHEST, avoid: [{ left: 9, top: 0, right: 9, bottom: 9 }] }, "avoid"],
      [{ ...CHEST, max_colors: 13 }, "max_colors"], [{ ...CHEST, center_x: undefined }, "center_x"],
      [{ ...BAND, side: "top" }, "side"], [{ ...BAND, max_characters: 2.5 }, "max_characters"], [{ ...BAND, letter_height_mm: 0.3 }, "letter_height_mm"],
      [{ ...BAND, processes: ["激光刻字", "激光刻字"] }, "processes"], [{ ...BAND, view: "pendant_back" }, "view"],
      [{ kind: "plate", option: "吊坠背面", view: "pendant_back", center_x: 1, center_y: 1, width_px: 4, height_px: 50, letter_height_mm: 2, max_characters: 8, processes: ["激光刻字"] }, "width_px"],
    ];
    for (const [zone, field] of cases) expect(zoneGeometryIssue(zone)).toBe(field);
    expect(designZones([{ ...CHEST, colour: "red" }])).toEqual([]);  // Stored rows are filtered the same way.
  });
});

describe("inline composition results are imported by exact bytes", () => {
  function setup(fault?: string) {
    const bytes = Buffer.from("synthetic-composed-jpeg");
    const userId = randomUUID(), projectId = randomUUID(), generationId = randomUUID(), scope = "a".repeat(64);
    const submission: AgentSubmission = { ...captureAgentSubmission(scope, userId, { project_id: projectId, idempotency_key: randomUUID(), creative: { text: "左胸印山峰" } }),
      userId, projectId, generationId, state: "bound", taskId: randomUUID(), dispatchToken: randomUUID(), createdAt: "2026-10-18T00:00:00Z", updatedAt: "2026-10-18T00:00:00Z" };
    const receipt = { ...captureAgentPrivateBinding(submission), artifactId: randomUUID(), sha256: createHash("sha256").update(bytes).digest("hex"),
      byteLength: bytes.length, contentType: "image/jpeg" };
    const wire = reviewedDesignWire(receipt);
    const url = "data:image/jpeg;base64," + bytes.toString("base64");
    const output = wire.result.image_agent as Record<string, unknown> & { images: Record<string, unknown>[]; asset_reviews: Record<string, unknown>[] };
    output.images[0]!.url = fault === "https" ? "https://synthetic.invalid/x.jpg" : url;
    output.asset_reviews[0]!.reference_sha256 = createHash("sha256").update(String(output.images[0]!.url)).digest("hex");
    if (fault !== "no-receipt") output.composition = { format: "ido-composition-v1", option: "左胸" };
    if (fault === "changed-bytes") output.images[0]!.url = "data:image/jpeg;base64," + Buffer.from("other-bytes-of-same-size").toString("base64");
    if (fault === "png") { output.images[0]!.mime_type = "image/png"; }
    const task: CreativeAgentTask = { taskId: submission.taskId!, taskVersion: 2, status: "completed", providerStatus: "completed", result: wire.result,
      error: null, createdAt: null, updatedAt: new Date().toISOString() };
    const fetcher = vi.fn(async () => new Response(bytes, { headers: { "content-type": "image/jpeg" } }));
    const port = createCreativeAgentArtifactAdapter({ scopeHash: submission.scopeHash, allowedOrigins: ["https://synthetic.invalid"], retentionMs: 3600000, fetcher });
    return { port, submission, task, bytes, fetcher };
  }
  it("imports the reviewed inline bytes without any download", async () => {
    const h = setup();
    const read = await h.port.read(h.submission, h.task, new AbortController().signal);
    expect(read.bytes).toEqual(h.bytes);
    expect(h.fetcher).not.toHaveBeenCalled();
  });
  it.each(["no-receipt", "https", "changed-bytes", "png"])("refuses %s", async fault => {
    const h = setup(fault);
    if (fault === "https") {  // A composition receipt never makes a vendor URL acceptable as inline, and vice versa.
      await expect(h.port.read(h.submission, h.task, new AbortController().signal)).rejects.toThrow();
      return;
    }
    await expect(h.port.read(h.submission, h.task, new AbortController().signal)).rejects.toThrow();
    expect(h.fetcher).not.toHaveBeenCalled();
  });
});
