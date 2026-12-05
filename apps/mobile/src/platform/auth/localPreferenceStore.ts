/** Approved platform/auth storage adapter for small non-sensitive per-account preferences
 * (such as search history). Keeps expo-secure-store strictly inside src/platform/auth. */

type SecureStoreApi = {
  readonly WHEN_UNLOCKED_THIS_DEVICE_ONLY?: unknown;
  getItemAsync?: (key: string, options?: Record<string, unknown>) => Promise<string | null>;
  setItemAsync?: (key: string, value: string, options?: Record<string, unknown>) => Promise<void>;
  deleteItemAsync?: (key: string, options?: Record<string, unknown>) => Promise<void>;
};

let overrideStore: SecureStoreApi | null = null;

async function resolveStore(): Promise<SecureStoreApi | null> {
  if (overrideStore) return overrideStore;
  try {
    const mod = (await import("expo-secure-store")) as unknown as SecureStoreApi;
    return typeof mod.getItemAsync === "function" ? mod : null;
  } catch {
    return null;
  }
}

function storeOptions(store: SecureStoreApi): Record<string, unknown> | undefined {
  return store.WHEN_UNLOCKED_THIS_DEVICE_ONLY !== undefined
    ? { keychainAccessible: store.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
    : undefined;
}

export function setLocalPreferenceStoreForTests(store: SecureStoreApi | null): void {
  overrideStore = store;
}

export async function readLocalPreference(key: string): Promise<string | null> {
  const store = await resolveStore();
  if (!store?.getItemAsync) return null;
  try {
    return await store.getItemAsync(key, storeOptions(store));
  } catch {
    return null;
  }
}

export async function writeLocalPreference(key: string, value: string): Promise<void> {
  const store = await resolveStore();
  if (!store?.setItemAsync) return;
  try {
    await store.setItemAsync(key, value, storeOptions(store));
  } catch {
    // Best-effort non-sensitive local preference persistence.
  }
}

export async function deleteLocalPreference(key: string): Promise<void> {
  const store = await resolveStore();
  if (!store?.deleteItemAsync) return;
  try {
    await store.deleteItemAsync(key, storeOptions(store));
  } catch {
    // Best-effort deletion.
  }
}
