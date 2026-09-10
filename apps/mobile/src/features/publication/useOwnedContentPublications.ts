import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { classifyMobileAccountReadFailure } from "../../platform/auth/accountReadState.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { createOwnedContentRepository } from "../../shared/content/ownedContentRepository.ts";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { mergeOwnedContentAuthorityPage } from "../../shared/content/ownedContentPageContinuity.ts";
import type { OwnedContentPublication } from "../../shared/content/ownedContentTypes.ts";

export type OwnedContentReadEvidence={readonly requestId:string;readonly traceId:string|null};

export type OwnedContentReadState =
  | { readonly status: "loading" }
  | { readonly status: "authentication-required"; readonly message: string; readonly code: string; readonly traceId: string | null; readonly requestId?: string | null }
  | { readonly status: "offline"; readonly message: string; readonly code: string; readonly traceId: string | null; readonly requestId?: string | null; readonly retryable: boolean }
  | { readonly status: "error"; readonly message: string; readonly code: string; readonly traceId: string | null; readonly requestId?: string | null; readonly retryable: boolean }
  | { readonly status: "empty"; readonly items: readonly OwnedContentPublication[]; readonly nextCursor: null; readonly capped:false; readonly authority:OwnedContentReadEvidence }
  | { readonly status: "content"; readonly items: readonly OwnedContentPublication[]; readonly nextCursor: string | null; readonly capped:boolean; readonly authority:OwnedContentReadEvidence };

export type OwnedContentPageFailure = {
  readonly message: string;
  readonly code: string;
  readonly traceId: string | null;
  readonly retryable: boolean;
};

function sorted(items: readonly OwnedContentPublication[]): readonly OwnedContentPublication[] {
  return [...items].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id));
}

const MAX_LOADED=100;

