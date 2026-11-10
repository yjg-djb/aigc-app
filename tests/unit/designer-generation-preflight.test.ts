import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { normalizeAiGuideResult } from "../../server/context/ai-guide.ts";
import { manufacturingGuideView, resolveManufacturingConstraints } from "../../server/context/manufacturing-constraints.ts";
import { clarificationGuide, generationCapabilities, generationGuidanceFits, generationGuidanceMessageId, generationGuidanceRecords, guidanceForComposition, MAX_GENERATION_GUIDANCE_BYTES, MAX_GENERATION_GUIDANCE_RECORDS, preflightGuide, withGenerationGuidance } from "../../server/context/designer-generation-preflight.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";
import { DESIGNER_GUIDE_INSTRUCTIONS } from "../../server/engines/designer-guide-prompt.ts";

const zone = { kind: "band", option: "内侧", side: "inner", view: "front", center_x: 575, center_y: 586,
  radius_x: 350, radius_y: 158, letter_height_px: 36, letter_height_mm: 1, max_arc_degrees: 50, max_characters: 10,
  processes: ["激光刻字"], photo: { url: "https://staging.fcztcx.com/ring.png", sha256: "a".repeat(64) } };
const constraints = resolveManufacturingConstraints({
  template: { status: "active", fixed_attributes: [], editable_attributes: [{ label: "刻字位置", options: ["内侧", "外侧"] },
    { label: "刻字字体", options: ["无衬线", "手写"] }],
  manufacturing_rules: { allowed_processes: ["激光刻字"], required_materials: ["925 银"], design_zones: [zone] } },
  profile: { status: "active", process: ["激光刻字"], materials: ["925 银"], limitations: [] }, category: null,
});
const base = designerGuide();
const result = { ...base, brief: { ...base.brief, personalization: ["刻字：平安喜乐"], designElements: ["位置：内侧", "刻字字体：无衬线"] } };
const input = { source: "verified_product", manufacturing: manufacturingGuideView(constraints), attributes: {}, productType: "戒指" };
const issue = (reason: string) => guidanceForComposition({ fallback: reason }, constraints, result.brief);

describe("designer capability guidance contract", () => {
  it("asks before changing an explicit unsupported requirement while retaining ordinary defaults", () => {
    expect(DESIGNER_GUIDE_INSTRUCTIONS).toMatch(/用户明确指定的字体、位置、结构、原文或工艺超出边界.*返回 needs_clarification.*等待用户选择/gu);
    expect(DESIGNER_GUIDE_INSTRUCTIONS).toContain("用户未指定且不改变核心意图的小细节，可在可用范围内合理选择，不为这些默认选择反复确认");
    expect(DESIGNER_GUIDE_INSTRUCTIONS).toContain("不能擅自移到另一个位置");
    expect(DESIGNER_GUIDE_INSTRUCTIONS).toContain("等待用户选择后继续");
    expect(DESIGNER_GUIDE_INSTRUCTIONS).not.toMatch(/并按边界内最接近的做法继续设计|并选最接近的一个|并按最大尺寸继续设计/u);
  });
});

