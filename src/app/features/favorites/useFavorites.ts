import { useCallback, useEffect, useRef, useState } from "react";
import { mergeCloudProductIds } from "../../utils/catalogSync";
import { readStored } from "../../utils/localStorage";
import type { ProductItem } from "../catalog/viewModel";
import { useAccountState } from "../shared/useAccountState";
import { getFavorite, listFavoritePage, setFavorite } from "./api";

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
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [pageBusy, setPageBusy] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const pageRevision = useRef(0);
  const sessionRevision = useRef(0);
  const pendingIntents = useRef(new Map<string, string>());
  const busyProducts = useRef(new Set<string>());

  useEffect(() => {
    if (presentationDemo) window.localStorage.setItem("atelier.demo.saved", JSON.stringify([...savedIds]));
  }, [presentationDemo, savedIds]);

  useEffect(() => {
    sessionRevision.current += 1;
    pendingIntents.current.clear();
    busyProducts.current.clear();
  }, [accountId, cloudModeEnabled, hasCloudIdentity, presentationDemo]);

  useEffect(() => {
    const currentRevision = ++pageRevision.current;
    queueMicrotask(() => {
      if (pageRevision.current !== currentRevision) return;
      setNextCursor(null);
      setPageError(null);
      setPageBusy(false);
      if (!cloudModeEnabled || !hasCloudIdentity || catalogLoading) return;
      setPageBusy(true);
      void listFavoritePage()
        .then(page => {
          if (pageRevision.current !== currentRevision) return;
          setSavedIds(current => new Set(mergeCloudProductIds(presentationDemo ? [...current] : [],page.items.filter(item => item.active).map(item => item.product_id),products)));
          setNextCursor(page.nextCursor);
        })
        .catch(caught => {
          if (pageRevision.current !== currentRevision) return;
          const message = caught instanceof Error ? caught.message : "账号收藏加载失败，请稍后重试";
          setPageError(message);
          onNotice(message);
        })
        .finally(() => { if (pageRevision.current === currentRevision) setPageBusy(false); });
    });
    return () => { pageRevision.current += 1; };
  }, [accountId, catalogLoading, cloudModeEnabled, hasCloudIdentity, onNotice, presentationDemo, products, setSavedIds]);

  const loadMore = useCallback(async () => {
    const cursor = nextCursor;
    if (pageBusy || !cloudModeEnabled || !hasCloudIdentity || (!cursor && !pageError)) return;
    const currentRevision = pageRevision.current;
    setPageBusy(true);
    setPageError(null);
    try {
      const page = await listFavoritePage(cursor);
      if (pageRevision.current !== currentRevision) return;
      setSavedIds(current => new Set(mergeCloudProductIds((cursor || presentationDemo) ? [...current] : [], page.items.filter(item => item.active).map(item => item.product_id), products)));
      setNextCursor(page.nextCursor);
    } catch (caught) {
      if (pageRevision.current !== currentRevision) return;
      const message = caught instanceof Error ? caught.message : "收藏续页加载失败，请重试";
      setPageError(message);
      onNotice(message);
    } finally {
      if (pageRevision.current === currentRevision) setPageBusy(false);
    }
  }, [cloudModeEnabled, hasCloudIdentity, nextCursor, onNotice, pageBusy, pageError, presentationDemo, products, setSavedIds]);

  const toggle = async (id: number) => {
    const removing = savedIds.has(id);
    const product = products.find(candidate => candidate.id === id);
    if (product?.remoteId && cloudModeEnabled && hasCloudIdentity && busyProducts.current.has(product.remoteId)) {
      onNotice("收藏状态正在确认，请稍候");
      return;
    }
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
    const remoteId = product.remoteId, desired = !removing, intent = `${remoteId}:${desired}`;
    const currentRevision = sessionRevision.current, key = pendingIntents.current.get(intent) ?? crypto.randomUUID();
    pendingIntents.current.set(intent, key);
    busyProducts.current.add(remoteId);
    try {
      await setFavorite(remoteId, desired, key);
      if (sessionRevision.current !== currentRevision) return;
      pendingIntents.current.delete(intent);
      onNotice(removing ? "已取消收藏并同步" : "已加入收藏并同步");
    } catch (caught) {
      if (sessionRevision.current !== currentRevision) return;
      try {
        const authority = await getFavorite(remoteId);
        if (sessionRevision.current !== currentRevision) return;
        setSavedIds(current => { const next = new Set(current); if (authority.active) next.add(id); else next.delete(id); return next; });
        if (authority.active === desired) {
          pendingIntents.current.delete(intent);
          onNotice(removing ? "已确认取消收藏" : "已确认加入收藏");
          return;
        }
      } catch {
        // The same caller-owned key remains attached to this intent for an explicit retry.
      }
      setSavedIds(current => { const next = new Set(current); if (removing) next.add(id); else next.delete(id); return next; });
      onNotice(caught instanceof Error ? `${caught.message}，操作已撤销，可稍后重试` : "收藏同步失败，操作已撤销，可稍后重试");
    } finally {
      busyProducts.current.delete(remoteId);
    }
  };

  return { savedIds, toggle, hasMore: nextCursor !== null, loadMore, pageBusy, pageError };
}
