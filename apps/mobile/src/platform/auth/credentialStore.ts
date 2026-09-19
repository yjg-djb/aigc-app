import * as SecureStore from "expo-secure-store";
import { createCredentialSessionStore } from "./credentialSessionStore.ts";

export { StoredSessionConflictError, StoredSessionInvalidError } from "./credentialSessionStore.ts";
export type { StoredMobileSession, StoredMobileSessionSummary, StoredSessionMatch } from "./credentialSessionStore.ts";

const secureOptions: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};
const store = createCredentialSessionStore({
  getItemAsync: key => SecureStore.getItemAsync(key, secureOptions),
  setItemAsync: (key, value) => SecureStore.setItemAsync(key, value, secureOptions),
  deleteItemAsync: key => SecureStore.deleteItemAsync(key, secureOptions),
});

export async function isCredentialStoreAvailable(): Promise<boolean> { return SecureStore.isAvailableAsync(); }
export const { writeStoredMobileSession, readStoredMobileSession, readStoredMobileSessionSummary, clearStoredMobileSession } = store;
