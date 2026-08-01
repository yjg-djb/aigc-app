import type {
  AdminOrderAction,
  AdminOrderStatus,
  AfterSaleConversationRole,
  AfterSaleMessageAudience,
  AfterSaleStatus,
  ApiAfterSaleConversationPage,
  ApiAfterSaleMessage,
  ApiAfterSaleRequest,
  ApiAddress,
  ApiCartItem,
  ApiFavorite,
  ApiOrder,
  ApiOrderFulfillment,
  MerchantOrderAction,
  MerchantFulfillmentBatchInput,
  MerchantFulfillmentBatchPreflight,
  MerchantFulfillmentTask,
  MerchantAfterSaleAction,
  MerchantOrderStatus,
  PlatformAfterSaleAction,
  MerchantSettlementReport,
  ConsumerAfterSaleAction,
  AfterSaleRequestType,
  ApiSettlementAdjustment,
  ApiSettlementReconciliation,
  ApiStoreSettlementBatch,
  SettlementBatchStatus,
  CheckoutPreflight,
} from "./types";
import { apiRequest, apiTextRequest } from "./client";

export async function listMerchantOrders(status: MerchantOrderStatus = "all"): Promise<ApiOrderFulfillment[]> {
  return (await apiRequest<{ items: ApiOrderFulfillment[] }>(`/api/merchant/orders?status=${encodeURIComponent(status)}`)).items;
}

export async function getMerchantSettlementReport(): Promise<MerchantSettlementReport> {
  return apiRequest<MerchantSettlementReport>("/api/merchant/settlements");
}

export async function listAdminSettlementBatches(status: SettlementBatchStatus | "all" = "all"): Promise<ApiStoreSettlementBatch[]> {
  return (await apiRequest<{ items: ApiStoreSettlementBatch[] }>(`/api/admin/settlement-batches?status=${encodeURIComponent(status)}`)).items;
}

export async function createAdminSettlementBatch(input: { storeId: string; cutoffAt: string; currency?: string; idempotencyKey: string }): Promise<ApiStoreSettlementBatch> {
  return apiRequest<ApiStoreSettlementBatch>("/api/admin/settlement-batches", { method:"POST", body:JSON.stringify(input) });
}

export async function updateAdminSettlementBatch(batchId: string, input: {
  action: "approve" | "start_payout" | "mark_paid" | "fail" | "retry";
  note?: string;
  payoutProvider?: string;
  payoutReference?: string;
  idempotencyKey: string;
}): Promise<ApiStoreSettlementBatch> {
  return apiRequest<ApiStoreSettlementBatch>(`/api/admin/settlement-batches/${encodeURIComponent(batchId)}/actions`, { method:"POST", body:JSON.stringify(input) });
}

export async function listAdminSettlementReconciliations(): Promise<ApiSettlementReconciliation[]> {
  return (await apiRequest<{ items: ApiSettlementReconciliation[] }>("/api/admin/settlement-reconciliations")).items;
}

export async function importAdminSettlementReconciliation(input: { provider: string; filename: string; csv: string; idempotencyKey: string }): Promise<ApiSettlementReconciliation> {
  return apiRequest<ApiSettlementReconciliation>("/api/admin/settlement-reconciliations", { method:"POST", body:JSON.stringify(input) });
}

export async function listAdminSettlementAdjustments(): Promise<ApiSettlementAdjustment[]> {
  return (await apiRequest<{ items: ApiSettlementAdjustment[] }>("/api/admin/settlement-adjustments")).items;
}

export async function createAdminSettlementAdjustment(input: { itemId: string; amount: number; reason: string; idempotencyKey: string }): Promise<ApiSettlementAdjustment> {
  return apiRequest<ApiSettlementAdjustment>("/api/admin/settlement-adjustments", { method:"POST", body:JSON.stringify(input) });
}

