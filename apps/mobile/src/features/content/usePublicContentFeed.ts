import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { MobileApiError, isMobileApiError } from "../../platform/network/apiError.ts";
import { publicReadLoading, settlePublicRead, type PublicReadState } from "../../shared/api/publicReadState.ts";
import { createRuntimeReadinessRepository } from "../../shared/api/runtimeReadinessRepository.ts";
import { assessRuntimeReadiness } from "../../shared/api/runtimeReadinessRepository.ts";
import { createPublicContentRepository } from "../../shared/content/publicContentRepository.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createScreenRequestGate } from "../../platform/navigation/screenRequestGate.ts";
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

function createFeedLifetime(owner: ReturnType<typeof createScreenRequestGate>) {
  let active = true;
  let authorityRevision = 0;
  return {
    owner,
    isActive: () => active && owner.isActive(),
    invalidate() { active = false; owner.close(); },
    getAuthorityRevision: () => authorityRevision,
    advanceAuthorityRevision: () => ++authorityRevision,
  };
}

type FeedLifetime = ReturnType<typeof createFeedLifetime>;

type FeedResult = {
  readonly lifetime: FeedLifetime;
  readonly authorityRevision: number;
  readonly state: PublicReadState<PublicContentFeedView>;
};

function presentationEvidence<T>({ auth, scope, clientRequestId, requestId, traceId }: PublicContentPresentationRead<T>): PublicContentPresentationEvidence {
  return { auth, scope, clientRequestId, requestId, traceId };
}

