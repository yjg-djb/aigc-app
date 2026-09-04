import { useCallback, useEffect, useRef, useState } from "react";

import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicReadState } from "../../shared/api/publicReadState.ts";
import { classifyPublicReadFailure, publicReadLoading, settlePublicRead } from "../../shared/api/publicReadState.ts";
import { runtimeReadinessRepository } from "../../shared/api/runtimeReadiness.ts";
import { assessRuntimeReadiness } from "../../shared/api/runtimeReadinessRepository.ts";
import { publicCatalog } from "../../shared/catalog/publicCatalog.ts";
import type { PublicCatalogPresentationEvidence, PublicCatalogPresentationRead } from "../../shared/catalog/publicCatalogTypes.ts";
import { initialPublicProductDetailView, mergePublicProductReviewPage, type PublicProductDetailPageView } from "./publicProductReviewPagination.ts";

export type PublicProductDetailView = {
  readonly detail: PublicProductDetailPageView;
  readonly presentationEvidence: PublicCatalogPresentationEvidence<"none">;
};

const PAGE_SIZE = 20;
const MAX_LOADED = 100;

function presentationEvidence<T>({ auth, scope, clientRequestId, requestId, traceId }: PublicCatalogPresentationRead<T, "none">): PublicCatalogPresentationEvidence<"none"> {
  return { auth,scope,clientRequestId,requestId,traceId };
}

export function usePublicProductDetail(productId: string): {
  readonly state: PublicReadState<PublicProductDetailView>;
  readonly retry: () => void;
  readonly loadMoreReviews: () => void;
  readonly loadingMoreReviews: boolean;
  readonly reviewPageFailure: MobileApiError | null;
  readonly maxLoadedReviews: number;
} {
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${productId}:${attempt}`;
  const paginationOwner = useRef<{ readonly key: string;readonly cursor: string } | null>(null);
  const [result, setResult] = useState<{ readonly key: string; readonly state: PublicReadState<PublicProductDetailView> }>({ key:requestKey,state:publicReadLoading });
  const [pageActivity, setPageActivity] = useState<{ readonly key: string;readonly loading: boolean;readonly failure: MobileApiError | null }>({ key:requestKey,loading:false,failure:null });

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
      const read = await publicCatalog.getProductDetail(productId,{ reviewLimit:PAGE_SIZE });
      return { detail:initialPublicProductDetailView(read.value),presentationEvidence:presentationEvidence(read) };
    }, () => false).then((nextState) => {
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
  const state = result.key === requestKey ? result.state : publicReadLoading;
  const loadMoreReviews = useCallback(() => {
    if (result.key !== requestKey || state.status !== "content" || state.data.detail.reviews.capped
      || !state.data.detail.reviews.nextCursor || paginationOwner.current?.key === requestKey) return;
    const cursor = state.data.detail.reviews.nextCursor;
    const owner = { key:requestKey,cursor };
    paginationOwner.current = owner;
    setPageActivity({ key:requestKey,loading:true,failure:null });
    void publicCatalog.getProductDetail(productId,{ reviewCursor:cursor,reviewLimit:PAGE_SIZE }).then((read) => {
      if (paginationOwner.current !== owner) return;
      setResult((current) => {
        if (current.key !== requestKey || current.state.status !== "content"
          || current.state.data.detail.reviews.nextCursor !== cursor) return current;
        return { key:requestKey,state:{ status:"content",data:{
          detail:mergePublicProductReviewPage(current.state.data.detail,cursor,read.value,read.traceId,MAX_LOADED),
          presentationEvidence:presentationEvidence(read),
        } } };
      });
    }).catch((error: unknown) => {
      if (paginationOwner.current === owner) {
        setPageActivity({
          key:requestKey,
          loading:false,
          failure:classifyPublicReadFailure(error,"更多商品评价读取失败，请稍后重试。"),
        });
      }
    }).finally(() => {
      if (paginationOwner.current === owner) paginationOwner.current = null;
      setPageActivity((current) => current.key === requestKey ? { ...current,loading:false } : current);
    });
  }, [productId,requestKey,result.key,state]);
  return {
    state,
    retry,
    loadMoreReviews,
    loadingMoreReviews:pageActivity.key === requestKey && pageActivity.loading,
    reviewPageFailure:pageActivity.key === requestKey ? pageActivity.failure : null,
    maxLoadedReviews:MAX_LOADED,
  };
}
