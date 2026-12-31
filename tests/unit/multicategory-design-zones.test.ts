// @vitest-environment node
import { describe, expect, it } from "vitest";
import { chooseComposition, designZones, zoneGeometryIssue, type CompositionCommand } from "../../server/context/design-zones.ts";
import { DESIGN_STYLES, designStyleOptions } from "../../server/context/design-styles.ts";
import { resolveManufacturingConstraints, restoreManufacturingConstraints } from "../../server/context/manufacturing-constraints.ts";
import { normalizeProductTemplate, type ManagedProduct, type ManufacturingProfile } from "../../server/context/merchant-catalog.ts";
import { zoneProcesses } from "../../src/app/features/merchant/designZones.ts";

const NEW_PROCESSES = ["UV 打印", "热升华", "丝网印刷", "烫金", "激光雕刻图案"];
const ALL_PROCESSES = ["数码直喷", "热转印", "电脑刺绣", "贴片刺绣", "反光贴膜", ...NEW_PROCESSES];
const PHOTO = { url: "https://staging.fcztcx.com/mobile-candidate/static/phone-case.png", sha256: "a".repeat(64) };
const zone = (processes: string[]) => ({ kind: "area", option: "背面", view: "back", center_x: 300, center_y: 300,
  max_width_cm: 5, max_height_cm: 8, px_per_cm: 50, max_colors: 3, processes, photo: PHOTO,
  avoid: [{ left: 50, top: 20, right: 150, bottom: 60 }] });
const editable = [{ key: "position", label: "图案位置", options: ["背面"] }];
const rules = (processes: string[]) => ({ allowed_processes: processes, required_materials: ["店铺声明的基材"],
  forbidden_changes: ["外形", "摄像头开孔"], quality_checks: ["图案附着"], design_zones: [zone(processes)] });
function constraints(processes: string[]) {
  return resolveManufacturingConstraints({ template: { status: "active", fixed_attributes: [{ key: "shape", label: "外形", value: "原款" }], editable_attributes: editable,
    manufacturing_rules: rules(processes) }, profile: { status: "active", materials: ["店铺声明的基材"], process: processes, limitations: [] }, category: null });
}
function decide(process: string, brief: Record<string, unknown> = { designElements: ["图案：山峰线条"], colors: ["墨蓝"] }) {
  const value = constraints([process]);
  return chooseComposition({ zones: value.designZones!, allowedProcesses: value.allowedProcesses, editableAttributes: value.editableAttributes,
    attributes: { "定制·工艺": process, "定制·图案位置": "背面" }, brief, generationPrompt: "在背面做图案", productType: "手机壳" });
}
function command(process: string, brief?: Record<string, unknown>): CompositionCommand {
  const decision = decide(process, brief);
  if (!("command" in decision)) throw new Error(decision.fallback);
  return decision.command;
}

