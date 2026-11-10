import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { mobileApi } from "../api/mobileApi.ts";
import { createMarketBrowseCache, type MarketBrowseCache, type MarketReadLoader } from "./marketBrowseCache.ts";
import type { MobileApiClient } from "../../platform/network/apiClient.ts";

const CacheContext = createContext<MarketBrowseCache | null>(null);
export function MarketBrowseCacheProvider({ children }: { readonly children: ReactNode }) {
  const [cache] = useState(() => createMarketBrowseCache(mobileApi));
  useLayoutEffect(() => () => cache.dispose(), [cache]);
  return <CacheContext.Provider value={cache}>{children}</CacheContext.Provider>;
}
/** The provider is mounted inside the account-keyed tree; the binding also fences standalone hook users/tests. */
export function useMarketBrowseRead<T>({ cacheKey, visible = true, revision = 0, load, ttlMs = 60_000 }: {
  readonly cacheKey: string;
  readonly visible?: boolean;
  readonly revision?: number;
  readonly load: MarketReadLoader<T>;
  readonly ttlMs?: number;
}) {
  const shared = useContext(CacheContext);
  const [local] = useState(() => createMarketBrowseCache(mobileApi));
  const cache = shared ?? local;
  const session = useMobileSession();
  const owner = JSON.stringify([session.status, session.sessionBinding]);
  const active = useScreenActivity() && visible;
  const binding = session.status === "authenticated" ? session.sessionBinding : null;
  const entry = useMemo(() => cache.entry<T>(owner, cacheKey, binding), [binding, cache, cacheKey, owner]);
  const loader = useRef(load);
  useLayoutEffect(() => { loader.current = load; }, [load]);
  const subscribe = useCallback((notify: () => void) => cache.subscribe(entry, notify), [cache, entry]);
  const snapshot = useSyncExternalStore(subscribe, () => entry.snapshot);
  useLayoutEffect(() => {
    if (active) return cache.watch(entry, { load: (client, previous) => loader.current(client, previous), ttlMs }, revision);
  }, [active, cache, entry, revision, ttlMs]);
  useLayoutEffect(() => () => local.dispose(), [local]);
  const refresh = useCallback(() => active ? cache.refresh(entry) : Promise.resolve(), [active, cache, entry]);
  const update = useCallback((next: (client: MobileApiClient, current: T) => Promise<T>) => active ? cache.update(entry, next) : Promise.resolve(), [active, cache, entry]);
  const read = snapshot.data !== undefined ? { status: "ready" as const, data: snapshot.data }
    : snapshot.error ? { status: "error" as const, error: snapshot.error } : { status: "loading" as const };
  return { read, refresh, update, refreshing: snapshot.busy === "read" && snapshot.data !== undefined,
    refreshError: snapshot.refreshError, updating: snapshot.busy === "update", updateError: snapshot.updateError };
}
