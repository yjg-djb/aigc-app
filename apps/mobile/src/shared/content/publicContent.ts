import { mobileApi } from "../api/mobileApi.ts";
import { mobileApiConfiguration } from "../config/mobileRuntime.ts";
import { createPublicContentRepository } from "./publicContentRepository.ts";

export const publicContent = createPublicContentRepository(mobileApi, {
  publicAssetOrigin: mobileApiConfiguration.status === "configured"
    ? new URL(mobileApiConfiguration.baseUrl).origin
    : undefined,
});