describe("multi-category measured surface processes", () => {
  it.each(NEW_PROCESSES)("persists and restores %s from a store template into the exact engine command", process => {
    const product: ManagedProduct = { id: "a1000000-0000-4000-8000-000000000001", store_id: "a2000000-0000-4000-8000-000000000001",
      name: "手机壳", category: "手机壳", category_id: null, status: "active", customizable: true, variants: [] };
    const profile: ManufacturingProfile = { id: "p", store_id: product.store_id, equipment: [], materials: ["店铺声明的基材"],
      process: [process], limitations: [], quality_checks: ["图案附着"], status: "active", version: 1, created_at: "", updated_at: "" };
    const body = { title: "区域模板", base_model: "原款", status: "active", fixed_attributes: [{ key: "shape", label: "外形", value: "原款" }], editable_attributes: editable, manufacturing_rules: rules([process]) };
    expect(normalizeProductTemplate(body, product, profile).manufacturing_rules.design_zones).toEqual([zone([process])]);
    const value = constraints([process]);
    expect(restoreManufacturingConstraints(JSON.parse(JSON.stringify(value)))).toEqual(value);
    expect(command(process)).toMatchObject({ process, photo: PHOTO, zone: { option: "背面", max_width_cm: 5, max_height_cm: 8,
      max_colors: 3, avoid: zone([process]).avoid }, render: { prompt: expect.stringContaining(process) } });
    expect(zoneProcesses("area", [process])).toEqual([process]);
  });

  it("accepts all ten area processes and canonical aliases while refusing unknown, duplicate and lettering-only processes", () => {
    expect(zoneGeometryIssue(zone(ALL_PROCESSES))).toBeNull();
    expect(designZones([zone(ALL_PROCESSES)])).toHaveLength(1);
    expect(zoneProcesses("area", ALL_PROCESSES)).toEqual(ALL_PROCESSES);
    expect(zoneGeometryIssue(zone(["UV打印"]))).toBeNull();
    expect(designZones([zone(["UV打印"])])[0]?.processes).toEqual(["UV 打印"]);
    for (const processes of [["UV 打印", "UV打印"], ["未知工艺"], ["激光刻字"], ["UV 打印", "UV 打印"], [...ALL_PROCESSES, "其他"]]) {
      expect(zoneGeometryIssue(zone(processes))).toBe("processes");
      expect(designZones([zone(processes)])).toEqual([]);
    }
  });

  it("does not send surface processes to ring or pendant lettering zones", () => {
    const plate = { kind: "plate", option: "背面", view: "pendant_back", center_x: 200, center_y: 200, width_px: 100,
      height_px: 40, letter_height_mm: 2, max_characters: 10, processes: ["激光刻字"], photo: PHOTO };
    expect(designZones([plate])).toHaveLength(1);
    for (const process of NEW_PROCESSES) {
      expect(zoneGeometryIssue({ ...plate, processes: [process] })).toBe("processes");
      expect(designZones([{ ...plate, processes: [process] }])).toEqual([]);
      expect(zoneProcesses("band", [process])).toEqual([]);
      expect(zoneProcesses("plate", [process])).toEqual([]);
    }
  });

  it("keeps an explicit unavailable process from being silently replaced", () => {
    const value = constraints(["UV 打印"]);
    expect(chooseComposition({ zones: value.designZones!, allowedProcesses: value.allowedProcesses, editableAttributes: editable,
      attributes: { "定制·工艺": "激光雕刻图案" }, brief: { designElements: ["图案：山峰"] }, generationPrompt: "UV 打印",
      productType: "手机壳" })).toEqual({ fallback: "PROCESS_NOT_ALLOWED" });
  });

  it.each(["UV 打印", "热升华"])("keeps every requested colour and all style options for %s", process => {
    expect(designStyleOptions(constraints([process])).map(item => item.name)).toEqual(DESIGN_STYLES.map(item => item.name));
    const result = command(process, { designElements: ["图案：彩虹蝴蝶", "风格：水彩晕染"], colors: ["红", "橙", "黄", "绿", "蓝", "紫"] });
    expect(result.artwork?.prompt).toContain("配色：红、橙、黄、绿、蓝、紫。");
    expect(result.artwork?.prompt).toContain("通透的水彩色层");
    expect(result.artwork?.prompt).not.toMatch(/最多 \d 种颜色/u);
    expect(result.render?.prompt).not.toContain("布料纤维");
  });

  it("gives spot-colour and monochrome processes compatible recipes and explicit limits", () => {
    const screenStyles = designStyleOptions(constraints(["丝网印刷"])).map(item => item.name);
    expect(screenStyles).toContain("复古丝印");
    expect(screenStyles).not.toContain("水彩晕染");
    expect(screenStyles).not.toContain("精致写实");
    expect(command("丝网印刷").artwork?.prompt).toContain("最多 3 种颜色");
    for (const process of ["烫金", "激光雕刻图案"]) {
      expect(designStyleOptions(constraints([process])).map(item => item.name)).toEqual(["极简线描", "单色版画"]);
      expect(designStyleOptions(constraints([process])).every(item => item.maxColors === 1)).toBe(true);
      expect(command(process).artwork?.prompt).toMatch(/单色|一种箔色/u);
      expect(command(process).artwork?.prompt).not.toContain("可以写实");
    }
  });

  it("returns an explicit fallback for incompatible limited-process requests without dropping their colours or style", () => {
    for (const process of ["丝网印刷", "烫金", "激光雕刻图案"]) {
      expect(decide(process, { designElements: ["图案：水彩花卉", "风格：水彩晕染"], colors: ["蓝"] }))
        .toEqual({ fallback: "STYLE_NOT_SUPPORTED_BY_PROCESS" });
      expect(decide(process, { designElements: ["图案：彩虹"], colors: ["红", "橙", "黄", "绿", "蓝", "紫"] }))
        .toEqual({ fallback: "COLORS_EXCEED_PROCESS_LIMIT" });
    }
    for (const process of ["烫金", "激光雕刻图案"]) {
      const result = command(process, { designElements: ["图案：山峰", "风格：极简线描"], colors: ["金色"] });
      expect(result.artwork?.prompt).toContain("只用一种颜色");
      expect(result.artwork?.prompt).not.toContain("一处小色块点缀");
    }
  });

  it.each(NEW_PROCESSES)("preserves exact typeset text for %s without asking an image model to draw it", process => {
    const result = command(process, { designElements: ["文字：27", "字体：运动窄体", "文字颜色：金色"] });
    expect(result.text).toMatchObject({ text: "27", font: "oswald", color: [205, 165, 70], effect: "none" });
    expect(result.artwork).toBeUndefined();
  });

  it.each(["烫金", "激光雕刻图案"])("does not silently discard a contrasting text effect for %s", process => {
    expect(decide(process, { designElements: ["文字：27", "文字颜色：金色", "文字效果：红色描边"] }))
      .toEqual({ fallback: "TEXT_PROCESS_REQUIRES_SINGLE_COLOR" });
  });
});
