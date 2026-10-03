import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createScreenRequestGate } from "../../platform/navigation/screenRequestGate.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { classifyPublicReadFailure, publicReadLoading, settlePublicRead, type PublicReadState } from "../../shared/api/publicReadState.ts";
import { assessRuntimeReadiness, createRuntimeReadinessRepository } from "../../shared/api/runtimeReadinessRepository.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { createPublicEntityRepository, mergePublicEntityPages } from "../../shared/content/publicEntityRepository.ts";
import type { PublicEntityPage, PublicEntityTab, PublicEntityType } from "../../shared/content/publicEntityTypes.ts";

export type PublicEntityView = PublicEntityPage & { readonly capped: boolean };

/** Public profile/list authority is reread on every visit, tab change and foreground return. */
export function usePublicEntity(type: PublicEntityType, entityId: string, tab: PublicEntityTab) {
  const session = useMobileSession();
  const activity = useScreenRequestGate();
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([type, entityId, tab, session.status, session.sessionBinding, attempt, activity.revision]);
  const owner = useMemo(() => ({ key, ...createScreenRequestGate(activity.client) }), [activity.client, key]);
  const repository = useMemo(() => createPublicEntityRepository(owner.client, { publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined }), [owner]);
  const readiness = useMemo(() => createRuntimeReadinessRepository(owner.client), [owner]);
  const [result, setResult] = useState<{ readonly owner: typeof owner | null; readonly state: PublicReadState<PublicEntityView> }>({ owner: null, state: publicReadLoading });
  const [pageActivity, setPageActivity] = useState<{ readonly owner: typeof owner | null; readonly loading: boolean; readonly error: MobileApiError | null }>({ owner: null, loading: false, error: null });
  const pending = useRef<{ readonly owner: typeof owner; readonly cursor: string } | null>(null);
  useLayoutEffect(() => {
    pending.current = null;
    if (!activity.active) return () => owner.close();
    owner.open();
    let current = true;
    void settlePublicRead(async () => {
      const assessment = assessRuntimeReadiness(await readiness.getSnapshots(), "public-read");
      if (assessment.status === "blocked") throw new MobileApiError({ kind: "configuration", code: "PUBLIC_READ_NOT_READY", message: "主页服务暂时无法读取。" });
      const read = await repository.getPage(type, entityId, tab);
      return { ...read.value, capped: false };
    }, value => value.items.length === 0).then(state => {
      if (current && owner.isActive()) setResult({ owner, state });
    });
    return () => { current = false; owner.close(); if (pending.current?.owner === owner) pending.current = null; };
  }, [activity.active, entityId, owner, readiness, repository, tab, type]);
  const state = result.owner === owner ? result.state : publicReadLoading;
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  const loadMore = useCallback(() => {
    if (!owner.isActive() || result.owner !== owner || state.status !== "content" || state.data.capped || !state.data.nextCursor || pending.current?.owner === owner) return;
    const request = { owner, cursor: state.data.nextCursor };
    pending.current = request;
    setPageActivity({ owner, loading: true, error: null });
    void repository.getPage(type, entityId, tab, { cursor: request.cursor }).then(read => {
      if (!owner.isActive() || pending.current !== request) return;
      const data = mergePublicEntityPages(state.data, read.value, request.cursor);
      setResult(current => current.owner === owner && current.state.status === "content" && current.state.data.nextCursor === request.cursor ? { owner, state: { status: "content", data } } : current);
    }).catch(error => {
      if (owner.isActive() && pending.current === request) setPageActivity({ owner, loading: false, error: classifyPublicReadFailure(error) });
    }).finally(() => {
      if (pending.current !== request) return;
      pending.current = null;
      if (owner.isActive()) setPageActivity(current => current.owner === owner ? { ...current, loading: false } : current);
    });
  }, [entityId, owner, repository, result.owner, state, tab, type]);
  return { state, retry, loadMore, loadingMore: pageActivity.owner === owner && pageActivity.loading, pageFailure: pageActivity.owner === owner ? pageActivity.error : null };
}