export function useOwnedContentPublications() {
  const session = useMobileSession();
  const activity = useScreenRequestGate();
  const { isActive } = activity;
  const ownedContent = useMemo(() => createOwnedContentRepository(activity.client), [activity.client]);
  const [attempt, setAttempt] = useState(0);
  const scope = `${session.status}:${session.sessionBinding ?? "none"}:${attempt}:${activity.revision}`;
  const scopeRef = useRef(scope);
  const paginationInFlight = useRef(false);
  const paginationOwner = useRef<string | null>(null);
  const authorityRevision=useRef(0);
  const [snapshot, setSnapshot] = useState<{ readonly scope: string; readonly state: OwnedContentReadState }>({ scope, state: { status: "loading" } });
  const [loadingMoreState, setLoadingMoreState] = useState<{ readonly scope: string; readonly value: boolean }>({ scope, value: false });
  const [pageFailureState, setPageFailureState] = useState<{ readonly scope: string; readonly failure: OwnedContentPageFailure | null }>({ scope, failure: null });

  useLayoutEffect(() => {
    scopeRef.current = scope;
    return () => { scopeRef.current = "closed"; };
  }, [scope]);

  useLayoutEffect(() => {
    let active = true;
    paginationInFlight.current = false;
    paginationOwner.current = null;
    setSnapshot({ scope, state: { status: "loading" } });
    if (!activity.active || session.status !== "authenticated") return () => { active = false; };
    void ownedContent.listPublicationPage({ limit: 20 }).then((read) => {
      if (!active || scopeRef.current !== scope) return;
      const page=read.value,authority={requestId:read.requestId,traceId:read.traceId};
      const ordered = sorted(page.items);
      setSnapshot({ scope, state: ordered.length ? { status: "content", items: ordered, nextCursor: page.nextCursor,capped:false,authority } : { status: "empty", items: ordered, nextCursor: null,capped:false,authority } });
    }).catch((error: unknown) => {
      if (!active || scopeRef.current !== scope) return;
      const failure = classifyMobileAccountReadFailure(error, "个人作品读取失败，请稍后重试。");
      if (failure.status === "loading" || failure.status === "ready") return;
      const requestId = error instanceof MobileApiError ? error.requestId ?? null : null;
      setSnapshot({ scope, state: failure.status === "authentication-required"
        ? { status: "authentication-required", message: failure.message, code: failure.code, traceId: failure.traceId, requestId }
        : { status: failure.status, message: failure.message, code: failure.code, traceId: failure.traceId, requestId, retryable: failure.retryable } });
    });
    return () => { active = false; };
  }, [activity.active, ownedContent, scope, session.status]);

  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  const loadMore = useCallback(() => {
    if (!isActive() || scopeRef.current !== scope) return;
    if (session.status !== "authenticated" || snapshot.scope !== scope || snapshot.state.status !== "content" || !snapshot.state.nextCursor || snapshot.state.capped || paginationInFlight.current) return;
    const requestedScope = scope;
    const cursor = snapshot.state.nextCursor;
    const requestedRevision=authorityRevision.current;
    paginationInFlight.current = true;
    paginationOwner.current = requestedScope;
    setLoadingMoreState({ scope: requestedScope, value: true });
    setPageFailureState({ scope: requestedScope, failure: null });
    void ownedContent.listPublicationPage({ cursor, limit: 20 }).then((read) => {
      if (scopeRef.current !== requestedScope) return;
      if(authorityRevision.current!==requestedRevision)throw new MobileApiError({kind:"protocol",code:"OWNED_CONTENT_PAGE_SUPERSEDED",message:"作品状态已在续页期间更新，请从最新权威列表继续。"});
      const page=read.value,authority={requestId:read.requestId,traceId:read.traceId};
      const merged=mergeOwnedContentAuthorityPage(snapshot.state.status==="content"?snapshot.state.items:[],cursor,page,MAX_LOADED);
      setSnapshot((current) => current.scope===requestedScope&&current.state.status==="content"?{scope:requestedScope,state:{status:"content",...merged,authority}}:current);
    }).catch((error: unknown) => {
      if (scopeRef.current !== requestedScope) return;
      const failure = classifyMobileAccountReadFailure(error, "更多个人作品读取失败，请稍后重试。");
      if (failure.status === "authentication-required") {
        setSnapshot({ scope: requestedScope, state: { status: "authentication-required", message: failure.message, code: failure.code, traceId: failure.traceId, requestId: error instanceof MobileApiError ? error.requestId ?? null : null } });
        return;
      }
      if (failure.status !== "loading" && failure.status !== "ready") {
        setPageFailureState({ scope: requestedScope, failure: { message: failure.message, code: failure.code, traceId: failure.traceId, retryable: failure.retryable } });
      }
    }).finally(() => {
      if (scopeRef.current === requestedScope) setLoadingMoreState({ scope: requestedScope, value: false });
      if (paginationOwner.current === requestedScope) {
        paginationInFlight.current = false;
        paginationOwner.current = null;
      }
    });
  }, [isActive, ownedContent, scope, session.status, snapshot]);
  const acceptAuthoritative = useCallback((publication: OwnedContentPublication,authority:OwnedContentReadEvidence) => {
    authorityRevision.current+=1;
    setSnapshot((current) => {
      if (current.scope !== scope || (current.state.status !== "content" && current.state.status !== "empty")) return current;
      const items = sorted([publication, ...current.state.items.filter((item) => item.id !== publication.id)]);
      return { scope, state: { status: "content", items, nextCursor: current.state.nextCursor,capped:current.state.capped,authority } };
    });
  }, [scope]);

  const state: OwnedContentReadState = session.status === "booting"
    ? { status: "loading" }
    : session.status !== "authenticated"
      ? {
          status: "authentication-required",
          code: session.status === "unverified" ? "ACCOUNT_SESSION_UNVERIFIED" : "AUTHENTICATION_REQUIRED",
          message: session.status === "unverified" ? "请重新验证账号后读取个人作品。" : "请先完成安全登录，再读取个人作品与发布状态。",
          traceId: session.traceId,
        }
      : snapshot.scope === scope ? snapshot.state : { status: "loading" };

  return {
    session,
    state,
    retry,
    loadMore,
    loadingMore: loadingMoreState.scope === scope && loadingMoreState.value,
    pageFailure: pageFailureState.scope === scope ? pageFailureState.failure : null,
    acceptAuthoritative,
    maxLoaded:MAX_LOADED,
  };
}
