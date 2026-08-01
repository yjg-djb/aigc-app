import { useCallback, useEffect, useRef } from "react";

import type { StoreIdentityStatus } from "../domain/authSecurity";
import { clearQuery } from "../query/queryClient";
import { getMerchantStore, type MerchantStore } from "../services/api";
import { useCachedQuery } from "./useCachedQuery";

type UseMerchantStoreReadModelOptions = {
  enabled: boolean;
  identityScope: string | null;
};

export function useMerchantStoreReadModel({
  enabled,
  identityScope,
}: UseMerchantStoreReadModelOptions) {
  const queryKey = `merchant-store:${identityScope ?? "anonymous"}`;
  const previousKey = useRef(queryKey);
  const query = useCachedQuery<MerchantStore | null>({
    enabled,
    key: queryKey,
    queryFn: getMerchantStore,
    staleTimeMs: 30_000,
  });

  useEffect(() => {
    if (previousKey.current === queryKey) return;
    clearQuery(previousKey.current);
    previousKey.current = queryKey;
  }, [queryKey]);
  const refreshQuery = query.refresh;

  const refresh = useCallback(async () => {
    if (!enabled) return;
    try {
      await refreshQuery();
    } catch {
      // Consumers receive the unavailable state and do not render stale store privileges.
    }
  }, [enabled, refreshQuery]);

  const status: StoreIdentityStatus = !enabled || (!query.hasData && query.status !== "error")
    ? "loading"
    : query.status === "error" ? "unavailable" : "ready";

  return {
    store: status === "ready" ? query.data ?? null : null,
    status,
    refresh,
  };
}
