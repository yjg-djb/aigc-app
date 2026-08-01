import { type Dispatch, type SetStateAction, useCallback } from "react";

import { cartLineKey, type CartLineState } from "../domain/cart";
import type { ProductItem } from "../domain/catalog";
import {
  addCartItem,
  addFavorite,
  removeCartItem,
  removeFavorite,
  updateCartItem,
} from "../services/api";
import { describeApiError } from "../services/api/errors";

type UseFavoriteCartActionsOptions = {
  cartLines: CartLineState[];
  catalogProducts: ProductItem[];
  cloudModeEnabled: boolean;
  hasCloudIdentity: boolean;
  onProductDetail: (item: ProductItem) => void;
  savedIds: Set<number>;
  setCartLines: Dispatch<SetStateAction<CartLineState[]>>;
  setSavedIds: Dispatch<SetStateAction<Set<number>>>;
  showNotice: (message: string) => void;
};

export function useFavoriteCartActions({
  cartLines,
  catalogProducts,
  cloudModeEnabled,
  hasCloudIdentity,
  onProductDetail,
  savedIds,
  setCartLines,
  setSavedIds,
  showNotice,
}: UseFavoriteCartActionsOptions) {
  const toggleSave = useCallback(async (id: number) => {
    const removing = savedIds.has(id);
    const product = catalogProducts.find(item => item.id === id);
    setSavedIds(current => {
      const next = new Set(current);
      if (removing) next.delete(id);
      else next.add(id);
      return next;
    });
    if (!product?.remoteId || !cloudModeEnabled || !hasCloudIdentity) {
      showNotice(removing ? "已取消收藏（仅保存在本机）" : "已加入收藏（仅保存在本机）");
      return;
    }
    try {
      await (removing ? removeFavorite(product.remoteId) : addFavorite(product.remoteId));
      showNotice(removing ? "已取消收藏并同步" : "已加入收藏并同步");
    } catch (caught) {
      setSavedIds(current => {
        const next = new Set(current);
        if (removing) next.add(id);
        else next.delete(id);
        return next;
      });
      showNotice(describeApiError(
        caught,
        "收藏同步失败，操作已撤销，请稍后重试",
      ).message);
    }
  }, [
    catalogProducts,
    cloudModeEnabled,
    hasCloudIdentity,
    savedIds,
    setSavedIds,
    showNotice,
  ]);

  const addToCart = useCallback(async (item: ProductItem) => {
    const variant = item.selectedVariant;
    if (item.variants?.length && !variant) {
      showNotice("请先选择颜色、尺码等商品规格");
      onProductDetail(item);
      return false;
    }
    if (variant && variant.stock <= 0) {
      showNotice("当前规格暂时缺货");
      return false;
    }
    const key = cartLineKey(item.id, variant?.id);
    if (cartLines.some(line => line.key === key)) {
      showNotice("该规格已在购物车中，可在购物车调整数量");
      return false;
    }
    const line: CartLineState = {
      key,
      productId: item.id,
      variantId: variant?.id,
      quantity: 1,
    };
    setCartLines(lines => [line, ...lines]);
    if (!item.remoteId || !cloudModeEnabled || !hasCloudIdentity) {
      showNotice("已加入购物车（仅保存在本机）");
      return true;
    }
    try {
      const created = await addCartItem({
        productId: item.remoteId,
        variantId: variant?.id,
        quantity: 1,
        customization: variant?.attributes,
      });
      setCartLines(lines => lines.map(current => (
        current.key === key ? { ...current, remoteCartId: created.id } : current
      )));
      showNotice("已加入购物车并同步");
      return true;
    } catch (caught) {
      setCartLines(lines => lines.filter(current => current.key !== key));
      showNotice(describeApiError(
        caught,
        "购物车同步失败，操作已撤销，请稍后重试",
      ).message);
      return false;
    }
  }, [
    cartLines,
    cloudModeEnabled,
    hasCloudIdentity,
    onProductDetail,
    setCartLines,
    showNotice,
  ]);

  const removeFromCart = useCallback(async (item: ProductItem) => {
    const key = item.cartLineId ?? cartLineKey(item.id, item.selectedVariant?.id);
    const previous = cartLines.find(line => line.key === key);
    if (!previous) return;
    setCartLines(lines => lines.filter(line => line.key !== key));
    if (!previous.remoteCartId || !cloudModeEnabled || !hasCloudIdentity) {
      showNotice("已移出购物车（仅保存在本机）");
      return;
    }
    try {
      await removeCartItem(previous.remoteCartId);
      showNotice("已移出购物车并同步");
    } catch (caught) {
      setCartLines(lines => lines.some(line => line.key === key) ? lines : [previous, ...lines]);
      showNotice(describeApiError(
        caught,
        "购物车同步失败，操作已撤销，请稍后重试",
      ).message);
    }
  }, [cartLines, cloudModeEnabled, hasCloudIdentity, setCartLines, showNotice]);

  const updateCartQuantity = useCallback(async (
    item: ProductItem,
    requestedQuantity: number,
  ) => {
    const key = item.cartLineId ?? cartLineKey(item.id, item.selectedVariant?.id);
    const previous = cartLines.find(line => line.key === key);
    if (!previous) return;
    const maxQuantity = Math.min(item.selectedVariant?.stock ?? 99, 99);
    const quantity = Math.max(1, Math.min(requestedQuantity, maxQuantity));
    if (quantity === previous.quantity) return;
    setCartLines(lines => lines.map(line => line.key === key ? { ...line, quantity } : line));
    if (!item.remoteId || !cloudModeEnabled || !hasCloudIdentity) return;
    try {
      const updated = previous.remoteCartId
        ? await updateCartItem(previous.remoteCartId, {
            quantity,
            customization: item.selectedVariant?.attributes,
          })
        : await addCartItem({
            productId: item.remoteId,
            variantId: item.selectedVariant?.id,
            quantity,
            customization: item.selectedVariant?.attributes,
          });
      setCartLines(lines => lines.map(line => (
        line.key === key ? { ...line, remoteCartId: updated.id } : line
      )));
    } catch (caught) {
      setCartLines(lines => lines.map(line => line.key === key ? previous : line));
      showNotice(describeApiError(caught, "数量更新失败，已恢复原数量").message);
    }
  }, [cartLines, cloudModeEnabled, hasCloudIdentity, setCartLines, showNotice]);

  return {
    addToCart,
    removeFromCart,
    toggleSave,
    updateCartQuantity,
  };
}
