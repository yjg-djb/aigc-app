import { useLayoutEffect, useState } from "react";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createPublicCatalogRepository } from "../../shared/catalog/publicCatalogRepository.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";

/** Public product presentation is independent of its eligibility for clothing try-on. */
export function useFavoriteProductPreview(owner: AgentWorkspaceClient | null, productId?: string) {
  const { client, active, revision, isActive } = useScreenRequestGate(!!owner && !!productId);
  const [attempt, setAttempt] = useState(0);
  const key = `${productId}:${revision}:${attempt}`;
  const [value, setValue] = useState<{ owner: AgentWorkspaceClient; key: string; name?: string; cover?: string | null; storeName?: string; price?: string; error?: boolean } | null>(null);
  const current = active && owner && value?.owner === owner && value.key === key ? value : null;
  if (value && !current) setValue(null);
  useLayoutEffect(() => {
    if (!active || !owner || !productId) return;
    let live = true;
    const catalog = createPublicCatalogRepository(client, { publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined });
    void catalog.getProductDetail(productId, { variantLimit: 1, reviewLimit: 1 }).then(read => {
      if (live && isActive()) setValue({ owner, key, name: read.value.product.name, cover: read.value.product.coverUrl, storeName: read.value.product.store?.name, price: `${read.value.product.currency === "CNY" ? "¥" : read.value.product.currency + " "}${read.value.product.basePrice.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}` });
    }, () => { if (live && isActive()) setValue({ owner, key, error: true }); });
    return () => { live = false; };
  }, [owner, productId, active, client, key, isActive]);
  return { ...current, loading: !!owner && !!productId && active && !current, retry: () => setAttempt(value => value + 1) };
}
