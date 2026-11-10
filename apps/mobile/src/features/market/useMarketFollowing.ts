import { useCallback } from "react";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import type { MobileApiError } from "../../platform/network/apiError.ts";
import { createMarketFollowingRepository, type FollowedStore, type FollowingProduct, type MarketFollowingSource } from "../../shared/catalog/marketFollowingRepository.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { useMarketBrowseRead } from "../../shared/catalog/MarketBrowseCacheProvider.tsx";
import { useMarketInvalidationRevision } from "../../shared/catalog/MarketInvalidationProvider.tsx";
import { loadMoreMarketPages, reloadMarketPages, type MarketPagedData } from "../../shared/catalog/marketBrowsePagination.ts";

export type MarketFollowingView =
  | { readonly status: "signed-out" }
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly error: MobileApiError }
  | { readonly status: "ready"; readonly stores: readonly FollowedStore[]; readonly suggestions: readonly FollowedStore[];
      readonly products: readonly FollowingProduct[]; readonly nextCursor: string | null };
const emptyStores: readonly FollowedStore[] = [];
const options = () => ({ publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined });

/** Stores have one shared cache key; each product source owns its cursor window. */
export function useMarketFollowing(source: MarketFollowingSource, visible: boolean) {
  const signedIn = useMobileSession().status === "authenticated";
  const followingRevision = useMarketInvalidationRevision("following");
  const favoritesRevision = useMarketInvalidationRevision("favorites");
  const storesQuery = useMarketBrowseRead({ cacheKey: "shared-followed-stores", visible: visible && signedIn, revision: followingRevision,
    load: client => createMarketFollowingRepository(client, options()).stores() });
  const productsQuery = useMarketBrowseRead<MarketPagedData<FollowingProduct>>({ cacheKey: `following:${source}`, visible: visible && signedIn,
    revision: source === "stores" ? followingRevision : favoritesRevision,
    load: (client, previous) => reloadMarketPages(cursor => createMarketFollowingRepository(client, options()).products(source, cursor), previous) });
  const stores = signedIn && storesQuery.read.status === "ready" ? storesQuery.read.data.items : emptyStores;
  const suggestions = signedIn && storesQuery.read.status === "ready" ? storesQuery.read.data.suggestions : emptyStores;
  const products = productsQuery.read;
  const view: MarketFollowingView = !signedIn ? { status: "signed-out" }
    : products.status === "error" ? products : storesQuery.read.status === "error" ? storesQuery.read
    : products.status === "ready" && storesQuery.read.status === "ready"
      ? { status: "ready", stores, suggestions, products: products.data.items, nextCursor: products.data.nextCursor }
      : { status: "loading" };
  const { refresh: refreshStores } = storesQuery;
  const { refresh: refreshProducts, update: updateProducts } = productsQuery;
  const refresh = useCallback(async () => { await Promise.all([refreshStores(), refreshProducts()]); }, [refreshStores, refreshProducts]);
  // Snapshot errors remain visible; imperative retries do not produce an unhandled promise rejection.
  const retry = useCallback(() => { void refresh().catch(() => undefined); }, [refresh]);
  const loadMore = useCallback(() => {
    void updateProducts((client, current) => loadMoreMarketPages(cursor => createMarketFollowingRepository(client, options()).products(source, cursor), current))
      .catch(() => undefined);
  }, [source, updateProducts]);
  return { view, stores, suggestions, storesLoading: signedIn && storesQuery.read.status === "loading",
    storesError: signedIn ? storesQuery.read.status === "error" ? storesQuery.read.error : storesQuery.refreshError : null,
    retry, refresh, loadMore, loadingMore: productsQuery.updating,
    pageFailure: productsQuery.updateError, capped: products.status === "ready" && products.data.capped,
    refreshing: storesQuery.refreshing || productsQuery.refreshing,
    refreshError: productsQuery.refreshError ?? storesQuery.refreshError };
}
