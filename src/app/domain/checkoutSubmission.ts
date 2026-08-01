import { cartLineKey } from "./cart";
import type { ProductItem } from "./catalog";
import type { CheckoutPreflight } from "../services/api/types";

export type CheckoutPaymentMethod = "wechat" | "alipay";
export type RemoteCheckoutItem = ProductItem & { remoteId: string };

export const CHECKOUT_MESSAGES = {
  cartIssue: "购物车中有失效规格或库存不足，请先处理",
  missingVariant: "订单中有商品尚未选择规格，请返回商品详情选择",
  authRequired: "登录状态已失效，请重新登录后提交订单",
  unavailableProduct: "订单中包含尚未上架的演示商品，暂时无法提交",
} as const;

export type CheckoutOrderRequest = {
  items: Array<{
    product_id: string;
    variant_id?: string;
    quantity: number;
    expected_price_version: string;
    customization: Record<string, string | undefined>;
  }>;
  addressId: string;
  idempotencyKey: string;
  note: string;
};

export type CheckoutValidation =
  | { valid: true; remoteItems: RemoteCheckoutItem[] }
  | { valid: false; message: string };

export function validateCheckoutSubmission(
  items: readonly ProductItem[],
  cloudModeEnabled: boolean,
  hasCloudIdentity: boolean,
): CheckoutValidation {
  if (items.some(item => item.cartIssue)) {
    return { valid: false, message: CHECKOUT_MESSAGES.cartIssue };
  }
  if (items.some(item => item.variants?.length && !item.selectedVariant)) {
    return { valid: false, message: CHECKOUT_MESSAGES.missingVariant };
  }

  const remoteItems = items.filter((item): item is RemoteCheckoutItem => Boolean(item.remoteId));
  if (cloudModeEnabled && !hasCloudIdentity) {
    return { valid: false, message: CHECKOUT_MESSAGES.authRequired };
  }
  if (cloudModeEnabled && (remoteItems.length !== items.length || remoteItems.length === 0)) {
    return { valid: false, message: CHECKOUT_MESSAGES.unavailableProduct };
  }
  return { valid: true, remoteItems };
}

export function buildCheckoutOrderRequest(
  items: readonly RemoteCheckoutItem[],
  addressId: string,
  paymentMethod: CheckoutPaymentMethod,
  idempotencyKey: string,
  preflight: CheckoutPreflight,
): CheckoutOrderRequest {
  return {
    items: items.map(item => {
      const lineKey = checkoutPreflightLineKey(item);
      const checkedLine = preflight.lines.find(line => line.line_key === lineKey);
      if (!checkedLine?.price_version || checkedLine.status !== "ready") {
        throw new Error("结算预检已失效，请重新核验商品");
      }
      return {
        product_id: item.remoteId,
        variant_id: item.selectedVariant?.id,
        quantity: item.quantity ?? 1,
        expected_price_version:checkedLine.price_version,
        customization: {
          material: item.material,
          size: item.size,
          variant_name: item.selectedVariant?.name,
          ...(item.selectedVariant?.attributes || {}),
        },
      };
    }),
    addressId,
    idempotencyKey,
    note: `支付偏好：${paymentMethod === "wechat" ? "微信支付" : "支付宝"}`,
  };
}

export function checkoutPreflightLineKey(item: Pick<ProductItem, "cartLineId" | "remoteId" | "selectedVariant">) {
  return item.cartLineId ?? `${item.remoteId || "local"}:${item.selectedVariant?.id || "base"}`;
}

export function purchasedCartLineKeys(items: readonly ProductItem[]) {
  return new Set(items.map(item => (
    item.cartLineId ?? cartLineKey(item.id, item.selectedVariant?.id)
  )));
}
