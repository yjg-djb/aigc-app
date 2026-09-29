import { describe, expect, it } from "vitest";
import { designerGenerationProductType } from "../../server/context/designer-product-type.ts";

describe("governed designer product type", () => {
  it.each([
    ["滑雪服", { try_on_slot: "outerwear" }, {}, "外套"],
    ["服装", { product_type: "jacket" }, {}, "外套"],
    ["服装", {}, { try_on_slot: "bottom" }, "裤子"],
    ["服装", { try_on_slot: "top" }, {}, "上衣"],
    ["服装", { try_on_slot: "one_piece" }, {}, "连体衣"],
    ["滑雪服", { try_on_slot: "outerwear_bottom" }, {}, "滑雪夹克与长裤两件套"],
    ["滑雪服", { try_on_slot: "outerwear" }, { try_on_slot: "bottom" }, "外套"],
  ])("retains approved catalog meaning for %s (%j)", (category, attributes, metadata, expected) => {
    expect(designerGenerationProductType(category, attributes, metadata)).toBe(expected);
  });
  it.each([
    ["夹克", { try_on_slot: "outerwear" }, {}],
    ["连衣裙", { try_on_slot: "one_piece" }, {}],
    ["项链", {}, {}],
    ["滑雪服", {}, {}],
    ["服装", null, []],
    ["服装", { try_on_slot: "unknown" }, { try_on_slot: "outerwear" }],
    ["服装", { try_on_slot: "outerwear", product_type: "pants" }, {}],
    ["裤子", { try_on_slot: "outerwear" }, {}],
    ["连衣裤套装", { try_on_slot: "outerwear" }, {}],
  ])("does not reinterpret a specific, unknown or conflicting source: %s (%j)", (category, attributes, metadata) => {
    expect(designerGenerationProductType(category, attributes, metadata)).toBe(category);
  });
});
