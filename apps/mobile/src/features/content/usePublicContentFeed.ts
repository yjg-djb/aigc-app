import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { MobileApiError, isMobileApiError } from "../../platform/network/apiError.ts";
import { publicReadLoading, settlePublicRead, type PublicReadState } from "../../shared/api/publicReadState.ts";
import { createRuntimeReadinessRepository } from "../../shared/api/runtimeReadinessRepository.ts";
import { assessRuntimeReadiness } from "../../shared/api/runtimeReadinessRepository.ts";
import { createPublicContentRepository } from "../../shared/content/publicContentRepository.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import {
  assertPublicContentFeedRevision,
  applyPublicContentAuthority,
  mergePublicContentFeedPage,
} from "../../shared/content/publicContentFeedContinuity.ts";
import type { PublicContent, PublicContentFeedPage, PublicContentPresentationEvidence, PublicContentPresentationRead } from "../../shared/content/publicContentTypes.ts";

export type PublicContentFeedMode = "recommend" | "following";
export type PublicContentFeedView = PublicContentFeedPage & {
  readonly capped: boolean;
  readonly presentationEvidence: PublicContentPresentationEvidence;
};

const MAX_LOADED = 100;

function presentationEvidence<T>({ auth, scope, clientRequestId, requestId, traceId }: PublicContentPresentationRead<T>): PublicContentPresentationEvidence {
  return { auth, scope, clientRequestId, requestId, traceId };
}

