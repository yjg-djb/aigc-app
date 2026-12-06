import {isSpecialistLibraryRead,specialistProduct} from "./agent-specialist-read.ts";
import type { QueryExecutor } from "../../core/database.ts";
import { privateResultId } from "../../context/ai-private-result.ts";
import type { TryOnSource } from "../../context/display-try-on.ts";
import { productPolicyAuthorityPredicate } from "./catalog-read-repository.ts";

/** Product presentation survives unsupported AI placement or a missing exact AI image.
 * Ownership and catalog governance are still required; this does not grant generation. */
export async function readDisplayCatalogMetadata(tx: QueryExecutor, userId: string, source: TryOnSource, id: string) {
  if (source === "work") return null;
  if(isSpecialistLibraryRead(tx)){
    const row=await specialistProduct(tx,source,privateResultId(id));
    return row ? {productId:String(row.product_id),variantId:row.variant_id?String(row.variant_id):null,title:String(row.name)}:null;
  }
  const relation = source === "favorite"
    ? "join product_favorites relation on relation.product_id=product.id and relation.user_id=$2::uuid"
    : "join cart_items relation on relation.product_id=product.id and relation.user_id=$2::uuid";
  const variant = source === "cart"
    ? "left join product_variants variant on variant.id=relation.variant_id and variant.product_id=product.id"
    : "left join product_variants variant on false";
  const where = source === "favorite" ? "product.id=$1::uuid"
    : "relation.id=$1::uuid and (relation.variant_id is null or variant.id is not null)";
  const row = (await tx.query<{ product_id: string; variant_id: string | null; name: string }>(`select product.id product_id,variant.id variant_id,product.name
    from products product join stores store on store.id=product.store_id ${relation} ${variant}
    where ${where} and product.status='active' and product.resource_type='product'
      and product.brand_rights_current and product.ip_rights_current and store.status='active' and store.qualification_expires_at>clock_timestamp()
      ${productPolicyAuthorityPredicate} for share of product,store,relation`, [privateResultId(id), privateResultId(userId)])).rows[0];
  return row ? { productId: row.product_id, variantId: row.variant_id, title: row.name } : null;
}
