import { useCallback, useEffect, useRef } from "react";

import {
  requireValidCreationPayload,
  type CreatedProductPayload,
} from "../domain/creation";
import { clearQuery } from "../query/queryClient";
import { getCreation } from "../services/api";
import { describeApiError } from "../services/api/errors";
import { useCachedQuery } from "./useCachedQuery";

export type CreationDetailReadStatus = "idle" | "loading" | "ready" | "not_found" | "unavailable";

type UseCreationDetailReadModelOptions = {
  enabled: boolean;
  identityScope: string | null;
  resourceId: string | null;
};

export function useCreationDetailReadModel({
  enabled,
  identityScope,
  resourceId,
}: UseCreationDetailReadModelOptions) {
  const queryKey = `creation-detail:${identityScope ?? "anonymous"}:${resourceId ?? "none"}`;
  const previousKey = useRef(queryKey);
  const query = useCachedQuery({
    enabled: enabled && Boolean(resourceId),
    key: queryKey,
    queryFn: async () => requireValidCreationPayload(
      await getCreation<CreatedProductPayload>(resourceId ?? ""),
    ),
    staleTimeMs: 15_000,
  });

  useEffect(() => {
    if (previousKey.current === queryKey) return;
    clearQuery(previousKey.current);
    previousKey.current = queryKey;
  }, [queryKey]);

  const failure = query.status === "error"
    ? describeApiError(query.error, "作品暂时无法读取")
    : null;
  const status: CreationDetailReadStatus = !resourceId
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
  const creation = status === "ready" ? query.data ?? null : null;
  const refreshQuery = query.refresh;

  const refresh = useCallback(async () => {
    if (!enabled || !resourceId) return;
    try {
      await refreshQuery();
    } catch {
      // The route gate keeps stale private payloads hidden until a trusted read succeeds.
    }
  }, [enabled, refreshQuery, resourceId]);

  return { creation, refresh, status };
}
