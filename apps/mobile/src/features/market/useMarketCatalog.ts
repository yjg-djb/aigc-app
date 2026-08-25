import { useCallback, useEffect, useState } from "react";

import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicReadState } from "../../shared/api/publicReadState.ts";
import { publicReadLoading, settlePublicRead } from "../../shared/api/publicReadState.ts";
import { runtimeReadinessRepository } from "../../shared/api/runtimeReadiness.ts";
import { assessRuntimeReadiness } from "../../shared/api/runtimeReadinessRepository.ts";
import { publicCatalog } from "../../shared/catalog/publicCatalog.ts";
import type { PublicMarketExperience, PublicProduct } from "../../shared/catalog/publicCatalogTypes.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";

export type ConnectedMarketData = {
  readonly experience: PublicMarketExperience;
  readonly products: readonly PublicProduct[];
};

export type MarketCatalogState =
  | { readonly status: "preview" }
  | PublicReadState<ConnectedMarketData>;

export function useMarketCatalog(): {
  readonly state: MarketCatalogState;
  readonly retry: () => void;
} {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<MarketCatalogState>(
    mobileApiConfiguration.status === "configured" ? publicReadLoading : { status: "preview" },
  );

  useEffect(() => {
    if (mobileApiConfiguration.status !== "configured") {
      setState({ status: "preview" });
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
          message: "预发布市场尚未达到移动端接入条件。",
          details: { blockers: assessment.blockers.map((blocker) => blocker.code) },
        });
      }
      const [experience, products] = await Promise.all([
        publicCatalog.getMarketExperience(),
        publicCatalog.listProducts(),
      ]);
      return { experience, products };
    }, ({ experience, products }) => experience.items.length === 0 && products.length === 0)
      .then((nextState) => {
        if (active) setState(nextState);
      });

    return () => {
      active = false;
    };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  return { state, retry };
}
