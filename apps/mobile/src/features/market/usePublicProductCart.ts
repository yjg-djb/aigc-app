import { useCallback, useState } from "react";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useLoginRedirect } from "../../platform/navigation/LoginRedirect.tsx";
import type { PublicProduct, PublicProductVariant } from "../../shared/catalog/publicCatalogTypes.ts";
import { assertCartMutationAuthority } from "../../shared/commerce/commerceMutationAuthority.ts";
import { commerceMutationFingerprint } from "../../shared/commerce/commerceMutationState.ts";
import type { CommerceCartItem } from "../../shared/commerce/commerceTypes.ts";
import { useCommerceCart } from "../commerce/useCommerceReads.ts";
import { useCommerceMutationController, type CommerceMutationOutcome } from "../commerce/useCommerceMutationController.ts";

function sameLine(item: CommerceCartItem, productId: string, variantId: string | null): boolean {
  return item.productId === productId && item.variantId === variantId;
}

export function usePublicProductCart(product: PublicProduct) {
  const session = useMobileSession();
  const cart = useCommerceCart();
  const mutation = useCommerceMutationController(session.sessionBinding, cart.authorityReceiver);
  const [selection, setSelection] = useState<{ readonly productId: string; readonly variantId: string | null }>({ productId: product.id, variantId: null });
  const selectedVariantId = selection.productId === product.id ? selection.variantId : null;
  const selectedVariant = product.variants.find((variant) => variant.id === selectedVariantId && variant.salePaused !== true) ?? null;
  const selectionReady = product.variants.length === 0 || Boolean(selectedVariant && selectedVariant.salePaused !== true && selectedVariant.stock > 0);
  const targetVariantId = selectedVariant?.id ?? null;
  const matchingItems = selectionReady && cart.state.status === "content"
    ? cart.state.data.items.filter((item) => sameLine(item, product.id, targetVariantId)) : [];
  // The public detail buys the original product. A design on the same SKU is not that line.
  const existingItem = matchingItems.find(item => Object.keys(item.customization).length === 0) ?? null;
  // The current server has one line per product/SKU. Never overwrite a design to add its original.
  const customizationConflict = !existingItem && matchingItems.length > 0;

  const selectVariant = useCallback((variant: PublicProductVariant | null) => {
    if (mutation.busy || mutation.canRetrySameKey) return;
    const current = variant ? product.variants.find(item => item.id === variant.id && item.productId === product.id) : null;
    if (variant && (variant.productId !== product.id || !current || current.salePaused === true || current.stock < 1)) return;
    setSelection({ productId: product.id, variantId: current?.id ?? null });
    mutation.reset();
  }, [mutation, product.id, product.variants]);

  const add = useCallback(async (quantity = 1): Promise<CommerceMutationOutcome> => {
    if (!selectionReady || (cart.state.status !== "content" && cart.state.status !== "empty") || existingItem || customizationConflict) return "failure";
    const maxStock = selectedVariant ? Math.min(99, selectedVariant.stock) : 99;
    const safeQuantity = Math.max(1, Math.min(maxStock, Math.trunc(Number.isFinite(quantity) ? quantity : 1)));
    let written: CommerceCartItem | null = null;
    const input = { productId: product.id, variantId: targetVariantId, quantity: safeQuantity, customization: {}, expectedUpdatedAt: null } as const;
    const outcome = await mutation.execute({
      fingerprint: commerceMutationFingerprint(input),
      operation: "commerce-cart-add",
      targetId: `${product.id}:${targetVariantId ?? "base"}`,
      successMessage: "已加入购物车",
      mutate: async (key, commerceRepository) => { written = await commerceRepository.addCartItem(input, key); },
      readAuthority: (commerceRepository) => commerceRepository.listCartSnapshot(),
      verifyAuthority: (authoritative) => assertCartMutationAuthority({
        productId: product.id,
        variantId: targetVariantId,
        quantity: safeQuantity,
        customization: {},
      }, written, authoritative),
    });
    return outcome;
  }, [cart.state.status, customizationConflict, existingItem, mutation, product.id, selectedVariant, selectionReady, targetVariantId]);

  const retryMutation = useCallback(() => mutation.retry(), [mutation]);
  const requestLogin = useLoginRedirect();
  const authenticate = requestLogin ?? (session.status === "unverified" ? session.verify : session.signIn);

  return {
    authenticated: session.status === "authenticated" && session.sessionBinding !== null,
    add,
    authenticate,
    cart,
    customizationConflict,
    existingItem,
    mutation,
    retryMutation,
    selectedVariant,
    selectedVariantId,
    selectionReady,
    selectVariant,
    sessionBusy: session.busy,
    sessionBinding: session.sessionBinding,
  };
}
