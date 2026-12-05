import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";

const MAX_HISTORY_ITEMS = 10;
const KEY_PREFIX = "ido_search_hist_";
const memoryCache = new Map<string, readonly string[]>();

function storageKey(scope: string): string {
  const digest = bytesToHex(sha256(new TextEncoder().encode(scope))).slice(0, 24);
  return `${KEY_PREFIX}${digest}`;
}

function sanitizeHistory(raw: unknown): readonly string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const items: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const normalized = entry.normalize("NFKC").replace(/\s+/gu, " ").trim().slice(0, 80);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    items.push(normalized);
    if (items.length >= MAX_HISTORY_ITEMS) break;
  }
  return items;
}

type SecureStoreModule = {
  getItemAsync?: (key: string) => Promise<string | null>;
  setItemAsync?: (key: string, value: string) => Promise<void>;
  deleteItemAsync?: (key: string) => Promise<void>;
};

async function loadSecureStore(): Promise<SecureStoreModule | null> {
  try {
    const mod = (await import("expo-secure-store")) as SecureStoreModule;
    return typeof mod.getItemAsync === "function" ? mod : null;
  } catch {
    return null;
  }
}

export function readCachedSearchHistory(scope: string): readonly string[] {
  return memoryCache.get(scope) ?? [];
}

export async function loadSearchHistory(scope: string): Promise<readonly string[]> {
  if (memoryCache.has(scope)) return memoryCache.get(scope) ?? [];
  const store = await loadSecureStore();
  if (!store?.getItemAsync) return memoryCache.get(scope) ?? [];
  try {
    const raw = await store.getItemAsync(storageKey(scope));
    const parsed = raw ? sanitizeHistory(JSON.parse(raw)) : [];
    if (!memoryCache.has(scope)) memoryCache.set(scope, parsed);
    return memoryCache.get(scope) ?? parsed;
  } catch {
    return memoryCache.get(scope) ?? [];
  }
}

export async function saveSearchHistory(scope: string, items: readonly string[]): Promise<void> {
  const clean = sanitizeHistory(items);
  memoryCache.set(scope, clean);
  const store = await loadSecureStore();
  if (!store) return;
  try {
    const key = storageKey(scope);
    if (!clean.length) {
      await store.deleteItemAsync?.(key);
    } else {
      await store.setItemAsync?.(key, JSON.stringify(clean));
    }
  } catch {
    // Best-effort persistence: in-memory state stays authoritative for the active session.
  }
}

export function clearSearchHistoryCache(): void {
  memoryCache.clear();
}
