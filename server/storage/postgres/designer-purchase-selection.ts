import { readConsumerPurchaseCatalog } from "./designer-consumer-purchase.ts";
import { createHash } from "node:crypto";
import type { Database } from "../../core/database.ts";
import { privateResultId } from "../../context/ai-private-result.ts";
import { designerError } from "../../context/designer-session.ts";
import { createDesignerPurchaseVersionRepository } from "./designer-purchase-version-repository.ts";
import { productPolicyAuthorityPredicate } from "./catalog-read-repository.ts";

export interface DesignerPurchaseSelectionInput {
  readonly designVersionId: string; readonly variantId: string | null; readonly quantity: number;
}
type Product = { id: string; store_id: string; category_id: string | null; brand_id: string | null; ip_license_id: string | null };

/** Internal current-catalog eligibility only, not a quote, reservation or order.
 * Locks live for the supplied Database.run transaction. A later order must rerun
 * eligibility and atomically reserve stock, not consume this old observation.
 */
export function createDesignerPurchaseSelectionRepository(database: Database) {
  return {
    resolve(user: string, input: DesignerPurchaseSelectionInput, onVerifiedSource?: (source: { snapshot: unknown; briefJson: string }) => void) {
      const userId = privateResultId(user), designVersionId = privateResultId(input.designVersionId);
      const variantId = input.variantId === null ? null : privateResultId(input.variantId), quantity = input.quantity;
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99) throw designerError("PURCHASE_QUANTITY_INVALID", 400);
      return database.run(async tx => {
        // Shared by single-line quotes and multi-line preparation. Call before
        // acquiring source/catalog locks when composing a larger transaction.
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`designer-purchase:${userId}`]);
        const bound: Database = { query: (sql, params) => tx.query(sql, params), run: work => work(tx), health: () => database.health(),
          close: async () => { throw Error("CALLER_OWNS_TRANSACTION"); } };
        const versions = createDesignerPurchaseVersionRepository(bound);
        const version = await versions.resolve(userId, designVersionId);
        // Reuse the post-lock validation, without returning any private fields in the selection.
        async function revalidate() {
          let snapshot: unknown;
          const verified = await versions.resolve(userId, designVersionId, value => { snapshot = value; });
          onVerifiedSource?.({ snapshot, briefJson: verified.source.briefJson });
        }
        const { productId, storeId } = version.source;
        // Source -> product/store -> category -> policy resources (UUID order) -> variant.
        // UPDATE on the parent also excludes a new child variant's FK key-share
        // lock while deciding whether a base product can be selected without SKU.
        if (process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1") {
          const catalog=await readConsumerPurchaseCatalog(tx,designVersionId);
          if(variantId===null && catalog.variants.length)throw designerError("PURCHASE_VARIANT_REQUIRED",409);
          if(variantId!==null){
            const variant=catalog.variants.find(item=>item.id===variantId);
            if(!variant||variant.sale_paused===true)throw designerError("PURCHASE_VARIANT_UNAVAILABLE",409);
            if(!Number.isSafeInteger(variant.stock)||variant.stock<quantity)throw designerError("PURCHASE_STOCK_SHORTAGE",409);
          }
          await revalidate();
        } else {
          const product = (await tx.query<Product>(`select product.id,product.store_id,product.category_id,product.brand_id,product.ip_license_id
            from products product join stores store on store.id=product.store_id
            where product.id=$1 and store.id=$2 for update of product for share of store`, [productId,storeId])).rows[0];
          if (!product) throw designerError("PURCHASE_PRODUCT_UNAVAILABLE", 409);
          await tx.query("select id from product_categories where id=$1 for share", [product.category_id]);
          await tx.query("select id from policy_governance_resources where id=any($1::uuid[]) order by id for share",
            [[product.brand_id, product.ip_license_id].filter((id): id is string => id !== null)]);
          if (variantId === null) {
            if ((await tx.query("select id from product_variants where product_id=$1 limit 1", [productId])).rowCount) throw designerError("PURCHASE_VARIANT_REQUIRED", 409);
          } else {
            const variant = (await tx.query<{ stock: number; sale_paused: boolean }>("select stock,coalesce(manufacturing_spec->>'sale_paused','false')='true' as sale_paused from product_variants where id=$1 and product_id=$2 for share", [variantId,productId])).rows[0];
            if (!variant || variant.sale_paused) throw designerError("PURCHASE_VARIANT_UNAVAILABLE", 409);
            if (!Number.isSafeInteger(variant.stock) || variant.stock < quantity) throw designerError("PURCHASE_STOCK_SHORTAGE", 409);
          }
          // Lock waits can outlive time-limited source/store/license validity.
          await revalidate();
          const eligible = (await tx.query(`select product.id from products product join stores store on store.id=product.store_id
            where product.id=$1 and store.id=$2 and product.status='active' and product.customizable
             and product.brand_rights_current and product.ip_rights_current and store.status='active'
             and store.qualification_expires_at>clock_timestamp() ${productPolicyAuthorityPredicate}`, [productId,storeId])).rowCount;
          if (eligible !== 1) throw designerError("PURCHASE_PRODUCT_UNAVAILABLE", 409);
        }
        // Identity, not price: two versions of the same SKU must never merge.
        const selectionKey = createHash("sha256").update(JSON.stringify(["designer-purchase-selection-v1",userId,designVersionId,productId,storeId,variantId])).digest("hex");
        return Object.freeze({ designVersionId, sourceSha256: version.sourceSha256, productId, storeId, variantId, quantity, selectionKey });
      });
    },
  };
}
