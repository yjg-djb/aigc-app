import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  evaluateManufacturingBinding, normalizeManufacturingProfile, normalizeProductTemplate,
  type ManagedProduct, type ManufacturingProfile, type ProductTemplate,
} from "../../server/context/merchant-catalog.ts";
import { manufacturingConstraintLines, publicCustomizationView, resolveManufacturingConstraints } from "../../server/context/manufacturing-constraints.ts";

// The experience-store plan must pass exactly the validation the store console applies, so the
// loaded rows stay editable there and resolve the same way for the designer and product detail.
// Plan v2 adds the store-measured design zones and the approved jewellery corrections.
const plans = ["manufacturing-plan.json", "manufacturing-plan-v2.json"].map(name => JSON.parse(readFileSync(resolve("scripts/experience-catalog", name), "utf8")));
const catalog = JSON.parse(readFileSync(resolve("scripts/experience-catalog/catalog-manifest.json"), "utf8"));
const stamp = "2026-10-17T00:00:00.000Z";

function managed(id: string): ManagedProduct {
  const row = catalog.products.find((item: { id: string }) => item.id === id);
  return { id: row.id, store_id: row.store_id, name: row.name, category: row.category, category_id: row.category_id, status: row.status, customizable: row.customizable, variants: [] };
}

describe.each(plans.map(plan => [plan.format, plan]))("experience-store manufacturing plan %s", (_format, plan) => {
  const profiles = new Map<string, ManufacturingProfile>(plan.profiles.map((item: Record<string, unknown>) => {
    const input = normalizeManufacturingProfile(item);
    expect(input).toEqual({ equipment: item.equipment, materials: item.materials, process: item.process, limitations: item.limitations, quality_checks: item.quality_checks, status: "active" });
    return [String(item.store_id), { ...input, id: "p", store_id: String(item.store_id), version: 1, created_at: stamp, updated_at: stamp }];
  }));

  it("covers the three experience stores and all 30 products once", () => {
    expect([...profiles.keys()].sort()).toEqual(catalog.stores.map((item: { id: string }) => item.id).sort());
    expect(plan.templates.map((item: { product_id: string }) => item.product_id).sort()).toEqual(catalog.products.map((item: { id: string }) => item.id).sort());
  });

  it.each(plan.templates.map((item: { sku: string }) => [item.sku, item]) as [string, unknown][])("%s passes the store console template rules", (_sku, item) => {
    const row = item as Record<string, unknown> & { product_id: string; store_id: string };
    const product = managed(row.product_id), profile = profiles.get(row.store_id) ?? null;
    expect(product.store_id).toBe(row.store_id);
    const input = normalizeProductTemplate(row, product, profile);
    // Normalization is the identity on the plan: what is loaded is what the console would save.
    expect(input).toEqual({ title: row.title, base_model: row.base_model, fixed_attributes: row.fixed_attributes, editable_attributes: row.editable_attributes, manufacturing_rules: row.manufacturing_rules, status: "active" });
    expect([row.template_key, row.category]).toEqual([`merchant-product:${product.id}`, product.category]);
    const template: ProductTemplate = { ...input, id: "t", store_id: row.store_id, product_id: product.id, template_key: String(row.template_key), category: product.category, version: 1, created_at: stamp, updated_at: stamp };
    expect(evaluateManufacturingBinding(product, profile, template)).toEqual({ status: "ready", issues: [] });

    const constraints = resolveManufacturingConstraints({ template, profile, category: null });
    expect(constraints.source).toBe("product_template");
    expect(publicCustomizationView(constraints)).toEqual({
      verified_by_store: true, processes: input.manufacturing_rules.allowed_processes,
      options: input.editable_attributes.map(attribute => ({ label: attribute.label, options: attribute.options })),
    });
    expect(manufacturingConstraintLines(constraints).join("\n")).toContain(input.manufacturing_rules.required_materials[0]);
    // Every measured zone survives the server's own zone validation; none is silently dropped.
    const zones = (input.manufacturing_rules.design_zones ?? []) as readonly Record<string, unknown>[];
    expect(constraints.designZones?.map(zone => zone.option) ?? []).toEqual(zones.map(zone => zone.option));
    for (const zone of zones) expect(JSON.stringify(zone).length).toBeLessThanOrEqual(4096);
  });

  it("assigns gold-plated brass only to gold-coloured jewellery", () => {
    const jewelry = plan.templates.filter((item: { sku: string }) => /RING|NECKLACE|BRACELET/u.test(item.sku));
    for (const item of jewelry) {
      const color = catalog.products.find((row: { id: string }) => row.id === item.product_id).catalog_attributes.color as string;
      expect(item.manufacturing_rules.required_materials).toEqual([/金/u.test(color) ? "黄铜镀金" : "925 银"]);
    }
  });
});
