import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import {
  decodeCommerceAddress,
  decodeCommerceAddressList,
  decodeCommerceCart,
  decodeCommerceCartItem,
  decodeCommerceOrder,
  decodeCommerceOrders,
  decodeCommercePreflight,
  decodeMutationResult,
} from "./commerceDecoder.ts";
import type {
  CommerceAddress,
  CommerceAddressInput,
  CommerceCartInput,
  CommerceCartItem,
  CommerceCheckoutInput,
  CommerceCheckoutPreflight,
  CommerceOrder,
} from "./commerceTypes.ts";
import { normalizePublicAssetOrigin, normalizePublicAssetUrl } from "../api/publicAssetUrl.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export interface CommerceRepository {
  listAddresses(): Promise<readonly CommerceAddress[]>;
  createAddress(input: CommerceAddressInput): Promise<CommerceAddress>;
  updateAddress(addressId: string, input: CommerceAddressInput): Promise<CommerceAddress>;
  deleteAddress(addressId: string): Promise<void>;
  listCart(): Promise<readonly CommerceCartItem[]>;
  addCartItem(input: CommerceCartInput): Promise<CommerceCartItem>;
  updateCartItem(itemId: string, input: Pick<CommerceCartInput, "quantity" | "customization">): Promise<CommerceCartItem>;
  removeCartItem(itemId: string): Promise<void>;
  preflight(input: CommerceCheckoutInput): Promise<CommerceCheckoutPreflight>;
  createOrder(input: CommerceCheckoutInput, idempotencyKey: string): Promise<CommerceOrder>;
  listOrders(): Promise<readonly CommerceOrder[]>;
  getOrder(orderId: string): Promise<CommerceOrder>;
}

export type CreateCommerceRepositoryOptions = {
  readonly publicAssetOrigin?: string;
};

function configurationError(code: string, message: string): MobileApiError {
  return new MobileApiError({ kind: "configuration", code, message });
}

function uuid(value: string, label: string): string {
  const normalized = value.trim().toLowerCase();
  if (!UUID.test(normalized)) throw configurationError("INVALID_RESOURCE_ID", `${label}标识无效。`);
  return normalized;
}

function quantity(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > 99) {
    throw configurationError("CHECKOUT_QUANTITY_INVALID", "商品数量必须在 1 到 99 之间。");
  }
  return value;
}

function plainRecord(value: Readonly<Record<string, unknown>> | undefined, label: string): Readonly<Record<string, unknown>> {
  const source: unknown = value ?? {};
  if (source === null || typeof source !== "object" || Array.isArray(source)) {
    throw configurationError("COMMERCE_INPUT_INVALID", `${label}格式无效。`);
  }
  try {
    if (JSON.stringify(source).length > 12_000) {
      throw configurationError("CHECKOUT_CUSTOMIZATION_TOO_LARGE", "单件商品的定制信息过长。");
    }
  } catch (error) {
    if (error instanceof MobileApiError) throw error;
    throw configurationError("COMMERCE_INPUT_INVALID", `${label}无法序列化。`);
  }
  return source as Readonly<Record<string, unknown>>;
}

function addressBody(input: CommerceAddressInput): Readonly<Record<string, unknown>> {
  const recipient = input.recipient.trim();
  const phone = input.phone.trim();
  const detail = input.detail.trim();
  if (!recipient || !phone || !detail || recipient.length > 80 || phone.length > 40 || detail.length > 300) {
    throw configurationError("ADDRESS_INPUT_INVALID", "请完整填写有效的收货人、手机号和详细地址。");
  }
  for (const [label, value] of [["省份", input.province], ["城市", input.city], ["区县", input.district]] as const) {
    if (value.trim().length > 80) throw configurationError("ADDRESS_INPUT_INVALID", `${label}信息过长。`);
  }
  return {
    recipient,
    phone,
    province: input.province.trim(),
    city: input.city.trim(),
    district: input.district.trim(),
    detail,
    isDefault: input.isDefault,
  };
}

function cartBody(input: CommerceCartInput): Readonly<Record<string, unknown>> {
  return {
    productId: uuid(input.productId, "商品"),
    variantId: input.variantId ? uuid(input.variantId, "规格") : null,
    quantity: quantity(input.quantity),
    customization: plainRecord(input.customization, "定制信息"),
  };
}

