import { mobileApi } from "../api/mobileApi.ts";
import { mobileApiConfiguration } from "../config/mobileRuntime.ts";
import { createCommerceRepository } from "./commerceRepository.ts";

export const commerceRepository = createCommerceRepository(mobileApi, {
  publicAssetOrigin: mobileApiConfiguration.status === "configured"
    ? new URL(mobileApiConfiguration.baseUrl).origin
    : undefined,
});
