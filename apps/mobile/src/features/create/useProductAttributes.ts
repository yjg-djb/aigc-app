import { useEffect, useMemo, useState } from "react";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createPublicCatalogRepository, PUBLIC_PRODUCT_VARIANT_PAGE_MAX } from "../../shared/catalog/publicCatalogRepository.ts";
import type { PublicCatalogRepository } from "../../shared/catalog/publicCatalogRepository.ts";
import type { PublicProductVariant } from "../../shared/catalog/publicCatalogTypes.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { customizationGroups, productAttributes, type ProductAttributes } from "./productAttributes.ts";
import { productAttributeCopy as copy } from "../../shared/messages/productAttributes.ts";

export async function readProductAttributes(repository: Pick<PublicCatalogRepository, "getProductDetail">, productId: string) {
  const variants: PublicProductVariant[] = [], cursors = new Set<string>();
  let cursor: string | undefined, version: string | undefined, customGroups: ProductAttributes["customGroups"];
  let currency: string | undefined, coverUrl: string | null | undefined, verifiedByStore: boolean | undefined;
  // 2026-10-27: a limit of 50 exceeded the repository's maximum, so every product's attributes failed
  // before any request; the page loop below already reads further pages.
  for (let page = 0; page < 10; page++) {
    const { value } = await repository.getProductDetail(productId, { variantLimit: PUBLIC_PRODUCT_VARIANT_PAGE_MAX, reviewLimit: 1, variantCursor: cursor });
    if (value.product.id !== productId || version !== undefined && value.product.priceVersion !== version) throw Error("PRODUCT_CHANGED");
    version = value.product.priceVersion;
    currency ??= value.product.currency;
    if (coverUrl === undefined) coverUrl = value.product.coverUrl;
    if (verifiedByStore === undefined) verifiedByStore = value.customization?.verifiedByStore;
    customGroups ??= customizationGroups(value.customization);
    if (value.variants.items.some(item => item.productId !== productId)) throw Error("PRODUCT_CHANGED");
    for (const item of value.variants.items) {
      if (variants.some(existing => existing.id === item.id)) throw Error("VARIANT_PAGE_CHANGED");
      variants.push(item);
    }
    if (!value.variants.nextCursor) {
      return {
        ...productAttributes(variants, productId),
        customGroups: customGroups ?? [],
        currency,
        coverUrl: coverUrl ?? null,
        verifiedByStore: Boolean(verifiedByStore),
      };
    }
    if (cursors.has(value.variants.nextCursor)) throw Error("VARIANT_CURSOR_REPEATED");
    cursor = value.variants.nextCursor; cursors.add(cursor);
  }
  throw Error("VARIANT_PAGE_LIMIT");
}
export function useProductAttributes(productId: string | undefined, enabled: boolean) {
  const gate = useScreenRequestGate(enabled && !!productId);
  const origin = mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined;
  const repository = useMemo(() => createPublicCatalogRepository(gate.client, { publicAssetOrigin: origin }), [gate.client, origin]);
  const [attempt, setAttempt] = useState(0);
  const key = `${productId}:${gate.revision}:${attempt}`;
  const [state, setState] = useState<{ key: string; model: ProductAttributes | null; error: string | null }>({ key: "", model: null, error: null });
  useEffect(() => {
    if (!gate.active || !productId) return;
    let active = true;
    void readProductAttributes(repository, productId).then(model => {
      if (active) setState({ key, model, error: null });
    }).catch(() => { if (active) setState({ key, model: null, error: copy.error }); });
    return () => { active = false; };
  }, [gate.active, key, productId, repository]);
  return { model: state.key === key ? state.model : null, error: state.key === key ? state.error : null,
    retry: () => setAttempt(value => value + 1) };
}
