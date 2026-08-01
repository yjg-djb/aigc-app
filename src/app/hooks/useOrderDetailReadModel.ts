import { useCallback, useEffect, useRef } from "react";

import { clearQuery } from "../query/queryClient";
import { getOrder } from "../services/api";
import { describeApiError } from "../services/api/errors";
import {
  apiOrderToDisplayOrder,
  type CommerceCatalogItem,
  type DisplayOrder,
} from "../utils/commerce";
import { useCachedQuery } from "./useCachedQuery";

export type OrderDetailReadStatus = "idle" | "loading" | "ready" | "not_found" | "unavailable";

type UseOrderDetailReadModelOptions = {
  catalogProducts: readonly CommerceCatalogItem[];
  enabled: boolean;
  identityScope: string | null;
  resourceId: string | null;
};

export function useOrderDetailReadModel({
  catalogProducts,
  enabled,
  identityScope,
  resourceId,
}: UseOrderDetailReadModelOptions) {
  const queryKey = `order-detail:${identityScope ?? "anonymous"}:${resourceId ?? "none"}`;
  const previousKey = useRef(queryKey);
  const query = useCachedQuery({
    enabled: enabled && Boolean(resourceId),
    key: queryKey,
    queryFn: () => getOrder(resourceId ?? ""),
    staleTimeMs: 15_000,
  });

  useEffect(() => {
    if (previousKey.current === queryKey) return;
    clearQuery(previousKey.current);
    previousKey.current = queryKey;
  }, [queryKey]);

  const failure = query.status === "error"
    ? describeApiError(query.error, "订单暂时无法读取")
    : null;
  const status: OrderDetailReadStatus = !resourceId
    ? "idle"
    : !enabled || query.status === "idle" || query.status === "loading"
      ? "loading"
      : failure?.kind === "not_found"
        ? "not_found"
        : failure
          ? "unavailable"
          : query.hasData
            ? "ready"
            : "loading";
  const order: DisplayOrder | null = status === "ready" && query.data
    ? apiOrderToDisplayOrder(query.data, catalogProducts)
    : null;
  const refreshQuery = query.refresh;

  const refresh = useCallback(async () => {
    if (!enabled || !resourceId) return;
    try {
      await refreshQuery();
    } catch {
      // The route gate renders a safe recovery state and never exposes stale order data.
    }
  }, [enabled, refreshQuery, resourceId]);

  return { order, refresh, status };
}
