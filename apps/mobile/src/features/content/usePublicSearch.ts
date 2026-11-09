import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicReadState } from "../../shared/api/publicReadState.ts";
import { classifyPublicReadFailure, publicReadLoading, settlePublicRead } from "../../shared/api/publicReadState.ts";
import { useKeepWhileLoading } from "../../shared/api/useKeepWhileLoading.ts";
import { assessRuntimeReadiness, createRuntimeReadinessRepository } from "../../shared/api/runtimeReadinessRepository.ts";
import { createPublicCatalogRepository } from "../../shared/catalog/publicCatalogRepository.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createScreenRequestGate } from "../../platform/navigation/screenRequestGate.ts";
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
  const activity = useScreenRequestGate();
  const [attempt, setAttempt] = useState(0);
  const scopeKey = JSON.stringify([query,type,session.status,session.sessionBinding,attempt,activity.revision]);
  // A -> B -> A is a new search, even when its text and account match the old one.
  // Reuse the existing request gate to cancel both readiness and catalog reads.
  const scope = useMemo(() => ({ key: scopeKey, ...createScreenRequestGate(activity.client) }), [activity.client,scopeKey]);
  const publicCatalog = useMemo(() => createPublicCatalogRepository(scope.client, {
    publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined,
  }), [scope]);
  const runtimeReadinessRepository = useMemo(() => createRuntimeReadinessRepository(scope.client), [scope]);
  const paginationOwner = useRef<{ readonly scope: typeof scope;readonly cursor: string } | null>(null);
  const [result, setResult] = useState<{ readonly scope: typeof scope | null;readonly state: PublicSearchState }>({ scope:null,state:{ status:"idle" } });
  const [pageActivity, setPageActivity] = useState<{
    readonly scope: typeof scope | null;
    readonly loading: boolean;
    readonly failure: MobileApiError | null;
  }>({ scope:null,loading:false,failure:null });

  useLayoutEffect(() => {
    paginationOwner.current = null;
    if (!query || !activity.active) return () => scope.close();
    scope.open();
    let current = true;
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
      if (current && scope.isActive()) setResult({ scope,state:nextState });
    });

    return () => {
      current = false;
      scope.close();
      if (paginationOwner.current?.scope === scope) paginationOwner.current = null;
    };
  }, [activity.active,publicCatalog,query,runtimeReadinessRepository,scope,type]);

  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  const read: PublicSearchState = useMemo(() => !query
    ? publicSearchIdle
    : result.scope === scope ? result.state : publicReadLoading, [query,result,scope]);
  // Returning from a result, or refining the words, keeps the last results on screen until the new ones land
  // (2026-11-09); clearing the words, another type, another account or a retry starts clean.
  const { state } = useKeepWhileLoading(read, JSON.stringify([type, session.status, session.sessionBinding, attempt]),
    value => value.status === "loading", value => value.status === "content" || value.status === "empty");
  const loadMore = useCallback(() => {
    if (!scope.isActive() || result.scope !== scope || state.status !== "content" || state.data.capped || !state.data.nextCursor
      || paginationOwner.current?.scope === scope) return;
    const cursor = state.data.nextCursor;
    const owner = { scope,cursor };
    paginationOwner.current = owner;
    setPageActivity({ scope,loading:true,failure:null });
    void publicCatalog.search({ query,type,cursor,limit:20 }).then((read) => {
      if (!scope.isActive() || paginationOwner.current !== owner) return;
      // Validate before React's state updater: a bad continuation is a recoverable
      // page error, not an exception thrown during rendering.
      const merged = mergePublicSearchPages(state.data,cursor,read.value,presentationEvidence(read),MAX_LOADED);
      setResult((current) => {
        if (current.scope !== scope || current.state.status !== "content"
          || current.state.data.nextCursor !== cursor) return current;
        return { scope,state:{ status:"content",data:merged } };
      });
    }).catch((error: unknown) => {
      if (scope.isActive() && paginationOwner.current === owner) {
        setPageActivity({
          scope,
          loading:false,
          failure:classifyPublicReadFailure(error,"更多搜索结果读取失败，请稍后重试。"),
        });
      }
    }).finally(() => {
      if (paginationOwner.current === owner) {
        paginationOwner.current = null;
        if (scope.isActive()) setPageActivity((current) => current.scope === scope ? { ...current,loading:false } : current);
      }
    });
  }, [publicCatalog,query,result.scope,scope,state,type]);
  return {
    state,
    retry,
    loadMore,
    loadingMore:pageActivity.scope === scope && pageActivity.loading,
    pageFailure:pageActivity.scope === scope ? pageActivity.failure : null,
    maxLoaded:MAX_LOADED,
  };
}
