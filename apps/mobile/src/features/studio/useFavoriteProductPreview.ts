import { useLayoutEffect, useState } from "react";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createPublicCatalogRepository, PUBLIC_PRODUCT_VARIANT_PAGE_MAX, type PublicCatalogRepository } from "../../shared/catalog/publicCatalogRepository.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import { formatMoney } from "../../shared/commerce/money.ts";

/** Read the selected cart variant, never another variant's image or price.
 * A product cover is valid catalog presentation when no variant photo was supplied;
 * the AI source endpoint remains stricter and never borrows it for generation. */
export async function readCatalogProductPreview(repository: Pick<PublicCatalogRepository, "getProductDetail">, productId: string,
  variantId?: string | null, isActive: () => boolean = () => true) {
  const cursors = new Set<string>();
  let cursor: string | undefined, version: string | undefined;
  for (let page = 0; page < 25; page++) {
    if (!isActive()) throw Error("DISPLAY_PRODUCT_READ_CANCELLED");
    const { value } = await repository.getProductDetail(productId, { variantLimit: variantId ? PUBLIC_PRODUCT_VARIANT_PAGE_MAX : 1, reviewLimit: 1, variantCursor: cursor });
    const product = value.product;
    if (version !== undefined && product.priceVersion !== version) throw Error("DISPLAY_PRODUCT_CHANGED");
    version = product.priceVersion;
    const variant = variantId ? value.variants.items.find(item => item.id === variantId) : undefined;
    if (!variantId || variant) return { name: product.name, cover: variant?.imageUrl ?? product.coverUrl,
      storeName: product.store?.name, price: formatMoney(variant?.price ?? product.basePrice, product.currency) };
    if (!value.variants.nextCursor) throw Error("DISPLAY_CART_VARIANT_UNAVAILABLE");
    if (cursors.has(value.variants.nextCursor)) throw Error("DISPLAY_VARIANT_CURSOR_REPEATED");
    cursor = value.variants.nextCursor; cursors.add(cursor);
  }
  throw Error("DISPLAY_VARIANT_PAGE_LIMIT");
}

/** Public product presentation is independent of its eligibility for AI display. */
export function useFavoriteProductPreview(owner: AgentWorkspaceClient | null, productId?: string, variantId?: string | null) {
  const { client, active, revision, isActive } = useScreenRequestGate(!!owner && !!productId);
  const [attempt, setAttempt] = useState(0);
  const key = `${productId}:${variantId ?? "base"}:${revision}:${attempt}`;
  const [value, setValue] = useState<{ owner: AgentWorkspaceClient; key: string; name?: string; cover?: string | null; storeName?: string; price?: string; error?: boolean } | null>(null);
  const current = active && owner && value?.owner === owner && value.key === key ? value : null;
  if (value && !current) setValue(null);
  useLayoutEffect(() => {
    if (!active || !owner || !productId) return;
    let live = true;
    const catalog = createPublicCatalogRepository(client, { publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined });
    void readCatalogProductPreview(catalog, productId, variantId, () => live && isActive()).then(preview => {
      if (live && isActive()) setValue({ owner, key, ...preview });
    }, () => { if (live && isActive()) setValue({ owner, key, error: true }); });
    return () => { live = false; };
  }, [owner, productId, variantId, active, client, key, isActive]);
  return { ...current, loading: !!owner && !!productId && active && !current, retry: () => setAttempt(value => value + 1) };
}
