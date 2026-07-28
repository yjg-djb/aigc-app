import { normalizeQuantity } from "../context/commerce-policy.mjs";

export function createCartService({ cartRepository, createId, now }) {
  return {
    list(userId) {
      return cartRepository.listByUser(userId);
    },
    add(userId, input = {}) {
      if (!input.productId) throw Object.assign(new Error("请选择要加入购物车的商品"), { statusCode:400 });
      const timestamp = now();
      return cartRepository.upsert({
        id: createId(),
        user_id: userId,
        product_id: String(input.productId),
        variant_id: input.variantId || null,
        quantity: normalizeQuantity(input.quantity),
        customization: input.customization || {},
        created_at: timestamp,
        updated_at: timestamp,
      });
    },
    update(userId, itemId, input = {}) {
      return cartRepository.update(userId, itemId, {
        quantity: normalizeQuantity(input.quantity),
        customization: input.customization || {},
        updated_at: now(),
      });
    },
    remove(userId, itemId) {
      return cartRepository.remove(userId, itemId);
    },
    removeProduct(userId, productId) {
      return cartRepository.removeProduct(userId, productId);
    },
  };
}
