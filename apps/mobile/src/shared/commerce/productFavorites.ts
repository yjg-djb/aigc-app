import { productFavoritesCopy as copy } from "../messages/productFavorites.zh-CN.ts";
import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";

export type ProductFavorite = { readonly productId: string; readonly active: boolean; readonly createdAt: string | null };
export type FavoritePage = { readonly items: readonly ProductFavorite[]; readonly nextCursor: string | null };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function invalid(): never { throw new MobileApiError({ kind: "protocol", code: "FAVORITE_RESPONSE_INVALID", message: copy.invalid }); }
function id(value: string) { if (!uuid.test(value)) return invalid(); return value; }
function decode(value: unknown, expectedId?: string): ProductFavorite {
  if (!value || typeof value !== "object") return invalid();
  const raw = value as Record<string, unknown>;
  if (typeof raw.product_id !== "string" || !uuid.test(raw.product_id) || expectedId && raw.product_id !== expectedId
    || typeof raw.active !== "boolean" || (raw.active ? typeof raw.created_at !== "string" || !Number.isFinite(Date.parse(raw.created_at)) : raw.created_at !== null)) return invalid();
  return { productId: raw.product_id, active: raw.active, createdAt: raw.created_at as string | null };
}

/** Uses the existing product-favorites API, never the separate content-save endpoint. */
export function createProductFavorites(client: Pick<MobileApiClient, "requestWithMetadata">, binding: string, fence: () => void) {
  const options = () => ({ auth: "required" as const, expectedSessionBinding: binding, assertSessionBinding: fence });
  return {
    async get(productId: string) {
      fence();
      const response = await client.requestWithMetadata<unknown>(`/api/favorites/${id(productId)}`, { ...options(), replayPolicy: "safe-read" });
      fence(); if (response.status !== 200) return invalid();
      return decode(response.data, productId);
    },
    async set(productId: string, active: boolean, key: string) {
      fence(); id(productId); id(key);
      const response = await client.requestWithMetadata<unknown>(active ? "/api/favorites" : `/api/favorites/${productId}`,
        { ...options(), method: active ? "POST" : "DELETE", body: { productId, idempotency_key: key }, idempotencyKey: key, replayPolicy: "never" });
      fence();
      // This API preserves the operation's status on replay (POST=201, DELETE=200).
      if (response.status !== (active ? 201 : 200) || response.idempotencyKey !== key || typeof response.idempotencyReplayed !== "boolean") return invalid();
      const item = decode(response.data, productId); if (item.active !== active) return invalid();
      return item;
    },
    async list(cursor: string | null = null): Promise<FavoritePage> {
      fence();
      const response = await client.requestWithMetadata<unknown>(`/api/favorites?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { ...options(), replayPolicy: "safe-read" });
      fence(); if (response.status !== 200 || !response.data || typeof response.data !== "object") return invalid();
      const raw = response.data as Record<string, unknown>;
      if (!Array.isArray(raw.items) || raw.items.length > 20 || !(raw.next_cursor === null || typeof raw.next_cursor === "string" && raw.next_cursor.length > 0)) return invalid();
      if (raw.has_more !== Boolean(raw.next_cursor)) return invalid();
      const items = raw.items.map(item => decode(item));
      if (items.some(item => !item.active) || new Set(items.map(item => item.productId)).size !== items.length) return invalid();
      return { items, nextCursor: raw.next_cursor as string | null };
    },
  };
}
export type ProductFavoritesClient = ReturnType<typeof createProductFavorites>;
