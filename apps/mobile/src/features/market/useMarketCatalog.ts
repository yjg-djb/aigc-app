import { useCallback, useEffect, useRef, useState } from "react";

import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicReadState } from "../../shared/api/publicReadState.ts";
import { classifyPublicReadFailure, publicReadLoading, settlePublicRead } from "../../shared/api/publicReadState.ts";
import { runtimeReadinessRepository } from "../../shared/api/runtimeReadiness.ts";
import { assessRuntimeReadiness } from "../../shared/api/runtimeReadinessRepository.ts";
import { publicCatalog } from "../../shared/catalog/publicCatalog.ts";
import type { PublicCatalogPresentationEvidence, PublicCatalogPresentationRead, PublicProductListItem } from "../../shared/catalog/publicCatalogTypes.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { mergeMarketExperiencePages, type MarketExperienceView } from "./marketExperiencePagination.ts";
import { mergeMarketProductPage } from "./marketProductPagination.ts";

export type ConnectedMarketData = {
  readonly experience: MarketExperienceView;
  readonly products: readonly PublicProductListItem[];
  readonly nextProductCursor: string | null;
  readonly productsCapped: boolean;
  readonly productPresentationEvidence: PublicCatalogPresentationEvidence<"none">;
  readonly experiencePresentationEvidence: PublicCatalogPresentationEvidence<"none">;
};

export type MarketCatalogState =
  | { readonly status: "preview" }
  | PublicReadState<ConnectedMarketData>;

type PageActivity = {
  readonly scope: number;
  readonly loading: boolean;
  readonly failure: MobileApiError | null;
};

const MAX_LOADED = 100;

function presentationEvidence<T>({ auth, scope, clientRequestId, requestId, traceId }: PublicCatalogPresentationRead<T, "none">): PublicCatalogPresentationEvidence<"none"> {
  return { auth, scope, clientRequestId, requestId, traceId };
}

