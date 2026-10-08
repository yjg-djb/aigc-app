import { describe, expect, it } from "vitest";
import { commerceRulePatch, readCommerceRuleForm, EMPTY_COMMERCE_RULE_FORM, type CommerceRuleForm } from "../../src/app/features/catalog/merchantCommerceRules";
import { normalizeProductMutation, buildProductReviewSnapshot, type MerchantProduct } from "../../server/context/product-governance";
import { priceDesignerSelection } from "../../server/context/designer-purchase-price";

const body = { idempotency_key: "fa700000-0000-4000-8000-000000000007", name: "定制商品", category: "配饰", base_price: 99 };
const rule = { version: 1, mode: "fixed", fee_minor: 1234, scope: "正面刻字" };
const quote = (rules: unknown) => priceDesignerSelection({ rules, basePrice: "99", shippingFee: "5", currency: "CNY", quantity: 2 });
const form = (fee: string): CommerceRuleForm => ({ ...EMPTY_COMMERCE_RULE_FORM, mode: "fixed", fee, scope: "正面刻字", dirty: true });

describe("merchant commerce rules contract", () => {
  it.each([["0.29", 29], ["12.34", 1234], ["0", 0], ["1000000.00", 100000000]] as const)("converts %s exactly to minor units and prices it on the server", (fee, minor) => {
    const original = { printable_regions: ["front"], commerce_rules: rule };
    const patch = commerceRulePatch(form(fee), original);
    const saved = normalizeProductMutation({ ...body, ...patch });
    expect(saved.payload.customization_schema).toEqual({ ...original, commerce_rules: { ...rule, fee_minor: minor } });
    expect(quote((saved.payload.customization_schema as typeof original).commerce_rules).totalMinor).toBe((9900 + minor) * 2 + 500);
    expect(original.commerce_rules.fee_minor).toBe(1234);
  });
  it.each(["", " ", "-1", "1e2", "0.001", "01", "1000000.01", "Infinity", "12,34"])("rejects invalid merchant amount %j before submitting", fee => {
    expect(() => commerceRulePatch(form(fee))).toThrow(/定制费/);
  });
  it.each([null, [], { ...rule, version: 2 }, { ...rule, fee_minor: "12" }, { ...rule, mode: ["fixed"] }].map(value => ({ value })))("preserves unknown server rules during unrelated edits: %j", ({ value }) => {
    const original = { commerce_rules: value };
    const loaded = readCommerceRuleForm(original);
    expect(loaded.unsupported).toBe(true);
    expect(commerceRulePatch(loaded, original)).toEqual({});
  });
  it("does not turn absent rules into a free purchase", () => {
    expect(commerceRulePatch(readCommerceRuleForm({}))).toEqual({});
    expect(() => quote(undefined)).toThrow();
  });
  it.each(["included", "disabled"] as const)("explicit %s resets any hidden fee to zero", mode => {
    const patch = commerceRulePatch({ ...form("12.34"), mode });
    const schema = normalizeProductMutation({ ...body, ...patch }).payload.customization_schema as { commerce_rules: typeof rule };
    expect(schema.commerce_rules.fee_minor).toBe(0);
    if (mode === "disabled") expect(() => quote(schema.commerce_rules)).toThrow();
    else expect(quote(schema.commerce_rules).totalMinor).toBe(20300);
  });
  it.each([null, [], { ...rule, fee_minor: -1 }, { ...rule, fee_minor: 1.5 }, { ...rule, fee_minor: 100000001 },
    { ...rule, fee_minor: "12" }, { ...rule, mode: "included", fee_minor: 1 }, { ...rule, mode: "disabled", fee_minor: 1 },
    { ...rule, scope: " " }, { ...rule, scope: "x".repeat(501) }, { ...rule, version: 2 }].map(value => ({ value })))("server rejects malformed explicit rules despite bypassing the form: %j", ({ value }) => {
    expect(() => normalizeProductMutation({ ...body, customization_schema: { commerce_rules: value } })).toThrow(expect.objectContaining({ code: "PRODUCT_COMMERCE_RULES_INVALID", statusCode: 400 }));
  });
  it("preserves scope requirements without truncating or silently filling them", () => {
    expect(() => commerceRulePatch({ ...form("1"), scope: " " })).toThrow(/范围/);
    expect(() => commerceRulePatch({ ...form("1"), scope: "x".repeat(501) })).toThrow(/500/);
    expect(commerceRulePatch({ ...form("1"), mode: "disabled", scope: "" }).customization_schema).toMatchObject({ commerce_rules: { scope: "", fee_minor: 0 } });
  });
  it("keeps explicit rules in the review snapshot and blocks changes while pending", () => {
    const normalized = normalizeProductMutation({ ...body, description: "定制范围", cover_url: "https://example.test/p.webp", customization_schema: { commerce_rules: rule } });
    const current = { ...normalized.payload, status: "pending_review", updated_at: "2026-10-05T00:00:00.000Z" } as MerchantProduct;
    expect(buildProductReviewSnapshot(current, [], null)).toMatchObject({ product: { customization_schema: { commerce_rules: rule } } });
    expect(() => normalizeProductMutation({ idempotency_key: body.idempotency_key, customization_schema: { commerce_rules: { ...rule, fee_minor: 99 } } }, current)).toThrow(expect.objectContaining({ code: "PRODUCT_REVIEW_LOCKED" }));
    expect(normalizeProductMutation({ idempotency_key: body.idempotency_key, status: "draft" }, current).payload.customization_schema).toEqual({ commerce_rules: rule });
  });
});

it("persists a zero surcharge for a new customizable product, including API clients without a pricing field", () => {
  const saved = normalizeProductMutation(body).payload;
  expect(saved.customization_schema).toMatchObject({ commerce_rules: { version: 1, mode: "included", fee_minor: 0 } });
  expect(quote((saved.customization_schema as { commerce_rules: unknown }).commerce_rules)).toMatchObject({ basePriceMinor: 9900, customizationFeeMinor: 0, totalMinor: 20300 });
  const noncustom = normalizeProductMutation({ ...body, customizable: false });
  expect(noncustom.payload.customization_schema).toEqual({});
  const current = { ...saved, customization_schema: {} } as MerchantProduct;
  expect(normalizeProductMutation({ idempotency_key: body.idempotency_key, description: "只改文案" }, current).payload.customization_schema).toEqual({});
});
it("prefills a visible zero-fee merchant proposal and preserves explicit fixed or disabled policies", async () => {
  const { NEW_COMMERCE_RULE_FORM } = await import("../../src/app/features/catalog/merchantCommerceRules");
  const patch = commerceRulePatch(NEW_COMMERCE_RULE_FORM);
  expect(patch.customization_schema).toEqual(normalizeProductMutation(body).payload.customization_schema);
  for (const mode of ["fixed", "disabled"]) {
    const rules = { version: 1, mode, fee_minor: mode === "fixed" ? 1500 : 0, scope: "店铺自定范围" };
    expect(normalizeProductMutation({ ...body, customization_schema: { commerce_rules: rules } }).payload.customization_schema).toEqual({ commerce_rules: rules });
  }
});
