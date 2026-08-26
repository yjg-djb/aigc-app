import { apiRequest } from "../../services/httpClient";
import type { AddCartItemCommand, ApiCartItem, UpdateCartItemCommand } from "./types";

export async function listCart(): Promise<ApiCartItem[]> {
  return (await apiRequest<{ items: ApiCartItem[] }>("/api/cart")).items;
}

export async function addCartItem(input: AddCartItemCommand, idempotencyKey = crypto.randomUUID()): Promise<ApiCartItem> {
  return apiRequest<ApiCartItem>("/api/cart", { method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify(input) });
}

export async function updateCartItem(itemId: string, input: UpdateCartItemCommand, expectedUpdatedAt: string, idempotencyKey = crypto.randomUUID()): Promise<ApiCartItem> {
  return apiRequest<ApiCartItem>(`/api/cart/${encodeURIComponent(itemId)}`, { method: "PATCH", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify({ ...input, expectedUpdatedAt }) });
}

export async function removeCartItem(itemId: string, expectedUpdatedAt: string, idempotencyKey = crypto.randomUUID()): Promise<void> {
  await apiRequest(`/api/cart/${encodeURIComponent(itemId)}`, { method: "DELETE", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify({ expectedUpdatedAt }) });
}

export async function removeCartProduct(productId: string, idempotencyKey = crypto.randomUUID()): Promise<void> {
  await apiRequest(`/api/cart/product/${encodeURIComponent(productId)}`, { method: "DELETE", headers: { "Idempotency-Key": idempotencyKey } });
}
