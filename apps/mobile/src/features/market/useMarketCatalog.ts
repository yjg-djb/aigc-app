import { useCallback, useEffect, useRef, useState } from "react";

import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicReadState } from "../../shared/api/publicReadState.ts";
import { classifyPublicReadFailure, publicReadLoading, settlePublicRead } from "../../shared/api/publicReadState.ts";
import { runtimeReadinessRepository } from "../../shared/api/runtimeReadiness.ts";
import { assessRuntimeReadiness } from "../../shared/api/runtimeReadinessRepository.ts";
import { publicCatalog } from "../../shared/catalog/publicCatalog.ts";
import type { PublicMarketExperience, PublicProduct } from "../../shared/catalog/publicCatalogTypes.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";

export type ConnectedMarketData = {
  readonly experience: PublicMarketExperience;
  readonly products: readonly PublicProduct[];
  readonly nextProductCursor: string | null;
};

export type MarketCatalogState =
  | { readonly status: "preview" }
  | PublicReadState<ConnectedMarketData>;

export function useMarketCatalog(): {
  readonly state: MarketCatalogState;
  readonly retry: () => void;
  readonly loadMoreProducts: () => void;
  readonly loadingMoreProducts: boolean;
  readonly productPageFailure: MobileApiError | null;
} {
  const [attempt, setAttempt] = useState(0);
  const scopeRef = useRef(attempt);
  const paginationOwner = useRef<string | null>(null);
  const [state, setState] = useState<MarketCatalogState>(
    mobileApiConfiguration.status === "configured" ? publicReadLoading : { status: "preview" },
  );
  const [pageActivity, setPageActivity] = useState<{
    readonly scope: number;
    readonly loading: boolean;
    readonly failure: MobileApiError | null;
  }>({ scope: attempt, loading: false, failure: null });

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
      const [experience, productPage] = await Promise.all([
        publicCatalog.getMarketExperience(),
        publicCatalog.listProductPage({ limit:20 }),
      ]);
      return { experience, products:productPage.items,nextProductCursor:productPage.nextCursor };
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
    paginationOwner.current = null;
    setState(publicReadLoading);
    setPageActivity({ scope: nextAttempt, loading: false, failure: null });
    setAttempt(nextAttempt);
  }, []);
  const loadMoreProducts = useCallback(() => {
    if (state.status !== "content" || !state.data.nextProductCursor || paginationOwner.current) return;
    const requestedScope = attempt;
    const cursor = state.data.nextProductCursor;
    const owner = `${requestedScope}:${cursor}`;
    paginationOwner.current = owner;
    setPageActivity({ scope:requestedScope,loading:true,failure:null });
    void publicCatalog.listProductPage({ cursor,limit:20 }).then((page) => {
      if (scopeRef.current !== requestedScope || paginationOwner.current !== owner) return;
      setState((current) => {
        if (current.status !== "content") return current;
        const known = new Set(current.data.products.map((product) => product.id));
        return {
          status:"content",
          data:{
            ...current.data,
            products:[...current.data.products,...page.items.filter((product) => !known.has(product.id))],
            nextProductCursor:page.nextCursor,
          },
        };
      });
    }).catch((error: unknown) => {
      if (scopeRef.current === requestedScope && paginationOwner.current === owner) {
        setPageActivity({
          scope:requestedScope,
          loading:false,
          failure:classifyPublicReadFailure(error,"更多商品读取失败，请稍后重试。"),
        });
      }
    }).finally(() => {
      if (paginationOwner.current === owner) paginationOwner.current = null;
      if (scopeRef.current === requestedScope) {
        setPageActivity((current) => current.scope === requestedScope ? { ...current,loading:false } : current);
      }
    });
  }, [attempt,state]);
  return {
    state,
    retry,
    loadMoreProducts,
    loadingMoreProducts:pageActivity.scope === attempt && pageActivity.loading,
    productPageFailure:pageActivity.scope === attempt ? pageActivity.failure : null,
  };
}
