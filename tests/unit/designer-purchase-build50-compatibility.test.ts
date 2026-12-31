// @vitest-environment node
import { channel } from "node:diagnostics_channel";
import { afterEach, expect, it, vi } from "vitest";
import { createDesignerPurchaseClient } from "../../apps/mobile/src/shared/ai/designerPurchaseClient.ts";
import { createDesignerPurchaseService } from "../../server/candidates/designer-purchase-service.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { Database } from "../../server/core/database.ts";

// Only fixture the locked design and database reads. Use the real selection, quote and buyer response.
vi.mock("../../server/storage/postgres/designer-purchase-version-repository.ts", () => ({
  createDesignerPurchaseVersionRepository: () => ({
    resolve: async () => ({
      sourceSha256: "a".repeat(64),
      source: { productId: "product", storeId: "store", briefJson: JSON.stringify({ process: "手工雕刻" }) },
    }),
  }),
}));

const principal: IdentityPrincipal = {
  accountId: "80000000-0000-4000-8000-000000000001", accountDomain: "consumer", role: "consumer",
  issuer: "https://synthetic.invalid", subject: "test", email: null, displayName: "Test",
  avatarUrl: null, assuranceLevel: "aal2", authenticationMethods: [],
};
const selection = { designVersionId: "91111111-1111-4111-a111-111111111111", variantId: null, quantity: 2 };
afterEach(() => vi.unstubAllEnvs());

async function buyerQuote(mode: "included" | "fixed" | "realtime", withPricing: boolean) {
  vi.stubEnv("WEB_CONSUMER_IDENTITY_SYNC", "restricted-v1");
  const fee = mode === "included" ? 0 : 200;
  const rules = {
    version: 1, mode, fee_minor: fee, scope: "刻字",
    ...(withPricing ? { realtime_pricing: {
      enabled: true, customer_visible: mode === "realtime", craft_fees_minor: { 手工雕刻: 900 },
      fallback_mode: mode === "included" ? "included" : "fixed", fallback_fee_minor: fee,
    } } : {}),
  };
  const catalog = {
    variants: [], base_price: "59.00", shipping_fee: "3.00", currency: "CNY", price_version: "v1",
    customization_schema: { commerce_rules: rules }, delivery_min_days: 2, delivery_max_days: 5, shipping_method: "快递",
  };
  const database: Database = {
    query: vi.fn().mockResolvedValue({ rows: [{ catalog }], rowCount: 1 }),
    run: work => work(database), health: vi.fn(), close: vi.fn(),
  };
  return createDesignerPurchaseService(database).quote(principal, selection, new AbortController().signal);
}

it.each([
  ["included", 0, 12100],
  ["fixed", 200, 12500],
  ["realtime", 900, 13900],
] as const)("preserves the Build 50 purchase quote contract for %s", async (mode, fee, total) => {
  const quote = await buyerQuote(mode, mode === "realtime");
  if (mode !== "realtime") {
    const shadow = channel("ido.designer.shadow-pricing");
    const observations: unknown[] = [];
    const observe = (message: unknown) => { observations.push(message); };
    shadow.subscribe(observe);
    try {
      // Enabling private calibration must not change even the buyer's quoteVersion.
      expect(await buyerQuote(mode, true)).toStrictEqual(quote);
      expect(observations).toEqual([{ productId: "product", paid: fee, estimated: 900 }]);
    } finally {
      shadow.unsubscribe(observe);
    }
  }

  // Build 50 (be9b436d6) additionally requires included/fixed and an exact fee match.
  // The current decoder checks the remaining fields and all arithmetic after JSON serialization.
  expect(quote.rules).toStrictEqual({ version: 1, mode: mode === "included" ? "included" : "fixed", fee_minor: fee, scope: "刻字" });
  const requestWithMetadata = vi.fn().mockResolvedValue({ status: 200, data: JSON.parse(JSON.stringify({ quote })) });
  const client = createDesignerPurchaseClient({ requestWithMetadata }, vi.fn());
  await expect(client.quote(selection)).resolves.toMatchObject({ customizationFeeMinor: fee, totalMinor: total });
});
