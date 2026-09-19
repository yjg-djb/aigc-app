// @vitest-environment node
import { expect, it } from "vitest";
import { priceDesignerSelection } from "../../server/context/designer-purchase-price.ts";
const base = { rules: { version: 1, mode: "fixed", fee_minor: 25, scope: "商家既定范围" }, basePrice: "0.10", shippingFee: "0.20", currency: "CNY", quantity: 3 };
it("uses exact minor units and charges existing fixed fee per unit, shipping once per line", () => {
  expect(priceDesignerSelection(base)).toMatchObject({ basePriceMinor: 10, customizationFeeMinor: 25, unitPriceMinor: 35, subtotalMinor: 105, shippingFeeMinor: 20, totalMinor: 125 });
});
it("supports an explicitly included fee without inventing extra pricing", () => {
  expect(priceDesignerSelection({ ...base, rules: { version: 1, mode: "included", fee_minor: 0, scope: "已含" } })).toMatchObject({ customizationFeeMinor: 0, totalMinor: 50 });
});
it.each([null, { version: 1, mode: "disabled", fee_minor: 0, scope: "" }])("does not default missing or disabled rules to base price: %j", rules => {
  expect(() => priceDesignerSelection({ ...base, rules })).toThrow();
});
it.each([
  { version: 2 }, { mode: "area" }, { fee_minor: -1 }, { fee_minor: 1.5 }, { fee_minor: 100_000_001 },
  { mode: "included", fee_minor: 1 }, { scope: " " }, { scope: "x".repeat(501) },
])("rejects unsupported or malformed rules: %j", patch => {
  expect(() => priceDesignerSelection({ ...base, rules: { ...base.rules, ...patch } })).toThrow();
});
it.each(["0.001", "1e2", "-1", "NaN", " 1.00", "01.00"])("rejects malformed database amounts %s", basePrice => {
  expect(() => priceDesignerSelection({ ...base, basePrice })).toThrow();
});
it("rejects overflow and unsupported currency", () => {
  expect(() => priceDesignerSelection({ ...base, basePrice: "9999999999.99", quantity: 99 })).toThrow();
  expect(() => priceDesignerSelection({ ...base, currency: "USD" })).toThrow();
});
it.each([["disabled"], ["included"], ["fixed"], {}, { mode: "included" }, null, 0, true].map(mode => ({ mode })))("rejects non-string modes without coercion: %j", ({ mode }) => {
  expect(() => priceDesignerSelection({ ...base, rules: { ...base.rules, mode, fee_minor: 0 } })).toThrow();
});
