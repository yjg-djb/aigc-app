import type { ProductItem } from "../domain/catalog";

export function findProductByResourceId(
  products: readonly ProductItem[],
  resourceId: string,
): ProductItem | null {
  return products.find(product => product.remoteId === resourceId)
    ?? products.find(product => String(product.id) === resourceId)
    ?? null;
}
