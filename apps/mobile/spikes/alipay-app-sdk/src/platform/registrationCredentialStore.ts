import { createCredentialSessionStore, type CredentialStorageBackend } from "../../../../src/platform/auth/credentialSessionStore.ts";

/** Only secure storage holds these envelopes. Registration mismatch clears the whole old record. */
export function createRegistrationCredentialStore(storage: CredentialStorageBackend, registration: string) {
  if (!registration) throw new Error("An isolated credential registration is required");
  return createCredentialSessionStore({
    async getItemAsync(key) {
      const serialized = await storage.getItemAsync(`alipay-spike.${key}`);
      if (!serialized) return null;
      let stored: unknown;
      try { stored = JSON.parse(serialized); } catch { return null; }
      return stored && typeof stored === "object" && "registration" in stored && stored.registration === registration
        && "value" in stored && typeof stored.value === "string" ? stored.value : null;
    },
    setItemAsync: (key, value) => storage.setItemAsync(`alipay-spike.${key}`, JSON.stringify({ registration, value })),
    deleteItemAsync: key => storage.deleteItemAsync(`alipay-spike.${key}`),
  });
}
