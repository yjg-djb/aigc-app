import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useKeepWhileLoading } from "../../shared/api/useKeepWhileLoading.ts";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createScreenRequestGate } from "../../platform/navigation/screenRequestGate.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { classifyPublicReadFailure } from "../../shared/api/publicReadState.ts";
import { createCrowdfundingRepository, type Campaign, type CampaignFilter, type Reservation } from "../../shared/catalog/crowdfundingRepository.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { useMarketBrowseRead } from "../../shared/catalog/MarketBrowseCacheProvider.tsx";
import { useInvalidateMarket, useMarketInvalidationRevision } from "../../shared/catalog/MarketInvalidationProvider.tsx";
import { loadMoreMarketPages, reloadMarketPages, type MarketPagedData } from "../../shared/catalog/marketBrowsePagination.ts";

const origin = () => mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined;
type Read<T> = { readonly status: "loading" } | { readonly status: "error"; readonly error: MobileApiError } | { readonly status: "ready"; readonly data: T };

/** Each filter retains its bounded, authoritative cursor window while a fresh window is read atomically. */
export function useCrowdfundingList(filter: CampaignFilter, visible = true) {
  const revision = useMarketInvalidationRevision("crowdfunding");
  const query = useMarketBrowseRead<MarketPagedData<Campaign>>({ cacheKey: `crowdfunding:${filter}`, visible, revision,
    load: (client, previous) => reloadMarketPages(cursor => createCrowdfundingRepository(client, { publicAssetOrigin: origin() }).list(filter, cursor), previous) });
  const { refresh, update } = query;
  const retry = useCallback(() => { void refresh().catch(() => undefined); }, [refresh]);
  const loadMore = useCallback(() => {
    void update((client, current) => loadMoreMarketPages(cursor => createCrowdfundingRepository(client, { publicAssetOrigin: origin() }).list(filter, cursor), current))
      .catch(() => undefined);
  }, [filter, update]);
  return { read: query.read, retry, loadMore, loadingMore: query.updating, moreFailed: query.updateError !== null,
    capped: query.read.status === "ready" && query.read.data.capped, refreshing: query.refreshing, refreshError: query.refreshError };
}

/** One campaign. A reservation change is sent, then the campaign is reread: the server's totals and state are the authority. */
export function useCrowdfundingDetail(campaignId: string) {
  const invalidate = useInvalidateMarket();
  const reservationPending = useRef<object | null>(null);
  const session = useMobileSession();
  const activity = useScreenRequestGate();
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([campaignId, session.status, session.sessionBinding, attempt, activity.revision]);
  const owner = useMemo(() => ({ key, ...createScreenRequestGate(activity.client) }), [activity.client, key]);
  const repository = useMemo(() => createCrowdfundingRepository(owner.client, { publicAssetOrigin: origin() }), [owner]);
  const [result, setResult] = useState<{ readonly owner: typeof owner | null; readonly read: Read<Campaign> }>({ owner: null, read: { status: "loading" } });
  const [saving, setSaving] = useState<{ readonly busy: boolean; readonly error: string | null }>({ busy: false, error: null });
  useLayoutEffect(() => {
    if (!activity.active) return () => owner.close();
    owner.open();
    let current = true;
    void repository.detail(campaignId).then(campaign => { if (current && owner.isActive()) setResult({ owner, read: { status: "ready", data: campaign } }); },
      (error: unknown) => { if (current && owner.isActive()) setResult({ owner, read: { status: "error", error: classifyPublicReadFailure(error) } }); });
    return () => { current = false; owner.close(); };
  }, [activity.active, campaignId, owner, repository]);
  const read = result.owner === owner ? result.read : { status: "loading" } as const;
  const reserve = useCallback(async (wanted: Reservation | null): Promise<boolean> => {
    if (!owner.isActive() || saving.busy || reservationPending.current) return false;
    const operation = {}; reservationPending.current = operation;
    invalidate("crowdfunding");
    setSaving({ busy: true, error: null });
    try {
      await repository.reserve(campaignId, wanted);
      const campaign = await repository.detail(campaignId);
      if (owner.isActive()) setResult({ owner, read: { status: "ready", data: campaign } });
      setSaving({ busy: false, error: null });
      return true;
    } catch (error) {
      setSaving({ busy: false, error: error instanceof MobileApiError && error.kind !== "protocol" ? error.message : "预约暂未确认，请稍后重试。" });
      return false;
    } finally {
      // A started request can commit even if the screen closes or the response is uncertain.
      // The completion invalidation prevents an early refresh from marking the old reservation fresh.
      invalidate("crowdfunding");
      if (reservationPending.current === operation) reservationPending.current = null;
    }
  }, [campaignId, invalidate, owner, repository, saving.busy]);
  const shown = useKeepWhileLoading(read, JSON.stringify([campaignId, session.status, session.sessionBinding, attempt]), value => value.status === "loading", value => value.status === "ready");
  return { read: shown.state, retry: () => setAttempt(value => value + 1), reserve, saving: saving.busy, saveError: saving.error, signedIn: session.status === "authenticated" };
}
