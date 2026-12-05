import { useCallback, useEffect, useState } from "react";

import { MobileApiError } from "../../platform/network/apiError.ts";
import { classifyPublicReadFailure, type PublicReadState } from "../../shared/api/publicReadState.ts";
import { runtimeReadinessRepository } from "../../shared/api/runtimeReadiness.ts";
import { assessRuntimeReadiness } from "../../shared/api/runtimeReadinessRepository.ts";
import { publicCatalog } from "../../shared/catalog/publicCatalog.ts";
import { rememberProductPreview } from "../../shared/catalog/productPreviews.ts";
import type { PublicProductDetail } from "../../shared/catalog/publicCatalogTypes.ts";

type Product = PublicProductDetail["product"];
type Result = { readonly key: string; readonly items: Readonly<Record<string, PublicReadState<Product>>> };

export type ContentRelatedProductsResult = {
  readonly items: Readonly<Record<string, PublicReadState<Product>>>;
  readonly retry: () => void;
};

/** Read public linked products with bounded concurrency; stale navigation results never replace current rows. */
export function useContentRelatedProducts(ids: readonly string[]): ContentRelatedProductsResult {
  const [attempt, setAttempt] = useState(0);
  const idsKey = JSON.stringify([...new Set(ids)]);
  const key = `${idsKey}:${attempt}`;
  const [result, setResult] = useState<Result>({ key, items: {} });

  useEffect(() => {
    let active = true;
    const productIds: string[] = JSON.parse(idsKey);
    const update = (id: string, state: PublicReadState<Product>) => {
      if (active) setResult((current) => ({ key, items: { ...(current.key === key ? current.items : {}), [id]: state } }));
    };
    if (!productIds.length) return;
    void (async () => {
      try {
        const readiness = assessRuntimeReadiness(await runtimeReadinessRepository.getSnapshots(), "public-read");
        if (readiness.status === "blocked") throw new MobileApiError({ kind: "configuration", code: "PUBLIC_READ_NOT_READY", message: "商品暂时无法加载。" });
        let next = 0;
        const worker = async () => {
          while (active && next < productIds.length) {
            const id = productIds[next++];
            if (!id) continue;
            try {
              const read = await publicCatalog.getProductDetail(id, { variantLimit: 1, reviewLimit: 1 });
              rememberProductPreview(read.value.product);
              update(id, { status: "content", data: read.value.product });
            } catch (error) {
              update(id, { status: "error", error: classifyPublicReadFailure(error, "商品暂时无法加载。") });
            }
          }
        };
        await Promise.all(Array.from({ length: Math.min(3, productIds.length) }, worker));
      } catch (error) {
        const failure = classifyPublicReadFailure(error, "商品暂时无法加载。");
        for (const id of productIds) update(id, { status: "error", error: failure });
      }
    })();
    return () => { active = false; };
  }, [idsKey, key]);

  return { items: result.key === key ? result.items : {}, retry: useCallback(() => setAttempt((value) => value + 1), []) };
}
