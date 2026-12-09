import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import type { ConfirmedDesign } from "../../shared/ai/agentClient/types.ts";
import { createDesignerPurchaseClient, type PurchaseProduct, type PurchaseQuote } from "../../shared/ai/designerPurchaseClient.ts";
import { createDesignerCartClient, type DesignerCartItem } from "../../shared/commerce/designerCartClient.ts";

import { createDesignerCartAddRecovery } from "./designerCartAddRecovery.ts";
import { readConfirmedDesignVariant } from "../create/confirmedDesignVariantMemory.ts";

export function useDesignerProduct(binding: string, confirmed: ConfirmedDesign, cartItem?: DesignerCartItem) {
  const { active: focused, revision, client: apiClient, isActive } = useScreenRequestGate(), epoch = useRef(0), [attempt, setAttempt] = useState(0), [priceAttempt, setPriceAttempt] = useState(0);
  const [product, setProduct] = useState<PurchaseProduct | null>(null), [variant, setVariant] = useState<string | null>(cartItem?.variantId ?? null), [quantity, setQuantity] = useState(cartItem?.quantity ?? 1);
  const [quote, setQuote] = useState<PurchaseQuote | null>(null), [error, setError] = useState(false), [quoteError, setQuoteError] = useState(false);
  const ownerKey = JSON.stringify([binding, confirmed.confirmationId, confirmed.source.version, confirmed.source.accountId, confirmed.source.projectId, confirmed.source.agent,
    confirmed.source.id, confirmed.design.taskId, confirmed.design.taskVersion, confirmed.design.identitySha256,
    cartItem?.id, cartItem?.revision, cartItem?.designVersionId, cartItem?.generationId, cartItem?.variantId, cartItem?.quantity]);
  const cart = useMemo(() => createDesignerCartAddRecovery(ownerKey), [ownerKey]);
  const cartSnapshot = useSyncExternalStore(cart.subscribe, cart.snapshot);
  const lease = cartSnapshot.lease;
  const [observedOwner, setObservedOwner] = useState(ownerKey);
  if (observedOwner !== ownerKey) { setObservedOwner(ownerKey); setVariant(cartItem?.variantId ?? null); setQuantity(cartItem?.quantity ?? 1); }
  const scope = `${ownerKey}:${focused}:${revision}:${attempt}`, [observed, setObserved] = useState(scope);
  if (observed !== scope) { setObserved(scope); setProduct(null); setQuote(null); setError(false); setQuoteError(false); }
  const quoteScope = `${scope}:${product?.context.designVersionId}:${variant}:${quantity}:${priceAttempt}`, [observedQuote, setObservedQuote] = useState(quoteScope);
  if (observedQuote !== quoteScope) { setObservedQuote(quoteScope); setQuote(null); setQuoteError(false); }
  useLayoutEffect(() => {
    if (focused) return cart.connect();
  }, [cart, focused, revision, scope]);
  useLayoutEffect(() => {
    const ticket = ++epoch.current;
    const fence = () => { if (ticket !== epoch.current || !isActive()) throw Error("PRODUCT_SCOPE_CHANGED"); };
    const client = createDesignerPurchaseClient({ requestWithMetadata: (path, options) => apiClient.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }) }, fence);
    if (focused) void client.product(confirmed).then(value => {
      fence();
      if (cartItem && (cartItem.designVersionId !== value.context.designVersionId || (cartItem.variantId === null ? value.context.variantRequired : !value.context.variants.some(item => item.id === cartItem.variantId)))) throw Error("CART_SELECTION_UNAVAILABLE");
      setProduct(value);
      const persisted = value.context.selectedVariantId ?? null;
      const unavailableLockedId = value.context.unavailableSelectedVariantId ?? null;
      const remembered = readConfirmedDesignVariant(binding, confirmed.source.id);
      const rememberedUnavailable = Boolean(remembered && !value.context.variants.some(item => item.id === remembered));
      const needsExplicitReselect = Boolean(unavailableLockedId || (!persisted && rememberedUnavailable));
      setVariant(current =>
        value.context.variants.some(item => item.id === current) ? current
          : persisted && value.context.variants.some(item => item.id === persisted) ? persisted
            : needsExplicitReselect ? null
              : remembered && value.context.variants.some(item => item.id === remembered) ? remembered
                : value.context.variants[0]?.id ?? null);
    }).catch(() => { if (ticket === epoch.current && isActive()) setError(true); });
    const counter = epoch; return () => { counter.current++; };
  }, [scope, binding, confirmed, cartItem, focused, apiClient, isActive]);
  const rememberedVariantId = readConfirmedDesignVariant(binding, confirmed.source.id);
  const lockedVariantUnavailable = Boolean(
    product && !variant && (
      product.context.unavailableSelectedVariantId
      || (rememberedVariantId && !product.context.selectedVariantId && !product.context.variants.some(item => item.id === rememberedVariantId))
    ),
  );
  useLayoutEffect(() => {
    let active = true; const ticket = epoch.current;
    if (!product || !focused || (product.context.variantRequired && !variant) || lockedVariantUnavailable) return;
    const fence = () => { if (!active || ticket !== epoch.current || !isActive()) throw Error("QUOTE_SCOPE_CHANGED"); };
    const client = createDesignerPurchaseClient({ requestWithMetadata: (path, options) => apiClient.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }) }, fence);
    void client.quote({ designVersionId: product.context.designVersionId, variantId: variant, quantity }).then(next => { fence(); setQuote(next); })
      .catch(() => { if (active && ticket === epoch.current && isActive()) setQuoteError(true); });
    return () => { active = false; };
  }, [product, variant, quantity, priceAttempt, scope, binding, focused, apiClient, isActive, lockedVariantUnavailable]);
  const shownQuote = focused && quote?.designVersionId === product?.context.designVersionId && quote?.variantId === variant && quote?.quantity === quantity ? quote : null;
  const owns = () => focused && cart.owns(lease) && isActive();
  async function add(): Promise<"blocked" | "added" | "rejected" | "error"> {
    if (!owns()) return "blocked";
    const fence = () => { if (!owns()) throw Error("CART_SCOPE_CHANGED"); };
    const client = createDesignerCartClient({ requestWithMetadata: (path, options) => apiClient.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }) }, fence);
    const result = await cart.add(lease, shownQuote, binding, client);
    if (result === "rejected" && owns()) { setQuote(null); setQuoteError(true); }
    return result;
  }
  const unavailableVariantName = product?.context.unavailableSelectedVariantName ?? null;
  return { product, quote: shownQuote, error, quoteError, variant, quantity, cartState: cartSnapshot.state,
    cartUncertain: cartSnapshot.uncertain, active: focused, lockedVariantUnavailable, unavailableVariantName,
    choose: (id: string) => { if (owns() && cart.canEdit(lease)) { setVariant(id); setQuote(null); cart.reset(lease); } },
    changeQuantity: (next: number) => { if (owns() && cart.canEdit(lease) && Number.isInteger(next) && next >= 1 && next <= 99) { setQuantity(next); setQuote(null); cart.reset(lease); } },
    retry: () => { if (owns()) setAttempt(value => value + 1); },
    refreshPrice: () => { if (owns() && cart.canEdit(lease)) { setQuote(null); setPriceAttempt(value => value + 1); } }, add,
  };
}
