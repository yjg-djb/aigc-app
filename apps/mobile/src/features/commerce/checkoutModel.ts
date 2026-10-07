import type { DirectPurchaseSelection } from "../../shared/commerce/directPurchase.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { orderAuthorityFollows, sameCheckoutValue } from "../../shared/commerce/commerceOrderAuthority.ts";
import { captureCommerceSnapshot, checkoutMoneyMinor } from "../../shared/commerce/commerceSnapshot.ts";
import type {
  CommerceAddress,
  CommerceCartItem,
  CommerceCartSnapshot,
  CommerceCheckoutInput,
  CommerceCheckoutPreflight,
  CommerceOrder,
} from "../../shared/commerce/commerceTypes.ts";

export type CommerceCheckoutSnapshot = {
  readonly address: CommerceAddress;
  readonly cartItems: readonly CommerceCartItem[];
  readonly cartVersion: string | null;
  readonly input: CommerceCheckoutInput;
};

function conflict(code: string, message: string): MobileApiError {
  return new MobileApiError({ kind: "server", code, message, status: 409 });
}

export function createCheckoutSnapshot(
  cart: CommerceCartSnapshot,
  address: CommerceAddress,
  selectedPriceVersionIds: ReadonlySet<string>,
): CommerceCheckoutSnapshot {
  const cartItems = cart.items;
  if (!cartItems.length) throw conflict("CHECKOUT_CART_EMPTY", "购物车为空，无法发起结算预检。");
  if (selectedPriceVersionIds.size !== cartItems.length || cartItems.some((item) => !selectedPriceVersionIds.has(item.id))) {
    throw conflict("CHECKOUT_PRICE_VERSION_SELECTION_REQUIRED", "请逐条确认购物车内每件商品的价格版本。");
  }
  const input: CommerceCheckoutInput = {
    addressId: address.id,
    expectedCartVersion: cart.version,
    items: cartItems.map((item) => {
      if (!item.product?.priceVersion) {
        throw conflict("CHECKOUT_PRICE_VERSION_UNAVAILABLE", "商品价格版本暂不可用，请重新读取购物车。");
      }
      return {
        productId: item.productId,
        variantId: item.variantId,
        quantity: item.quantity,
        expectedPriceVersion: item.product.priceVersion,
        customization: item.customization,
      };
    }),
  };
  return captureCommerceSnapshot({ address, cartItems: [...cartItems], cartVersion: cart.version, input });
}

export function createDirectCheckoutSnapshot(selection: DirectPurchaseSelection, address: CommerceAddress): CommerceCheckoutSnapshot {
  return captureCommerceSnapshot({ address, cartItems: [], cartVersion: null, input: {
    source: "direct", expectedCartVersion: null, addressId: address.id,
    items: [{ productId: selection.productId, variantId: selection.variantId, quantity: selection.quantity,
      expectedPriceVersion: selection.expectedPriceVersion, customization: {} }],
  } });
}

export function assertCheckoutAuthority(
  snapshot: CommerceCheckoutSnapshot,
  currentCart: CommerceCartSnapshot | null,
  currentAddresses: readonly CommerceAddress[],
): void {
  if (snapshot.input.source !== "direct" && (!currentCart || currentCart.version !== snapshot.cartVersion)) {
    throw conflict("CHECKOUT_CART_VERSION_CONFLICT", "购物车版本已经变化，请重新选择价格版本并预检。");
  }
  const address = currentAddresses.find((item) => item.id === snapshot.address.id);
  if (!address || address.updatedAt !== snapshot.address.updatedAt) {
    throw conflict("CHECKOUT_ADDRESS_VERSION_CONFLICT", "收货地址已经变化，请重新选择后预检。");
  }
}

