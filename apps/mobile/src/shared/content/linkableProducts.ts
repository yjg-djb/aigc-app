import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { normalizePublicAssetUrl } from "../api/publicAssetUrl.ts";

/** A product that can be linked to a post: on sale now, as the server reports it. */
export type LinkableProduct = { readonly id: string; readonly name: string; readonly coverUrl: string | null; readonly price: number; readonly currency: string };
export type LinkableSource = "bought" | "favorites";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const ID_IN_TEXT = /(?:\/products\/)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/iu;
function invalid(): never {
  throw new MobileApiError({ kind: "protocol", code: "LINKABLE_PRODUCTS_RESPONSE_INVALID", message: "商品列表数据异常，请稍后重试。" });
}

/** A pasted platform share link (…/products/<id>) or a bare product id; anything else is a search word. */
export function productIdFromText(text: string): string | null {
  const match = text.trim().match(ID_IN_TEXT);
  return match ? match[1]!.toLowerCase() : null;
}

export function createLinkableProducts(client: Pick<MobileApiClient, "requestWithMetadata">, origin: string | null) {
  return {
    async list(source: LinkableSource): Promise<readonly LinkableProduct[]> {
      const response = await client.requestWithMetadata<unknown>(`/api/content/linkable-products?source=${source}`, { auth: "required", replayPolicy: "safe-read" });
      const raw = response.data as Record<string, unknown> | null;
      if (response.status !== 200 || !raw || raw.source !== source || !Array.isArray(raw.items) || raw.items.length > 30) return invalid();
      const items = raw.items.map((value): LinkableProduct => {
        const item = (value ?? {}) as Record<string, unknown>;
        if (typeof item.id !== "string" || !UUID.test(item.id) || typeof item.name !== "string" || !item.name.trim()
          || !(item.cover_url === null || typeof item.cover_url === "string") || typeof item.price !== "number" || !Number.isFinite(item.price) || item.price < 0
          || typeof item.currency !== "string" || !/^[A-Z]{3}$/u.test(item.currency)) return invalid();
        return { id: item.id, name: item.name, coverUrl: normalizePublicAssetUrl(item.cover_url as string | null, origin), price: item.price, currency: item.currency };
      });
      if (new Set(items.map(item => item.id)).size !== items.length) return invalid();
      return items;
    },
  };
}
