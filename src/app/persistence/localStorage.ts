export const STORAGE_KEYS = {
  savedProductIds: "atelier.saved",
  cartLines: "atelier.cartLines",
  legacyCartProductIds: "atelier.cart",
  legacyCartVariants: "atelier.cartVariants",
  creations: "atelier.creations",
  orders: "atelier.orders",
  addresses: "atelier.addresses",
  marketCatalog: "atelier.marketCatalog",
  createDraft: "atelier.createDraft",
  aiDesignerIdentity: "atelier.aiDesignerIdentity",
} as const;

export type StorageScope = "demo" | "local" | "cloud" | `user:${string}`;

type ScopedStorageOptions = {
  allowLegacyFallback?: boolean;
};

export function scopedStorageKey(key: string, scope: StorageScope): string {
  const suffix = key.startsWith("atelier.") ? key.slice("atelier.".length) : key;
  return `atelier.v2.${encodeURIComponent(scope)}.${suffix}`;
}

export function readStored<T>(key: string, fallback: T): T {
  try {
    const value = window.localStorage.getItem(key);
    return value ? JSON.parse(value) as T : fallback;
  } catch {
    return fallback;
  }
}

export function readScopedStored<T>(
  key: string,
  scope: StorageScope,
  fallback: T,
  options: ScopedStorageOptions = {},
): T {
  try {
    const value = window.localStorage.getItem(scopedStorageKey(key, scope));
    if (value !== null) return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
  return options.allowLegacyFallback ? readStored(key, fallback) : fallback;
}

export function writeStored(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    // Storage can be unavailable or full. The in-memory session remains usable.
    return false;
  }
}

export function writeScopedStored(
  key: string,
  scope: StorageScope,
  value: unknown,
): boolean {
  return writeStored(scopedStorageKey(key, scope), value);
}

export function removeStored(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Removing a missing or inaccessible key is intentionally a no-op.
  }
}

export function removeScopedStored(key: string, scope: StorageScope): void {
  removeStored(scopedStorageKey(key, scope));
}
