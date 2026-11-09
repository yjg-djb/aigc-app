import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicReadState } from "../../shared/api/publicReadState.ts";
import { classifyPublicReadFailure, publicReadLoading, settlePublicRead } from "../../shared/api/publicReadState.ts";
import { runtimeReadinessRepository } from "../../shared/api/runtimeReadiness.ts";
import { assessRuntimeReadiness } from "../../shared/api/runtimeReadinessRepository.ts";
import { publicCatalog } from "../../shared/catalog/publicCatalog.ts";
import { rememberProductPreview } from "../../shared/catalog/productPreviews.ts";
import type { PublicCatalogPresentationEvidence, PublicCatalogPresentationRead } from "../../shared/catalog/publicCatalogTypes.ts";
import {
  initialPublicProductDetailView,
  mergePublicProductReviewPage,
  mergePublicProductVariantPage,
  type PublicProductDetailPageView,
} from "./publicProductReviewPagination.ts";

export type PublicProductDetailView = {
  readonly detail: PublicProductDetailPageView;
  readonly presentationEvidence: PublicCatalogPresentationEvidence<"none">;
};

const PAGE_SIZE = 20;
/** Plan B (user-approved 2026-11-09): a product seen in the last few minutes reopens complete at once while it is read
 * again; purchase waits for that fresh read (`verifying`), so a price is never acted on unconfirmed. Memory only. */
const RECENT_MS = 10 * 60_000;
const RECENT_LIMIT = 30;
const recentDetails = new Map<string, { readonly at: number; readonly view: PublicProductDetailView }>();
function rememberDetail(productId: string, view: PublicProductDetailView) {
  recentDetails.delete(productId);
  recentDetails.set(productId, { at: Date.now(), view });
  while (recentDetails.size > RECENT_LIMIT) recentDetails.delete(recentDetails.keys().next().value!);
}
function recentDetail(productId: string): PublicProductDetailView | null {
  const entry = recentDetails.get(productId);
  if (!entry || Date.now() - entry.at > RECENT_MS) return null;
  return entry.view;
}
/** Tests only. */
export function clearRecentProductDetails() { recentDetails.clear(); prefetching.clear(); prefetchCount = 0; }

/** Starts reading a product's detail when a finger touches its card (100-200 ms before the tap completes), as
 * marketplace apps do, so the page often opens complete. Bounded: two at a time, 60 per app run, never for a product
 * read in the last minutes. A failure only means the page reads it itself, so it is logged and otherwise ignored. */
const prefetching = new Set<string>();
let prefetchCount = 0;
/** A finger on a product card: keep its public name and picture for the opening frame, and start reading it. */
export function touchProduct(product: { readonly id: string; readonly name: string; readonly coverUrl: string | null }) {
  rememberProductPreview(product);
  prefetchProductDetail(product.id);
}
export function prefetchProductDetail(productId: string) {
  if (!productId || recentDetail(productId) || prefetching.has(productId) || prefetching.size >= 2 || prefetchCount >= 60) return;
  prefetching.add(productId); prefetchCount += 1;
  void publicCatalog.getProductDetail(productId, { variantLimit: PAGE_SIZE, reviewLimit: PAGE_SIZE }).then(read => {
    rememberDetail(productId, { detail: initialPublicProductDetailView(read.value), presentationEvidence: presentationEvidence(read) });
  }, (error: unknown) => {
    console.warn("product_prefetch_failed", { code: error instanceof MobileApiError ? error.code : "UNKNOWN" });
  }).finally(() => { prefetching.delete(productId); });
}
const MAX_LOADED_REVIEWS = 100;
const MAX_LOADED_VARIANTS = 500;

function presentationEvidence<T>({ auth, scope, clientRequestId, requestId, traceId }: PublicCatalogPresentationRead<T, "none">): PublicCatalogPresentationEvidence<"none"> {
  return { auth,scope,clientRequestId,requestId,traceId };
}

