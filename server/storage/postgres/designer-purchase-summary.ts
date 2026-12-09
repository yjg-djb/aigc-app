import { readConsumerPurchaseCatalog } from "./designer-consumer-purchase.ts";
import type { Database } from "../../core/database.ts";
import { designerError } from "../../context/designer-session.ts";
import { createDesignerPurchaseVersionRepository } from "./designer-purchase-version-repository.ts";
import { createDesignerPurchaseQuoteRepository } from "./designer-purchase-quote.ts";

/** Called inside the same account-scoped transaction as quote preparation.
 * Parent -> all variants lock order matches catalog edits; no order/reservation. */
export async function readDesignerPurchaseSummary(db: Database, user: string, designVersionId: string) {
  const { source } = await createDesignerPurchaseVersionRepository(db).resolve(user, designVersionId);
  const variants = process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1" ? (await readConsumerPurchaseCatalog(db,designVersionId)).variants : await (async()=>{
  const product = await db.query("select id from products where id=$1 and store_id=$2 for update", [source.productId, source.storeId]);
  if (product.rowCount !== 1) throw designerError("PURCHASE_PRODUCT_UNAVAILABLE", 409);
  // Lock in UUID order, then choose by amount. A sold-out first SKU cannot hide another available SKU.
  return (await db.query<{ id: string; stock: number; price: string; sale_paused: boolean }>(
    "select id,stock,price::text,coalesce(manufacturing_spec->>'sale_paused','false')='true' as sale_paused from product_variants where product_id=$1 order by id for share", [source.productId])).rows;
  })();
  const available = variants.filter(row => row.sale_paused !== true && Number.isSafeInteger(row.stock) && row.stock > 0);
  if (variants.length && !available.length) throw designerError("PURCHASE_STOCK_SHORTAGE", 409);
  // The quote path validates money, rules, source, store, policy and inventory again.
  available.sort((a, b) => Number(a.price) - Number(b.price) || a.id.localeCompare(b.id));
  const quote = await createDesignerPurchaseQuoteRepository(db).quote(user, { designVersionId, variantId: available[0]?.id ?? null, quantity: 1 });
  return { designVersionId, currency: quote.currency, amountUnit: quote.amountUnit,
    unitPriceMinor: quote.unitPriceMinor, customizationFeeMinor: quote.customizationFeeMinor,
    priceKind: variants.length > 1 ? "from" as const : "exact" as const, validity: "quote_required" as const };
}
