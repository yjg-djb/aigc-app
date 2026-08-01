import { type Dispatch, type SetStateAction, useEffect } from "react";

import { cartLineKey, type CartLineState } from "../domain/cart";
import { type ProductItem } from "../domain/catalog";
import {
  isValidCreationPayload,
  type CreatedProductPayload,
} from "../domain/creation";
import {
  listAddresses,
  listCart,
  listCreations,
  listFavorites,
  listOrders,
  type ApiAddress,
} from "../services/api";
import { mergeCloudProductIds } from "../utils/catalogSync";
import { apiOrderToDisplayOrder, type DisplayOrder } from "../utils/commerce";

type UseAccountDataSyncOptions = {
  authReady: boolean;
  catalogLoading: boolean;
  catalogProducts: ProductItem[];
  cloudModeEnabled: boolean;
  demoOrders: DisplayOrder[];
  hasCloudIdentity: boolean;
  identityKey: string | null;
  presentationDemo: boolean;
  setAddresses: Dispatch<SetStateAction<ApiAddress[]>>;
  setCartLines: Dispatch<SetStateAction<CartLineState[]>>;
  setCreatedProducts: Dispatch<SetStateAction<CreatedProductPayload[]>>;
  setOrders: Dispatch<SetStateAction<DisplayOrder[]>>;
  setSavedIds: Dispatch<SetStateAction<Set<number>>>;
  showNotice: (message: string) => void;
};

export function useAccountDataSync({
  authReady,
  catalogLoading,
  catalogProducts,
  cloudModeEnabled,
  demoOrders,
  hasCloudIdentity,
  identityKey,
  presentationDemo,
  setAddresses,
  setCartLines,
  setCreatedProducts,
  setOrders,
  setSavedIds,
  showNotice,
}: UseAccountDataSyncOptions) {
  useEffect(() => {
    if (!authReady || (cloudModeEnabled && !hasCloudIdentity)) return;
    let active = true;
    listCreations<CreatedProductPayload>()
      .then(remoteItems => {
        if (!active) return;
        const validRemoteItems = remoteItems.filter(isValidCreationPayload);
        if (presentationDemo) {
          if (!validRemoteItems.length) return;
          setCreatedProducts(localItems => [
            ...validRemoteItems,
            ...localItems.filter(local => !validRemoteItems.some(remote => remote.item.id === local.item.id)),
          ]);
          return;
        }
        setCreatedProducts(validRemoteItems);
      })
      .catch(() => {
        if (active && !presentationDemo) {
          showNotice("云端作品暂时无法同步，已保留本账号最近数据");
        }
      });
    return () => { active = false; };
  }, [
    authReady,
    cloudModeEnabled,
    hasCloudIdentity,
    identityKey,
    presentationDemo,
    setCreatedProducts,
    showNotice,
  ]);

  useEffect(() => {
    if (!cloudModeEnabled || !authReady || !hasCloudIdentity || catalogLoading) return;

    let active = true;
    Promise.all([listFavorites(), listCart()])
      .then(([favorites, cart]) => {
        if (!active) return;
        const cloudFavoriteIds = mergeCloudProductIds(
          [],
          favorites.map(item => item.product_id),
          catalogProducts,
        );
        setSavedIds(current => new Set(presentationDemo
          ? [...new Set([...cloudFavoriteIds, ...current])]
          : cloudFavoriteIds));
        const cloudLines = cart.flatMap<CartLineState>(cartItem => {
          const product = catalogProducts.find(item => item.remoteId === cartItem.product_id);
          if (!product) return [];
          const variantId = cartItem.variant_id || undefined;
          return [{
            key: cartLineKey(product.id, variantId),
            productId: product.id,
            variantId,
            quantity: Math.max(1, Math.min(Number(cartItem.quantity) || 1, 99)),
            remoteCartId: cartItem.id,
          }];
        });
        setCartLines(current => {
          if (!presentationDemo) return cloudLines;
          const cloudKeys = new Set(cloudLines.map(line => line.key));
          return [...cloudLines, ...current.filter(line => !cloudKeys.has(line.key))];
        });
      })
      .catch(() => {
        if (active && !presentationDemo) {
          showNotice("云端收藏与购物车暂时无法同步，已保留本机数据");
        }
      });

    return () => { active = false; };
  }, [
    authReady,
    catalogLoading,
    catalogProducts,
    cloudModeEnabled,
    hasCloudIdentity,
    identityKey,
    presentationDemo,
    setCartLines,
    setSavedIds,
    showNotice,
  ]);

  useEffect(() => {
    if (!cloudModeEnabled || !authReady || !hasCloudIdentity || catalogLoading) return;

    let active = true;
    Promise.all([listAddresses(), listOrders()])
      .then(([remoteAddresses, remoteOrders]) => {
        if (!active) return;
        const cloudOrders = remoteOrders.map(order => apiOrderToDisplayOrder(order, catalogProducts));
        setAddresses(remoteAddresses);
        setOrders(presentationDemo
          ? [
              ...cloudOrders,
              ...demoOrders.filter(demoOrder => !cloudOrders.some(order => order.id === demoOrder.id)),
            ]
          : cloudOrders);
      })
      .catch(() => {
        if (active && !presentationDemo) {
          showNotice("云端地址与订单暂时无法同步，已保留本机订单");
        }
      });

    return () => { active = false; };
  }, [
    authReady,
    catalogLoading,
    catalogProducts,
    cloudModeEnabled,
    demoOrders,
    hasCloudIdentity,
    identityKey,
    presentationDemo,
    setAddresses,
    setOrders,
    showNotice,
  ]);
}
