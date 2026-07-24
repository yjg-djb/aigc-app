export const STORAGE_KEYS = {
  savedProductIds: "atelier.saved",
  cartLines: "atelier.cartLines",
  legacyCartProductIds: "atelier.cart",
  legacyCartVariants: "atelier.cartVariants",
  creations: "atelier.creations",
  orders: "atelier.orders",
  marketCatalog: "atelier.marketCatalog",
  createDraft: "atelier.createDraft",
  aiDesignerIdentity: "atelier.aiDesignerIdentity",
} as const;

export function readStored<T>(key: string, fallback: T): T {
  try {
    const value = window.localStorage.getItem(key);
    return value ? JSON.parse(value) as T : fallback;
  } catch {
    return fallback;
  }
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

export function removeStored(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Removing a missing or inaccessible key is intentionally a no-op.
  }
}