describe("known creative capabilities are explained before image admission", () => {
  it("exposes installed, store-permitted labels and measured limits without image addresses", () => {
    const capability = generationCapabilities(constraints);
    expect(capability.letteringFonts).toEqual(["无衬线"]);
    expect(capability.measuredPositions).toEqual([{ position: "内侧", kind: "band", processes: ["激光刻字"], maxCharacters: 10 }]);
    expect(JSON.stringify(capability)).not.toMatch(/https|sha256|center_x/u);
  });
  it("keeps supported Chinese lettering ready without changing the request", () => {
    expect(preflightGuide(result, constraints, input)).toEqual({ result, guidance: null });
  });
  it("turns unsupported handwriting into one actionable dialogue question, not a replacement font", () => {
    const request = { ...result, brief: { ...result.brief, designElements: ["位置：内侧", "刻字字体：手写"] } };
    const checked = preflightGuide(request, constraints, input);
    expect(checked.guidance?.reason).toBe("FONT_NOT_INSTALLED");
    expect(checked.result).toMatchObject({ status: "needs_clarification", concepts: [], generationPrompt: "", missingFields: ["lettering_font"] });
    expect(checked.result.reply).toContain("无衬线");
    expect(checked.result.nextQuestion).toContain("要改用");
    expect(checked.result.brief).toEqual(request.brief);
    expect(normalizeAiGuideResult(checked.result)).toEqual(checked.result);
  });
  it.each([
    ["position", { designElements: ["位置：外侧", "刻字字体：无衬线"] }, "POSITION_NOT_MEASURED"],
    ["process", { designElements: ["位置：内侧", "刻字字体：无衬线", "工艺：电镀换色"] }, "PROCESS_NOT_ALLOWED"],
    ["length", { personalization: ["刻字：" + "安".repeat(11)] }, "LETTERING_TOO_LONG"],
    ["script", { personalization: ["刻字：🙂"] }, "FONT_LACKS_SCRIPT"],
  ] as const)("stops a known %s constraint before generation", (_name, patch, expected) => {
    const checked = preflightGuide({ ...result, brief: { ...result.brief, ...patch } }, constraints, input);
    expect(checked.guidance?.reason).toBe(expected);
    expect(checked.result.status).toBe("needs_clarification");
  });
  it("checks selected directions instead of inheriting the first direction's usable font", () => {
    const concepts = [
      { ...base.concepts[0], id: "sans", title: "无衬线方案", designMoves: ["刻字字体：无衬线", "位置：内侧"] },
      { ...base.concepts[0], id: "hand", title: "手写方案", designMoves: ["刻字字体：手写", "位置：内侧"] },
      { ...base.concepts[0], id: "outer", title: "外侧方案", designMoves: ["刻字字体：无衬线", "位置：外侧"] },
    ];
    const checked = preflightGuide({ ...result, concepts }, constraints, input);
    expect(checked.guidance?.reason).toBe("FONT_NOT_INSTALLED");
    expect(checked.result.status).toBe("ready_to_generate");
    expect(checked.result.concepts.map(item => item.id)).toEqual(["sans"]);
    expect(checked.result.reply).toContain("其余方案暂不能按原要求完成");
    expect(checked.result.reply).toMatch(/手写方案：.*字体/u);
    expect(checked.result.reply).toMatch(/外侧方案：.*位置/u);
    expect(checked.result.reply.length).toBeLessThanOrEqual(2000);
  });
  it("asks for a change when no offered direction can be delivered", () => {
    const concepts = ["hand", "serif"].map((id, index) => ({ ...base.concepts[0], id, designMoves: [`刻字字体：${index ? "衬线" : "手写"}`, "位置：内侧"] }));
    const checked = preflightGuide({ ...result, concepts }, constraints, input);
    expect(checked.result.status).toBe("needs_clarification");
    expect(checked.result.concepts).toEqual([]);
  });
  it("detects a changed manufacturing boundary instead of starting a stale design", () => {
    expect(preflightGuide(result, constraints, { ...input, manufacturing: { ...input.manufacturing, limitations: ["新限制"] } }).guidance?.reason)
      .toBe("MANUFACTURING_BOUNDARY_CHANGED");
  });
  it.each(["STYLE_NOT_SUPPORTED_BY_PROCESS", "COLORS_EXCEED_PROCESS_LIMIT", "TEXT_PROCESS_REQUIRES_SINGLE_COLOR", "TEXT_TOO_LONG", "TEXT_INVALID"])("has actionable dialogue for the known %s capability", reason => {
      const guidance = issue(reason)!;
      expect(guidance).not.toBeNull();
      expect(normalizeAiGuideResult(clarificationGuide(result, guidance)).status).toBe("needs_clarification");
    });
  it("keeps ordinary whole-image design and unbounded local creation available", () => {
    const none = resolveManufacturingConstraints({ template: null, profile: null, category: null });
    expect(preflightGuide(base, none, { ...input, manufacturing: null }).guidance).toBeNull();
    expect(preflightGuide(result, none, { ...input, source: "local_template" })).toEqual({ result, guidance: null });
    expect(guidanceForComposition({ fallback: "BRIEF_HAS_NO_COMPOSITION" }, constraints, base.brief)).toBeNull();
  });
  it("does not accept an implicit replacement of a specifically requested typesetting font", () => {
    const command = { zone, photo: { ...zone.photo, mime_type: "image/png" as const }, process: "数码直喷", text: { text: "平安", font: "smiley-sans", color: [0, 0, 0] as const, effect: "none" as const } };
    expect(guidanceForComposition({ command }, constraints, { designElements: ["文字：平安", "字体：现代无衬线"] })?.reason).toBe("TEXT_FONT_LACKS_SCRIPT");
    expect(guidanceForComposition({ command }, constraints, { designElements: ["文字：平安", "字体：不存在的字体"] })?.reason).toBe("TEXT_FONT_NOT_SUPPORTED");
    expect(guidanceForComposition({ command }, constraints, { designElements: ["文字：平安"] })).toBeNull();
  });
  it("does not reinterpret unknown infrastructure failures as ordinary limits", () => {
    expect(issue("DATABASE_TIMEOUT")).toBeNull();
    expect(issue("IMAGE_PROVIDER_UNAVAILABLE")).toBeNull();
  });
});

