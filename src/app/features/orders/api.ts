import { apiRequest } from "../../services/httpClient";
import type {
  AdminOrderAction,
  AdminOrderStatus,
  ApiOrder,
  ApiOrderFulfillment,
  CreateOrderCommand,
  CheckoutPreflight,
  MerchantOrderAction,
  MerchantOrderStatus,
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

export async function listAdminOrders(status: AdminOrderStatus = "all"): Promise<ApiOrder[]> {
  return (await apiRequest<{ items: ApiOrder[] }>(`/api/admin/orders?status=${encodeURIComponent(status)}`)).items;
}

export async function updateAdminOrder(orderId: string, input: {
  action: AdminOrderAction;
  note?: string;
  tracking_carrier?: string;
  tracking_no?: string;
}): Promise<ApiOrder> {
  const idempotencyKey = crypto.randomUUID();
  return apiRequest<ApiOrder>(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
    method: "PATCH",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ ...input, idempotency_key: idempotencyKey }),
  });
}

export async function listMerchantOrders(status: MerchantOrderStatus = "all"): Promise<ApiOrderFulfillment[]> {
  return (await apiRequest<{ items: ApiOrderFulfillment[] }>(`/api/merchant/orders?status=${encodeURIComponent(status)}`)).items;
}

export async function updateMerchantOrder(fulfillmentId: string, input: {
  action: MerchantOrderAction;
  note?: string;
  tracking_carrier?: string;
  tracking_no?: string;
}): Promise<ApiOrderFulfillment> {
  const idempotencyKey = crypto.randomUUID();
  return apiRequest<ApiOrderFulfillment>(`/api/merchant/orders/${encodeURIComponent(fulfillmentId)}`, {
    method: "PATCH",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ ...input, idempotency_key: idempotencyKey }),
  });
}