export function usePublicContentFeed(mode: PublicContentFeedMode, authorityRevision = 0,resumeContentId:string|null=null): {
  readonly state: PublicReadState<PublicContentFeedView>;
  readonly retry: () => void;
  readonly acceptAuthoritative: (content: PublicContent) => void;
  readonly removeRecommendation: (id: string) => void;
  readonly loadMore: () => void;
  readonly loadingMore: boolean;
  readonly loadMoreError: MobileApiError | null;
  readonly maxLoaded: number;
  /** The shown feed is the previous one while it is revalidated on return (actions wait for the fresh read). */
  readonly revalidating: boolean;
} {
  const session = useMobileSession();
  const activity = useScreenRequestGate();
  // On launch the session goes booting -> signed in -> account read. Each step changes the feed's key, so loading
  // before it settles shows a feed, then a black reload and a rebuilt video list. Load once, after it settles.
  const sessionSettled = session.status !== "booting" && !(session.status === "authenticated" && session.accountRead.status === "loading");
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([mode, session.status, session.sessionBinding, session.account?.preferences.version, authorityRevision, attempt, activity.revision, resumeContentId]);
  const owner = useMemo(() => ({ key, ...createScreenRequestGate(activity.client) }), [activity.client, key]);
  const publicContent = useMemo(() => createPublicContentRepository(owner.client, { publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined }), [owner.client]);
  const runtimeReadinessRepository = useMemo(() => createRuntimeReadinessRepository(owner.client), [owner.client]);
  const committed = useRef<FeedLifetime | null>(null);
  const paginationInFlight = useRef<{ readonly lifetime: FeedLifetime; readonly cursor: string } | null>(null);
  const [result, setResult] = useState<FeedResult | null>(null);
  const [pageActivity, setPageActivity] = useState<{ readonly lifetime: FeedLifetime; readonly loading: boolean; readonly error: MobileApiError | null } | null>(null);
  const isCurrent = useCallback((lifetime: FeedLifetime | null): lifetime is FeedLifetime =>
    lifetime !== null && lifetime.isActive() && committed.current === lifetime, []);

  useLayoutEffect(() => {
    if (!activity.active || !sessionSettled) return;
    // A commit gets its own lifetime even when StrictMode replays the same owner.
    const lifetime = createFeedLifetime(owner);
    committed.current = lifetime;
    owner.open();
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
      if (!isCurrent(lifetime)) throw new MobileApiError({ kind: "cancelled", code: "SCREEN_NOT_ACTIVE", message: "页面已离开" });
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
        if (!isCurrent(lifetime)) throw new MobileApiError({ kind: "cancelled", code: "SCREEN_NOT_ACTIVE", message: "页面已离开" });
        const cursor=page.nextCursor;
        read=await (mode==="following"?publicContent.listFollowing({cursor,limit:20}):publicContent.listRecommended({cursor,limit:20}));
        page=mergePublicContentFeedPage(page.items,cursor,read.value,MAX_LOADED);
      }
      return { ...page, presentationEvidence: presentationEvidence(read) };
    }, (page) => page.items.length === 0).then((next) => {
      if (isCurrent(lifetime)) setResult({ lifetime, authorityRevision: 0, state: next });
    });
    return () => {
      lifetime.invalidate();
      if (committed.current === lifetime) committed.current = null;
      if (paginationInFlight.current?.lifetime === lifetime) paginationInFlight.current = null;
    };
  }, [activity.active, sessionSettled, isCurrent, mode, owner, publicContent, runtimeReadinessRepository, session.status, resumeContentId]);

  const lifetime = result?.lifetime.owner === owner && result.lifetime.isActive() && activity.active ? result.lifetime : null;
  const retry = useCallback(() => {
    if (!isCurrent(lifetime)) return;
    lifetime.invalidate();
    setAttempt((current) => current + 1);
  }, [isCurrent, lifetime]);
  const fresh = lifetime && result ? result.state : publicReadLoading;
  // Coming back to the feed revalidates it (new focus revision), which used to blank it to the loading animation and
  // rebuild the video list (iOS 32, 2026-11-09: "返回会跳一下"). The same feed identity keeps showing what it showed
  // until the fresh read replaces it; a different mode, account, preference, authority or retry never reuses it.
  const identity = JSON.stringify([mode, session.status, session.sessionBinding, session.account?.preferences.version, authorityRevision, attempt]);
  const [shown, setShown] = useState<{ readonly identity: string; readonly state: PublicReadState<PublicContentFeedView> } | null>(null);
  if ((fresh.status === "content" || fresh.status === "empty") && (shown?.state !== fresh || shown.identity !== identity)) setShown({ identity, state: fresh });
  else if (shown !== null && (fresh.status === "error" || shown.identity !== identity)) setShown(null);
  const revalidating = fresh.status === "loading" && shown?.identity === identity;
  const state = revalidating && shown ? shown.state : fresh;
  const loadingMore = lifetime !== null && pageActivity?.lifetime === lifetime && pageActivity.loading;
  const loadMoreError = lifetime !== null && pageActivity?.lifetime === lifetime ? pageActivity.error : null;
  const loadMore = useCallback(() => {
    if (!isCurrent(lifetime)) return;
    if (paginationInFlight.current?.lifetime === lifetime || result?.authorityRevision !== lifetime.getAuthorityRevision() || state.status !== "content" || state.data.capped || !state.data.nextCursor) return;
    const cursor = state.data.nextCursor;
    const ticket = { lifetime, cursor };
    const requestedAuthorityRevision = lifetime.getAuthorityRevision();
    paginationInFlight.current = ticket;
    setPageActivity({ lifetime, loading: true, error: null });
    const request = mode === "following"
      ? publicContent.listFollowing({ cursor, limit: 20 })
      : publicContent.listRecommended({ cursor, limit: 20 });
    void request.then((read) => {
      if (!isCurrent(lifetime) || paginationInFlight.current !== ticket) return;
      assertPublicContentFeedRevision(requestedAuthorityRevision, lifetime.getAuthorityRevision());
      const merged = mergePublicContentFeedPage(state.data.items, cursor, read.value, MAX_LOADED);
      setResult((current) => {
        if (!lifetime.isActive() || requestedAuthorityRevision !== lifetime.getAuthorityRevision() || current?.lifetime !== lifetime || current.state.status !== "content" || current.state.data.nextCursor !== cursor) return current;
        return { lifetime, authorityRevision: requestedAuthorityRevision, state: { status: "content", data: { ...merged, presentationEvidence: presentationEvidence(read) } } };
      });
    }).catch((error: unknown) => {
      if (!isCurrent(lifetime) || paginationInFlight.current !== ticket) return;
      setPageActivity({ lifetime,loading:false,error:isMobileApiError(error) ? error : new MobileApiError({
        kind: "protocol",
        code: "CONTENT_FEED_PAGE_FAILED",
        message: "更多真实内容读取失败，请稍后重试。",
        cause: error,
      }) });
    }).finally(() => {
      if (!isCurrent(lifetime) || paginationInFlight.current !== ticket) return;
      paginationInFlight.current = null;
      setPageActivity((current) => current?.lifetime === lifetime ? { ...current,loading:false } : current);
    });
  }, [isCurrent, lifetime, mode, publicContent, result?.authorityRevision, state]);
  const acceptAuthoritative = useCallback((content: PublicContent) => {
    if (!isCurrent(lifetime)) return;
    const nextAuthorityRevision = lifetime.advanceAuthorityRevision();
    setResult((current) => {
      if (!lifetime.isActive() || current?.lifetime !== lifetime || (current.state.status !== "content" && current.state.status !== "empty")) return current;
      const items = applyPublicContentAuthority(current.state.data.items,content,mode==="following");
      const data = { ...current.state.data, items };
      return { lifetime, authorityRevision: nextAuthorityRevision, state: items.length ? { status: "content", data } : { status: "empty", data } };
    });
  }, [isCurrent, lifetime, mode]);
  const removeRecommendation=useCallback((id:string)=>{
    if(!isCurrent(lifetime))return;
    const revision=lifetime.advanceAuthorityRevision();
    setResult(current=>{
      if(current?.lifetime!==lifetime||current.state.status!=="content")return current;
      const data={...current.state.data,items:current.state.data.items.filter(item=>item.id!==id)};
      return {lifetime,authorityRevision:revision,state:{status:data.items.length?"content":"empty",data}};
    });
  },[isCurrent,lifetime]);
  return { state, retry, acceptAuthoritative, removeRecommendation, loadMore, loadingMore, loadMoreError, maxLoaded: MAX_LOADED, revalidating };
}