export function usePublicProductDetail(productId: string): {
  readonly state: PublicReadState<PublicProductDetailView>;
  readonly retry: () => void;
  readonly loadMoreVariants: () => void;
  readonly loadMoreReviews: () => void;
  readonly loadingMoreVariants: boolean;
  readonly loadingMoreReviews: boolean;
  readonly variantPageFailure: MobileApiError | null;
  readonly reviewPageFailure: MobileApiError | null;
  readonly maxLoadedVariants: number;
  readonly maxLoadedReviews: number;
  /** Showing a recent read while the current one is confirmed: purchase actions wait. */
  readonly verifying: boolean;
} {
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${productId}:${attempt}`;
  const paginationOwner = useRef<{ readonly key: string;readonly cursor: string;readonly kind: "variants" | "reviews" } | null>(null);
  const [result, setResult] = useState<{ readonly key: string; readonly state: PublicReadState<PublicProductDetailView> }>({ key:requestKey,state:publicReadLoading });
  const [pageActivity, setPageActivity] = useState<{
    readonly key: string;
    readonly loading: "variants" | "reviews" | null;
    readonly variantFailure: MobileApiError | null;
    readonly reviewFailure: MobileApiError | null;
  }>({ key:requestKey,loading:null,variantFailure:null,reviewFailure:null });

  useEffect(() => {
    let active = true;
    void settlePublicRead(async () => {
      const snapshots = await runtimeReadinessRepository.getSnapshots();
      const assessment = assessRuntimeReadiness(snapshots, "public-read");
      if (assessment.status === "blocked") {
        throw new MobileApiError({
          kind: "configuration",
          code: "PUBLIC_READ_NOT_READY",
          message: "预发布公开商品服务尚未达到移动端接入条件。",
          details: { blockers: assessment.blockers.map((blocker) => blocker.code) },
        });
      }
      const read = await publicCatalog.getProductDetail(productId,{ variantLimit:PAGE_SIZE,reviewLimit:PAGE_SIZE });
      return { detail:initialPublicProductDetailView(read.value),presentationEvidence:presentationEvidence(read) };
    }, () => false).then((nextState) => {
      if (nextState.status === "content") rememberDetail(productId, nextState.data);
      if (active) setResult({ key:requestKey,state:nextState });
    });

    return () => {
      active = false;
    };
  }, [productId, requestKey]);

  const retry = useCallback(() => {
    paginationOwner.current = null;
    setAttempt((current) => current + 1);
  }, []);
  const live = result.key === requestKey ? result.state : publicReadLoading;
  const recent = useMemo(() => recentDetail(productId), [productId]);
  const verifying = live.status === "loading" && recent !== null && attempt === 0;
  const state: PublicReadState<PublicProductDetailView> = useMemo(() => verifying && recent ? { status: "content", data: recent } : live, [verifying, recent, live]);
  const loadMoreVariants = useCallback(() => {
    if (result.key !== requestKey || state.status !== "content" || state.data.detail.variants.capped
      || !state.data.detail.variants.nextCursor || paginationOwner.current?.key === requestKey) return;
    const cursor = state.data.detail.variants.nextCursor;
    const owner = { key:requestKey,cursor,kind:"variants" as const };
    paginationOwner.current = owner;
    setPageActivity({ key:requestKey,loading:"variants",variantFailure:null,reviewFailure:null });
    void publicCatalog.getProductDetail(productId,{ variantCursor:cursor,variantLimit:PAGE_SIZE,reviewLimit:PAGE_SIZE }).then((read) => {
      if (paginationOwner.current !== owner) return;
      setResult((current) => {
        if (current.key !== requestKey || current.state.status !== "content"
          || current.state.data.detail.variants.nextCursor !== cursor) return current;
        return { key:requestKey,state:{ status:"content",data:{
          detail:mergePublicProductVariantPage(current.state.data.detail,cursor,read.value,read.traceId,MAX_LOADED_VARIANTS),
          presentationEvidence:presentationEvidence(read),
        } } };
      });
    }).catch((error: unknown) => {
      if (paginationOwner.current === owner) {
        setPageActivity({
          key:requestKey,loading:null,reviewFailure:null,
          variantFailure:classifyPublicReadFailure(error,"更多商品规格读取失败，请稍后重试。"),
        });
      }
    }).finally(() => {
      if (paginationOwner.current === owner) paginationOwner.current = null;
      setPageActivity((current) => current.key === requestKey ? { ...current,loading:null } : current);
    });
  }, [productId,requestKey,result.key,state]);
  const loadMoreReviews = useCallback(() => {
    if (result.key !== requestKey || state.status !== "content" || state.data.detail.reviews.capped
      || !state.data.detail.reviews.nextCursor || paginationOwner.current?.key === requestKey) return;
    const cursor = state.data.detail.reviews.nextCursor;
    const owner = { key:requestKey,cursor,kind:"reviews" as const };
    paginationOwner.current = owner;
    setPageActivity({ key:requestKey,loading:"reviews",variantFailure:null,reviewFailure:null });
    void publicCatalog.getProductDetail(productId,{ variantLimit:PAGE_SIZE,reviewCursor:cursor,reviewLimit:PAGE_SIZE }).then((read) => {
      if (paginationOwner.current !== owner) return;
      setResult((current) => {
        if (current.key !== requestKey || current.state.status !== "content"
          || current.state.data.detail.reviews.nextCursor !== cursor) return current;
        return { key:requestKey,state:{ status:"content",data:{
          detail:mergePublicProductReviewPage(current.state.data.detail,cursor,read.value,read.traceId,MAX_LOADED_REVIEWS),
          presentationEvidence:presentationEvidence(read),
        } } };
      });
    }).catch((error: unknown) => {
      if (paginationOwner.current === owner) {
        setPageActivity({
          key:requestKey,
          loading:null,variantFailure:null,
          reviewFailure:classifyPublicReadFailure(error,"更多商品评价读取失败，请稍后重试。"),
        });
      }
    }).finally(() => {
      if (paginationOwner.current === owner) paginationOwner.current = null;
      setPageActivity((current) => current.key === requestKey ? { ...current,loading:null } : current);
    });
  }, [productId,requestKey,result.key,state]);
  return {
    verifying,
    state,
    retry,
    loadMoreVariants,
    loadMoreReviews,
    loadingMoreVariants:pageActivity.key === requestKey && pageActivity.loading === "variants",
    loadingMoreReviews:pageActivity.key === requestKey && pageActivity.loading === "reviews",
    variantPageFailure:pageActivity.key === requestKey ? pageActivity.variantFailure : null,
    reviewPageFailure:pageActivity.key === requestKey ? pageActivity.reviewFailure : null,
    maxLoadedVariants:MAX_LOADED_VARIANTS,
    maxLoadedReviews:MAX_LOADED_REVIEWS,
  };
}