export function useMarketCatalog(): {
  readonly state: MarketCatalogState;
  readonly retry: () => void;
  readonly loadMoreProducts: () => void;
  readonly loadingMoreProducts: boolean;
  readonly productPageFailure: MobileApiError | null;
  readonly loadMoreExperience: () => void;
  readonly loadingMoreExperience: boolean;
  readonly experiencePageFailure: MobileApiError | null;
  readonly maxLoaded: number;
} {
  const [attempt, setAttempt] = useState(0);
  const scopeRef = useRef(attempt);
  const productPaginationOwner = useRef<string | null>(null);
  const experiencePaginationOwner = useRef<string | null>(null);
  const [state, setState] = useState<MarketCatalogState>(
    mobileApiConfiguration.status === "configured" ? publicReadLoading : { status: "preview" },
  );
  const [productPageActivity, setProductPageActivity] = useState<PageActivity>({ scope:attempt,loading:false,failure:null });
  const [experiencePageActivity, setExperiencePageActivity] = useState<PageActivity>({ scope:attempt,loading:false,failure:null });

  useEffect(() => {
    if (mobileApiConfiguration.status !== "configured") {
      return undefined;
    }

    let active = true;
    void settlePublicRead(async () => {
      const snapshots = await runtimeReadinessRepository.getSnapshots();
      const assessment = assessRuntimeReadiness(snapshots, "public-read");
      if (assessment.status === "blocked") {
        throw new MobileApiError({
          kind: "configuration",
          code: "PUBLIC_READ_NOT_READY",
          message: "预发布市场尚未达到移动端接入条件。",
          details: { blockers: assessment.blockers.map((blocker) => blocker.code) },
        });
      }
      const [experienceRead, productRead] = await Promise.all([
        publicCatalog.getMarketExperience({ limit:20 }),
        publicCatalog.listProductPage({ limit:20 }),
      ]);
      return {
        experience:{ ...experienceRead.value,capped:false },
        products:productRead.value.items,
        nextProductCursor:productRead.value.nextCursor,
        productsCapped:false,
        productPresentationEvidence:presentationEvidence(productRead),
        experiencePresentationEvidence:presentationEvidence(experienceRead),
      };
    }, ({ experience, products }) => experience.items.length === 0 && products.length === 0)
      .then((nextState) => {
        if (active) setState(nextState);
      });

    return () => {
      active = false;
    };
  }, [attempt]);

  const retry = useCallback(() => {
    const nextAttempt = scopeRef.current + 1;
    scopeRef.current = nextAttempt;
    productPaginationOwner.current = null;
    experiencePaginationOwner.current = null;
    setState(publicReadLoading);
    setProductPageActivity({ scope:nextAttempt,loading:false,failure:null });
    setExperiencePageActivity({ scope:nextAttempt,loading:false,failure:null });
    setAttempt(nextAttempt);
  }, []);
  const loadMoreProducts = useCallback(() => {
    if (state.status !== "content" || state.data.productsCapped || !state.data.nextProductCursor || productPaginationOwner.current) return;
    const requestedScope = attempt;
    const cursor = state.data.nextProductCursor;
    const owner = `${requestedScope}:${cursor}`;
    productPaginationOwner.current = owner;
    setProductPageActivity({ scope:requestedScope,loading:true,failure:null });
    void publicCatalog.listProductPage({ cursor,limit:20 }).then((read) => {
      if (scopeRef.current !== requestedScope || productPaginationOwner.current !== owner) return;
      const merged = mergeMarketProductPage(state.data.products,cursor,read.value,MAX_LOADED);
      setState((current) => {
        if (current.status !== "content" || current.data.nextProductCursor !== cursor) return current;
        return {
          status:"content",
          data:{
            ...current.data,
            products:merged.products,
            nextProductCursor:merged.nextCursor,
            productsCapped:merged.capped,
            productPresentationEvidence:presentationEvidence(read),
          },
        };
      });
    }).catch((error: unknown) => {
      if (scopeRef.current === requestedScope && productPaginationOwner.current === owner) {
        setProductPageActivity({
          scope:requestedScope,
          loading:false,
          failure:classifyPublicReadFailure(error,"更多商品读取失败，请稍后重试。"),
        });
      }
    }).finally(() => {
      if (productPaginationOwner.current === owner) productPaginationOwner.current = null;
      if (scopeRef.current === requestedScope) {
        setProductPageActivity((current) => current.scope === requestedScope ? { ...current,loading:false } : current);
      }
    });
  }, [attempt,state]);
  const loadMoreExperience = useCallback(() => {
    if (state.status !== "content" || state.data.experience.capped || !state.data.experience.nextCursor || experiencePaginationOwner.current) return;
    const requestedScope = attempt;
    const currentExperience = state.data.experience;
    const cursor = currentExperience.nextCursor;
    if (!cursor) return;
    const owner = `${requestedScope}:${cursor}`;
    experiencePaginationOwner.current = owner;
    setExperiencePageActivity({ scope:requestedScope,loading:true,failure:null });
    void publicCatalog.getMarketExperience({
      cursor,limit:20,
      expectedVersion:{ id:currentExperience.version.id,cacheVersion:currentExperience.version.cacheVersion },
    }).then((read) => {
      if (scopeRef.current !== requestedScope || experiencePaginationOwner.current !== owner) return;
      const merged = mergeMarketExperiencePages(currentExperience,cursor,read.value,MAX_LOADED);
      setState((current) => {
        if (current.status !== "content" || current.data.experience.nextCursor !== cursor) return current;
        return { status:"content",data:{
          ...current.data,
          experience:merged,
          experiencePresentationEvidence:presentationEvidence(read),
        } };
      });
    }).catch((error: unknown) => {
      if (scopeRef.current === requestedScope && experiencePaginationOwner.current === owner) {
        setExperiencePageActivity({
          scope:requestedScope,loading:false,
          failure:classifyPublicReadFailure(error,"更多市场栏目读取失败，请稍后重试。"),
        });
      }
    }).finally(() => {
      if (experiencePaginationOwner.current === owner) experiencePaginationOwner.current = null;
      if (scopeRef.current === requestedScope) {
        setExperiencePageActivity((current) => current.scope === requestedScope ? { ...current,loading:false } : current);
      }
    });
  }, [attempt,state]);
  return {
    state,
    retry,
    loadMoreProducts,
    loadingMoreProducts:productPageActivity.scope === attempt && productPageActivity.loading,
    productPageFailure:productPageActivity.scope === attempt ? productPageActivity.failure : null,
    loadMoreExperience,
    loadingMoreExperience:experiencePageActivity.scope === attempt && experiencePageActivity.loading,
    experiencePageFailure:experiencePageActivity.scope === attempt ? experiencePageActivity.failure : null,
    maxLoaded:MAX_LOADED,
  };
}
