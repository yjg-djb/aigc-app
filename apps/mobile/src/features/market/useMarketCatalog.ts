import { useCallback } from "react";
import { MobileApiError } from "../../platform/network/apiError.ts";
import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import type { PublicReadState } from "../../shared/api/publicReadState.ts";
import { assessRuntimeReadiness, createRuntimeReadinessRepository } from "../../shared/api/runtimeReadinessRepository.ts";
import { createPublicCatalogRepository } from "../../shared/catalog/publicCatalogRepository.ts";
import { useMarketBrowseRead } from "../../shared/catalog/MarketBrowseCacheProvider.tsx";
import type { PublicCatalogPresentationEvidence, PublicCatalogPresentationRead, PublicProductListItem } from "../../shared/catalog/publicCatalogTypes.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import type { MarketExperienceView } from "./marketExperiencePagination.ts";
import { mergeMarketProductPage } from "./marketProductPagination.ts";

export type ConnectedMarketData = {
  /** Optional legacy editorial data: the current market renders only the product catalogue. */
  readonly experience?: MarketExperienceView;
  readonly products: readonly PublicProductListItem[];
  readonly nextProductCursor: string | null;
  readonly productsCapped: boolean;
  readonly loadedProductPages?: number;
  readonly loadedProductCursors?: readonly string[];
  readonly productPresentationEvidence: PublicCatalogPresentationEvidence<"none">;
  readonly experiencePresentationEvidence?: PublicCatalogPresentationEvidence<"none">;
};
export type MarketCatalogState = { readonly status: "preview" } | PublicReadState<ConnectedMarketData>;
const MAX_LOADED = 100;
const PAGE_SIZE = 20;
const MAX_PAGES = MAX_LOADED / PAGE_SIZE;
const origin = () => mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined;
function evidence<T>({ auth, scope, clientRequestId, requestId, traceId }: PublicCatalogPresentationRead<T, "none">): PublicCatalogPresentationEvidence<"none"> {
  return { auth, scope, clientRequestId, requestId, traceId };
}

/** Revalidate the loaded window atomically. A return must not replace five loaded pages with page one. */
export async function readMarketCatalogue(client: MobileApiClient, previous?: ConnectedMarketData): Promise<ConnectedMarketData> {
  const assessment = assessRuntimeReadiness(await createRuntimeReadinessRepository(client).getSnapshots(), "public-read");
  if (assessment.status === "blocked") throw new MobileApiError({ kind: "configuration", code: "PUBLIC_READ_NOT_READY",
    message: "预发布市场尚未达到移动端接入条件。", details: { blockers: assessment.blockers.map(item => item.code) } });
  const repository = createPublicCatalogRepository(client, { publicAssetOrigin: origin() });
  const first = await repository.listProductPage({ limit: PAGE_SIZE });
  let data: ConnectedMarketData = { products: first.value.items, nextProductCursor: first.value.nextCursor,
    productsCapped: false, loadedProductPages: 1, loadedProductCursors: [], productPresentationEvidence: evidence(first) };
  const pages = Math.min(MAX_PAGES, previous?.loadedProductPages ?? Math.max(1, Math.ceil((previous?.products.length ?? 0) / PAGE_SIZE)));
  for (let index = 1; index < pages && data.nextProductCursor; index++) {
    data = await loadMoreMarketCatalogue(client, data);
  }
  return data;
}

/** Pagination and refresh use the same bounded window, including sparse server pages. */
export async function loadMoreMarketCatalogue(client: MobileApiClient, current: ConnectedMarketData): Promise<ConnectedMarketData> {
  const cursor = current.nextProductCursor;
  if (!cursor || current.productsCapped) return current;
  const pages = current.loadedProductPages ?? 1;
  if (pages >= MAX_PAGES) return { ...current, productsCapped: true, nextProductCursor: null };
  const page = await createPublicCatalogRepository(client, { publicAssetOrigin: origin() }).listProductPage({ cursor, limit: PAGE_SIZE });
  const cursors = [...(current.loadedProductCursors ?? []), cursor];
  if (page.value.nextCursor && cursors.includes(page.value.nextCursor)) throw new MobileApiError({
    kind: "protocol", code: "MARKET_PRODUCT_CONTINUATION_INVALID", message: "商品目录游标重复，请重新读取。" });
  const merged = mergeMarketProductPage(current.products, cursor, page.value, MAX_LOADED);
  const capped = merged.capped || pages + 1 >= MAX_PAGES && merged.nextCursor !== null;
  return { ...current, products: merged.products, nextProductCursor: capped ? null : merged.nextCursor, productsCapped: capped,
    loadedProductPages: pages + 1, loadedProductCursors: cursors, productPresentationEvidence: evidence(page) };
}

export function useMarketCatalog(visible = true) {
  const configured = mobileApiConfiguration.status === "configured";
  const query = useMarketBrowseRead<ConnectedMarketData>({ cacheKey: "recommended", visible: configured && visible,
    ttlMs: 60_000, load: readMarketCatalogue });
  const { read, refresh, update } = query;
  const state: MarketCatalogState = !configured ? { status: "preview" } : query.read.status === "ready"
    ? { status: query.read.data.products.length ? "content" : "empty", data: query.read.data } : query.read;
  const retry = useCallback(() => { void refresh().catch(() => undefined); }, [refresh]);
  const loadMoreProducts = useCallback(() => {
    if (read.status !== "ready" || !read.data.nextProductCursor || read.data.productsCapped) return;
    // update owns the request, error presentation and concurrency guard; its failure is shown below.
    void update(loadMoreMarketCatalogue).catch(() => undefined);
  }, [read, update]);
  return { state, retry, loadMoreProducts, loadingMoreProducts: query.updating,
    productPageFailure: query.updateError, refreshing: query.refreshing, refreshError: query.refreshError, maxLoaded: MAX_LOADED };
}
