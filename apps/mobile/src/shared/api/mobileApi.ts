import { Platform } from "react-native";

import type { MobileApiSessionProvider } from "../../platform/auth/sessionContract.ts";
import { createMobileApiClient, type MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { mobileApiConfiguration } from "../config/mobileRuntime.ts";

const metadata = {
  platform: Platform.OS === "android" || Platform.OS === "ios" || Platform.OS === "web" ? Platform.OS : "unknown",
  version: "0.1.0",
} as const;

let privateImageTransport: typeof fetch | null = null;
/** Native transport is installed by the app composition root, separate from shared contracts. */
export function registerPrivateImageTransport(transport: typeof fetch): void { privateImageTransport = transport; }
const privateImageFetch: typeof fetch = (input, init) => {
  if (!privateImageTransport) throw new MobileApiError({ kind: "configuration", code: "PRIVATE_IMAGE_TRANSPORT_UNAVAILABLE", message: "当前构建尚未配置私有图片读取。" });
  return privateImageTransport(input, init);
};
let configuredClient: MobileApiClient = createMobileApiClient({ configuration: mobileApiConfiguration, metadata, privateImageFetchImplementation: privateImageFetch });

export function registerMobileApiSessionProvider(provider: MobileApiSessionProvider | null): void {
  configuredClient = createMobileApiClient({
    configuration: mobileApiConfiguration,
    metadata,
    privateImageFetchImplementation: privateImageFetch,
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
