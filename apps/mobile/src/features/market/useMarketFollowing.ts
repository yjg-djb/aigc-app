import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useKeepWhileLoading } from "../../shared/api/useKeepWhileLoading.ts";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createScreenRequestGate } from "../../platform/navigation/screenRequestGate.ts";
import type { MobileApiError } from "../../platform/network/apiError.ts";
import { classifyPublicReadFailure } from "../../shared/api/publicReadState.ts";
import { createMarketFollowingRepository, type FollowedStore, type FollowingProduct, type MarketFollowingSource } from "../../shared/catalog/marketFollowingRepository.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";

const MAX_LOADED = 100;
export type MarketFollowingView =
  | { readonly status: "signed-out" }
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly error: MobileApiError }
  | { readonly status: "ready"; readonly stores: readonly FollowedStore[]; readonly suggestions: readonly FollowedStore[];
      readonly products: readonly FollowingProduct[]; readonly nextCursor: string | null };

/** Server state for the market's "关注" tab, reread on every visit, source switch, sign-in change and foreground return. */
export function useMarketFollowing(source: MarketFollowingSource, visible: boolean) {
  const session = useMobileSession();
  const signedIn = session.status === "authenticated";
  const activity = useScreenRequestGate(visible && signedIn);
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([source, session.sessionBinding, attempt, activity.revision]);
  const owner = useMemo(() => ({ key, ...createScreenRequestGate(activity.client) }), [activity.client, key]);
  const repository = useMemo(() => createMarketFollowingRepository(owner.client, { publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined }), [owner]);
  const [result, setResult] = useState<{ readonly owner: typeof owner | null; readonly view: MarketFollowingView }>({ owner: null, view: { status: "loading" } });
  const [more, setMore] = useState<{ readonly owner: typeof owner | null; readonly loading: boolean; readonly failure: MobileApiError | null }>({ owner: null, loading: false, failure: null });
  const pending = useRef<string | null>(null);
  useLayoutEffect(() => {
    pending.current = null;
    if (!activity.active) return () => owner.close();
    owner.open();
    let current = true;
    void Promise.all([repository.stores(), repository.products(source)]).then(([stores, page]) => {
      if (current && owner.isActive()) setResult({ owner, view: { status: "ready", stores: stores.items, suggestions: stores.suggestions, products: page.items, nextCursor: page.nextCursor } });
    }, (error: unknown) => {
      if (current && owner.isActive()) setResult({ owner, view: { status: "error", error: classifyPublicReadFailure(error) } });
    });
    return () => { current = false; owner.close(); };
  }, [activity.active, owner, repository, source]);
  const view: MarketFollowingView = !signedIn ? { status: "signed-out" } : result.owner === owner ? result.view : { status: "loading" };
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  const loadMore = useCallback(() => {
    if (view.status !== "ready" || !view.nextCursor || view.products.length >= MAX_LOADED || pending.current || !owner.isActive()) return;
    const cursor = view.nextCursor; pending.current = cursor;
    setMore({ owner, loading: true, failure: null });
    void repository.products(source, cursor).then(page => {
      if (!owner.isActive() || pending.current !== cursor) return;
      setResult(current => {
        const shown = current.view;
        if (current.owner !== owner || shown.status !== "ready" || shown.nextCursor !== cursor) return current;
        const seen = new Set(shown.products.map(item => item.id));
        return { owner, view: { ...shown, products: [...shown.products, ...page.items.filter(item => !seen.has(item.id))], nextCursor: page.nextCursor } };
      });
      setMore({ owner, loading: false, failure: null });
    }, (error: unknown) => {
      if (owner.isActive() && pending.current === cursor) setMore({ owner, loading: false, failure: classifyPublicReadFailure(error) });
    }).finally(() => { if (pending.current === cursor) pending.current = null; });
  }, [owner, repository, source, view]);
  /** Reread in place after a follow change: what is shown stays until the authoritative lists arrive; a failure rejects to the caller. */
  const refresh = useCallback(async () => {
    if (!owner.isActive() || result.owner !== owner) return;
    pending.current = null;
    const [stores, page] = await Promise.all([repository.stores(), repository.products(source)]);
    if (owner.isActive()) setResult(current => current.owner === owner ? { owner, view: { status: "ready", stores: stores.items, suggestions: stores.suggestions, products: page.items, nextCursor: page.nextCursor } } : current);
  }, [owner, repository, result.owner, source]);
  // Back from a store or product: the tab keeps what it showed while it re-reads (same source and account).
  const shown = useKeepWhileLoading(view, JSON.stringify([source, session.sessionBinding, attempt]), value => value.status === "loading", value => value.status === "ready");
  return { view: shown.state, retry, refresh, loadMore, loadingMore: more.owner === owner && more.loading, pageFailure: more.owner === owner ? more.failure : null,
    capped: view.status === "ready" && view.products.length >= MAX_LOADED };
}
