import { readConsumerPurchaseCatalog } from "./designer-consumer-purchase.ts";
import { createHash } from "node:crypto";
import type { Database } from "../../core/database.ts";
import { designerError } from "../../context/designer-session.ts";
import { extractCustomizationMeasurement, priceDesignerSelection } from "../../context/designer-purchase-price.ts";
import { createDesignerPurchaseSelectionRepository, type DesignerPurchaseSelectionInput } from "./designer-purchase-selection.ts";
import { createDesignerPurchaseVersionRepository } from "./designer-purchase-version-repository.ts";

type Product = { base_price: string; shipping_fee: string; currency: string; price_version: string;
  customization_schema: { commerce_rules?: unknown }; delivery_min_days: number; delivery_max_days: number; shipping_method: string };
/** Server-only candidate quote, neither a durable quote nor order/payment authority.
 * No caller prices or rule overrides; every request rechecks source/catalog/stock.
 */
export function createDesignerPurchaseQuoteRepository(database: Database) {
  return {
    quote(user: string, input: DesignerPurchaseSelectionInput) {
      const captured = Object.freeze({ designVersionId: input.designVersionId, variantId: input.variantId, quantity: input.quantity });
      return database.run(async tx => {
        const bound: Database = { query: (sql, params) => tx.query(sql, params), run: work => work(tx), health: () => database.health(),
          close: async () => { throw Error("CALLER_OWNS_TRANSACTION"); } };
        const selection = await createDesignerPurchaseSelectionRepository(bound).resolve(user, captured);
        // Selection holds source/catalog/variant locks for this transaction.
        const catalog = process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1" ? await readConsumerPurchaseCatalog(tx,selection.designVersionId) : null;
        const product = catalog ?? (await tx.query<Product>(`select base_price::text,shipping_fee::text,currency,price_version,customization_schema,
          delivery_min_days,delivery_max_days,shipping_method from products where id=$1 and store_id=$2`, [selection.productId,selection.storeId])).rows[0];
        if (!product) throw designerError("PURCHASE_PRODUCT_UNAVAILABLE", 409);
        const variant = selection.variantId === null ? null : catalog ? catalog.variants.find(item=>item.id===selection.variantId) : (await tx.query<{ price: string; price_version: string }>(
          "select price::text,price_version from product_variants where id=$1 and product_id=$2", [selection.variantId,selection.productId])).rows[0];
        if (selection.variantId !== null && !variant) throw designerError("PURCHASE_VARIANT_UNAVAILABLE", 409);
        const rawRules = product.customization_schema?.commerce_rules;
        const needsRealtimeMeasurement = Boolean(rawRules && typeof rawRules === "object" && !Array.isArray(rawRules) && (rawRules as { mode?: unknown }).mode === "realtime");
        let measuredCustomization = undefined;
        if (needsRealtimeMeasurement) {
          const version = await createDesignerPurchaseVersionRepository(bound).resolve(user, selection.designVersionId);
          const snapshotRow = process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1"
            ? null
            : (await tx.query<{ snapshot: unknown }>(
                "select snapshot from ai_designer_generations where id=$1::uuid and user_id=$2::uuid",
                [version.generationId, version.source.userId],
              )).rows[0] ?? null;
          measuredCustomization = extractCustomizationMeasurement({
            snapshot: snapshotRow?.snapshot,
            briefJson: version.source.briefJson,
          });
        }
        const price = priceDesignerSelection({ rules: rawRules, basePrice: variant?.price ?? product.base_price,
          shippingFee: product.shipping_fee, currency: product.currency, quantity: selection.quantity,
          ...(measuredCustomization ? { measuredCustomization } : {}) });
        const min = product.delivery_min_days, max = product.delivery_max_days;
        const daysKnown = Number.isSafeInteger(min) && min >= 0 && Number.isSafeInteger(max) && max >= min && max <= 365;
        const delivery = Object.freeze({ minimumDays: daysKnown ? min : null, maximumDays: daysKnown ? max : null, shippingMethod: product.shipping_method });
        const basis = Object.freeze({ version: 1 as const, ...selection, catalogPriceVersion: variant?.price_version ?? product.price_version,
          amountUnit: "CNY_fen" as const, ...price, delivery });
        const quoteVersion = createHash("sha256").update(JSON.stringify(basis)).digest("hex");
        // There is no merchant price-hold/TTL rule in this contract. Do not invent
        // one: this observation must be recomputed in a future order transaction.
        return Object.freeze({ ...basis, quoteVersion, validity: "revalidate_on_submission" as const });
      });
    },
  };
}
