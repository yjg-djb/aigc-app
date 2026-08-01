import { withSelectedVariant, type ProductItem } from "../domain/catalog";
import type { DisplayOrder } from "../utils/commerce";

export type ReorderResolution = {
  items: ProductItem[];
  status: "exact" | "partial" | "legacy" | "unavailable";
};

export function resolveReorderItems(
  order: DisplayOrder,
  catalogProducts: readonly ProductItem[],
): ReorderResolution {
  const lines = order.lines ?? [];
  if (lines.length) {
    const resolvedLines = lines.flatMap(line => {
      const product = line.productId
        ? catalogProducts.find(item => item.id === line.productId)
        : undefined;
      if (!product) return [];

      const quantity = Math.max(1, line.quantity);
      if (!line.variantId) return [{ ...product, quantity }];
      const variant = product.variants?.find(item => item.id === line.variantId);
      if (!variant || variant.stock < quantity) return [];
      return [{ ...withSelectedVariant(product, variant), quantity }];
    });

    if (resolvedLines.length) {
      return {
        items: resolvedLines,
        status: resolvedLines.length === lines.length ? "exact" : "partial",
      };
    }
  }

  const legacyItems = (order.itemIds ?? [])
    .map(id => catalogProducts.find(product => product.id === id))
    .filter((item): item is ProductItem => Boolean(item));
  if (legacyItems.length) return { items: legacyItems, status: "legacy" };
  return { items: [], status: "unavailable" };
}
