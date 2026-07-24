import type { DisplayOrder } from "../utils/commerce";
import { cartLineKey, type CartLineState } from "../domain/cart";
import type { ProductItem } from "../domain/catalog";
import { isValidCreationPayload, type CreatedProductPayload } from "../domain/creation";
import { readStored, STORAGE_KEYS } from "./localStorage";

export function readInitialCartLines(): CartLineState[] {
  const stored = readStored<CartLineState[]>(STORAGE_KEYS.cartLines, []);
  const validStored = stored.filter(line => (
    line
    && typeof line.productId === "number"
    && Number.isInteger(line.quantity)
    && line.quantity > 0
  ));
  if (validStored.length) {
    return validStored.map(line => ({
      ...line,
      key: cartLineKey(line.productId, line.variantId),
      quantity: Math.min(line.quantity, 99),
    }));
  }

  const legacyIds = readStored<number[]>(STORAGE_KEYS.legacyCartProductIds, [1, 8, 30, 20]);
  const legacyVariants = readStored<Record<number, string>>(STORAGE_KEYS.legacyCartVariants, {});
  return legacyIds.map(productId => ({
    key: cartLineKey(productId, legacyVariants[productId]),
    productId,
    variantId: legacyVariants[productId],
    quantity: 1,
  }));
}

export function readInitialOrders(demoOrders: DisplayOrder[]): DisplayOrder[] {
  const stored = readStored<DisplayOrder[]>(STORAGE_KEYS.orders, []);
  const demoIds = new Set([
    "#2024-0342",
    "#2024-0287",
    "#2024-0201",
    ...demoOrders.map(order => order.id),
  ]);
  const userOrders = stored.filter(order => !demoIds.has(order.id));
  return [...userOrders, ...demoOrders];
}

export function readInitialCatalog(fallbackCatalog: ProductItem[]): ProductItem[] {
  const cached = readStored<ProductItem[]>(STORAGE_KEYS.marketCatalog, []);
  const cachedRemoteProducts = cached.filter(product => Boolean(product.remoteId));
  return cachedRemoteProducts.length ? cachedRemoteProducts : [...fallbackCatalog];
}

export function readValidCreations(): CreatedProductPayload[] {
  return readStored<CreatedProductPayload[]>(STORAGE_KEYS.creations, [])
    .filter(isValidCreationPayload);
}