export function assertCheckoutPreflight(
  snapshot: CommerceCheckoutSnapshot,
  preflight: CommerceCheckoutPreflight,
): void {
  if (!preflight.ready) return;
  if (preflight.cartVersion !== snapshot.cartVersion) {
    throw new MobileApiError({ kind: "protocol", code: "CHECKOUT_PREFLIGHT_CART_VERSION_MISMATCH", message: "预检回执的购物车版本与已选择版本不一致，已停止创建订单。" });
  }
  if (preflight.lines.length !== snapshot.input.items.length) {
    throw new MobileApiError({ kind: "protocol", code: "CHECKOUT_PREFLIGHT_LINE_MISMATCH", message: "预检行数与购物车快照不一致，已停止创建订单。" });
  }
  const selections = new Set<string>(), lineKeys = new Set<string>();
  let subtotal = 0, shippingFee = 0;
  for (const input of snapshot.input.items) {
    const selection = `${input.productId}:${input.variantId ?? "base"}`;
    if (selections.has(selection)) throw conflict("CHECKOUT_DUPLICATE_LINE", "同一商品规格不能重复预检。");
    selections.add(selection);
    const line = preflight.lines.find((item) => item.productId === input.productId && item.variantId === (input.variantId ?? null));
    if (!line || line.status !== "ready" || line.quantity !== input.quantity || line.priceVersion !== input.expectedPriceVersion) {
      throw new MobileApiError({ kind: "protocol", code: "CHECKOUT_PREFLIGHT_VERSION_MISMATCH", message: "预检回执与已选择的商品或价格版本不一致，已停止创建订单。" });
    }
    const unit = checkoutMoneyMinor(line.unitPrice), total = checkoutMoneyMinor(line.lineTotal), shipping = checkoutMoneyMinor(line.shippingFee);
    if (lineKeys.has(line.key) || unit === null || total === null || shipping === null || unit * line.quantity !== total) {
      throw new MobileApiError({ kind: "protocol", code: "CHECKOUT_PREFLIGHT_AMOUNT_MISMATCH", message: "预检商品金额明细不一致，已停止创建订单。" });
    }
    lineKeys.add(line.key); subtotal += total; shippingFee += shipping;
  }
  if (!Number.isSafeInteger(subtotal + shippingFee) || checkoutMoneyMinor(preflight.subtotal) !== subtotal
    || checkoutMoneyMinor(preflight.shippingFee) !== shippingFee || checkoutMoneyMinor(preflight.total) !== subtotal + shippingFee) {
    throw new MobileApiError({ kind: "protocol", code: "CHECKOUT_PREFLIGHT_AMOUNT_MISMATCH", message: "预检金额合计不一致，已停止创建订单。" });
  }
}

function addressMatches(snapshot: CommerceAddress, order: CommerceOrder): boolean {
  const address = order.address;
  return Boolean(address)
    && address!.recipient === snapshot.recipient
    && address!.phone === snapshot.phone
    && address!.province === snapshot.province
    && address!.city === snapshot.city
    && address!.district === snapshot.district
    && address!.detail === snapshot.detail;
}

export function assertAuthoritativeOrder(
  snapshot: CommerceCheckoutSnapshot,
  preflight: CommerceCheckoutPreflight,
  receiptOrder: CommerceOrder,
  authoritativeOrder: CommerceOrder,
): void {
  const receiptMatches = orderAuthorityFollows(receiptOrder, authoritativeOrder);
  const sameAmount = (left: number, right: number) => checkoutMoneyMinor(left) !== null && checkoutMoneyMinor(left) === checkoutMoneyMinor(right);
  const amountMatches = authoritativeOrder.currency === preflight.currency
    && sameAmount(authoritativeOrder.subtotal, preflight.subtotal)
    && sameAmount(authoritativeOrder.shippingFee, preflight.shippingFee)
    && sameAmount(authoritativeOrder.total, preflight.total)
    && authoritativeOrder.discount === 0;
  const itemsMatch = authoritativeOrder.items.length === snapshot.input.items.length
    && snapshot.input.items.every((input) => authoritativeOrder.items.some((item) => (
      item.productId === input.productId
      && item.variantId === (input.variantId ?? null)
      && item.quantity === input.quantity
      && item.priceVersion === input.expectedPriceVersion
      && sameCheckoutValue(item.customization, input.customization ?? {})
      && preflight.lines.some(line => line.productId === item.productId && line.variantId === item.variantId
        && line.unitPrice !== null && line.lineTotal !== null && sameAmount(item.unitPrice, line.unitPrice) && sameAmount(item.lineTotal, line.lineTotal))
    )));
  if (
    !receiptMatches
    || !amountMatches
    || !itemsMatch
    || !addressMatches(snapshot.address, authoritativeOrder)
    || authoritativeOrder.note !== (snapshot.input.note?.trim() ?? "")
  ) {
    throw new MobileApiError({
      kind: "protocol",
      code: "CHECKOUT_ORDER_AUTHORITY_MISMATCH",
      message: "订单回执与服务端权威重读不一致，当前结果尚未确认。",
    });
  }
}

export function assertRecoveredAuthoritativeOrder(
  receiptOrder: CommerceOrder,
  authoritativeOrder: CommerceOrder,
): void {
  if (!orderAuthorityFollows(receiptOrder, authoritativeOrder)) {
    throw new MobileApiError({
      kind: "protocol",
      code: "CHECKOUT_RECOVERY_AUTHORITY_MISMATCH",
      message: "恢复回执与服务端权威订单不一致，已停止确认并保留同一提交标识。",
    });
  }
}