function checkoutBody(input: CommerceCheckoutInput): Readonly<Record<string, unknown>> {
  if (input.items.length < 1 || input.items.length > 50) {
    throw configurationError("CHECKOUT_ITEMS_INVALID", "结算商品数量无效。");
  }
  const seen = new Set<string>();
  const items = input.items.map((line) => {
    const productId = uuid(line.productId, "商品");
    const variantId = line.variantId ? uuid(line.variantId, "规格") : null;
    const key = `${productId}:${variantId ?? "base"}`;
    if (seen.has(key)) throw configurationError("CHECKOUT_DUPLICATE_LINE", "同一商品规格不能重复提交。");
    seen.add(key);
    return {
      product_id: productId,
      variant_id: variantId,
      quantity: quantity(line.quantity),
      expected_price_version: uuid(line.expectedPriceVersion, "价格版本"),
      customization: plainRecord(line.customization, "定制信息"),
    };
  });
  const note = input.note?.trim() ?? "";
  if (note.length > 500) throw configurationError("COMMERCE_INPUT_INVALID", "订单备注不能超过 500 个字符。");
  return { items, addressId: uuid(input.addressId, "地址"), note };
}

function assertNewOrderState(order: CommerceOrder): CommerceOrder {
  if (order.status !== "pending_payment" || order.paymentStatus !== "unpaid") {
    throw new MobileApiError({
      kind: "protocol",
      code: "UNEXPECTED_NEW_ORDER_STATE",
      message: "新订单状态异常，请重新查询订单。",
      details: { status: order.status, paymentStatus: order.paymentStatus },
    });
  }
  return order;
}

export function createCommerceRepository(
  client: MobileApiClient,
  options: CreateCommerceRepositoryOptions = {},
): CommerceRepository {
  const publicAssetOrigin = normalizePublicAssetOrigin(options.publicAssetOrigin);
  const normalizeCartItem = (item: CommerceCartItem): CommerceCartItem => ({
    ...item,
    product: item.product === null
      ? null
      : { ...item.product, coverUrl: normalizePublicAssetUrl(item.product.coverUrl, publicAssetOrigin) },
  });
  const normalizeOrder = (order: CommerceOrder): CommerceOrder => ({
    ...order,
    items: order.items.map((item) => ({
      ...item,
      productImage: normalizePublicAssetUrl(item.productImage, publicAssetOrigin),
    })),
  });
  return {
    async listAddresses() {
      return decodeCommerceAddressList(await client.request<unknown>("/api/addresses", { auth: "required" }));
    },
    async createAddress(input) {
      return decodeCommerceAddress(await client.request<unknown>("/api/addresses", {
        method: "POST", auth: "required", replayPolicy: "never", body: addressBody(input),
      }));
    },
    async updateAddress(addressId, input) {
      return decodeCommerceAddress(await client.request<unknown>(`/api/addresses/${encodeURIComponent(uuid(addressId, "地址"))}`, {
        method: "PATCH", auth: "required", replayPolicy: "never", body: addressBody(input),
      }));
    },
    async deleteAddress(addressId) {
      decodeMutationResult(await client.request<unknown>(`/api/addresses/${encodeURIComponent(uuid(addressId, "地址"))}`, {
        method: "DELETE", auth: "required", replayPolicy: "never",
      }));
    },
    async listCart() {
      return decodeCommerceCart(await client.request<unknown>("/api/cart", { auth: "required" })).map(normalizeCartItem);
    },
    async addCartItem(input) {
      return normalizeCartItem(decodeCommerceCartItem(await client.request<unknown>("/api/cart", {
        method: "POST", auth: "required", replayPolicy: "never", body: cartBody(input),
      })));
    },
    async updateCartItem(itemId, input) {
      return normalizeCartItem(decodeCommerceCartItem(await client.request<unknown>(`/api/cart/${encodeURIComponent(uuid(itemId, "购物车条目"))}`, {
        method: "PATCH",
        auth: "required",
        replayPolicy: "never",
        body: { quantity: quantity(input.quantity), customization: plainRecord(input.customization, "定制信息") },
      })));
    },
    async removeCartItem(itemId) {
      decodeMutationResult(await client.request<unknown>(`/api/cart/${encodeURIComponent(uuid(itemId, "购物车条目"))}`, {
        method: "DELETE", auth: "required", replayPolicy: "never",
      }));
    },
    async preflight(input) {
      return decodeCommercePreflight(await client.request<unknown>("/api/orders/preflight", {
        method: "POST", auth: "required", replayPolicy: "safe-read", body: checkoutBody(input),
      }));
    },
    async createOrder(input, idempotencyKeyInput) {
      const idempotencyKey = uuid(idempotencyKeyInput, "幂等键");
      const order = decodeCommerceOrder(await client.request<unknown>("/api/orders", {
        method: "POST",
        auth: "required",
        idempotencyKey,
        body: checkoutBody(input),
      }));
      return normalizeOrder(assertNewOrderState(order));
    },
    async listOrders() {
      return decodeCommerceOrders(await client.request<unknown>("/api/orders", { auth: "required" })).map(normalizeOrder);
    },
    async getOrder(orderId) {
      return normalizeOrder(decodeCommerceOrder(await client.request<unknown>(`/api/orders/${encodeURIComponent(uuid(orderId, "订单"))}`, {
        auth: "required",
      })));
    },
  };
}
