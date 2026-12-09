import type { QueryExecutor } from "../../core/database.ts";
import { designerError } from "../../context/designer-session.ts";

interface ConsumerPurchaseCatalog {
  name: string;
  description: string | null;
  storeName: string;
  base_price: string;
  shipping_fee: string;
  currency: string;
  price_version: string;
  customization_schema: { commerce_rules?: unknown };
  delivery_min_days: number;
  delivery_max_days: number;
  shipping_method: string;
  selectedVariantId?: string | null;
  variants: Array<{ id: string; name: string; stock: number; price: string; price_version: string; sale_paused?: boolean }>;
}

/** Called inside the verified consumer transaction. The database resolves the
 * immutable version to its original store/product before taking catalog locks. */
export async function readConsumerPurchaseCatalog(tx: QueryExecutor, version: string): Promise<ConsumerPurchaseCatalog> {
  const row = (await tx.query<{ catalog: ConsumerPurchaseCatalog | null }>(
    "select ido_designer_web.purchase_catalog($1::uuid) catalog", [version])).rows[0];
  if (!row?.catalog) throw designerError("PURCHASE_PRODUCT_UNAVAILABLE", 409);
  return row.catalog;
}
