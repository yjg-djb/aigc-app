import type { MobileApiClient, MobileApiRequestOptions, MobileApiResponse } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import {
  decodeCommerceAddress,
  decodeCommerceAddressList,
  decodeCommerceCartSnapshot,
  decodeCommerceCartItem,
  decodeCommerceOrder,
  decodeCommerceOrderSubmissionIntent,
  decodeCommerceOrderPage,
  decodeCommercePreflight,
  decodeCurrentCommerceOrderSubmissionIntent,
  decodeMutationResult,
  decodeReceiptConfirmation,
} from "./commerceDecoder.ts";
import type {
  CommerceAddress,
  CommerceAddressInput,
  CommerceCartInput,
  CommerceCartItem,
  CommerceCartSnapshot,
  CommerceCheckoutInput,
  CommerceCheckoutPreflight,
  CommerceOrder,
  CommerceOrderSubmissionIntent,
  CommerceOrderBucket,
  CommerceOrderPage,
  CommerceOrderSummary,
} from "./commerceTypes.ts";
import { normalizePublicAssetOrigin, normalizePublicAssetUrl } from "../api/publicAssetUrl.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export interface CommerceRepository {
  listAddresses(): Promise<readonly CommerceAddress[]>;
  createAddress(input: CommerceAddressInput, idempotencyKey: string): Promise<CommerceAddress>;
  updateAddress(addressId: string, input: CommerceAddressInput, expectedUpdatedAt: string, idempotencyKey: string): Promise<CommerceAddress>;
  deleteAddress(addressId: string, expectedUpdatedAt: string, idempotencyKey: string): Promise<void>;
  listCart(): Promise<readonly CommerceCartItem[]>;
  listCartSnapshot(): Promise<CommerceCartSnapshot>;
  addCartItem(input: CommerceCartInput, idempotencyKey: string): Promise<CommerceCartItem>;
  updateCartItem(itemId: string, input: Pick<CommerceCartInput, "quantity" | "customization">, expectedUpdatedAt: string, idempotencyKey: string): Promise<CommerceCartItem>;
  removeCartItem(itemId: string, expectedUpdatedAt: string, idempotencyKey: string): Promise<void>;
  preflight(input: CommerceCheckoutInput): Promise<CommerceCheckoutPreflight>;
  preflightWithMetadata(input: CommerceCheckoutInput): Promise<CommercePreflightReceipt>;
  prepareOrderSubmissionIntent(input: CommerceCheckoutInput, sessionBindingId: string, idempotencyKey: string): Promise<CommerceOrderSubmissionIntentReceipt>;
  getCurrentOrderSubmissionIntent(sessionBindingId: string): Promise<CommerceOrderSubmissionIntent | null>;
  commitOrderSubmissionIntent(idempotencyKey: string, sessionBindingId: string): Promise<CommerceOrderReceipt>;
  consumeOrderSubmissionIntent(idempotencyKey: string, sessionBindingId: string): Promise<void>;
  createOrder(input: CommerceCheckoutInput, idempotencyKey: string): Promise<CommerceOrder>;
  createOrderWithReceipt(input: CommerceCheckoutInput, idempotencyKey: string): Promise<CommerceOrderReceipt>;
  listOrders(): Promise<readonly CommerceOrderSummary[]>;
  listOrderPage(input?: CommerceOrderPageInput): Promise<CommerceOrderPage>;
  getOrder(orderId: string): Promise<CommerceOrder>;
  getOrderByIdempotencyKey(idempotencyKey: string): Promise<CommerceOrder>;
  getOrderByIdempotencyKeyWithMetadata(idempotencyKey: string): Promise<CommerceOrderAuthorityRead>;
  /** Buyer confirms a shipped fulfilment; the caller re-reads the order afterwards for the authoritative status. */
  confirmReceipt(fulfillmentId: string, idempotencyKey: string): Promise<{ readonly replayed: boolean }>;
  /** Buyer cancels an unpaid pending-payment order; the caller re-reads the order afterwards for authoritative status. */
  cancelOrder(orderId: string, idempotencyKey: string, reason?: string): Promise<{ readonly replayed: boolean; readonly order: CommerceOrder }>;
}

export type CommercePreflightReceipt = {
  readonly preflight: CommerceCheckoutPreflight;
  readonly clientRequestId: string;
  readonly requestId: string | null;
  readonly traceId: string | null;
};

export type CommerceOrderReceipt = {
  readonly order: CommerceOrder;
  readonly clientRequestId: string;
  readonly requestId: string | null;
  readonly traceId: string | null;
  readonly idempotencyKey: string;
  readonly replayed: boolean;
};

export type CommerceOrderAuthorityRead = {
  readonly order: CommerceOrder;
  readonly clientRequestId: string;
  readonly requestId: string;
  readonly traceId: string | null;
};

