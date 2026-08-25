import { mobileApi } from "../api/mobileApi.ts";
import { mobileApiConfiguration } from "../config/mobileRuntime.ts";
import { createPublicCatalogRepository } from "./publicCatalogRepository.ts";

export const publicCatalog = createPublicCatalogRepository(mobileApi, {
  publicAssetOrigin: mobileApiConfiguration.status === "configured"
    ? new URL(mobileApiConfiguration.baseUrl).origin
    : undefined,
});
