import { type Dispatch, type SetStateAction, useCallback } from "react";

import type { CartLineState } from "../domain/cart";
import type { ProductItem } from "../domain/catalog";
import {
  buildCheckoutOrderRequest,
  purchasedCartLineKeys,
  validateCheckoutSubmission,
  type CheckoutPaymentMethod,
} from "../domain/checkoutSubmission";
import { createOrder } from "../services/api";
import type { CheckoutPreflight } from "../services/api";
import {
  describeApiError,
  isApiMutationOutcomeUncertain,
} from "../services/api/errors";
import { apiOrderToDisplayOrder, type DisplayOrder } from "../utils/commerce";

type UseCheckoutSubmissionOptions = {
  catalogProducts: ProductItem[];
  cloudModeEnabled: boolean;
  hasCloudIdentity: boolean;
  onOrderCompleted: (order: DisplayOrder) => void;
  setCartLines: Dispatch<SetStateAction<CartLineState[]>>;
  setOrders: Dispatch<SetStateAction<DisplayOrder[]>>;
  showNotice: (message: string) => void;
};

export function useCheckoutSubmission({
  catalogProducts,
  cloudModeEnabled,
  hasCloudIdentity,
  onOrderCompleted,
  setCartLines,
  setOrders,
  showNotice,
}: UseCheckoutSubmissionOptions) {
  const completeCheckout = useCallback(async (
    localOrder: DisplayOrder,
    items: ProductItem[],
    addressId: string,
    paymentMethod: CheckoutPaymentMethod,
    idempotencyKey: string,
    preflight: CheckoutPreflight | null,
  ) => {
    const validation = validateCheckoutSubmission(
      items,
      cloudModeEnabled,
      hasCloudIdentity,
    );
    if (!validation.valid) {
      showNotice(validation.message);
      return false;
    }

    let completedOrder = localOrder;
    let successMessage = "已创建本机演示订单";
    if (cloudModeEnabled) {
      if (!preflight?.ready) {
        showNotice("结算信息尚未通过服务端核验，请刷新后重试");
        return false;
      }
      try {
        const created = await createOrder(buildCheckoutOrderRequest(
          validation.remoteItems,
          addressId,
          paymentMethod,
          idempotencyKey,
          preflight,
        ));
        completedOrder = apiOrderToDisplayOrder(created, catalogProducts);
        successMessage = "订单已提交并同步，当前状态为待支付";
      } catch (caught) {
        const failure = describeApiError(caught, "订单提交失败，请稍后重试");
        showNotice(
          isApiMutationOutcomeUncertain(failure) && failure.recoveryAction === "retry"
            ? `${failure.message}；再次提交会核对原订单，不会重复下单`
            : failure.message,
        );
        return false;
      }
    }

    setOrders(existing => [
      completedOrder,
      ...existing.filter(item => item.id !== completedOrder.id),
    ]);
    const purchasedKeys = purchasedCartLineKeys(items);
    setCartLines(lines => lines.filter(line => !purchasedKeys.has(line.key)));
    showNotice(successMessage);
    onOrderCompleted(completedOrder);
    return true;
  }, [
    catalogProducts,
    cloudModeEnabled,
    hasCloudIdentity,
    onOrderCompleted,
    setCartLines,
    setOrders,
    showNotice,
  ]);

  return { completeCheckout };
}
