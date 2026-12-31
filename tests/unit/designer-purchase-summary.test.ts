// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { readDesignerPurchaseSummary } from "../../server/storage/postgres/designer-purchase-summary.ts";
const scope = vi.hoisted(() => ({ resolve: vi.fn(), selection: vi.fn() }));
vi.mock("../../server/storage/postgres/designer-purchase-version-repository.ts", () => ({ createDesignerPurchaseVersionRepository: () => ({ resolve: scope.resolve }) }));
vi.mock("../../server/storage/postgres/designer-purchase-selection.ts", () => ({ createDesignerPurchaseSelectionRepository: () => ({ resolve: scope.selection }) }));
const owner = "owner", version = "version", productId = "product", storeId = "store";
let variants: { id: string; stock: number; price: string }[];
let rules: unknown;
const query = vi.fn(async (sql: string, params?: readonly unknown[]) => {
  if (sql.startsWith("select id from products")) return { rows: [{ id: productId }], rowCount: 1 };
  if (sql.startsWith("select id,stock")) return { rows: variants, rowCount: variants.length };
  if (sql.startsWith("select base_price")) return { rows: [{ base_price: "129.00", shipping_fee: "8.00", currency: "CNY", price_version: "p1", customization_schema: { commerce_rules: rules }, delivery_min_days: 3, delivery_max_days: 5, shipping_method: "快递" }], rowCount: 1 };
  if (sql.startsWith("select price::text")) return { rows: variants.filter(v => v.id === params?.[0]).map(v => ({ price: v.price, price_version: "v1" })), rowCount: 1 };
  throw Error("Unexpected query");
});
const db: Database = { query: query as Database["query"], run: work => work(db), health: vi.fn(), close: vi.fn() };
beforeEach(() => {
  rules = { version: 1, mode: "included", fee_minor: 0, scope: "基础定制" };
  variants = [{ id: "a", stock: 0, price: "1.00" }, { id: "b", stock: 2, price: "149.00" }, { id: "c", stock: 5, price: "129.00" }];
  query.mockClear(); scope.resolve.mockReset().mockResolvedValue({ source: { productId, storeId } });
  scope.selection.mockReset().mockImplementation(async (_user, input) => ({ ...input, productId, storeId, selectionKey: "selection", sourceSha256: "a".repeat(64) }));
});
it("uses the minimum in-stock variant plus the authoritative rule, without adding shipping to the per-piece display", async () => {
  expect(await readDesignerPurchaseSummary(db, owner, version)).toMatchObject({ unitPriceMinor: 12900, customizationFeeMinor: 0, priceKind: "from" });
  expect(scope.selection).toHaveBeenCalledWith(owner, { designVersionId: version, variantId: "c", quantity: 1 }, expect.any(Function));
  rules = { version: 1, mode: "fixed", fee_minor: 125, scope: "印花" };
  expect(await readDesignerPurchaseSummary(db, owner, version)).toMatchObject({ unitPriceMinor: 13025, customizationFeeMinor: 125 });
});
it("returns the base amount only for a product with no variants and an explicit rule", async () => {
  variants = [];
  expect(await readDesignerPurchaseSummary(db, owner, version)).toMatchObject({ unitPriceMinor: 12900, priceKind: "exact" });
  expect(scope.selection).toHaveBeenCalledWith(owner, { designVersionId: version, variantId: null, quantity: 1 }, expect.any(Function));
});
it("uses the locked process after stock checks and never charges the private shadow result", async () => {
  const rate = { enabled: true, fallback_mode: "included", fallback_fee_minor: 0,
    craft_fees_minor: { "手工雕刻": 900, "激光雕刻": 300 } };
  scope.selection.mockImplementation(async (_user, input, verified) => {
    verified({snapshot: {command: {input: {designer_origin: {resolved_process: "手工雕刻"}}}},
      briefJson: JSON.stringify({design_elements: ["工艺：激光雕刻"]})});
    return {...input, productId, storeId, selectionKey: "selection", sourceSha256: "a".repeat(64)};
  });
  rules = {version: 1, mode: "included", fee_minor: 0, scope: "雕刻", realtime_pricing: {...rate, customer_visible: false}};
  expect(await readDesignerPurchaseSummary(db, owner, version)).toMatchObject({unitPriceMinor: 12900, customizationFeeMinor: 0});
  rules = {version: 1, mode: "realtime", fee_minor: 0, scope: "雕刻", realtime_pricing: {...rate, customer_visible: true}};
  expect(await readDesignerPurchaseSummary(db, owner, version)).toMatchObject({unitPriceMinor: 13800, customizationFeeMinor: 900});
  expect(scope.resolve).toHaveBeenCalledTimes(2);
});
it("rejects stock and source failures without using a catalog fallback", async () => {
  variants.forEach(v => v.stock = 0);
  await expect(readDesignerPurchaseSummary(db, owner, version)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_STOCK_SHORTAGE" });
  expect(scope.selection).not.toHaveBeenCalled();
  scope.resolve.mockRejectedValue({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
  await expect(readDesignerPurchaseSummary(db, owner, version)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_SOURCE_UNAVAILABLE" });
});
it.each([undefined, { version: 1, mode: "disabled", fee_minor: 0, scope: "" }])("keeps missing or disabled rules unavailable: %j", async value => {
  rules = value;
  await expect(readDesignerPurchaseSummary(db, owner, version)).rejects.toMatchObject({ code: "AI_DESIGNER_PURCHASE_RULES_REQUIRED" });
});
