export function normalizeQuantity(value) {
  const quantity = Number(value ?? 1);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
    throw Object.assign(new Error("商品数量必须在 1 到 99 之间"), { statusCode:400 });
  }
  return quantity;
}

export function resolveLocalPurchasableSelection({ product, variants, variantId, quantity }) {
  if (!product || product.status !== "active") {
    throw Object.assign(new Error("商品不存在或已下架"), { statusCode:400 });
  }
  if (variants.length && !variantId) {
    throw Object.assign(new Error("请选择商品规格"), { statusCode:400 });
  }
  const variant = variantId
    ? variants.find(item => String(item.id) === String(variantId))
    : null;
  if (variantId && !variant) {
    throw Object.assign(new Error("商品规格不存在或已失效"), { statusCode:400 });
  }
  if (variant && Number(variant.stock) < quantity) {
    throw Object.assign(new Error("当前规格库存不足"), { statusCode:409 });
  }
  return variant;
}
