import type { PublicProduct, PublicProductVariant } from "../catalog/publicCatalogTypes.ts";
import { productDetailCopy } from "../messages/productDetail.zh-CN.ts";
import type { CommerceCartItem } from "./commerceTypes.ts";

/** Route-owned selection. Prices and stock are checked again by checkout. */
export type CheckoutDisplayItem = Pick<CommerceCartItem, "productId" | "variantId" | "quantity" | "product"> & { readonly variantLabel?: string };
export type DirectPurchaseSelection = CheckoutDisplayItem & { readonly expectedPriceVersion: string };

export function selectDirectPurchase(product: PublicProduct, variant: PublicProductVariant | null, quantity = 1): DirectPurchaseSelection | null {
  const safeQuantity = Math.max(1, Math.min(99, Math.trunc(Number.isFinite(quantity) ? quantity : 1)));
  if (product.variants.length && (!variant || variant.productId !== product.id || variant.salePaused === true || variant.stock < safeQuantity)) return null;
  const expectedPriceVersion = variant?.priceVersion ?? product.priceVersion;
  if (!expectedPriceVersion) return null;
  return { productId: product.id, variantId: variant?.id ?? null, quantity: safeQuantity, expectedPriceVersion,
    variantLabel: variant ? Object.values(variant.attributes).join(" · ") || variant.name : productDetailCopy.standardVariant,
    product: { id: product.id, name: product.name, coverUrl: variant?.imageUrl ?? product.coverUrl,
      basePrice: variant?.price ?? product.basePrice, currency: product.currency, priceVersion: expectedPriceVersion } };
}
