import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { rememberProductPreview } from "./productPreviews.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { normalizePublicAssetOrigin, normalizePublicAssetUrl } from "../api/publicAssetUrl.ts";

export type MarketFollowingSource = "stores" | "favorites";
export type FollowedStore = {
  readonly id: string; readonly creatorId: string; readonly name: string; readonly logoUrl: string | null;
  readonly products: number; readonly newProducts: number;
};
export type FollowingProduct = {
  readonly id: string; readonly name: string; readonly coverUrl: string | null; readonly category: string;
  readonly basePrice: number; readonly currency: string; readonly customizable: boolean;
  readonly storeId: string; readonly storeName: string; readonly isNew: boolean;
};
export type FollowingProductPage = { readonly items: readonly FollowingProduct[]; readonly nextCursor: string | null };

type Origin = ReturnType<typeof normalizePublicAssetOrigin>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function invalid(path: string): never {
  throw new MobileApiError({ kind: "protocol", code: "INVALID_MARKET_FOLLOWING_RESPONSE", message: "关注内容暂时无法读取。", details: { path } });
}
function record(value: unknown, path: string): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : invalid(path);
}
function text(value: unknown, path: string): string { return typeof value === "string" ? value : invalid(path); }
function id(value: unknown, path: string): string { const parsed = text(value, path); return UUID.test(parsed) ? parsed.toLowerCase() : invalid(path); }
function count(value: unknown, path: string): number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : invalid(path); }
function list(value: unknown, path: string, maximum: number): readonly unknown[] { return Array.isArray(value) && value.length <= maximum ? value : invalid(path); }

function decodeStore(value: unknown, path: string, origin: Origin): FollowedStore {
  const item = record(value, path);
  const name = text(item.name, `${path}.name`);
  if (!name.trim()) invalid(`${path}.name`);
  return { id: id(item.id, `${path}.id`), creatorId: id(item.creator_id, `${path}.creator_id`), name,
    logoUrl: item.logo_url === null ? null : normalizePublicAssetUrl(text(item.logo_url, `${path}.logo_url`), origin),
    products: count(item.products, `${path}.products`), newProducts: count(item.new_products, `${path}.new_products`) };
}
function decodeProduct(value: unknown, path: string, origin: Origin): FollowingProduct {
  const item = record(value, path), store = record(item.store, `${path}.store`);
  const price = item.base_price;
  if (typeof price !== "number" || !Number.isFinite(price) || price < 0) invalid(`${path}.base_price`);
  if (typeof item.customizable !== "boolean" || typeof item.is_new !== "boolean") invalid(`${path}.flags`);
  const product = { id: id(item.id, `${path}.id`), name: text(item.name, `${path}.name`), category: text(item.category, `${path}.category`),
    coverUrl: item.cover_url === null ? null : normalizePublicAssetUrl(text(item.cover_url, `${path}.cover_url`), origin),
    basePrice: price, currency: text(item.currency, `${path}.currency`), customizable: item.customizable,
    storeId: id(store.id, `${path}.store.id`), storeName: text(store.name, `${path}.store.name`), isNew: item.is_new };
  rememberProductPreview(product);
  return product;
}

/** The market's "关注" reads: followed stores (store follow = its owner) and on-sale products from them or saved by the caller. */
export function createMarketFollowingRepository(client: MobileApiClient, options: { readonly publicAssetOrigin?: string } = {}) {
  const origin = normalizePublicAssetOrigin(options.publicAssetOrigin);
  return {
    async stores(): Promise<{ readonly items: readonly FollowedStore[]; readonly suggestions: readonly FollowedStore[] }> {
      const response = await client.requestWithMetadata<unknown>("/api/market/following/stores", { auth: "required" });
      if (response.status !== 200) invalid("status");
      const body = record(response.data, "stores");
      const items = list(body.items, "items", 100).map((item, index) => decodeStore(item, `items[${index}]`, origin));
      const suggestions = list(body.suggestions, "suggestions", 20).map((item, index) => decodeStore(item, `suggestions[${index}]`, origin));
      if (items.length && suggestions.length) invalid("suggestions");  // Suggestions only stand in for an empty list.
      return { items, suggestions };
    },
    async products(source: MarketFollowingSource, cursor: string | null = null, limit = 20): Promise<FollowingProductPage> {
      if ((source !== "stores" && source !== "favorites") || !Number.isInteger(limit) || limit < 1 || limit > 50 || (cursor !== null && (!cursor || cursor.length > 4096))) {
        throw new MobileApiError({ kind: "configuration", code: "INVALID_MARKET_FOLLOWING_QUERY", message: "关注查询参数无效。" });
      }
      const query = new URLSearchParams({ source, limit: String(limit) });
      if (cursor) query.set("cursor", cursor);
      const response = await client.requestWithMetadata<unknown>(`/api/market/following/products?${query}`, { auth: "required" });
      if (response.status !== 200) invalid("status");
      const body = record(response.data, "products");
      if (body.source !== source) invalid("source");
      const items = list(body.items, "items", limit).map((item, index) => decodeProduct(item, `items[${index}]`, origin));
      if (new Set(items.map(item => item.id)).size !== items.length) invalid("items.duplicate");
      const nextCursor = body.next_cursor === null ? null : text(body.next_cursor, "next_cursor");
      if (nextCursor !== null && (!nextCursor || nextCursor === cursor)) invalid("next_cursor");
      return { items, nextCursor };
    },
  };
}
