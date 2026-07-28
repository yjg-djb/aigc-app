import { apiRequest } from "../../services/httpClient";
import type { AddCartItemCommand, ApiCartItem, UpdateCartItemCommand } from "./types";

export async function listCart(): Promise<ApiCartItem[]> {
  return (await apiRequest<{ items: ApiCartItem[] }>("/api/cart")).items;
}

export async function addCartItem(input: AddCartItemCommand): Promise<ApiCartItem> {
  return apiRequest<ApiCartItem>("/api/cart", { method: "POST", body: JSON.stringify(input) });
}

export async function updateCartItem(itemId: string, input: UpdateCartItemCommand): Promise<ApiCartItem> {
  return apiRequest<ApiCartItem>(`/api/cart/${encodeURIComponent(itemId)}`, { method: "PATCH", body: JSON.stringify(input) });
}

export async function removeCartItem(itemId: string): Promise<void> {
  await apiRequest(`/api/cart/${encodeURIComponent(itemId)}`, { method: "DELETE" });
}

export async function removeCartProduct(productId: string): Promise<void> {
  await apiRequest(`/api/cart/product/${encodeURIComponent(productId)}`, { method: "DELETE" });
}
