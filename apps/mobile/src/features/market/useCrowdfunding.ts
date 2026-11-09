import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useKeepWhileLoading } from "../../shared/api/useKeepWhileLoading.ts";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createScreenRequestGate } from "../../platform/navigation/screenRequestGate.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import { classifyPublicReadFailure } from "../../shared/api/publicReadState.ts";
import { createCrowdfundingRepository, type Campaign, type CampaignFilter, type Reservation } from "../../shared/catalog/crowdfundingRepository.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";

const MAX_LOADED = 100;
const origin = () => mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined;
type Read<T> = { readonly status: "loading" } | { readonly status: "error"; readonly error: MobileApiError } | { readonly status: "ready"; readonly data: T };

/** The market's 众筹 list, reread on every visit, filter change, sign-in change and foreground return. */
export function useCrowdfundingList(filter: CampaignFilter) {
  const session = useMobileSession();
  const activity = useScreenRequestGate();
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([filter, session.status, session.sessionBinding, attempt, activity.revision]);
  const owner = useMemo(() => ({ key, ...createScreenRequestGate(activity.client) }), [activity.client, key]);
  const repository = useMemo(() => createCrowdfundingRepository(owner.client, { publicAssetOrigin: origin() }), [owner]);
  const [result, setResult] = useState<{ readonly owner: typeof owner | null; readonly read: Read<{ readonly items: readonly Campaign[]; readonly nextCursor: string | null }> }>({ owner: null, read: { status: "loading" } });
  const [more, setMore] = useState<{ readonly owner: typeof owner | null; readonly loading: boolean; readonly failed: boolean }>({ owner: null, loading: false, failed: false });
  const pending = useRef<string | null>(null);
  useLayoutEffect(() => {
    pending.current = null;
    if (!activity.active) return () => owner.close();
    owner.open();
    let current = true;
    void repository.list(filter).then(page => { if (current && owner.isActive()) setResult({ owner, read: { status: "ready", data: page } }); },
      (error: unknown) => { if (current && owner.isActive()) setResult({ owner, read: { status: "error", error: classifyPublicReadFailure(error) } }); });
    return () => { current = false; owner.close(); };
  }, [activity.active, filter, owner, repository]);
  const read = result.owner === owner ? result.read : { status: "loading" } as const;
  const loadMore = useCallback(() => {
    if (read.status !== "ready" || !read.data.nextCursor || read.data.items.length >= MAX_LOADED || pending.current || !owner.isActive()) return;
    const cursor = read.data.nextCursor; pending.current = cursor;
    setMore({ owner, loading: true, failed: false });
    void repository.list(filter, cursor).then(page => {
      if (!owner.isActive() || pending.current !== cursor) return;
      setResult(current => {
        const shown = current.read;
        if (current.owner !== owner || shown.status !== "ready" || shown.data.nextCursor !== cursor) return current;
        const seen = new Set(shown.data.items.map(item => item.id));
        return { owner, read: { status: "ready", data: { items: [...shown.data.items, ...page.items.filter(item => !seen.has(item.id))], nextCursor: page.nextCursor } } };
      });
      setMore({ owner, loading: false, failed: false });
    }, () => { if (owner.isActive() && pending.current === cursor) setMore({ owner, loading: false, failed: true }); })
      .finally(() => { if (pending.current === cursor) pending.current = null; });
  }, [filter, owner, read, repository]);
  // Back from a campaign: the list keeps what it showed while it re-reads (same filter and account).
  const shown = useKeepWhileLoading(read, JSON.stringify([filter, session.status, session.sessionBinding, attempt]), value => value.status === "loading", value => value.status === "ready");
  return { read: shown.state, retry: () => setAttempt(value => value + 1), loadMore, loadingMore: more.owner === owner && more.loading, moreFailed: more.owner === owner && more.failed,
    capped: read.status === "ready" && read.data.items.length >= MAX_LOADED };
}

/** One campaign. A reservation change is sent, then the campaign is reread: the server's totals and state are the authority. */
export function useCrowdfundingDetail(campaignId: string) {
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
    if (!owner.isActive() || saving.busy) return false;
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
    }
  }, [campaignId, owner, repository, saving.busy]);
  const shown = useKeepWhileLoading(read, JSON.stringify([campaignId, session.status, session.sessionBinding, attempt]), value => value.status === "loading", value => value.status === "ready");
  return { read: shown.state, retry: () => setAttempt(value => value + 1), reserve, saving: saving.busy, saveError: saving.error, signedIn: session.status === "authenticated" };
}
