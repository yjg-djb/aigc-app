import { describe, expect, it } from "vitest";
import { assessGenerationSafety } from "../../server/context/ai-generation.ts";
import { compileDesignerGeneration } from "../../server/context/designer-generation.ts";
import type { DesignerSession } from "../../server/context/designer-session.ts";
import {
  manufacturingConstraintLines, manufacturingGuideView, NO_MANUFACTURING_CONSTRAINTS,
  resolveManufacturingConstraints, restoreManufacturingConstraints, type ManufacturingSourceRows,
} from "../../server/context/manufacturing-constraints.ts";
import { designerGuide } from "../fixtures/designer-guide.ts";

const profile = { status: "active", materials: ["纯棉针织"], process: ["数码直喷", "电脑刺绣", "激光刻字"], limitations: ["刺绣最多 6 色", "印花区域不超过 30×40 厘米"] };
const template = {
  status: "active",
  fixed_attributes: [{ label: "版型", value: "宽松落肩" }, { label: "空值", value: "" }],
  editable_attributes: [{ label: "印花位置", options: ["左胸", "后背"] }, { label: "无选项", options: [] }],
  manufacturing_rules: { allowed_processes: ["数码直喷", "电脑刺绣"], required_materials: ["纯棉针织"], forbidden_changes: ["领口罗纹"], quality_checks: ["色牢度"] },
};
const category = { manufacturing_requirements: { allowed_processes: ["丝网印刷"], allowed_materials: ["棉"], required_limitations: ["最多 4 色"] } };
const rows = (patch: Partial<ManufacturingSourceRows>): ManufacturingSourceRows => ({ template, profile, category, ...patch });

describe("effective manufacturing constraints", () => {
  it("uses an active template bound to an active store profile, dropping incomplete attributes", () => {
    const value = resolveManufacturingConstraints(rows({}));
    expect(value).toMatchObject({ source: "product_template", verifiedByStore: true, allowedProcesses: ["数码直喷", "电脑刺绣"], materials: ["纯棉针织"], materialsRequired: true,
      fixedAttributes: [{ label: "版型", value: "宽松落肩" }], editableAttributes: [{ label: "印花位置", options: ["左胸", "后背"] }],
      forbiddenChanges: ["领口罗纹"], limitations: profile.limitations });
  });

  it("never lets a template exceed its store profile; falls back to the store profile", () => {
    const exceeding = { ...template, manufacturing_rules: { ...template.manufacturing_rules, allowed_processes: ["3D 立体浮雕"] } };
    expect(resolveManufacturingConstraints(rows({ template: exceeding }))).toMatchObject({ source: "store_profile", allowedProcesses: profile.process, materialsRequired: false });
    expect(resolveManufacturingConstraints(rows({ template: { ...template, status: "draft" } })).source).toBe("store_profile");
  });

  it("uses platform category guidance only without an active store profile, and never calls it verified", () => {
    for (const store of [null, { ...profile, status: "draft" }])
      expect(resolveManufacturingConstraints(rows({ profile: store }))).toMatchObject({ source: "platform_category", verifiedByStore: false, allowedProcesses: ["丝网印刷"] });
    expect(resolveManufacturingConstraints({ template: null, profile: null, category: null })).toBe(NO_MANUFACTURING_CONSTRAINTS);
  });

  it("compiles bounded hard-constraint lines and labels unverified guidance", () => {
    const lines = manufacturingConstraintLines(resolveManufacturingConstraints(rows({})));
    expect(lines).toEqual([
      "生产工艺约束（店铺声明的生产工艺）：图案与装饰只能用数码直喷、电脑刺绣实现，画面不得出现其他工艺才能做出的效果",
      "必须保留材料：纯棉针织", "不可改变：版型=宽松落肩、领口罗纹", "可调整范围：印花位置（左胸、后背）；其他部分保持原样",
      "生产限制：刺绣最多 6 色、印花区域不超过 30×40 厘米",
    ]);
    expect(manufacturingConstraintLines(resolveManufacturingConstraints(rows({ profile: null }))) [0]).toContain("非店铺已验证能力");
    expect(manufacturingConstraintLines(NO_MANUFACTURING_CONSTRAINTS)).toEqual([]);
  });

  it("restores only a well-formed snapshot and cannot upgrade guidance to verified", () => {
    const value = resolveManufacturingConstraints(rows({}));
    expect(restoreManufacturingConstraints(JSON.parse(JSON.stringify(manufacturingGuideView(value))))).toEqual(value);
    expect(restoreManufacturingConstraints({ ...manufacturingGuideView(resolveManufacturingConstraints(rows({ profile: null }))), verifiedByStore: true }).verifiedByStore).toBe(false);
    for (const bad of [undefined, null, "x", { source: "store_profile", allowedProcesses: [] }, { source: "unknown", allowedProcesses: ["a"] }])
      expect(restoreManufacturingConstraints(bad)).toBe(NO_MANUFACTURING_CONSTRAINTS);
  });
});

describe("generation compiles manufacturing constraints in code", () => {
  const guide = designerGuide("蓝色");
  const session: DesignerSession = {
    id: "80000000-0000-4000-8000-000000000011", projectId: "80000000-0000-4000-8000-000000000011",
    template: { id: "tee", title: "落肩短袖", productType: "T恤", productId: null, storeId: null, storeName: null },
    attributes: {}, version: 2, status: "idle", messages: [], failureCode: null, updatedAt: "2026-10-17T00:00:00Z", latestGeneration: null,
    design: { ...guide, brief: { ...guide.brief, constraints: ["保留圆领"] } },
  };
  const compile = (manufacturing?: Parameters<typeof compileDesignerGeneration>[3]) => compileDesignerGeneration(session,
    { idempotencyKey: "80000000-0000-4000-8000-000000000012", expectedVersion: 2, expectedPriceVersion: "synthetic" }, undefined, manufacturing);
  const constraintsOf = (command: ReturnType<typeof compile>) => ((command.input.creative_agent as Record<string, unknown>).creative as Record<string, unknown>).constraints as string[];

  it("appends the snapshot lines after the user's constraints and passes the safety pre-check", () => {
    const value = resolveManufacturingConstraints(rows({}));
    const command = compile(value);
    expect(constraintsOf(command)).toEqual(["保留圆领", ...manufacturingConstraintLines(value)]);
    expect(assessGenerationSafety(command.input)).toMatchObject({ decision: "allow", ruleIds: [] });
    const generic = compile(resolveManufacturingConstraints(rows({ profile: null })));
    expect(assessGenerationSafety(generic.input)).toMatchObject({ decision: "allow", ruleIds: [] });
  });

  it("is unchanged without constraints, so existing sessions compile exactly as before", () => {
    expect(constraintsOf(compile())).toEqual(["保留圆领"]);
    expect(compile(NO_MANUFACTURING_CONSTRAINTS).fingerprint).toBe(compile().fingerprint);
  });
});