describe("bounded private generation-guidance receipts", () => {
  const record = () => ({ requestId: randomUUID(), fingerprint: "f".repeat(64), version: 3,
    reason: "FONT_NOT_INSTALLED", content: "暂不支持手写，是否改用无衬线？", createdAt: "2026-11-10T14:00:00.000Z" });
  it("uses stable, distinct, client-compatible assistant message UUIDs", () => {
    const id = randomUUID(), message = generationGuidanceMessageId(id);
    expect(message).toBe(generationGuidanceMessageId(id));
    expect(message).not.toBe(`${id}:assistant`);
    expect(message).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:assistant$/u);
  });
  it("preserves private idempotency evidence but strips it from public guide decoding", () => {
    const records = [record()], stored = withGenerationGuidance(result, records);
    expect(generationGuidanceRecords(stored)).toEqual(records);
    expect(normalizeAiGuideResult(stored)).toEqual(result);
    expect(generationGuidanceRecords(result)).toEqual([]);
  });
  it.each([
    { requestId: "not-a-uuid" }, { fingerprint: "bad" }, { version: 0 }, { version: 1.5 },
    { createdAt: "not-a-date" }, { content: "x".repeat(1501) }, { reason: "arbitrary provider prose" },
  ])("rejects malformed private evidence rather than erasing it: %j", patch => {
    expect(() => generationGuidanceRecords({ _generationGuidance: { version: 1, records: [{ ...record(), ...patch }] } }))
      .toThrow(expect.objectContaining({ code: "AI_DESIGNER_GUIDANCE_RECORD_INVALID", statusCode: 503 }));
  });
  it("bounds private history by UTF-8 bytes as well as count without shortening text", () => {
    const records = Array.from({ length: MAX_GENERATION_GUIDANCE_RECORDS }, () => ({ ...record(), content: "中".repeat(1500) }));
    expect(Buffer.byteLength(JSON.stringify({ version: 1, records }), "utf8")).toBeGreaterThan(MAX_GENERATION_GUIDANCE_BYTES);
    expect(generationGuidanceFits(records)).toBe(false);
    expect(() => withGenerationGuidance(result, records)).toThrow();
    expect(generationGuidanceFits([record()])).toBe(true);
  });
  it("rejects duplicate UUIDs and an overflowing history without dropping old records", () => {
    const value = record();
    expect(() => withGenerationGuidance(result, [value, value])).toThrow();
    expect(() => withGenerationGuidance(result, Array.from({ length: MAX_GENERATION_GUIDANCE_RECORDS + 1 }, record))).toThrow();
  });
});
