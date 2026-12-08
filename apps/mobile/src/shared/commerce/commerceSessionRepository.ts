import type { MobileApiClient, MobileApiRequestOptions } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { createCommerceRepository, type CommerceRepository, type CreateCommerceRepositoryOptions } from "./commerceRepository.ts";

export type CommerceReadRepository = Pick<CommerceRepository, "listAddresses" | "listCartSnapshot" | "listOrderPage" | "getOrder">;
export type CommerceMutationRepository = Pick<CommerceRepository, "listAddresses" | "listCartSnapshot" | "createAddress" | "updateAddress" | "deleteAddress" | "addCartItem" | "updateCartItem" | "removeCartItem">;
export type CommerceCheckoutRepository = Pick<CommerceRepository, "listAddresses" | "listCartSnapshot" | "preflightWithMetadata" | "getCurrentOrderSubmissionIntent" | "prepareOrderSubmissionIntent" | "commitOrderSubmissionIntent" | "consumeOrderSubmissionIntent" | "getOrder">;

/** Narrow read capability with a fence at token acquisition, actual send, response and every follow-up leg. */
export function createSessionBoundCommerceReadRepository(
  client: MobileApiClient, binding: string, currentBinding: () => string | null, configuration: CreateCommerceRepositoryOptions = {},
): CommerceReadRepository {
  const repository = createCommerceRepository(sessionClient(client, binding, currentBinding, true), configuration);
  return { listAddresses: repository.listAddresses, listCartSnapshot: repository.listCartSnapshot,
    listOrderPage: repository.listOrderPage, getOrder: repository.getOrder };
}

export type CommerceReceiptRepository = Pick<CommerceRepository, "confirmReceipt">;
export type CommerceOrderCancelRepository = Pick<CommerceRepository, "cancelOrder">;

/** Write-only buyer receipt capability bound to one account session (fenced like the other commerce writes). */
export function createSessionBoundCommerceReceiptRepository(
  client: MobileApiClient, binding: string, currentBinding: () => string | null, configuration: CreateCommerceRepositoryOptions = {},
): CommerceReceiptRepository {
  const repository = createCommerceRepository(sessionClient(client, binding, currentBinding, false), configuration);
  return { confirmReceipt: repository.confirmReceipt };
}

/** Write-only buyer unpaid-order cancellation capability bound to one account session. */
export function createSessionBoundCommerceOrderCancelRepository(
  client: MobileApiClient, binding: string, currentBinding: () => string | null, configuration: CreateCommerceRepositoryOptions = {},
): CommerceOrderCancelRepository {
  const repository = createCommerceRepository(sessionClient(client, binding, currentBinding, false), configuration);
  return { cancelOrder: repository.cancelOrder };
}

export function createSessionBoundCommerceMutationRepository(
  client: MobileApiClient, binding: string, currentBinding: () => string | null, configuration: CreateCommerceRepositoryOptions = {},
): CommerceMutationRepository {
  const repository = createCommerceRepository(sessionClient(client, binding, currentBinding, false), configuration);
  return { listAddresses: repository.listAddresses, listCartSnapshot: repository.listCartSnapshot,
    createAddress: repository.createAddress, updateAddress: repository.updateAddress, deleteAddress: repository.deleteAddress,
    addCartItem: repository.addCartItem, updateCartItem: repository.updateCartItem, removeCartItem: repository.removeCartItem };
}

export function createSessionBoundCommerceCheckoutRepository(
  client: MobileApiClient, binding: string, currentBinding: () => string | null, configuration: CreateCommerceRepositoryOptions = {},
): CommerceCheckoutRepository {
  const repository = createCommerceRepository(sessionClient(client, binding, currentBinding, false), configuration);
  return { listAddresses: repository.listAddresses, listCartSnapshot: repository.listCartSnapshot,
    preflightWithMetadata: repository.preflightWithMetadata, prepareOrderSubmissionIntent: repository.prepareOrderSubmissionIntent,
    commitOrderSubmissionIntent: repository.commitOrderSubmissionIntent, consumeOrderSubmissionIntent: repository.consumeOrderSubmissionIntent,
    getOrder: repository.getOrder,
    async getCurrentOrderSubmissionIntent(sessionBindingId) {
      const intent = await repository.getCurrentOrderSubmissionIntent(sessionBindingId);
      if (intent && (intent.sessionBindingId !== sessionBindingId.trim().toLowerCase()
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(intent.idempotencyKey)
        || intent.status === "consumed")) throw new MobileApiError({ kind: "protocol", code: "CHECKOUT_RECOVERY_INTENT_BINDING_INVALID", message: "恢复记录与当前结算会话不一致，请重新读取。" });
      return intent;
    },
  };
}

function sessionClient(client: MobileApiClient, binding: string, currentBinding: () => string | null, readOnly: boolean): MobileApiClient {
  function assertSession() {
    if (binding.length < 16 || currentBinding() !== binding) throw new MobileApiError({ kind: "authentication", code: readOnly ? "COMMERCE_READ_SESSION_CHANGED" : "COMMERCE_MUTATION_SESSION_CHANGED", message: "账号状态已变化，请重新验证后查看交易记录。" });
  }
  function options(value?: MobileApiRequestOptions): MobileApiRequestOptions {
    if (readOnly && value?.method && value.method !== "GET") throw new MobileApiError({ kind: "configuration", code: "COMMERCE_READ_ONLY", message: "该入口仅用于读取交易记录。" });
    return { ...value, auth: "required", expectedSessionBinding: binding, assertSessionBinding: () => { assertSession(); value?.assertSessionBinding?.(); } };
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
