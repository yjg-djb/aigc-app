import { useCallback, useEffect, useState } from "react";

import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicReadState } from "../../shared/api/publicReadState.ts";
import { publicReadLoading, settlePublicRead } from "../../shared/api/publicReadState.ts";
import { runtimeReadinessRepository } from "../../shared/api/runtimeReadiness.ts";
import { assessRuntimeReadiness } from "../../shared/api/runtimeReadinessRepository.ts";
import { publicCatalog } from "../../shared/catalog/publicCatalog.ts";
import type { PublicCatalogSearchType, PublicSearchPage } from "../../shared/catalog/publicCatalogTypes.ts";

export type PublicSearchState = { readonly status: "idle" } | PublicReadState<PublicSearchPage>;

export function usePublicSearch(query: string, type: PublicCatalogSearchType): {
  readonly state: PublicSearchState;
  readonly retry: () => void;
} {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<PublicSearchState>({ status: "idle" });

  useEffect(() => {
    if (!query) {
      setState({ status: "idle" });
      return undefined;
    }

    let active = true;
    setState(publicReadLoading);
    void settlePublicRead(async () => {
      const snapshots = await runtimeReadinessRepository.getSnapshots();
      const assessment = assessRuntimeReadiness(snapshots, "public-read");
      if (assessment.status === "blocked") {
        throw new MobileApiError({
          kind: "configuration",
          code: "PUBLIC_READ_NOT_READY",
          message: "预发布公开搜索服务尚未达到移动端接入条件。",
          details: { blockers: assessment.blockers.map((blocker) => blocker.code) },
        });
      }
      return publicCatalog.search({ query, type, limit: 20 });
    }, (page) => page.items.length === 0).then((nextState) => {
      if (active) setState(nextState);
    });

    return () => {
      active = false;
    };
  }, [attempt, query, type]);

  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  return { state, retry };
}
