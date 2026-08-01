import { describe, expect, it } from "vitest";

import {
  assembleCategorySchemas,
  normalizeCatalogAttributes,
  normalizeCategoryAttributeInput,
} from "../../server/services/category-schema.mjs";

describe("product category schema", () => {
  const categories = [
    { id:"root", parent_id:null, name:"服装与运动", status:"active", sort_order:1, allows_products:false, manufacturing_requirements:{ allowed_materials:["防水面料"], allowed_processes:["车缝"], required_limitations:["不可改变版型"], required_quality_checks:[] } },
    { id:"leaf", parent_id:"root", name:"服装", status:"active", sort_order:2, allows_products:true, manufacturing_requirements:{ allowed_materials:[], allowed_processes:["压胶"], required_limitations:[], required_quality_checks:["检查压胶线"] } },
  ];
  const attributes = [
    { id:"size", category_id:"root", key:"size", label:"销售尺码", layer:"sales", value_type:"select", required:true, options:["S", "M"], applies_to_descendants:true, status:"active", sort_order:1 },
    { id:"color", category_id:"leaf", key:"color", label:"展示颜色", layer:"display", value_type:"text", required:false, options:[], applies_to_descendants:false, status:"active", sort_order:2 },
  ];

  it("inherits active parent attributes into leaf product categories", () => {
    const schemas = assembleCategorySchemas(categories, attributes);
    expect(schemas.find(item => item.id === "leaf")?.attributes.map(item => item.key)).toEqual(["size", "color"]);
    expect(assembleCategorySchemas(categories, attributes, { effectiveAttributes:false }).find(item => item.id === "leaf")?.attributes.map(item => item.key)).toEqual(["color"]);
    expect(schemas.find(item => item.id === "leaf")?.manufacturing_requirements).toEqual({
      allowed_materials:["防水面料"],
      allowed_processes:["压胶"],
      required_limitations:["不可改变版型"],
      required_quality_checks:["检查压胶线"],
    });
  });

  it("enforces required values and platform select options", () => {
    const schema = assembleCategorySchemas(categories, attributes).find(item => item.id === "leaf");
    expect(() => normalizeCatalogAttributes({ catalog_attributes:{} }, schema, { requireRequired:true })).toThrow("请填写销售尺码");
    expect(() => normalizeCatalogAttributes({ catalog_attributes:{ size:"XL" } }, schema, { requireRequired:true })).toThrow("不在平台允许的选项中");
    expect(normalizeCatalogAttributes({ catalog_attributes:{ size:"M", color:"雾蓝", ignored:"drop" } }, schema, { requireRequired:true })).toEqual({ size:"M", color:"雾蓝" });
  });

  it("keeps attribute keys and layers machine-readable", () => {
    expect(normalizeCategoryAttributeInput({
      key:"production_process",
      label:"生产工艺",
      layer:"manufacturing",
      value_type:"text",
      required:true,
    }, "root")).toMatchObject({ key:"production_process", layer:"manufacturing", required:true });
    expect(() => normalizeCategoryAttributeInput({ key:"中文键", label:"生产工艺" }, "root")).toThrow("属性键需要使用");
  });
});
