import type { MobileOidcConfiguration } from "./oidcContract.ts";
import type { createCredentialSessionStore } from "./credentialSessionStore.ts";

/** Composition-only registration. The consumer app keeps its fixed approved registration. */
export type OidcAdapterConfiguration = Exclude<MobileOidcConfiguration, { status: "configured" }> | (
  Omit<Extract<MobileOidcConfiguration, { status: "configured" }>, "clientId" | "redirectUri"> & {
    readonly clientId: string;
    readonly redirectUri: string;
  }
);
export type OidcCredentialStore = ReturnType<typeof createCredentialSessionStore> & {
  isCredentialStoreAvailable(): Promise<boolean>;
};
