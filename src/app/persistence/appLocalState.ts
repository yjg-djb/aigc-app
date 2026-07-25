import type { DisplayOrder } from "../utils/commerce";
import { cartLineKey, type CartLineState } from "../domain/cart";
import type { ProductItem } from "../domain/catalog";
import { isValidCreationPayload, type CreatedProductPayload } from "../domain/creation";
import {
  readScopedStored,
  STORAGE_KEYS,
  type StorageScope,
} from "./localStorage";

type InitialStateOptions = {
  scope: StorageScope;
  includeDemoSeed?: boolean;
  allowLegacyFallback?: boolean;
};

function readScoped<T>(key: string, fallback: T, options: InitialStateOptions): T {
  return readScopedStored(key, options.scope, fallback, {
    allowLegacyFallback: options.allowLegacyFallback,
  });
}

export function readInitialCartLines(options: InitialStateOptions): CartLineState[] {
  const stored = readScoped<CartLineState[]>(STORAGE_KEYS.cartLines, [], options);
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

  const legacyIds = readScoped<number[]>(
    STORAGE_KEYS.legacyCartProductIds,
    options.includeDemoSeed ? [1, 8, 30, 20] : [],
    options,
  );
  const legacyVariants = readScoped<Record<number, string>>(
    STORAGE_KEYS.legacyCartVariants,
    {},
    options,
  );
  return legacyIds.map(productId => ({
    key: cartLineKey(productId, legacyVariants[productId]),
    productId,
    variantId: legacyVariants[productId],
    quantity: 1,
  }));
}

export function readInitialOrders(
  demoOrders: DisplayOrder[],
  options: InitialStateOptions,
): DisplayOrder[] {
  const stored = readScoped<DisplayOrder[]>(STORAGE_KEYS.orders, [], options);
  if (!options.includeDemoSeed) return stored;

  const demoIds = new Set([
    "#2024-0342",
    "#2024-0287",
    "#2024-0201",
    ...demoOrders.map(order => order.id),
  ]);
  const userOrders = stored.filter(order => !demoIds.has(order.id));
  return [...userOrders, ...demoOrders];
}

export function readInitialCatalog(
  fallbackCatalog: ProductItem[],
  options: InitialStateOptions,
): ProductItem[] {
  const cached = readScoped<ProductItem[]>(STORAGE_KEYS.marketCatalog, [], options);
  const cachedRemoteProducts = cached.filter(product => Boolean(product.remoteId));
  return cachedRemoteProducts.length ? cachedRemoteProducts : [...fallbackCatalog];
}

export function readValidCreations(options: InitialStateOptions): CreatedProductPayload[] {
  return readScoped<CreatedProductPayload[]>(STORAGE_KEYS.creations, [], options)
    .filter(isValidCreationPayload);
}
