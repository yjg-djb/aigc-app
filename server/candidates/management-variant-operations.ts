import type { Database } from "../core/database.ts";
import {
  productGovernanceError, productMutationFingerprint,
  type ProductGovernanceRepository, type ProductVariant, type ProductVariantGenerationResult,
} from "../context/product-governance.ts";

export function variantOperations(db: Database): Pick<ProductGovernanceRepository, "createVariant" | "updateVariant" | "generateVariants" | "deleteVariant"> {
  async function change<T>(action: string, product: string, id: string | null, expected: string | null,
    key: string, fingerprint: string, historical: string, items: readonly object[]) {
    const row = (await db.query<{outcome: string; item: T | null; replayed: boolean}>(
      "select * from ido_store_catalog.change_variants($1,$2,$3,$4,$5,$6,$7,$8::jsonb)",
      [action, product, id, expected, key, fingerprint, historical, JSON.stringify(items)],
    )).rows[0];
    if (row?.outcome === "ok" && row.item) return {item: row.item, replayed: row.replayed};
    const errors: Record<string, readonly [string, number, string]> = {
      missing: ["商品不存在或不属于当前店铺", 404, "MERCHANT_PRODUCT_NOT_FOUND"],
      variant: ["商品规格不存在", 404, "PRODUCT_VARIANT_NOT_FOUND"],
      locked: ["审核或治理中的商品不能修改规格", 409, "PRODUCT_VARIANT_LOCKED"],
      review_required: ["在售商品仅支持免审修改库存、预警阈值、停复售及 ±20% 内调价；修改规格名称、图片、物理属性或超幅调价需调整商品版本并提交审核", 409, "PRODUCT_VARIANT_REVIEW_REQUIRED"],
      stale: ["规格或库存已被其他操作修改，请刷新后重试", 409, "PRODUCT_VARIANT_STATE_CONFLICT"],
      conflict: ["该操作标识已用于其他内容，请刷新后重试", 409, "PRODUCT_MUTATION_IDEMPOTENCY_CONFLICT"],
      duplicate: ["SKU、条码或规格属性组合已存在", 409, "PRODUCT_UNIQUE_CONFLICT"],
      limit: ["单个商品最多保留 500 个规格", 409, "PRODUCT_VARIANT_LIMIT_EXCEEDED"],
      has_history: ["该规格已有库存流水或订单记录，不能删除。如需停止销售，请点击「停用规格」或将库存调为 0。", 409, "PRODUCT_VARIANT_HAS_HISTORY"],
      retained: ["已上架商品保留规格记录以保护历史交易。如需停止销售，请点击「停用规格」。", 409, "PRODUCT_VARIANT_RETAINED"],
    };
    const details = errors[row?.outcome ?? ""];
    if (details) throw productGovernanceError(...details);
    throw productGovernanceError("商品规格保存失败", 500);
  }
  return {
    createVariant(store, _actor, product, input, key) {
      const action = "variant.create";
      return change<ProductVariant>(action, product, null, null, key,
        productMutationFingerprint(action, store, product, {variant_id:null, expected_updated_at:null, input}),
        productMutationFingerprint(action, store, null, input), [input]);
    },
    updateVariant(store, _actor, product, id, input, expected, key) {
      const action = "variant.update";
      return change<ProductVariant>(action, product, id, expected, key,
        productMutationFingerprint(action, store, product, {variant_id:id, expected_updated_at:expected, input}),
        productMutationFingerprint(action, store, id, input), [input]);
    },
    generateVariants(store, _actor, product, input) {
      const action = "variant.generate", fingerprint = productMutationFingerprint(action, store, product, input.candidates);
      return change<ProductVariantGenerationResult>(action, product, null, null, input.idempotencyKey, fingerprint, fingerprint, input.candidates);
    },
    deleteVariant(store, _actor, product, id, expected, key) {
      const action = "variant.delete";
      return change<{id:string}>(action, product, id, expected, key,
        productMutationFingerprint(action, store, product, {variant_id:id, expected_updated_at:expected}),
        productMutationFingerprint(action, store, id, {}), []);
    },
  };
}
