import type {
  AdminOrderAction,
  AdminOrderStatus,
  ApiAddress,
  ApiCartItem,
  ApiFavorite,
  ApiNotification,
  ApiOrder,
  ApiOrderFulfillment,
  MerchantOrderAction,
  MerchantOrderStatus,
} from "./types";
import { apiRequest } from "./client";

export async function listMerchantOrders(status: MerchantOrderStatus = "all"): Promise<ApiOrderFulfillment[]> {
  return (await apiRequest<{ items: ApiOrderFulfillment[] }>(`/api/merchant/orders?status=${encodeURIComponent(status)}`)).items;
}

export async function updateMerchantOrder(fulfillmentId: string, input: {
  action: MerchantOrderAction;
  idempotencyKey: string;
  note?: string;
  tracking_carrier?: string;
  tracking_no?: string;
}): Promise<ApiOrderFulfillment> {
  return apiRequest<ApiOrderFulfillment>(`/api/merchant/orders/${encodeURIComponent(fulfillmentId)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export async function listFavorites(): Promise<ApiFavorite[]> {
  return (await apiRequest<{ items: ApiFavorite[] }>("/api/favorites")).items;
}

export async function addFavorite(productId: string): Promise<ApiFavorite> {
  return apiRequest<ApiFavorite>("/api/favorites", { method: "POST", body: JSON.stringify({ productId }) });
}

export async function removeFavorite(productId: string): Promise<void> {
  await apiRequest(`/api/favorites/${encodeURIComponent(productId)}`, { method: "DELETE" });
}

export async function listCart(): Promise<ApiCartItem[]> {
  return (await apiRequest<{ items: ApiCartItem[] }>("/api/cart")).items;
}

export async function addCartItem(input: { productId: string; variantId?: string; quantity?: number; customization?: Record<string, unknown> }): Promise<ApiCartItem> {
  return apiRequest<ApiCartItem>("/api/cart", { method: "POST", body: JSON.stringify(input) });
}

export async function updateCartItem(itemId: string, input: { quantity: number; customization?: Record<string, unknown> }): Promise<ApiCartItem> {
  return apiRequest<ApiCartItem>(`/api/cart/${encodeURIComponent(itemId)}`, { method: "PATCH", body: JSON.stringify(input) });
}

export async function removeCartItem(itemId: string): Promise<void> {
  await apiRequest(`/api/cart/${encodeURIComponent(itemId)}`, { method: "DELETE" });
}

export async function removeCartProduct(productId: string): Promise<void> {
  await apiRequest(`/api/cart/product/${encodeURIComponent(productId)}`, { method: "DELETE" });
}

export async function listAddresses(): Promise<ApiAddress[]> {
  return (await apiRequest<{ items: ApiAddress[] }>("/api/addresses")).items;
}

export async function createAddress(input: Omit<ApiAddress, "id">): Promise<ApiAddress> {
  return apiRequest<ApiAddress>("/api/addresses", { method: "POST", body: JSON.stringify({ ...input, isDefault: input.is_default }) });
}

export async function listOrders(): Promise<ApiOrder[]> {
  return (await apiRequest<{ items: ApiOrder[] }>("/api/orders")).items;
}

export async function createOrder(input: { items: Array<{ product_id: string; variant_id?: string; quantity: number; customization?: Record<string, unknown> }>; addressId?: string; idempotencyKey: string; note?: string }): Promise<ApiOrder> {
  return apiRequest<ApiOrder>("/api/orders", { method: "POST", body: JSON.stringify(input) });
}

export async function listAdminOrders(status: AdminOrderStatus = "all"): Promise<ApiOrder[]> {
  return (await apiRequest<{ items: ApiOrder[] }>(`/api/admin/orders?status=${encodeURIComponent(status)}`)).items;
}

export async function updateAdminOrder(orderId: string, input: {
  action: AdminOrderAction;
  idempotencyKey: string;
  note?: string;
  tracking_carrier?: string;
  tracking_no?: string;
}): Promise<ApiOrder> {
  return apiRequest<ApiOrder>(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export async function listNotifications(): Promise<ApiNotification[]> {
  return (await apiRequest<{ items: ApiNotification[] }>("/api/notifications")).items;
}

export async function markNotificationsRead(ids?: string[]): Promise<void> {
  await apiRequest("/api/notifications/read", { method: "PATCH", body: JSON.stringify({ ids }) });
}
