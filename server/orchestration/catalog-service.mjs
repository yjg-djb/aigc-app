import {
  finalizeMerchantProductPatch,
  normalizeProduct,
  normalizeProductPatch,
  normalizeProductVariant,
  planProductReview,
} from "../context/catalog-policy.mjs";

export function createCatalogService({
  catalogRepository,
  createId,
  createSku,
  notificationRepository,
  now,
  objectStorage,
}) {
  const managedProduct = async (productId, storeId) => {
    const product = await catalogRepository.findManaged(productId, storeId);
    if (!product) throw Object.assign(new Error("商品不存在或不属于当前店铺"), { statusCode:404 });
    return product;
  };
  const normalizeNewProduct = (input, store) => {
    const timestamp = now();
    return normalizeProduct(input, store, { createId, createSku, now:timestamp });
  };

  return {
    listActive() {
      return catalogRepository.listActive();
    },
    listReviews(status = "pending_review") {
      if (!["pending_review", "active", "rejected"].includes(status)) {
        throw Object.assign(new Error("商品审核状态不正确"), { statusCode:400 });
      }
      return catalogRepository.listReviews(status);
    },
    async review(admin, productId, input) {
      const current = await catalogRepository.findForReview(productId);
      const plan = planProductReview(current, input, admin.id, now());
      const updated = await catalogRepository.applyReview(productId, plan.patch);
      if (current.stores?.owner_id) {
        await notificationRepository.save({
          id:createId(),
          user_id:current.stores.owner_id,
          type:"product_review",
          title:plan.approved ? "商品审核已通过" : "商品审核需要修改",
          body:plan.approved ? `《${current.name}》已上架到市场。` : plan.reason,
          data:{ product_id:current.id, decision:plan.decision },
          is_read:false,
          created_at:plan.patch.updated_at,
        });
      }
      return updated;
    },
    listMerchantProducts(store) {
      return catalogRepository.listByStore(store.id);
    },
    async listVariants(store, productId) {
      await managedProduct(productId, store.id);
      return catalogRepository.listVariants(productId);
    },
    async createVariant(store, productId, input) {
      await managedProduct(productId, store.id);
      return catalogRepository.createVariant({
        id:createId(),
        ...normalizeProductVariant(input, productId),
        created_at:now(),
      });
    },
    async updateVariant(store, productId, variantId, input) {
      await managedProduct(productId, store.id);
      return catalogRepository.updateVariant(productId, variantId, normalizeProductVariant(input, productId));
    },
    async deleteVariant(store, productId, variantId) {
      await managedProduct(productId, store.id);
      await catalogRepository.deleteVariant(productId, variantId);
      return { id:variantId };
    },
    async updateMerchantProduct(store, productId, input) {
      const current = await managedProduct(productId, store.id);
      const timestamp = now();
      const patch = normalizeProductPatch(input, store, timestamp);
      finalizeMerchantProductPatch(current, input, patch, timestamp);
      return catalogRepository.updateProduct(productId, store.id, patch);
    },
    storeProductImage(store, input) {
      return objectStorage.storeProductImage(input, store.id);
    },
    async createProduct(store, input) {
      const records = await catalogRepository.createProducts([normalizeNewProduct(input, store)]);
      return records[0];
    },
    async importProducts(store, inputs) {
      if (!Array.isArray(inputs) || inputs.length === 0) throw Object.assign(new Error("没有可导入的商品"), { statusCode:400 });
      if (inputs.length > 200) throw Object.assign(new Error("单次最多导入 200 个商品"), { statusCode:400 });
      const records = inputs.map(input => normalizeNewProduct(input, store));
      const items = await catalogRepository.createProducts(records);
      return { items:items || records, count:records.length };
    },
  };
}