export async function updateAdminSettlementAdjustment(adjustmentId: string, input: { action: "approve" | "reject"; note: string; idempotencyKey: string }): Promise<ApiSettlementAdjustment> {
  return apiRequest<ApiSettlementAdjustment>(`/api/admin/settlement-adjustments/${encodeURIComponent(adjustmentId)}/actions`, { method:"POST", body:JSON.stringify(input) });
}

export async function downloadAdminSettlementReconciliationCsv(importId?: string): Promise<{ text: string; filename?: string }> {
  const query = importId ? `?importId=${encodeURIComponent(importId)}` : "";
  return apiTextRequest(`/api/admin/settlement-reconciliations/export.csv${query}`);
}

export async function updateMerchantOrder(fulfillmentId: string, input: {
  action: MerchantOrderAction;
  idempotencyKey: string;
  note?: string;
  internal_note?: string;
  consumer_note?: string;
  tracking_carrier?: string;
  tracking_no?: string;
}): Promise<ApiOrderFulfillment> {
  return apiRequest<ApiOrderFulfillment>(`/api/merchant/orders/${encodeURIComponent(fulfillmentId)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export async function preflightMerchantFulfillmentBatch(input: MerchantFulfillmentBatchInput): Promise<MerchantFulfillmentBatchPreflight> {
  return apiRequest<MerchantFulfillmentBatchPreflight>("/api/merchant/orders/batch/preflight", {
    method:"POST",
    body:JSON.stringify(input),
  });
}

export async function executeMerchantFulfillmentBatch(input: MerchantFulfillmentBatchInput, idempotencyKey: string): Promise<MerchantFulfillmentTask> {
  return apiRequest<MerchantFulfillmentTask>("/api/merchant/orders/batch", {
    method:"POST",
    body:JSON.stringify({ ...input, idempotencyKey }),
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

export async function updateAddress(addressId: string, input: Omit<ApiAddress, "id">): Promise<ApiAddress> {
  return apiRequest<ApiAddress>(`/api/addresses/${encodeURIComponent(addressId)}`, {
    method: "PATCH",
    body: JSON.stringify({ ...input, isDefault: input.is_default }),
  });
}

export async function deleteAddress(addressId: string): Promise<void> {
  await apiRequest(`/api/addresses/${encodeURIComponent(addressId)}`, { method: "DELETE" });
}

export async function listOrders(): Promise<ApiOrder[]> {
  return (await apiRequest<{ items: ApiOrder[] }>("/api/orders")).items;
}

export async function getOrder(orderId: string): Promise<ApiOrder> {
  return apiRequest<ApiOrder>(`/api/orders/${encodeURIComponent(orderId)}`);
}

export async function createOrder(input: { items: Array<{ product_id: string; variant_id?: string; quantity: number; expected_price_version: string; customization?: Record<string, unknown> }>; addressId?: string; idempotencyKey: string; note?: string }): Promise<ApiOrder> {
  return apiRequest<ApiOrder>("/api/orders", { method: "POST", body: JSON.stringify(input) });
}

export async function preflightCheckout(items: Array<{
  line_key: string;
  product_id: string;
  variant_id?: string;
  quantity: number;
}>): Promise<CheckoutPreflight> {
  return apiRequest<CheckoutPreflight>("/api/orders/preflight", {
    method:"POST",
    body:JSON.stringify({ items }),
  });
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

export async function listAfterSales(orderId?: string): Promise<ApiAfterSaleRequest[]> {
  const query = orderId ? `?orderId=${encodeURIComponent(orderId)}` : "";
  return (await apiRequest<{ items: ApiAfterSaleRequest[] }>(`/api/after-sales${query}`)).items;
}

export async function createAfterSaleRequest(input: {
  fulfillmentId: string;
  requestType: AfterSaleRequestType;
  reasonCode?: string;
  reason: string;
  evidence?: Record<string, unknown>;
  idempotencyKey: string;
}): Promise<ApiAfterSaleRequest> {
  return apiRequest<ApiAfterSaleRequest>("/api/after-sales", { method:"POST", body:JSON.stringify(input) });
}

export async function updateConsumerAfterSale(requestId: string, input: {
  action: ConsumerAfterSaleAction;
  note?: string;
  evidence?: Record<string, unknown>;
  logistics?: { trackingCarrier?: string; trackingNo?: string };
  idempotencyKey: string;
}): Promise<ApiAfterSaleRequest> {
  return apiRequest<ApiAfterSaleRequest>(`/api/after-sales/${encodeURIComponent(requestId)}/actions`, { method:"POST", body:JSON.stringify(input) });
}

export async function listMerchantAfterSales(status: AfterSaleStatus | "all" = "all"): Promise<ApiAfterSaleRequest[]> {
  return (await apiRequest<{ items: ApiAfterSaleRequest[] }>(`/api/merchant/after-sales?status=${encodeURIComponent(status)}`)).items;
}

export async function updateMerchantAfterSale(requestId: string, input: {
  action: MerchantAfterSaleAction;
  note?: string;
  evidence?: Record<string, unknown>;
  logistics?: { trackingCarrier?: string; trackingNo?: string; returnAddress?: string };
  idempotencyKey: string;
}): Promise<ApiAfterSaleRequest> {
  return apiRequest<ApiAfterSaleRequest>(`/api/merchant/after-sales/${encodeURIComponent(requestId)}/actions`, { method:"POST", body:JSON.stringify(input) });
}

export async function listAdminAfterSales(status: AfterSaleStatus | "all" = "all"): Promise<ApiAfterSaleRequest[]> {
  return (await apiRequest<{ items: ApiAfterSaleRequest[] }>(`/api/admin/after-sales?status=${encodeURIComponent(status)}`)).items;
}

export async function updateAdminAfterSale(requestId: string, input: {
  action: PlatformAfterSaleAction;
  note?: string;
  approvedAmount?: number;
  refundReference?: string;
  idempotencyKey: string;
}): Promise<ApiAfterSaleRequest> {
  return apiRequest<ApiAfterSaleRequest>(`/api/admin/after-sales/${encodeURIComponent(requestId)}/actions`, { method:"POST", body:JSON.stringify(input) });
}

function afterSaleConversationPath(requestId: string, role: AfterSaleConversationRole) {
  const prefix = role === "merchant"
    ? "/api/merchant/after-sales"
    : role === "platform" ? "/api/admin/after-sales" : "/api/after-sales";
  return `${prefix}/${encodeURIComponent(requestId)}/messages`;
}

export async function listAfterSaleConversation(
  requestId: string,
  role: AfterSaleConversationRole,
  input: { cursor?: string | null; limit?: number } = {},
): Promise<ApiAfterSaleConversationPage> {
  const query = new URLSearchParams();
  query.set("limit", String(input.limit || 30));
  if (input.cursor) query.set("cursor", input.cursor);
  return apiRequest<ApiAfterSaleConversationPage>(
    `${afterSaleConversationPath(requestId, role)}?${query.toString()}`,
  );
}

export async function sendAfterSaleMessage(
  requestId: string,
  role: AfterSaleConversationRole,
  input: {
    body: string;
    audience?: AfterSaleMessageAudience;
    attachments?: Array<{
      file_name: string;
      mime_type: string;
      size_bytes: number;
      storage_key: string;
    }>;
    idempotencyKey: string;
  },
): Promise<ApiAfterSaleMessage> {
  return apiRequest<ApiAfterSaleMessage>(afterSaleConversationPath(requestId, role), {
    method:"POST",
    body:JSON.stringify(input),
  });
}

export async function markAfterSaleConversationRead(
  requestId: string,
  role: AfterSaleConversationRole,
  lastMessageId: string,
): Promise<{ unread_count: number }> {
  return apiRequest<{ unread_count: number }>(
    `${afterSaleConversationPath(requestId, role)}/read`,
    {
      method:"PATCH",
      body:JSON.stringify({ lastMessageId }),
    },
  );
}
