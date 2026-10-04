import { useLayoutEffect, useRef, useState } from "react";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import type { ConfirmedDesign } from "../../shared/ai/agentClient/types.ts";
import { createDesignerPurchaseClient, type PurchaseProduct, type PurchaseQuote } from "../../shared/ai/designerPurchaseClient.ts";
import { createDesignerCartClient, type DesignerCartItem } from "../../shared/commerce/designerCartClient.ts";

export function useDesignerProduct(binding: string, confirmed: ConfirmedDesign, cartItem?: DesignerCartItem) {
  const { active: focused, revision, client: apiClient, isActive } = useScreenRequestGate(), epoch = useRef(0), [attempt, setAttempt] = useState(0), [priceAttempt, setPriceAttempt] = useState(0);
  const [product, setProduct] = useState<PurchaseProduct | null>(null), [variant, setVariant] = useState<string | null>(cartItem?.variantId ?? null), [quantity, setQuantity] = useState(cartItem?.quantity ?? 1);
  const [quote, setQuote] = useState<PurchaseQuote | null>(null), [error, setError] = useState(false), [quoteError, setQuoteError] = useState(false);
  const [cartState, setCartState] = useState<"idle" | "adding" | "added" | "error" | "rejected">("idle"), cartFlight = useRef(false);
  const pending = useRef<{ quote: PurchaseQuote; key: string } | null>(null);
  const scope = `${binding}:${confirmed.confirmationId}:${focused}:${revision}:${attempt}`, [observed, setObserved] = useState(scope);
  if (observed !== scope) { setObserved(scope); setProduct(null); setQuote(null); setError(false); setQuoteError(false); setCartState(current => current === "error" || current === "adding" ? "error" : "idle"); }
  const quoteScope = `${scope}:${product?.context.designVersionId}:${variant}:${quantity}:${priceAttempt}`, [observedQuote, setObservedQuote] = useState(quoteScope);
  if (observedQuote !== quoteScope) { setObservedQuote(quoteScope); setQuote(null); setQuoteError(false); }
  useLayoutEffect(() => {
    const ticket = ++epoch.current; cartFlight.current = false;
    const fence = () => { if (ticket !== epoch.current || !isActive()) throw Error("PRODUCT_SCOPE_CHANGED"); };
    const client = createDesignerPurchaseClient({ requestWithMetadata: (path, options) => apiClient.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }) }, fence);
    if (focused) void client.product(confirmed).then(value => {
      fence();
      if (cartItem && (cartItem.designVersionId !== value.context.designVersionId || (cartItem.variantId === null ? value.context.variantRequired : !value.context.variants.some(item => item.id === cartItem.variantId)))) throw Error("CART_SELECTION_UNAVAILABLE");
      setProduct(value);
      setVariant(current => value.context.variants.some(item => item.id === current) ? current : value.context.variants[0]?.id ?? null);
    }).catch(() => { if (ticket === epoch.current && isActive()) setError(true); });
    const counter = epoch; return () => { counter.current++; };
  }, [scope, binding, confirmed, cartItem, focused, apiClient, isActive]);
  useLayoutEffect(() => {
    let active = true; const ticket = epoch.current;
    if (!product || !focused || product.context.variantRequired && !variant) return;
    const fence = () => { if (!active || ticket !== epoch.current || !isActive()) throw Error("QUOTE_SCOPE_CHANGED"); };
    const client = createDesignerPurchaseClient({ requestWithMetadata: (path, options) => apiClient.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }) }, fence);
    void client.quote({ designVersionId: product.context.designVersionId, variantId: variant, quantity }).then(next => { fence(); setQuote(next); })
      .catch(() => { if (active && ticket === epoch.current && isActive()) setQuoteError(true); });
    return () => { active = false; };
  }, [product, variant, quantity, priceAttempt, scope, binding, focused, apiClient, isActive]);
  const shownQuote = focused && quote?.designVersionId === product?.context.designVersionId && quote?.variantId === variant && quote?.quantity === quantity ? quote : null;
  async function add() {
    if (!isActive() || cartFlight.current || !shownQuote && !pending.current) return;
    pending.current ??= { quote: shownQuote!, key: createSessionBoundIdempotencyKey(binding, "commerce-cart-add") };
    const intent = pending.current, ticket = epoch.current;
    const fence = () => { if (ticket !== epoch.current || !isActive()) throw Error("CART_SCOPE_CHANGED"); };
    const client = createDesignerCartClient({ requestWithMetadata: (path, options) => apiClient.requestWithMetadata(path, { ...options, expectedSessionBinding: binding }) }, fence);
    cartFlight.current = true; setCartState("adding");
    try { await client.add(intent.quote, intent.key); fence(); pending.current = null; setCartState("added"); }
    catch (failure) {
      if (ticket === epoch.current && isActive()) {
        // Only explicit server rejections prove that the mutation did not commit.
        const rejected = failure instanceof MobileApiError && failure.kind === "server" && [
          "AI_DESIGNER_CART_QUOTE_CHANGED", "AI_DESIGNER_CART_SELECTION_EXISTS", "AI_DESIGNER_CART_LIMIT_REACHED",
          "AI_DESIGNER_CART_SCHEMA_REQUIRED", "AI_DESIGNER_PURCHASE_STOCK_SHORTAGE", "AI_DESIGNER_PURCHASE_PRODUCT_UNAVAILABLE",
        ].includes(failure.code);
        if (rejected) { pending.current = null; setQuote(null); setQuoteError(true); }
        setCartState(rejected ? "rejected" : "error");
      }
    }
    finally { if (ticket === epoch.current) cartFlight.current = false; }
  }
  return { product, quote: shownQuote, error, quoteError, variant, quantity, cartState,
    cartUncertain: cartState === "adding" || cartState === "error", active: focused,
    choose: (id: string) => { if (!pending.current) { setVariant(id); setQuote(null); setCartState("idle"); } },
    changeQuantity: (next: number) => { if (!pending.current && Number.isInteger(next) && next >= 1 && next <= 99) { setQuantity(next); setQuote(null); setCartState("idle"); } },
    retry: () => setAttempt(value => value + 1), refreshPrice: () => { setQuote(null); setPriceAttempt(value => value + 1); }, add,
  };
}
