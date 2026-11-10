import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalJson, chooseComposition } from "../../server/context/design-zones.ts";
import {
  manufacturingGuideView, resolveManufacturingConstraints, restoreManufacturingConstraints,
  type ManufacturingSourceRows,
} from "../../server/context/manufacturing-constraints.ts";

type Template = NonNullable<ManufacturingSourceRows["template"]> & { sku: string; store_id: string };
type Profile = NonNullable<ManufacturingSourceRows["profile"]> & { store_id: string };
const plan = JSON.parse(readFileSync(resolve("scripts/experience-catalog/manufacturing-plan-v2.json"), "utf8")) as {
  templates: Template[]; profiles: Profile[];
};
const template = plan.templates.find(item => item.sku === "IDO-EXP-RING-05");
if (!template) throw new Error("Missing ring-05 manufacturing fixture");
const profile = plan.profiles.find(item => item.store_id === template.store_id);
if (!profile) throw new Error("Missing ring-05 store profile fixture");
const rows: ManufacturingSourceRows = { template, profile, category: null };
const live = resolveManufacturingConstraints(rows);

// This is a local regression fixture, not a server receipt. The versioned ring-05
// plan matches the configuration visible in the user's 2026-11-10 SQL screenshot.
// These observed guide fields deliberately remain independent of the resolver.
const observedGuide = {
  source: "product_template", materials: ["925 银"],
  limitations: ["刻字最多 12 个字符（中文最多 6 字）", "最小线宽 0.3 毫米", "不新增镶石", "不改变主体结构"],
  fixedAttributes: [{ label: "戒圈结构", value: "原款结构" }], verifiedByStore: true,
  allowedProcesses: ["激光刻字", "电镀换色"], forbiddenChanges: ["戒圈结构", "宽度", "镶石"],
  materialsRequired: true,
  editableAttributes: [{ label: "刻字位置", options: ["内侧", "外侧"] }, { label: "刻字字体", options: ["衬线", "无衬线", "手写"] }],
  compositionPositions: ["内侧"],
};
const brief = { personalization: ["刻字：平安喜乐"], designElements: ["位置：内侧"] };
const input = {
  zones: live.designZones ?? [], allowedProcesses: live.allowedProcesses, editableAttributes: live.editableAttributes,
  attributes: {}, brief, generationPrompt: "在内侧使用无衬线字体刻字，保留原款结构。", productType: "戒指", briefSawAttributes: true,
};

describe("ring-05 Chinese lettering regression from the device audit", () => {
  it("keeps the measured inner band and the observed guide boundary after JSONB key reordering", () => {
    expect(live.designZones).toHaveLength(1);
    expect(live.designZones?.[0]).toMatchObject({ kind: "band", option: "内侧", geometry: {
      side: "inner", view: "front", center_x: 575, center_y: 586, radius_x: 350, radius_y: 158,
      letter_height_px: 36, letter_height_mm: 1, max_arc_degrees: 50, max_characters: 10,
    } });
    expect(canonicalJson(manufacturingGuideView(live))).toBe(canonicalJson(observedGuide));
    // The model-facing snapshot omits photo/geometry. Generation compares the
    // original guide boundary and uses live zones, rather than these restored ones.
    expect(restoreManufacturingConstraints(observedGuide).designZones).toBeUndefined();
    expect(JSON.stringify(observedGuide)).not.toContain("center_x");
  });

  it("routes Chinese lettering with empty customization attributes into the measured inner band", () => {
    expect(canonicalJson(manufacturingGuideView(live))).toBe(canonicalJson(observedGuide));
    // The previous Latin-only font mapping returned FONT_LACKS_SCRIPT here.
    expect(chooseComposition(input)).toMatchObject({ command: {
      process: "激光刻字", zone: { kind: "band", option: "内侧", side: "inner" },
      lettering: { text: "平安喜乐", font: "smiley-sans" },
      photo: { url: "https://staging.fcztcx.com/mobile-candidate/static/experience-catalog-v1/ring-05.png",
        sha256: "67af2a57d321f8b6eabf5c8192ff2f0f4ed5418d7602406af7e287207eed102c" },
    } });
  });

  it("does not move an explicit outer-band customization to the measured inner band", () => {
    expect(chooseComposition({ ...input, attributes: { "定制·刻字位置": "外侧" },
      brief: { ...brief, designElements: ["位置：外侧"] }, generationPrompt: "在外侧刻字，保留原款结构。" }))
      .toEqual({ fallback: "POSITION_NOT_MEASURED" });
  });

  it("drops invalid geometry rather than inventing a usable engraving position", () => {
    const rules = template.manufacturing_rules as Record<string, unknown> & { design_zones: Record<string, unknown>[] };
    const invalid = resolveManufacturingConstraints({ ...rows, template: { ...template,
      manufacturing_rules: { ...rules, design_zones: rules.design_zones.map(zone => ({ ...zone, radius_x: 0 })) },
    } });
    expect(invalid.designZones).toBeUndefined();
    expect(canonicalJson(manufacturingGuideView(invalid))).not.toBe(canonicalJson(observedGuide));
    expect(chooseComposition({ ...input, zones: invalid.designZones ?? [] })).toEqual({ fallback: "NO_DESIGN_ZONES" });
  });
});
