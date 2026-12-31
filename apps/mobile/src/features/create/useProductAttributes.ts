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
  let basePrice: number | undefined, currency: string | undefined, coverUrl: string | null | undefined, verifiedByStore: boolean | undefined;
  let customizationRules: ProductAttributes["customizationRules"];
  // 2026-10-27: a limit of 50 exceeded the repository's maximum, so every product's attributes failed
  // before any request; the page loop below already reads further pages.
  for (let page = 0; page < 10; page++) {
    const { value } = await repository.getProductDetail(productId, { variantLimit: PUBLIC_PRODUCT_VARIANT_PAGE_MAX, reviewLimit: 1, variantCursor: cursor });
    if (value.product.id !== productId || version !== undefined && value.product.priceVersion !== version) throw Error("PRODUCT_CHANGED");
    version = value.product.priceVersion;
    if (basePrice === undefined) basePrice = value.product.basePrice;
    currency ??= value.product.currency;
    if (coverUrl === undefined) coverUrl = value.product.coverUrl;
    if (verifiedByStore === undefined) verifiedByStore = value.customization?.verifiedByStore;
    if (customizationRules === undefined) {
      customizationRules = value.product.customizable !== false ? (value.product.customizationRules ?? null) : null;
    }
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
        basePrice,
        currency,
        coverUrl: coverUrl ?? null,
        verifiedByStore: Boolean(verifiedByStore),
        customizationRules: customizationRules ?? null,
      };
    }
    if (cursors.has(value.variants.nextCursor)) throw Error("VARIANT_CURSOR_REPEATED");
    cursor = value.variants.nextCursor; cursors.add(cursor);
  }
  throw Error("VARIANT_PAGE_LIMIT");
}
const MAX_PRODUCT_ATTRIBUTES_CACHE_ENTRIES = 40;
const productAttributesCache = new Map<string, ProductAttributes>();

function productAttributesCacheKey(origin: string | undefined, productId: string): string {
  return `${origin ?? "__default__"}|${productId}`;
}

function writeProductAttributesCache(cacheKey: string, model: ProductAttributes): void {
  if (productAttributesCache.has(cacheKey)) productAttributesCache.delete(cacheKey);
  productAttributesCache.set(cacheKey, model);
  while (productAttributesCache.size > MAX_PRODUCT_ATTRIBUTES_CACHE_ENTRIES) {
    const oldest = productAttributesCache.keys().next().value;
    if (oldest === undefined) break;
    productAttributesCache.delete(oldest);
  }
}

export function resetProductAttributesCacheForTest(): void {
  productAttributesCache.clear();
}

export function useProductAttributes(productId: string | undefined, enabled: boolean) {
  const gate = useScreenRequestGate(enabled && !!productId);
  const origin = mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined;
  const repository = useMemo(() => createPublicCatalogRepository(gate.client, { publicAssetOrigin: origin }), [gate.client, origin]);
  const [attempt, setAttempt] = useState(0);
  const cacheKey = productId ? productAttributesCacheKey(origin, productId) : "";
  const key = `${productId}:${gate.revision}:${attempt}`;
  const warmModel = useMemo(
    () => (gate.active && productId && attempt === 0 ? productAttributesCache.get(cacheKey) ?? null : null),
    [attempt, cacheKey, gate.active, gate.revision, productId],
  );
  const [state, setState] = useState<{ key: string; model: ProductAttributes | null; error: string | null }>(() => ({
    key: warmModel ? key : "",
    model: warmModel,
    error: null,
  }));
  useEffect(() => {
    if (!gate.active || !productId) return;
    let active = true;
    void readProductAttributes(repository, productId).then(model => {
      if (!active) return;
      writeProductAttributesCache(cacheKey, model);
      setState({ key, model, error: null });
    }).catch(() => {
      if (!active) return;
      if (warmModel) return;
      setState({ key, model: null, error: copy.error });
    });
    return () => { active = false; };
  }, [cacheKey, gate.active, key, productId, repository, warmModel]);
  const matched = state.key === key;
  const model = matched ? state.model : warmModel;
  const error = matched ? state.error : null;
  const loading = Boolean(gate.active && productId && !model && !error);
  return {
    model,
    error,
    loading,
    retry: () => setAttempt(value => value + 1),
  };
}
