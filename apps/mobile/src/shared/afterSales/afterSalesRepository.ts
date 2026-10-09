import { createAfterSaleClient } from "../../../../../clients/after-sales/client.ts";
import { createAfterSaleApplicationController } from "../../../../../clients/after-sales/controller.ts";
import type { MobileApiClient, MobileApiRequestOptions } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { createSessionBoundIdempotencyKey, type MobileMutationOperation } from "../../platform/network/idempotencyKey.ts";

/** Explicit order + verified session binding. Construction never submits or starts a network request. */
export function createMobileAfterSaleApplication(client: MobileApiClient, orderId: string, binding: string, currentBinding: () => string | null) {
  const isCurrent = () => binding.length >= 16 && currentBinding() === binding;
  const check = () => { if (!isCurrent()) throw new MobileApiError({ kind: "authentication", code: "AFTER_SALE_SESSION_CHANGED", message: "账号或页面已变化，请重新打开售后。" }); };
  const options = (): MobileApiRequestOptions => ({ auth: "required", replayPolicy: "never", expectedSessionBinding: binding, assertSessionBinding: check });
  const repository = createAfterSaleClient({
    async read(path) { check(); const value = await client.request<unknown>(path, options()); check(); return value; },
    async write(path, body, key) { check(); const value = await client.requestWithMetadata<unknown>(path, { ...options(), method: "POST", idempotencyKey: key, body }); check(); return value; },
    async upload(path, bytes, contentType, fileName, key) { check(); const value = await client.requestWithMetadata<unknown>(path, { ...options(), method: "POST", idempotencyKey: key, binaryUpload: { bytes, contentType, fileName } }); check(); return value; },
  }, orderId, isCurrent);
  return createAfterSaleApplicationController(repository, { isCurrent, createKey: (purpose: MobileMutationOperation = "after-sale-create") => createSessionBoundIdempotencyKey(binding, purpose) });
}
