import type { MobileApiClient, MobileApiRequestOptions } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { createCommerceRepository, type CommerceRepository, type CreateCommerceRepositoryOptions } from "./commerceRepository.ts";

export type CommerceReadRepository = Pick<CommerceRepository, "listAddresses" | "listCartSnapshot" | "listOrderPage" | "getOrder">;
export type CommerceMutationRepository = Pick<CommerceRepository, "listAddresses" | "listCartSnapshot" | "createAddress" | "updateAddress" | "deleteAddress" | "addCartItem" | "updateCartItem" | "removeCartItem">;

/** Narrow read capability with a fence at token acquisition, actual send, response and every follow-up leg. */
export function createSessionBoundCommerceReadRepository(
  client: MobileApiClient, binding: string, currentBinding: () => string | null, configuration: CreateCommerceRepositoryOptions = {},
): CommerceReadRepository {
  const repository = createCommerceRepository(sessionClient(client, binding, currentBinding, true), configuration);
  return { listAddresses: repository.listAddresses, listCartSnapshot: repository.listCartSnapshot,
    listOrderPage: repository.listOrderPage, getOrder: repository.getOrder };
}

export function createSessionBoundCommerceMutationRepository(
  client: MobileApiClient, binding: string, currentBinding: () => string | null, configuration: CreateCommerceRepositoryOptions = {},
): CommerceMutationRepository {
  const repository = createCommerceRepository(sessionClient(client, binding, currentBinding, false), configuration);
  return { listAddresses: repository.listAddresses, listCartSnapshot: repository.listCartSnapshot,
    createAddress: repository.createAddress, updateAddress: repository.updateAddress, deleteAddress: repository.deleteAddress,
    addCartItem: repository.addCartItem, updateCartItem: repository.updateCartItem, removeCartItem: repository.removeCartItem };
}

function sessionClient(client: MobileApiClient, binding: string, currentBinding: () => string | null, readOnly: boolean): MobileApiClient {
  function assertSession() {
    if (binding.length < 16 || currentBinding() !== binding) throw new MobileApiError({ kind: "authentication", code: readOnly ? "COMMERCE_READ_SESSION_CHANGED" : "COMMERCE_MUTATION_SESSION_CHANGED", message: "账号状态已变化，请重新验证后查看交易记录。" });
  }
  function options(value?: MobileApiRequestOptions): MobileApiRequestOptions {
    if (readOnly && value?.method && value.method !== "GET") throw new MobileApiError({ kind: "configuration", code: "COMMERCE_READ_ONLY", message: "该入口仅用于读取交易记录。" });
    return { ...value, auth: "required", assertSessionBinding: () => { assertSession(); value?.assertSessionBinding?.(); } };
  }
  return {
    async request<T>(path: string, value?: MobileApiRequestOptions) {
      assertSession(); const result = await client.request<T>(path, options(value)); assertSession(); return result;
    },
    async requestWithMetadata<T>(path: string, value?: MobileApiRequestOptions) {
      assertSession(); const result = await client.requestWithMetadata<T>(path, options(value)); assertSession(); return result;
    },
  };
}
