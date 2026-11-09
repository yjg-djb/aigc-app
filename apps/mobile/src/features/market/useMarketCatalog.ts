import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useKeepWhileLoading } from "../../shared/api/useKeepWhileLoading.ts";

import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicReadState } from "../../shared/api/publicReadState.ts";
import { classifyPublicReadFailure, publicReadLoading, settlePublicRead } from "../../shared/api/publicReadState.ts";
import { createRuntimeReadinessRepository } from "../../shared/api/runtimeReadinessRepository.ts";
import { assessRuntimeReadiness } from "../../shared/api/runtimeReadinessRepository.ts";
import { createPublicCatalogRepository } from "../../shared/catalog/publicCatalogRepository.ts";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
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
  readonly scope: string;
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
  const activity = useScreenRequestGate();
  const { isActive } = activity;
  const publicCatalog = useMemo(() => createPublicCatalogRepository(activity.client, { publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined }), [activity.client]);
  const runtimeReadinessRepository = useMemo(() => createRuntimeReadinessRepository(activity.client), [activity.client]);
  const scope = `${attempt}:${activity.revision}`;
  const scopeRef = useRef(scope);
  const productPaginationOwner = useRef<string | null>(null);
  const experiencePaginationOwner = useRef<string | null>(null);
  const [state, setState] = useState<MarketCatalogState>(
    mobileApiConfiguration.status === "configured" ? publicReadLoading : { status: "preview" },
  );
  const [productPageActivity, setProductPageActivity] = useState<PageActivity>({ scope,loading:false,failure:null });
  const [experiencePageActivity, setExperiencePageActivity] = useState<PageActivity>({ scope,loading:false,failure:null });

  useLayoutEffect(() => {
    scopeRef.current = scope;
    productPaginationOwner.current = null;
    experiencePaginationOwner.current = null;
    if (mobileApiConfiguration.status !== "configured") {
      return undefined;
    }
    setState(publicReadLoading);
    if (!activity.active) return () => { scopeRef.current = "closed"; };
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
      scopeRef.current = "closed";
    };
  }, [activity.active, publicCatalog, runtimeReadinessRepository, scope]);

  const retry = useCallback(() => {
    productPaginationOwner.current = null;
    experiencePaginationOwner.current = null;
    setState(publicReadLoading);
    setAttempt(value => value + 1);
  }, []);
  const loadMoreProducts = useCallback(() => {
    if (!isActive() || scopeRef.current !== scope) return;
    if (state.status !== "content" || state.data.productsCapped || !state.data.nextProductCursor || productPaginationOwner.current) return;
    const requestedScope = scope;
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
  }, [isActive,publicCatalog,scope,state]);
  const loadMoreExperience = useCallback(() => {
    if (!isActive() || scopeRef.current !== scope) return;
    if (state.status !== "content" || state.data.experience.capped || !state.data.experience.nextCursor || experiencePaginationOwner.current) return;
    const requestedScope = scope;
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
  }, [isActive,publicCatalog,scope,state]);
  // Back from a product: the market keeps what it showed while it re-reads; a retry starts clean.
  const shown = useKeepWhileLoading(state, String(attempt), value => value.status === "loading", value => value.status === "content" || value.status === "empty");
  return {
    state: shown.state,
    retry,
    loadMoreProducts,
    loadingMoreProducts:productPageActivity.scope === scope && productPageActivity.loading,
    productPageFailure:productPageActivity.scope === scope ? productPageActivity.failure : null,
    loadMoreExperience,
    loadingMoreExperience:experiencePageActivity.scope === scope && experiencePageActivity.loading,
    experiencePageFailure:experiencePageActivity.scope === scope ? experiencePageActivity.failure : null,
    maxLoaded:MAX_LOADED,
  };
}
