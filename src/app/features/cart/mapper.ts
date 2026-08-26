import type { ApiCartItem, CartLineState } from "./types";

type CatalogProductIdentity = {
  id: number;
  remoteId?: string;
};

export function cartLineKey(productId: number, variantId?: string | null) {
  return `${productId}:${variantId || "base"}`;
}

export function apiCartItemsToCartLines(
  items: ApiCartItem[],
  catalog: CatalogProductIdentity[],
): CartLineState[] {
  return items.flatMap<CartLineState>(item => {
    const product = catalog.find(candidate => candidate.remoteId === item.product_id);
    if (!product) return [];
    const variantId = item.variant_id || undefined;
    return [{
      key: cartLineKey(product.id, variantId),
      productId: product.id,
      variantId,
      quantity: Math.max(1, Math.min(Number(item.quantity) || 1, 99)),
      remoteCartId: item.id,
      ...(item.updated_at ? { remoteUpdatedAt: item.updated_at } : {}),
    }];
  });
}
