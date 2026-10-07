import { useLayoutEffect, useState } from "react";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createDesignerPurchaseClient } from "../../shared/ai/designerPurchaseClient.ts";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";

type Summary = { name: string; storeName: string; priceMinor?: number; priceError?: boolean };
/** Visible cards read the saved design's merchant and current quote; no cart/order mutations. */
export function useStudioWorkProduct(owner: AgentWorkspaceClient | null, generationId?: string) {
  const { sessionBinding: binding } = useMobileSession();
  const { active, revision, client, isActive } = useScreenRequestGate(!!owner && !!generationId && !!binding);
  const [attempt, setAttempt] = useState(0);
  const key = `${binding}:${generationId}:${revision}:${attempt}`;
  const [result, setResult] = useState<{ owner: AgentWorkspaceClient; key: string; value?: Summary; error?: boolean } | null>(null);
  const current = active && owner && result?.owner === owner && result.key === key ? result : null;
  if (result && !current) setResult(null);
  useLayoutEffect(() => {
    if (!active || !owner || !generationId || !binding) return;
    let live = true;
    const abort = new AbortController();
    const fence = () => { if (!live || !isActive()) throw Error("STUDIO_PRODUCT_SCOPE_CHANGED"); };
    void (async () => {
      const { confirmed } = await owner.getConfirmedWork(generationId, abort.signal); fence();
      const purchase = createDesignerPurchaseClient({ requestWithMetadata: (path, options) =>
        client.requestWithMetadata(path, { ...options, signal: abort.signal, expectedSessionBinding: binding }) }, fence);
      const product = await purchase.product(confirmed); fence();
      const value = { name: product.product.name, storeName: product.product.storeName };
      setResult({ owner, key, value });
      try {
        const quote = await purchase.quote({ designVersionId: product.context.designVersionId,
          variantId: product.context.variants[0]?.id ?? null, quantity: 1 });
        fence(); setResult({ owner, key, value: { ...value, priceMinor: quote.unitPriceMinor } });
      } catch { if (live && isActive()) setResult({ owner, key, value: { ...value, priceError: true } }); }
    })().catch(() => { if (live && isActive()) setResult({ owner, key, error: true }); });
    return () => { live = false; abort.abort(); };
  }, [active, binding, client, generationId, isActive, key, owner]);
  return { ...current?.value, error: !!current?.error, loading: active && !current,
    retry: () => setAttempt(value => value + 1) };
}