export function usePublicContentFeed(mode: PublicContentFeedMode, authorityRevision = 0,resumeContentId:string|null=null): {
  readonly state: PublicReadState<PublicContentFeedView>;
  readonly retry: () => void;
  readonly acceptAuthoritative: (content: PublicContent) => void;
  readonly loadMore: () => void;
  readonly loadingMore: boolean;
  readonly loadMoreError: MobileApiError | null;
  readonly maxLoaded: number;
} {
  const session = useMobileSession();
  const activity = useScreenRequestGate();
  const { isActive } = activity;
  const publicContent = useMemo(() => createPublicContentRepository(activity.client, { publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined }), [activity.client]);
  const runtimeReadinessRepository = useMemo(() => createRuntimeReadinessRepository(activity.client), [activity.client]);
  const [attempt, setAttempt] = useState(0);
  const scope = `${mode}:${session.status}:${session.sessionBinding ?? "anonymous"}:${authorityRevision}:${attempt}:${activity.revision}:${resumeContentId??""}`;
  const scopeRef = useRef(scope);
  const paginationInFlight = useRef<string | null>(null);
  const acceptedAuthorityRevision = useRef(0);
  const [result, setResult] = useState<{ readonly scope: string; readonly state: PublicReadState<PublicContentFeedView> }>({ scope,state:publicReadLoading });
  const [pageActivity, setPageActivity] = useState<{ readonly scope: string; readonly loading: boolean; readonly error: MobileApiError | null }>({ scope,loading:false,error:null });

  useLayoutEffect(() => {
    let active = true;
    scopeRef.current = scope;
    paginationInFlight.current = null;
    acceptedAuthorityRevision.current = 0;
    setResult({ scope, state: publicReadLoading });
    if (!activity.active) return () => { scopeRef.current = "closed"; };
    void settlePublicRead(async () => {
      if (mode === "following" && session.status !== "authenticated") {
        throw new MobileApiError({
          kind: "authentication",
          code: "AUTHENTICATION_REQUIRED",
          message: session.status === "unverified" ? "请重新验号后读取真实关注内容。" : "请先安全登录后读取真实关注内容。",
          status: 401,
        });
      }
      const snapshots = await runtimeReadinessRepository.getSnapshots();
      const assessment = assessRuntimeReadiness(snapshots, "public-read");
      if (assessment.status === "blocked") {
        throw new MobileApiError({
          kind: "configuration",
          code: "PUBLIC_READ_NOT_READY",
          message: "预发布真实内容流尚未达到移动端接入条件。",
          details: { blockers: assessment.blockers.map((blocker) => blocker.code) },
        });
      }
      let read = await (mode === "following"
        ? publicContent.listFollowing({ limit: 20 })
        : publicContent.listRecommended({ limit: 20 }));
      let page={...read.value,capped:false};
      // Revalidate on return, loading at most the same 100-work window; retain only an ID as the anchor.
      for(let requests=1;resumeContentId&&!page.items.some(item=>item.id===resumeContentId)&&page.nextCursor&&!page.capped&&requests<5;requests+=1){
        if(!active)throw new MobileApiError({kind:"cancelled",code:"SCREEN_NOT_ACTIVE",message:"页面已离开"});
        const cursor=page.nextCursor;
        read=await (mode==="following"?publicContent.listFollowing({cursor,limit:20}):publicContent.listRecommended({cursor,limit:20}));
        page=mergePublicContentFeedPage(page.items,cursor,read.value,MAX_LOADED);
      }
      return { ...page, presentationEvidence: presentationEvidence(read) };
    }, (page) => page.items.length === 0).then((next) => {
      if (active) setResult({ scope,state:next });
    });
    return () => { active = false; scopeRef.current = "closed"; };
  }, [activity.active, mode, publicContent, runtimeReadinessRepository, scope, session.status,resumeContentId]);

  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  const state = result.scope === scope ? result.state : publicReadLoading;
  const loadingMore = pageActivity.scope === scope && pageActivity.loading;
  const loadMoreError = pageActivity.scope === scope ? pageActivity.error : null;
  const loadMore = useCallback(() => {
    if (!isActive() || scopeRef.current !== scope) return;
    if (result.scope !== scope || paginationInFlight.current === scope || state.status !== "content" || state.data.capped || !state.data.nextCursor) return;
    const cursor = state.data.nextCursor;
    const requestScope = scope;
    const requestedAuthorityRevision = acceptedAuthorityRevision.current;
    paginationInFlight.current = requestScope;
    setPageActivity({ scope:requestScope,loading:true,error:null });
    const request = mode === "following"
      ? publicContent.listFollowing({ cursor, limit: 20 })
      : publicContent.listRecommended({ cursor, limit: 20 });
    void request.then((read) => {
      if (scopeRef.current !== requestScope) return;
      assertPublicContentFeedRevision(requestedAuthorityRevision, acceptedAuthorityRevision.current);
      const merged = mergePublicContentFeedPage(state.data.items, cursor, read.value, MAX_LOADED);
      setResult((current) => {
        if (current.scope !== requestScope || current.state.status !== "content" || current.state.data.nextCursor !== cursor) return current;
        return { scope:requestScope,state:{ status: "content", data: { ...merged, presentationEvidence: presentationEvidence(read) } } };
      });
    }).catch((error: unknown) => {
      if (scopeRef.current !== requestScope) return;
      setPageActivity({ scope:requestScope,loading:false,error:isMobileApiError(error) ? error : new MobileApiError({
        kind: "protocol",
        code: "CONTENT_FEED_PAGE_FAILED",
        message: "更多真实内容读取失败，请稍后重试。",
        cause: error,
      }) });
    }).finally(() => {
      if (paginationInFlight.current === requestScope) paginationInFlight.current = null;
      if (scopeRef.current === requestScope) {
        setPageActivity((current) => current.scope === requestScope ? { ...current,loading:false } : current);
      }
    });
  }, [isActive, mode, publicContent, result.scope, scope, state]);
  const acceptAuthoritative = useCallback((content: PublicContent) => {
    if(!isActive()||scopeRef.current!==scope)return;
    acceptedAuthorityRevision.current += 1;
    setResult((current) => {
      if (current.scope !== scope || (current.state.status !== "content" && current.state.status !== "empty")) return current;
      const items = applyPublicContentAuthority(current.state.data.items,content,mode==="following");
      const data = { ...current.state.data, items };
      return { scope,state:items.length ? { status: "content", data } : { status: "empty", data } };
    });
  }, [isActive, mode, scope]);
  return { state, retry, acceptAuthoritative, loadMore, loadingMore, loadMoreError, maxLoaded: MAX_LOADED };
}
