import type { MobileApiClient, MobileApiRequestOptions } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { createCommerceRepository, type CommerceRepository, type CreateCommerceRepositoryOptions } from "./commerceRepository.ts";

export type CommerceReadRepository = Pick<CommerceRepository, "listAddresses" | "listCartSnapshot" | "listOrderPage" | "getOrder">;

/** Narrow read capability with a fence at token acquisition, actual send, response and every follow-up leg. */
export function createSessionBoundCommerceReadRepository(
  client: MobileApiClient, binding: string, currentBinding: () => string | null, configuration: CreateCommerceRepositoryOptions = {},
): CommerceReadRepository {
  function assertSession() {
    if (binding.length < 16 || currentBinding() !== binding) throw new MobileApiError({ kind: "authentication", code: "COMMERCE_READ_SESSION_CHANGED", message: "账号状态已变化，请重新验证后读取交易记录。" });
  }
  function options(value?: MobileApiRequestOptions): MobileApiRequestOptions {
    if (value?.method && value.method !== "GET") throw new MobileApiError({ kind: "configuration", code: "COMMERCE_READ_ONLY", message: "该入口仅用于读取交易记录。" });
    return { ...value, auth: "required", assertSessionBinding: () => { assertSession(); value?.assertSessionBinding?.(); } };
  }
  const repository = createCommerceRepository({
    async request<T>(path: string, value?: MobileApiRequestOptions) {
      assertSession(); const result = await client.request<T>(path, options(value)); assertSession(); return result;
    },
    async requestWithMetadata<T>(path: string, value?: MobileApiRequestOptions) {
      assertSession(); const result = await client.requestWithMetadata<T>(path, options(value)); assertSession(); return result;
    },
  }, configuration);
  return { listAddresses: repository.listAddresses, listCartSnapshot: repository.listCartSnapshot,
    listOrderPage: repository.listOrderPage, getOrder: repository.getOrder };
}
