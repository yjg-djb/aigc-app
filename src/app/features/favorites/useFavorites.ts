import { useEffect } from "react";
import { mergeCloudProductIds } from "../../utils/catalogSync";
import { readStored } from "../../utils/localStorage";
import type { ProductItem } from "../catalog/viewModel";
import { useAccountState } from "../shared/useAccountState";
import { addFavorite, listFavorites, removeFavorite } from "./api";

const EMPTY_SAVED_IDS = new Set<number>();

type FavoritesOptions = {
  accountId: string | null;
  catalogLoading: boolean;
  cloudModeEnabled: boolean;
  hasCloudIdentity: boolean;
  onNotice: (message: string) => void;
  presentationDemo: boolean;
  products: ProductItem[];
};

export function useFavorites({
  accountId,
  catalogLoading,
  cloudModeEnabled,
  hasCloudIdentity,
  onNotice,
  presentationDemo,
  products,
}: FavoritesOptions) {
  const accountKey = presentationDemo ? "demo" : accountId ?? "anonymous";
  const [savedIds, setSavedIds] = useAccountState(
    accountKey,
    () => presentationDemo
      ? new Set(readStored<number[]>("atelier.demo.saved", [1, 4, 6]))
      : EMPTY_SAVED_IDS,
    EMPTY_SAVED_IDS,
  );

  useEffect(() => {
    if (presentationDemo) window.localStorage.setItem("atelier.demo.saved", JSON.stringify([...savedIds]));
  }, [presentationDemo, savedIds]);

  useEffect(() => {
    if (!cloudModeEnabled || !hasCloudIdentity || catalogLoading) return;

    let active = true;
    listFavorites()
      .then(favorites => {
        if (!active) return;
        setSavedIds(current => new Set(mergeCloudProductIds(
          presentationDemo ? [...current] : [],
          favorites.map(item => item.product_id),
          products,
        )));
      })
      .catch(() => {
        if (active) onNotice("账号收藏加载失败，请稍后重试");
      });
    return () => { active = false; };
  }, [accountId, catalogLoading, cloudModeEnabled, hasCloudIdentity, onNotice, presentationDemo, products, setSavedIds]);

  const toggle = async (id: number) => {
    const removing = savedIds.has(id);
    const product = products.find(candidate => candidate.id === id);
    setSavedIds(current => {
      const next = new Set(current);
      if (removing) next.delete(id);
      else next.add(id);
      return next;
    });
    if (!product?.remoteId || !cloudModeEnabled || !hasCloudIdentity) {
      onNotice(removing ? "已取消收藏（仅保存在本机）" : "已加入收藏（仅保存在本机）");
      return;
    }
    try {
      await (removing ? removeFavorite(product.remoteId) : addFavorite(product.remoteId));
      onNotice(removing ? "已取消收藏并同步" : "已加入收藏并同步");
    } catch {
      setSavedIds(current => {
        const next = new Set(current);
        if (removing) next.add(id);
        else next.delete(id);
        return next;
      });
      onNotice("收藏同步失败，操作已撤销，请稍后重试");
    }
  };

  return { savedIds, toggle };
}