export type CommerceOrderSubmissionIntentReceipt = {
  readonly intent: CommerceOrderSubmissionIntent;
  readonly clientRequestId: string;
  readonly requestId: string | null;
  readonly traceId: string | null;
  readonly idempotencyKey: string;
  readonly replayed: boolean;
};

export type CreateCommerceRepositoryOptions = {
  readonly publicAssetOrigin?: string;
};

export type CommerceOrderPageInput = {
  readonly cursor?: string | null;
  readonly limit?: number;
  /** Server-side bucket and keyword (order number or product name); older servers ignore both. */
  readonly status?: CommerceOrderBucket;
  readonly query?: string;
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

function updatedAt(value: string, label: string): string {
  const parsed = new Date(value);
  if (!value.trim() || !Number.isFinite(parsed.getTime())) {
    throw configurationError("COMMERCE_VERSION_INVALID", `${label}版本时间无效。`);
  }
  return parsed.toISOString();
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
    expectedUpdatedAt: input.expectedUpdatedAt ? updatedAt(input.expectedUpdatedAt, "购物车条目") : null,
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
  if (input.source === "direct" && (items.length !== 1 || input.expectedCartVersion !== null || Object.keys(items[0]!.customization).length > 0)) {
    throw configurationError("DIRECT_CHECKOUT_INVALID", "立即购买信息已变化，请重新选择商品。");
  }
  return { items, addressId: uuid(input.addressId, "地址"),
    expected_cart_version: input.source === "direct" ? null : uuid(input.expectedCartVersion ?? "", "购物车版本"),
    ...(input.source === "direct" ? { source: "direct" } : {}), note };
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

async function verifiedMutation<T>(
  client: MobileApiClient,
  path: string,
  options: MobileApiRequestOptions,
  idempotencyKeyInput: string,
  freshStatuses: readonly number[],
  decode: (value: unknown) => T,
): Promise<MobileApiResponse<T>> {
  const idempotencyKey = uuid(idempotencyKeyInput, "幂等键");
  const response = await client.requestWithMetadata<unknown>(path, { ...options, idempotencyKey });
  const receiptStatusValid = response.idempotencyReplayed === true
    ? response.status === 200
    : response.idempotencyReplayed === false && freshStatuses.includes(response.status);
  if (response.idempotencyKey !== idempotencyKey || !receiptStatusValid) {
    throw new MobileApiError({
      kind: "protocol",
      code: "COMMERCE_IDEMPOTENCY_RECEIPT_INVALID",
      message: "交易写入的状态与幂等回执不一致，当前结果尚未确认。",
      status: response.status,
      traceId: response.traceId,
      details: {
        expectedKey: idempotencyKey,
        receivedKey: response.idempotencyKey,
        replayed: response.idempotencyReplayed,
        freshStatuses,
      },
    });
  }
  return { ...response, data: decode(response.data) };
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
  const normalizeOrderSummary = (order: CommerceOrderSummary): CommerceOrderSummary => ({
    ...order,
    firstItem: order.firstItem ? {
      ...order.firstItem,
      productImage: normalizePublicAssetUrl(order.firstItem.productImage, publicAssetOrigin),
    } : null,
  });
  const listCartSnapshot = async (): Promise<CommerceCartSnapshot> => {
    const snapshot = decodeCommerceCartSnapshot(await client.request<unknown>("/api/cart", { auth: "required" }));
    return { ...snapshot, items: snapshot.items.map(normalizeCartItem) };
  };
  const listOrderPage = async (input: CommerceOrderPageInput = {}): Promise<CommerceOrderPage> => {
    const limit = input.limit ?? 20;
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      throw configurationError("ORDER_PAGE_LIMIT_INVALID", "订单分页大小必须在 1 到 50 之间。");
    }
    const cursor = input.cursor?.trim() || null;
    if (cursor && cursor.length > 1_000) {
      throw configurationError("ORDER_CURSOR_INVALID", "订单分页游标无效。");
    }
    const parameters = new URLSearchParams({ limit: String(limit) });
    if (cursor) parameters.set("cursor", cursor);
    if (input.status && input.status !== "all") parameters.set("status", input.status);
    const query = input.query?.normalize("NFKC").trim().slice(0, 80);
    if (query) parameters.set("q", query);
    const page = decodeCommerceOrderPage(await client.request<unknown>(`/api/orders?${parameters.toString()}`, { auth: "required" }));
    return { ...page, items: page.items.map(normalizeOrderSummary) };
  };
  const createOrderWithReceipt = async (input: CommerceCheckoutInput, idempotencyKey: string): Promise<CommerceOrderReceipt> => {
    const response = await verifiedMutation(client, "/api/orders", {
      method: "POST",
      auth: "required",
      body: checkoutBody(input),
    }, idempotencyKey, [201], decodeCommerceOrder);
    return {
      order: normalizeOrder(response.idempotencyReplayed ? response.data : assertNewOrderState(response.data)),
      clientRequestId: response.clientRequestId,
      requestId: response.requestId,
      traceId: response.traceId,
      idempotencyKey: response.idempotencyKey!,
      replayed: response.idempotencyReplayed!,
    };
  };
  const orderReceipt = async (path: string, idempotencyKey: string, sessionBindingId: string): Promise<CommerceOrderReceipt> => {
    const response = await verifiedMutation(client, path, {
      method: "POST",
      auth: "required",
      body: { session_binding_id: uuid(sessionBindingId, "结算恢复会话") },
    }, idempotencyKey, [201], decodeCommerceOrder);
    return {
      order: normalizeOrder(response.idempotencyReplayed ? response.data : assertNewOrderState(response.data)),
      clientRequestId: response.clientRequestId,
      requestId: response.requestId,
      traceId: response.traceId,
      idempotencyKey: response.idempotencyKey!,
      replayed: response.idempotencyReplayed!,
    };
  };
  const getOrderByIdempotencyKeyWithMetadata = async (idempotencyKeyInput: string): Promise<CommerceOrderAuthorityRead> => {
    const idempotencyKey = uuid(idempotencyKeyInput, "幂等键");
    const response = await client.requestWithMetadata<unknown>(`/api/orders/by-idempotency/${encodeURIComponent(idempotencyKey)}`, {
      auth: "required",
    });
    if (response.status !== 200 || response.requestId === null) {
      throw new MobileApiError({
        kind: "protocol",
        code: "COMMERCE_ORDER_AUTHORITY_METADATA_INVALID",
        message: "订单恢复读取缺少可验证的服务端元数据，请稍后重新查询。",
        status: response.status,
        traceId: response.traceId,
        details: { expectedStatus: 200, requestId: response.requestId },
      });
    }
    return {
      order: normalizeOrder(decodeCommerceOrder(response.data)),
      clientRequestId: response.clientRequestId,
      requestId: response.requestId,
      traceId: response.traceId,
    };
  };
  return {
    async listAddresses() {
      return decodeCommerceAddressList(await client.request<unknown>("/api/addresses", { auth: "required" }));
    },
    async createAddress(input, idempotencyKey) {
      return (await verifiedMutation(client, "/api/addresses", {
        method: "POST", auth: "required", body: addressBody(input),
      }, idempotencyKey, [200, 201], decodeCommerceAddress)).data;
    },
    async updateAddress(addressId, input, expectedUpdatedAt, idempotencyKey) {
      return (await verifiedMutation(client, `/api/addresses/${encodeURIComponent(uuid(addressId, "地址"))}`, {
        method: "PATCH", auth: "required", body: { ...addressBody(input), expectedUpdatedAt: updatedAt(expectedUpdatedAt, "收货地址") },
      }, idempotencyKey, [200], decodeCommerceAddress)).data;
    },
    async confirmReceipt(fulfillmentId, idempotencyKey) {
      const id = uuid(fulfillmentId, "履约单"), key = uuid(idempotencyKey, "幂等键");
      const response = await verifiedMutation(client, `/api/order-fulfillments/${encodeURIComponent(id)}/receipt-confirmation`, {
        method: "POST", auth: "required", body: { idempotency_key: key },
      }, key, [200], value => decodeReceiptConfirmation(value, id));
      return { replayed: response.idempotencyReplayed === true };
    },
    async cancelOrder(orderId, idempotencyKey, reason) {
      const id = uuid(orderId, "订单"), key = uuid(idempotencyKey, "幂等键");
      const trimmed = reason?.trim() ?? "";
      if (trimmed.length > 200) throw configurationError("COMMERCE_INPUT_INVALID", "取消原因不能超过 200 个字符。");
      const response = await verifiedMutation(client, `/api/orders/${encodeURIComponent(id)}/cancel`, {
        method: "POST", auth: "required", body: { idempotency_key: key, ...(trimmed ? { reason: trimmed } : {}) },
      }, key, [200], decodeCommerceOrder);
      return { replayed: response.idempotencyReplayed === true, order: normalizeOrder(response.data) };
    },
    async deleteAddress(addressId, expectedUpdatedAt, idempotencyKey) {
      await verifiedMutation(client, `/api/addresses/${encodeURIComponent(uuid(addressId, "地址"))}`, {
        method: "DELETE", auth: "required", body: { expectedUpdatedAt: updatedAt(expectedUpdatedAt, "收货地址") },
      }, idempotencyKey, [200], decodeMutationResult);
    },
    async listCart() {
      return (await listCartSnapshot()).items;
    },
    async listCartSnapshot() {
      return listCartSnapshot();
    },
    async addCartItem(input, idempotencyKey) {
      return normalizeCartItem((await verifiedMutation(client, "/api/cart", {
        method: "POST", auth: "required", body: cartBody(input),
      }, idempotencyKey, [200, 201], decodeCommerceCartItem)).data);
    },
    async updateCartItem(itemId, input, expectedUpdatedAt, idempotencyKey) {
      return normalizeCartItem((await verifiedMutation(client, `/api/cart/${encodeURIComponent(uuid(itemId, "购物车条目"))}`, {
        method: "PATCH",
        auth: "required",
        body: { quantity: quantity(input.quantity), customization: plainRecord(input.customization, "定制信息"), expectedUpdatedAt: updatedAt(expectedUpdatedAt, "购物车条目") },
      }, idempotencyKey, [200], decodeCommerceCartItem)).data);
    },
    async removeCartItem(itemId, expectedUpdatedAt, idempotencyKey) {
      await verifiedMutation(client, `/api/cart/${encodeURIComponent(uuid(itemId, "购物车条目"))}`, {
        method: "DELETE", auth: "required", body: { expectedUpdatedAt: updatedAt(expectedUpdatedAt, "购物车条目") },
      }, idempotencyKey, [200], decodeMutationResult);
    },
    async preflight(input) {
      return decodeCommercePreflight(await client.request<unknown>("/api/orders/preflight", {
        method: "POST", auth: "required", replayPolicy: "safe-read", body: checkoutBody(input),
      }));
    },
    async preflightWithMetadata(input) {
      const response = await client.requestWithMetadata<unknown>("/api/orders/preflight", {
        method: "POST", auth: "required", replayPolicy: "safe-read", body: checkoutBody(input),
      });
      return {
        preflight: decodeCommercePreflight(response.data),
        clientRequestId: response.clientRequestId,
        requestId: response.requestId,
        traceId: response.traceId,
      };
    },
    async prepareOrderSubmissionIntent(input, sessionBindingIdInput, idempotencyKeyInput) {
      const idempotencyKey = uuid(idempotencyKeyInput, "幂等键");
      const response = await verifiedMutation(client, "/api/orders/submission-intents", {
        method: "POST",
        auth: "required",
        body: { idempotency_key: idempotencyKey, session_binding_id: uuid(sessionBindingIdInput, "结算恢复会话"), checkout: checkoutBody(input) },
      }, idempotencyKey, [201], decodeCommerceOrderSubmissionIntent);
      return {
        intent: response.data,
        clientRequestId: response.clientRequestId,
        requestId: response.requestId,
        traceId: response.traceId,
        idempotencyKey: response.idempotencyKey!,
        replayed: response.idempotencyReplayed!,
      };
    },
    async getCurrentOrderSubmissionIntent(sessionBindingIdInput) {
      const sessionBindingId = uuid(sessionBindingIdInput, "结算恢复会话");
      return decodeCurrentCommerceOrderSubmissionIntent(await client.request<unknown>(`/api/orders/submission-intents/current?session_binding_id=${encodeURIComponent(sessionBindingId)}`, { auth: "required" }));
    },
    async commitOrderSubmissionIntent(idempotencyKey, sessionBindingId) {
      const key = uuid(idempotencyKey, "幂等键");
      return orderReceipt(`/api/orders/submission-intents/${encodeURIComponent(key)}/commit`, key, sessionBindingId);
    },
    async consumeOrderSubmissionIntent(idempotencyKeyInput, sessionBindingIdInput) {
      const key = uuid(idempotencyKeyInput, "幂等键");
      await verifiedMutation(client, `/api/orders/submission-intents/${encodeURIComponent(key)}/consume`, {
        method: "POST",
        auth: "required",
        body: { session_binding_id: uuid(sessionBindingIdInput, "结算恢复会话") },
      }, key, [200], decodeMutationResult);
    },
    async createOrder(input, idempotencyKeyInput) {
      return (await createOrderWithReceipt(input, idempotencyKeyInput)).order;
    },
    async createOrderWithReceipt(input, idempotencyKeyInput) {
      return createOrderWithReceipt(input, idempotencyKeyInput);
    },
    async listOrders() {
      return (await listOrderPage()).items;
    },
    async listOrderPage(input) {
      return listOrderPage(input);
    },
    async getOrder(orderId) {
      return normalizeOrder(decodeCommerceOrder(await client.request<unknown>(`/api/orders/${encodeURIComponent(uuid(orderId, "订单"))}`, {
        auth: "required",
      })));
    },
    async getOrderByIdempotencyKey(idempotencyKey) {
      return (await getOrderByIdempotencyKeyWithMetadata(idempotencyKey)).order;
    },
    async getOrderByIdempotencyKeyWithMetadata(idempotencyKey) {
      return getOrderByIdempotencyKeyWithMetadata(idempotencyKey);
    },
  };
}
