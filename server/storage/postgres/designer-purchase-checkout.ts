import { createHash } from "node:crypto";
import type { Database } from "../../core/database.ts";
import { privateResultId } from "../../context/ai-private-result.ts";
import { designerError } from "../../context/designer-session.ts";
import { createDesignerPurchaseVersionRepository } from "./designer-purchase-version-repository.ts";
import type { DesignerPurchaseSelectionInput } from "./designer-purchase-selection.ts";
import { createDesignerPurchaseQuoteRepository } from "./designer-purchase-quote.ts";

export interface DesignerCheckoutLine extends DesignerPurchaseSelectionInput { readonly expectedQuoteVersion: string; }
const invalid = () => designerError("PURCHASE_CHECKOUT_INPUT_INVALID", 400);
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/** Internal pre-write guard. Does not create an order, reserve/deduct stock, bind
 * delivery, or consume a payment. Standalone results are observations only.
 * Future order assembly must pass a transaction-bound Database and perform all
 * final writes atomically before that transaction releases these locks.
 */
export function createDesignerPurchaseCheckoutRepository(database: Database) {
  return {
    prepare(user: string, input: readonly DesignerCheckoutLine[]) {
      const userId = privateResultId(user);
      if (!Array.isArray(input) || input.length < 1 || input.length > 50) throw invalid();
      const seen = new Set<string>();
      const lines = input.map(line => {
        if (!line || typeof line !== "object") throw invalid();
        const designVersionId = privateResultId(line.designVersionId), variantId = line.variantId === null ? null : privateResultId(line.variantId);
        if (!Number.isSafeInteger(line.quantity) || line.quantity < 1 || line.quantity > 99 ||
          typeof line.expectedQuoteVersion !== "string" || !/^[a-f0-9]{64}$/u.test(line.expectedQuoteVersion)) throw invalid();
        const key = `${designVersionId}:${variantId ?? "base"}`;
        if (seen.has(key)) throw designerError("PURCHASE_CHECKOUT_DUPLICATE_LINE", 400);
        seen.add(key);
        return Object.freeze({ designVersionId, variantId, quantity: line.quantity, expectedQuoteVersion: line.expectedQuoteVersion });
      }).sort((a,b) => compare(a.designVersionId,b.designVersionId) || compare(a.variantId ?? "",b.variantId ?? ""));
      return database.run(async tx => {
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`designer-purchase:${userId}`]);
        const bound: Database = { query: (sql, params) => tx.query(sql, params), run: work => work(tx), health: () => database.health(),
          close: async () => { throw Error("CALLER_OWNS_TRANSACTION"); } };
        const versions = createDesignerPurchaseVersionRepository(bound);
        const resolved = [];
        await tx.query("select set_config('app.account_id',$1,true)", [userId]);
        const origins = (await tx.query<{ id: string; generation_id: string }>("select id,generation_id from designer_purchase_versions where user_id=$1 and id=any($2::uuid[]) order by generation_id,id",
          [userId, [...new Set(lines.map(line => line.designVersionId))]])).rows;
        if (origins.length !== new Set(lines.map(line => line.designVersionId)).size) throw designerError("PURCHASE_VERSION_UNAVAILABLE", 404);
        for (const generation of [...new Set(origins.map(origin => origin.generation_id))]) {
          await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`ai-private-result:${generation}`]);
        }
        // Acquire every source before any catalog lock. Same-owner preparation
        // and single selection share the advisory lock to avoid source inversion.
        for (const line of lines) {
          const version = await versions.resolve(userId, line.designVersionId);
          resolved.push({ line, productId: version.source.productId });
        }
        resolved.sort((a,b) => compare(a.productId,b.productId) || compare(a.line.variantId ?? "",b.line.variantId ?? "") || compare(a.line.designVersionId,b.line.designVersionId));
        const unique = (ids: (string | null)[]) => [...new Set(ids.filter((id): id is string => id !== null))].sort(compare);
        const products = (await tx.query<{ id: string; store_id: string; category_id: string | null; brand_id: string | null; ip_license_id: string | null }>(
          "select id,store_id,category_id,brand_id,ip_license_id from products where id=any($1::uuid[]) order by id for update",
          [unique(resolved.map(entry => entry.productId))])).rows;
        // Whole-set phases, never input-order catalog locking. All parent rows
        // precede authority rows and all authority rows precede variant rows.
        await tx.query("select id from stores where id=any($1::uuid[]) order by id for share", [unique(products.map(product => product.store_id))]);
        await tx.query("select id from product_categories where id=any($1::uuid[]) order by id for share", [unique(products.map(product => product.category_id))]);
        await tx.query("select id from policy_governance_resources where id=any($1::uuid[]) order by id for share", [unique(products.flatMap(product => [product.brand_id,product.ip_license_id]))]);
        await tx.query("select id from product_variants where id=any($1::uuid[]) and product_id=any($2::uuid[]) order by id for share",
          [unique(lines.map(line => line.variantId)), unique(products.map(product => product.id))]);
        // Quotes now recheck time-sensitive sources and eligibility after every
        // potentially blocking catalog/variant acquisition has completed.
        const quoted = [], budgets = new Map<string, { productId: string; variantId: string | null; quantity: number }>();
        const quotes = createDesignerPurchaseQuoteRepository(bound);
        for (const entry of resolved) {
          const quote = await quotes.quote(userId, entry.line);
          if (quote.quoteVersion !== entry.line.expectedQuoteVersion) throw designerError("PURCHASE_QUOTE_CHANGED", 409);
          quoted.push(quote);
          const key = `${quote.productId}:${quote.variantId ?? "base"}`, prior = budgets.get(key);
          const quantity = (prior?.quantity ?? 0) + quote.quantity;
          if (quantity > 99) throw designerError("PURCHASE_QUANTITY_INVALID", 400);
          budgets.set(key, { productId: quote.productId, variantId: quote.variantId, quantity });
        }
        for (const budget of budgets.values()) if (budget.variantId !== null) {
          const row = (await tx.query<{ stock: number; sale_paused: boolean }>("select stock,coalesce(manufacturing_spec->>'sale_paused','false')='true' as sale_paused from product_variants where id=$1 and product_id=$2 for share", [budget.variantId,budget.productId])).rows[0];
          if (!row || row.sale_paused) throw designerError("PURCHASE_VARIANT_UNAVAILABLE", 409);
          if (!Number.isSafeInteger(row.stock) || row.stock < budget.quantity) throw designerError("PURCHASE_STOCK_SHORTAGE", 409);
        }
        const sum = (values: number[]) => {
          const amount = values.reduce((total,value) => total+value,0);
          if (!Number.isSafeInteger(amount) || amount < 0 || amount > 999_999_999_999) throw designerError("PURCHASE_AMOUNT_INVALID", 409);
          return amount;
        };
        const subtotalMinor = sum(quoted.map(line => line.subtotalMinor)), shippingFeeMinor = sum(quoted.map(line => line.shippingFeeMinor));
        const totalMinor = sum([subtotalMinor,shippingFeeMinor]);
        const basis = { version: 1, quoteVersions: quoted.map(line => line.quoteVersion), subtotalMinor, shippingFeeMinor, totalMinor };
        return Object.freeze({ lines: Object.freeze(quoted), currency: "CNY" as const, amountUnit: "CNY_fen" as const,
          subtotalMinor, shippingFeeMinor, totalMinor, checkoutVersion: createHash("sha256").update(JSON.stringify(basis)).digest("hex"),
          validity: "caller_transaction_only" as const });
      });
    },
  };
}
