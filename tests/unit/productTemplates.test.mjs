import { describe, expect, it } from "vitest";
import {
  normalizeProductTemplateInput,
  productTemplateMatchesProfile,
} from "../../server/services/product-templates.mjs";

const product = {
  id: "product-1",
  name: "城市滑雪服",
  category: "滑雪装备",
  status: "active",
  customizable: true,
};

const profile = {
  status: "active",
  process: ["数码印花", "刺绣"],
  materials: ["三层防水面料"],
  limitations: ["不可改变整体版型"],
  quality_checks: ["图案避开压胶线"],
};

const completeInput = {
  title: "城市科技滑雪服模板",
  base_model: "三层防水运动版型",
  fixed_attributes: [
    { key: "fixed_1", label: "基础版型", value: "保留现有运动版型" },
  ],
  editable_attributes: [
    { key: "editable_1", label: "颜色", options: ["炭黑", "冰蓝"] },
  ],
  manufacturing_rules: {
    allowed_processes: ["数码印花"],
    required_materials: ["三层防水面料"],
    forbidden_changes: ["不可改变整体版型"],
    quality_checks: ["图案避开压胶线"],
  },
};

describe("merchant product template normalization", () => {
  it("allows an incomplete boundary to remain a draft", () => {
    const template = normalizeProductTemplateInput({
      title: "待确认模板",
      base_model: "待确认基础型号",
      status: "draft",
    }, {
      product,
      storeId: "store-1",
    });

    expect(template.status).toBe("draft");
    expect(template.fixed_attributes).toEqual([]);
    expect(template.template_key).toBe("merchant-product:product-1");
  });

  it("activates only a complete template supported by the merchant profile", () => {
    const template = normalizeProductTemplateInput({
      ...completeInput,
      status: "active",
    }, {
      product,
      storeId: "store-1",
      profile,
    });

    expect(template.status).toBe("active");
    expect(template.manufacturing_rules.allowed_processes).toEqual(["数码印花"]);
  });

  it("rejects unsupported manufacturing claims", () => {
    expect(() => normalizeProductTemplateInput({
      ...completeInput,
      manufacturing_rules: {
        ...completeInput.manufacturing_rules,
        allowed_processes: ["激光切割"],
      },
      status: "active",
    }, {
      product,
      storeId: "store-1",
      profile,
    })).toThrow("制造档案未声明支持这些工艺：激光切割");
  });

  it("enforces the unified category, SKU, profile, and template binding", () => {
    const template = normalizeProductTemplateInput({ ...completeInput, status:"active" }, {
      product,
      storeId:"store-1",
      profile,
      category:{ manufacturing_requirements:{
        allowed_materials:["三层防水面料"],
        allowed_processes:["数码印花"],
        required_limitations:["不可改变整体版型"],
        required_quality_checks:["图案避开压胶线"],
      } },
      variants:[{
        id:"variant-1",
        name:"M / 雾岩灰",
        manufacturing_spec:{
          materials:["三层防水面料"],
          processes:["数码印花"],
          limitations:["不可改变整体版型"],
          quality_checks:["图案避开压胶线"],
        },
      }],
      enforceBinding:true,
    });
    expect(template.status).toBe("active");
  });

  it("rejects ambiguous fixed and editable boundaries", () => {
    expect(() => normalizeProductTemplateInput({
      ...completeInput,
      editable_attributes: [
        { key: "editable_1", label: "基础版型", options: ["宽松"] },
      ],
      status: "active",
    }, {
      product,
      storeId: "store-1",
      profile,
    })).toThrow("固定属性与可编辑属性不能冲突");
  });

  it("invalidates active templates when the manufacturing profile is reduced", () => {
    expect(productTemplateMatchesProfile({
      manufacturing_rules: completeInput.manufacturing_rules,
    }, profile)).toBe(true);
    expect(productTemplateMatchesProfile({
      manufacturing_rules: completeInput.manufacturing_rules,
    }, {
      ...profile,
      process: ["刺绣"],
    })).toBe(false);
    expect(productTemplateMatchesProfile({
      manufacturing_rules: completeInput.manufacturing_rules,
    }, {
      ...profile,
      status: "draft",
    })).toBe(false);
  });
});
