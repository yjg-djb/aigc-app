import { describe, expect, it } from "vitest";
import {
  DESIGN_PIPELINE_STAGES,
  analyzeIntentFallback,
  createFallbackDesignConcepts,
  deriveManufacturingProfile,
  deriveTemplateIntelligence,
  matchIntentToTemplate,
  updatePipelineStage,
  validateStrategyFallback,
} from "../../src/app/domain/productDesign";

function skiTemplate() {
  return deriveTemplateIntelligence({
    templateKey: "ski-test",
    title: "城市科技滑雪服",
    productType: "滑雪服",
    materials: ["三层防水布"],
    sizes: ["M", "L"],
    colors: ["炭黑", "冰蓝"],
    positions: ["胸前", "袖口"],
    source: "catalog",
  });
}

describe("product design intelligence", () => {
  it("turns a ski template into explicit fixed and editable boundaries", () => {
    const template = skiTemplate();

    expect(template.fixedAttributes.map(item => item.label)).toEqual(
      expect.arrayContaining(["基础版型", "防水结构", "面料类型", "功能结构", "尺寸体系"]),
    );
    expect(template.editableAttributes.map(item => item.label)).toEqual(
      expect.arrayContaining(["颜色", "图案", "LOGO", "局部视觉元素", "装饰细节"]),
    );
    expect(template.manufacturingRules.forbiddenChanges).toContain("改变整体版型");
  });

  it("extracts future-tech intent and rejects requests outside the template boundary", () => {
    const template = skiTemplate();
    const intent = analyzeIntentFallback("未来科技感，黑色为主，并改变整体版型");
    const match = matchIntentToTemplate(intent, template);

    expect(intent.style).toContain("未来科技");
    expect(intent.colors).toContain("黑色");
    expect(match.feasible).toBe(false);
    expect(match.unsupported).toContain("改变整体版型");
  });

  it("creates three production-aware strategies using only supported processes", () => {
    const template = skiTemplate();
    const profile = deriveManufacturingProfile(template);
    const intent = analyzeIntentFallback("我想要未来科技感，适合城市户外和滑雪");
    const strategies = createFallbackDesignConcepts(intent, template, profile);

    expect(strategies.map(strategy => strategy.title)).toEqual([
      "Urban Future",
      "Cyber Alpine",
      "Minimal Tech",
    ]);
    expect(strategies).toHaveLength(3);
    for (const strategy of strategies) {
      expect(strategy.feasibility.producible).toBe(true);
      expect(strategy.processSuggestions.every(process => profile.process.includes(process))).toBe(true);
    }
  });

  it("blocks a strategy when the merchant profile does not support its process", () => {
    const template = skiTemplate();
    const validation = validateStrategyFallback(
      ["在袖口增加装饰"],
      ["3D打印"],
      template,
      {
        equipment: [],
        materials: ["三层防水布"],
        process: ["数码印花"],
        limitations: ["改变整体版型"],
        source: "merchant",
      },
    );

    expect(validation.producible).toBe(false);
    expect(validation.risks[0]).toContain("3D打印");
  });

  it("blocks visual generation when a merchant manufacturing profile is missing", () => {
    const template = skiTemplate();
    const validation = validateStrategyFallback(
      ["仅调整图案"],
      [],
      template,
      {
        shopId: "store-1",
        equipment: [],
        materials: [],
        process: [],
        limitations: ["店铺制造能力档案尚未启用"],
        source: "missing",
      },
    );

    expect(validation.producible).toBe(false);
    expect(validation.confidence).toBe("low");
    expect(validation.requiredActions).toContain("请店铺先维护并启用制造能力档案");
  });

  it("checks merchant material and production limitations before generation", () => {
    const template = skiTemplate();
    const validation = validateStrategyFallback(
      ["改变整体版型并增加金属装甲"],
      ["数码印花"],
      template,
      {
        equipment: ["数码印花机"],
        materials: ["三层防水布"],
        process: ["数码印花"],
        limitations: ["不可改变整体版型"],
        source: "merchant",
      },
      ["金属板材"],
    );

    expect(validation.producible).toBe(false);
    expect(validation.risks).toEqual(expect.arrayContaining([
      "店铺材料档案未声明支持：金属板材",
      "设计动作触碰店铺生产限制：改变整体版型并增加金属装甲",
    ]));
  });

  it("advances the visible pipeline without losing later stages", () => {
    const stages = DESIGN_PIPELINE_STAGES.map(stage => ({ ...stage }));
    const updated = updatePipelineStage(stages, "strategy_generation", "生成三套方向");

    expect(updated.find(stage => stage.id === "template_analysis")?.status).toBe("completed");
    expect(updated.find(stage => stage.id === "template_analysis")?.detail).toBe("已读取产品结构与可编辑范围");
    expect(updated.find(stage => stage.id === "intent_analysis")?.detail).toBe("已提取风格、情绪与使用场景");
    expect(updated.find(stage => stage.id === "template_matching")?.detail).toBe("已核对店铺材料与制造能力");
    expect(updated.find(stage => stage.id === "strategy_generation")).toMatchObject({
      status: "active",
      detail: "生成三套方向",
    });
    expect(updated.find(stage => stage.id === "visual_generation")?.status).toBe("pending");
  });
});
