import { Platform } from "react-native";

import type { MobileApiSessionProvider } from "../../platform/auth/sessionContract.ts";
import { createMobileApiClient, type MobileApiClient } from "../../platform/network/apiClient.ts";
import { mobileApiConfiguration } from "../config/mobileRuntime.ts";

const metadata = {
  platform: Platform.OS === "android" || Platform.OS === "ios" || Platform.OS === "web" ? Platform.OS : "unknown",
  version: "0.1.0",
} as const;

let configuredClient: MobileApiClient = createMobileApiClient({ configuration: mobileApiConfiguration, metadata });

export function registerMobileApiSessionProvider(provider: MobileApiSessionProvider | null): void {
  configuredClient = createMobileApiClient({
    configuration: mobileApiConfiguration,
    metadata,
    ...(provider ? { sessionProvider: provider } : {}),
  });
}

export const mobileApi: MobileApiClient = {
  request(path, options) {
    return configuredClient.request(path, options);
  },
  requestWithMetadata(path, options) {
    return configuredClient.requestWithMetadata(path, options);
  },
};
