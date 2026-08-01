import { describe, expect, it } from "vitest";

import {
  evaluateManufacturingBinding,
  normalizeManufacturingRequirements,
  normalizeVariantManufacturingSpec,
} from "../../server/services/manufacturing-bindings.mjs";

const product = {
  id:"product-1",
  category_id:"category-1",
  catalog_attributes:{ material:"三层防水面料", production_process:"压胶" },
};
const category = {
  id:"category-1",
  manufacturing_requirements:{
    allowed_materials:["三层防水面料"],
    allowed_processes:["压胶", "车缝"],
    required_limitations:["不可改变整体版型"],
    required_quality_checks:["图案避开压胶线"],
  },
};
const variants = [{
  id:"variant-1",
  name:"M / 雾岩灰",
  manufacturing_spec:{
    materials:["三层防水面料"],
    processes:["压胶"],
    limitations:["不可改变整体版型"],
    quality_checks:["图案避开压胶线"],
  },
}];
const profile = {
  status:"active",
  materials:["三层防水面料"],
  process:["压胶", "车缝"],
  limitations:["不可改变整体版型"],
  quality_checks:["图案避开压胶线"],
};
const template = {
  manufacturing_rules:{
    required_materials:["三层防水面料"],
    allowed_processes:["压胶"],
    forbidden_changes:["不可改变整体版型"],
    quality_checks:["图案避开压胶线"],
  },
};

describe("manufacturing binding", () => {
  it("normalizes category and SKU manufacturing lists", () => {
    expect(normalizeManufacturingRequirements({ allowed_materials:"三层防水面料，三层防水面料" }).allowed_materials).toEqual(["三层防水面料"]);
    expect(normalizeVariantManufacturingSpec({ processes:"压胶\n车缝" }).processes).toEqual(["压胶", "车缝"]);
  });

  it("passes only when category, profile, SKU, and template agree", () => {
    const report = evaluateManufacturingBinding({ product, category, variants, profile, template });
    expect(report.status).toBe("ready");
    expect(report.variants).toEqual([expect.objectContaining({ variant_name:"M / 雾岩灰", status:"ready" })]);
  });

  it("reports missing SKUs and unsupported quality capability", () => {
    const noSku = evaluateManufacturingBinding({ product, category, variants:[], profile, template });
    expect(noSku.issues).toEqual(expect.arrayContaining([expect.objectContaining({ code:"VARIANT_MISSING" })]));

    const report = evaluateManufacturingBinding({ product, category, variants, profile:{ ...profile, quality_checks:[] }, template });
    expect(report.status).toBe("blocked");
    expect(report.issues).toEqual(expect.arrayContaining([expect.objectContaining({ code:"PROFILE_QUALITY" })]));
  });

  it("rejects an SKU material outside the platform category", () => {
    const report = evaluateManufacturingBinding({
      product,
      category,
      variants:[{ ...variants[0], manufacturing_spec:{ ...variants[0].manufacturing_spec, materials:["皮革"] } }],
      profile:{ ...profile, materials:[...profile.materials, "皮革"] },
      template:{ manufacturing_rules:{ ...template.manufacturing_rules, required_materials:["三层防水面料", "皮革"] } },
    });
    expect(report.issues).toEqual(expect.arrayContaining([expect.objectContaining({ code:"CATEGORY_MATERIAL" })]));
  });
});
