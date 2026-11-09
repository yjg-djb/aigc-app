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
  // Keyed by the account, not the client object: a return to the studio connects a new client for the same account,
  // which used to blank the product name and price until they were read again (2026-11-09).
  const [result, setResult] = useState<{ owner: string; identity: string; value?: Summary; error?: boolean } | null>(null);
  // The same saved work for the same account keeps its shown name and price while a return re-reads it.
  const identity = `${binding}:${generationId}:${attempt}`;
  // Hidden or re-reading is not a reason to forget it; another account or work is.
  const current = owner && result !== null && result.owner === owner.accountId && result.identity === identity ? result : null;
  if (result && !current) setResult(null);
  useLayoutEffect(() => {
    if (!active || !owner || !generationId || !binding) return;
    let live = true;
    const abort = new AbortController();
    const fence = () => { if (!live || !isActive()) throw Error("STUDIO_PRODUCT_SCOPE_CHANGED"); };
    void (async () => {
      const { confirmed } = await owner.getConfirmedWork(generationId, abort.signal, { recent: true }); fence();
      const purchase = createDesignerPurchaseClient({ requestWithMetadata: (path, options) =>
        client.requestWithMetadata(path, { ...options, signal: abort.signal, expectedSessionBinding: binding }) }, fence, binding);
      const product = await purchase.product(confirmed); fence();
      const value = { name: product.product.name, storeName: product.product.storeName };
      if (!quote) { setResult({ owner: owner.accountId, identity, value }); return; }
      setResult({ owner: owner.accountId, identity, value: { ...value, priceLoading: true } });
      try {
        const summary = await purchase.summary(product.context.designVersionId);
        fence(); setResult({ owner: owner.accountId, identity, value: { ...value, priceMinor: summary.unitPriceMinor, priceKind: summary.priceKind } });
      } catch (error) { if (live && isActive()) setResult({ owner: owner.accountId, identity, value: { ...value, priceError: studioPriceIssue(error) } }); }
    })().catch(() => { if (live && isActive()) setResult({ owner: owner.accountId, identity, error: true }); });
    return () => { live = false; abort.abort(); };
  }, [active, binding, client, generationId, identity, isActive, key, owner, quote]);
  return { ...current?.value, error: !!current?.error, loading: active && !current,
    retry: () => setAttempt(value => value + 1) };
}
