import { apiRequest, apiRequestWithMetadata } from "../../services/httpClient";
import type {
  AdminOrderAction,
  AdminOrderStatus,
  AdminOrderQueueItem,
  ApiOrder,
  ApiOrderFulfillment,
  CreateOrderCommand,
  CheckoutPreflight,
  MerchantOrderAction,
  MerchantOrderStatus,
  MerchantFulfillmentQueueItem,
  OrderQueuePage,
} from "./types";

export async function listOrders(): Promise<ApiOrder[]> {
  return (await apiRequest<{ items: ApiOrder[] }>("/api/orders")).items;
}

export async function createOrder(input: CreateOrderCommand, idempotencyKey: string): Promise<ApiOrder> {
  return apiRequest<ApiOrder>("/api/orders", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(input),
  });
}

export async function preflightOrder(input: CreateOrderCommand): Promise<CheckoutPreflight> {
  return apiRequest<CheckoutPreflight>("/api/orders/preflight", { method: "POST", body: JSON.stringify(input) });
}

export async function getOrder(orderId: string): Promise<ApiOrder> {
  return apiRequest<ApiOrder>(`/api/orders/${encodeURIComponent(orderId)}`);
}

export async function listAdminOrders(status: AdminOrderStatus = "all", options: { cursor?: string | null; limit?: number } = {}): Promise<OrderQueuePage<AdminOrderQueueItem>> {
  const query = new URLSearchParams({ status, limit:String(options.limit ?? 20) });
  if (options.cursor) query.set("cursor", options.cursor);
  return apiRequest<OrderQueuePage<AdminOrderQueueItem>>(`/api/admin/orders?${query.toString()}`);
}

export async function getAdminOrder(orderId: string): Promise<ApiOrder> {
  return apiRequest<ApiOrder>(`/api/admin/orders/${encodeURIComponent(orderId)}`);
}

export async function updateAdminOrder(orderId: string, input: {
  action: AdminOrderAction;
  note?: string;
  tracking_carrier?: string;
  tracking_no?: string;
}, idempotencyKey: string): Promise<ApiOrder> {
  const result = await apiRequestWithMetadata<ApiOrder>(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
    method: "PATCH",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ ...input, idempotency_key: idempotencyKey }),
  });
  if (result.idempotencyKey !== idempotencyKey || result.idempotencyReplayed === null) throw new Error("平台订单操作回执无效，请使用同一意图重试");
  return result.data;
}

export async function listMerchantOrders(status: MerchantOrderStatus = "all", options: { cursor?: string | null; limit?: number } = {}): Promise<OrderQueuePage<MerchantFulfillmentQueueItem>> {
  const query = new URLSearchParams({ status, limit:String(options.limit ?? 20) });
  if (options.cursor) query.set("cursor", options.cursor);
  return apiRequest<OrderQueuePage<MerchantFulfillmentQueueItem>>(`/api/merchant/orders?${query.toString()}`);
}

export async function getMerchantOrder(fulfillmentId: string): Promise<ApiOrderFulfillment> {
  return apiRequest<ApiOrderFulfillment>(`/api/merchant/orders/${encodeURIComponent(fulfillmentId)}`);
}

export async function updateMerchantOrder(fulfillmentId: string, input: {
  action: MerchantOrderAction;
  note?: string;
  tracking_carrier?: string;
  tracking_no?: string;
}, idempotencyKey: string): Promise<ApiOrderFulfillment> {
  const result = await apiRequestWithMetadata<ApiOrderFulfillment>(`/api/merchant/orders/${encodeURIComponent(fulfillmentId)}`, {
    method: "PATCH",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ ...input, idempotency_key: idempotencyKey }),
  });
  if (result.idempotencyKey !== idempotencyKey || result.idempotencyReplayed === null) throw new Error("店铺履约操作回执无效，请使用同一意图重试");
  return result.data;
}
