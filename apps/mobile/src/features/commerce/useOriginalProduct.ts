import { useLayoutEffect, useState } from "react";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createPublicCatalogRepository } from "../../shared/catalog/publicCatalogRepository.ts";
import type { PublicProduct } from "../../shared/catalog/publicCatalogTypes.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";

/** The immutable purchase context supplies the original catalog ID, never the output image. */
export function useOriginalProduct(productId?: string) {
  const { client, active, revision, isActive } = useScreenRequestGate(!!productId);
  const [attempt, setAttempt] = useState(0), key = `${productId}:${revision}:${attempt}`;
  const [result, setResult] = useState<{ key: string; product?: PublicProduct; error?: boolean } | null>(null);
  const current = active && result?.key === key ? result : null;
  if (result && !current) setResult(null);
  useLayoutEffect(() => {
    if (!active || !productId) return;
    let live = true;
    const catalog = createPublicCatalogRepository(client, { publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined });
    void catalog.getProductDetail(productId, { variantLimit: 1, reviewLimit: 1 }).then(read => {
      if (live && isActive()) setResult({ key, product: { ...read.value.product, variants: read.value.variants.items } });
    }, () => { if (live && isActive()) setResult({ key, error: true }); });
    return () => { live = false; };
  }, [active, client, isActive, key, productId]);
  return { product: current?.product, error: !!current?.error, loading: !!productId && active && !current,
    retry: () => setAttempt(value => value + 1) };
}
