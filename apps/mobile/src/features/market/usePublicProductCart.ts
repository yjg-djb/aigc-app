import { useCallback, useState } from "react";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicProduct, PublicProductVariant } from "../../shared/catalog/publicCatalogTypes.ts";
import { commerceRepository } from "../../shared/commerce/commerce.ts";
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
  const mutation = useCommerceMutationController(session.sessionBinding);
  const [selection, setSelection] = useState<{ readonly productId: string; readonly variantId: string | null }>({ productId: product.id, variantId: null });
  const selectedVariantId = selection.productId === product.id ? selection.variantId : null;
  const selectedVariant = product.variants.find((variant) => variant.id === selectedVariantId) ?? null;
  const selectionReady = product.variants.length === 0 || Boolean(selectedVariant && selectedVariant.stock > 0);
  const targetVariantId = selectedVariant?.id ?? null;
  const existingItem = selectionReady && cart.state.status === "content"
    ? cart.state.data.items.find((item) => sameLine(item, product.id, targetVariantId)) ?? null
    : null;

  const selectVariant = useCallback((variant: PublicProductVariant) => {
    if (variant.productId !== product.id || variant.stock < 1 || mutation.busy || mutation.canRetrySameKey) return;
    setSelection({ productId: product.id, variantId: variant.id });
    mutation.reset();
  }, [mutation, product.id]);

  const add = useCallback(async (): Promise<CommerceMutationOutcome> => {
    if (!selectionReady || (cart.state.status !== "content" && cart.state.status !== "empty") || existingItem) return "failure";
    let written: CommerceCartItem | null = null;
    const input = { productId: product.id, variantId: targetVariantId, quantity: 1, customization: {}, expectedUpdatedAt: null } as const;
    const outcome = await mutation.execute({
      fingerprint: commerceMutationFingerprint(input),
      operation: "commerce-cart-add",
      targetId: `${product.id}:${targetVariantId ?? "base"}`,
      successMessage: "商品已加入购物车，并完成服务端权威重读。",
      mutate: async (key) => { written = await commerceRepository.addCartItem(input, key); },
      readAuthority: () => commerceRepository.listCartSnapshot(),
      acceptAuthority: cart.acceptAuthoritative,
      verifyAuthority: (authoritative) => {
        const expected = written as CommerceCartItem | null;
        if (!expected || !authoritative.items.some((current) => (
          current.id === expected.id
          && current.productId === product.id
          && current.variantId === targetVariantId
          && current.quantity === 1
          && current.updatedAt === expected.updatedAt
        ))) {
          throw new MobileApiError({
            kind: "protocol",
            code: "COMMERCE_AUTHORITY_MISMATCH",
            message: "购物车新增回执与服务端重读结果不一致，当前结果尚未确认。",
          });
        }
      },
    });
    return outcome;
  }, [cart.acceptAuthoritative, cart.state.status, existingItem, mutation, product.id, selectionReady, targetVariantId]);

  const retryMutation = useCallback(() => mutation.retry(), [mutation]);
  const authenticate = session.status === "unverified" ? session.verify : session.signIn;

  return {
    add,
    authenticate,
    cart,
    existingItem,
    mutation,
    retryMutation,
    selectedVariant,
    selectedVariantId,
    selectionReady,
    selectVariant,
    sessionBusy: session.busy,
  };
}
