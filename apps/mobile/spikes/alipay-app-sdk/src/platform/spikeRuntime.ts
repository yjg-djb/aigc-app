import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { resolveSpikeConfiguration } from "../../configuration.cjs";
import publicInput from "../../spike.public.json";
import { createMobileOidcAdapter } from "../../../../src/platform/auth/mobileOidcAdapter.ts";
import { createRegistrationCredentialStore } from "./registrationCredentialStore.ts";
import { resolveMobileOidcConfiguration } from "../../../../src/platform/auth/oidcContract.ts";
import { createMobileApiClient } from "../../../../src/platform/network/apiClient.ts";
import { resolveMobileApiConfiguration } from "../../../../src/shared/config/mobileRuntime.ts";

export const spikeConfiguration = resolveSpikeConfiguration(publicInput);
const scope = spikeConfiguration;
const base = resolveMobileOidcConfiguration({ issuer: scope.oidcIssuer ?? undefined });
const configuration = base.status === "configured" && scope.oidcRegistrationVerified
  ? { ...base, clientId: scope.clientId, redirectUri: scope.redirectUri }
  : { status: "unavailable" as const, reason: "configuration-missing" as const, message: "支付测试 App 的独立登录回调尚未完成登记。" };
const registration = JSON.stringify([scope.applicationId, scope.apiBaseUrl, scope.oidcIssuer, scope.clientId, scope.redirectUri]);
const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const credentials = createRegistrationCredentialStore({
  getItemAsync: key => SecureStore.getItemAsync(key, secureOptions),
  setItemAsync: (key, value) => SecureStore.setItemAsync(key, value, secureOptions),
  deleteItemAsync: key => SecureStore.deleteItemAsync(key, secureOptions),
}, registration);
export const spikeSession = createMobileOidcAdapter(configuration, { ...credentials, isCredentialStoreAvailable: () => SecureStore.isAvailableAsync() });
export const spikeApi = createMobileApiClient({
  configuration: resolveMobileApiConfiguration({ apiBaseUrl: scope.apiBaseUrl ?? undefined }),
  metadata: { platform: Platform.OS === "ios" ? "ios" : Platform.OS === "android" ? "android" : "unknown", version: "0.1.0-alipay-spike" }, sessionProvider: spikeSession,
});
