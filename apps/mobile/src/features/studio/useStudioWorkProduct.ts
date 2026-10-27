import { useLayoutEffect, useState } from "react";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createDesignerPurchaseClient } from "../../shared/ai/designerPurchaseClient.ts";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";

import { studioPriceIssue } from "./studioPriceIssue";
type Summary = { name: string; storeName: string; priceMinor?: number; priceKind?: "from" | "exact"; priceError?: string; priceLoading?: boolean };
/** Visible cards read the saved design's merchant and current quote; no cart/order mutations.
 * quote=false reads only the product name and store (profile work cards show no price). */
export function useStudioWorkProduct(owner: AgentWorkspaceClient | null, generationId?: string, quote = true) {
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
      if (!quote) { setResult({ owner, key, value }); return; }
      setResult({ owner, key, value: { ...value, priceLoading: true } });
      try {
        const summary = await purchase.summary(product.context.designVersionId);
        fence(); setResult({ owner, key, value: { ...value, priceMinor: summary.unitPriceMinor, priceKind: summary.priceKind } });
      } catch (error) { if (live && isActive()) setResult({ owner, key, value: { ...value, priceError: studioPriceIssue(error) } }); }
    })().catch(() => { if (live && isActive()) setResult({ owner, key, error: true }); });
    return () => { live = false; abort.abort(); };
  }, [active, binding, client, generationId, isActive, key, owner, quote]);
  return { ...current?.value, error: !!current?.error, loading: active && !current,
    retry: () => setAttempt(value => value + 1) };
}
