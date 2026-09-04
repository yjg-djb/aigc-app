import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicReadState } from "../../shared/api/publicReadState.ts";
import { classifyPublicReadFailure, publicReadLoading, settlePublicRead } from "../../shared/api/publicReadState.ts";
import { runtimeReadinessRepository } from "../../shared/api/runtimeReadiness.ts";
import { assessRuntimeReadiness } from "../../shared/api/runtimeReadinessRepository.ts";
import { publicCatalog } from "../../shared/catalog/publicCatalog.ts";
import type { PublicCatalogPresentationRead, PublicCatalogSearchType } from "../../shared/catalog/publicCatalogTypes.ts";
import { mergePublicSearchPages, type PublicSearchViewPage } from "./publicSearchPagination.ts";

export type PublicSearchState = { readonly status: "idle" } | PublicReadState<PublicSearchViewPage>;
const publicSearchIdle = { status:"idle" } as const;
const MAX_LOADED = 100;

function presentationEvidence<T>({ auth, scope, clientRequestId, requestId, traceId }: PublicCatalogPresentationRead<T, "optional">) {
  return { auth, scope, clientRequestId, requestId, traceId };
}

export function usePublicSearch(query: string, type: PublicCatalogSearchType): {
  readonly state: PublicSearchState;
  readonly retry: () => void;
  readonly loadMore: () => void;
  readonly loadingMore: boolean;
  readonly pageFailure: MobileApiError | null;
  readonly maxLoaded: number;
} {
  const session = useMobileSession();
  const [attempt, setAttempt] = useState(0);
  const scope = JSON.stringify([query,type,session.status,session.sessionBinding,attempt]);
  const paginationOwner = useRef<{ readonly scope: string;readonly cursor: string } | null>(null);
  const [result, setResult] = useState<{ readonly scope: string;readonly state: PublicSearchState }>({ scope:"",state:{ status:"idle" } });
  const [pageActivity, setPageActivity] = useState<{
    readonly scope: string;
    readonly loading: boolean;
    readonly failure: MobileApiError | null;
  }>({ scope:"",loading:false,failure:null });

  useEffect(() => {
    if (!query) return undefined;

    let active = true;
    void settlePublicRead(async () => {
      const snapshots = await runtimeReadinessRepository.getSnapshots();
      const assessment = assessRuntimeReadiness(snapshots, "public-read");
      if (assessment.status === "blocked") {
        throw new MobileApiError({
          kind: "configuration",
          code: "PUBLIC_READ_NOT_READY",
          message: "预发布公开搜索服务尚未达到移动端接入条件。",
          details: { blockers: assessment.blockers.map((blocker) => blocker.code) },
        });
      }
      const read = await publicCatalog.search({ query, type, limit: 20 });
      return { ...read.value, capped: false, presentationEvidence:presentationEvidence(read) };
    }, (page) => page.items.length === 0).then((nextState) => {
      if (active) setResult({ scope,state:nextState });
    });

    return () => {
      active = false;
    };
  }, [query, scope, type]);

  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  const state: PublicSearchState = useMemo(() => !query
    ? publicSearchIdle
    : result.scope === scope ? result.state : publicReadLoading, [query,result,scope]);
  const loadMore = useCallback(() => {
    if (result.scope !== scope || state.status !== "content" || state.data.capped || !state.data.nextCursor
      || paginationOwner.current?.scope === scope) return;
    const cursor = state.data.nextCursor;
    const owner = { scope,cursor };
    paginationOwner.current = owner;
    setPageActivity({ scope,loading:true,failure:null });
    void publicCatalog.search({ query,type,cursor,limit:20 }).then((read) => {
      if (paginationOwner.current !== owner) return;
      setResult((current) => {
        if (current.scope !== scope || current.state.status !== "content"
          || current.state.data.nextCursor !== cursor) return current;
        return { scope,state:{ status:"content",data:mergePublicSearchPages(current.state.data,cursor,read.value,presentationEvidence(read),MAX_LOADED) } };
      });
    }).catch((error: unknown) => {
      if (paginationOwner.current === owner) {
        setPageActivity({
          scope,
          loading:false,
          failure:classifyPublicReadFailure(error,"更多搜索结果读取失败，请稍后重试。"),
        });
      }
    }).finally(() => {
      if (paginationOwner.current === owner) paginationOwner.current = null;
      setPageActivity((current) => current.scope === scope ? { ...current,loading:false } : current);
    });
  }, [query,result.scope,scope,state,type]);
  return {
    state,
    retry,
    loadMore,
    loadingMore:pageActivity.scope === scope && pageActivity.loading,
    pageFailure:pageActivity.scope === scope ? pageActivity.failure : null,
    maxLoaded:MAX_LOADED,
  };
}
