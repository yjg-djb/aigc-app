import { useCallback, useEffect, useState } from "react";

import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicReadState } from "../../shared/api/publicReadState.ts";
import { publicReadLoading, settlePublicRead } from "../../shared/api/publicReadState.ts";
import { runtimeReadinessRepository } from "../../shared/api/runtimeReadiness.ts";
import { assessRuntimeReadiness } from "../../shared/api/runtimeReadinessRepository.ts";
import { publicCatalog } from "../../shared/catalog/publicCatalog.ts";
import type { PublicCatalogPresentationEvidence, PublicProductDetail } from "../../shared/catalog/publicCatalogTypes.ts";

export type PublicProductDetailView = {
  readonly detail: PublicProductDetail;
  readonly presentationEvidence: PublicCatalogPresentationEvidence<"none">;
};

export function usePublicProductDetail(productId: string): {
  readonly state: PublicReadState<PublicProductDetailView>;
  readonly retry: () => void;
} {
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${productId}:${attempt}`;
  const [result, setResult] = useState<{ readonly key: string; readonly state: PublicReadState<PublicProductDetailView> }>({ key:requestKey,state:publicReadLoading });

  useEffect(() => {
    let active = true;
    void settlePublicRead(async () => {
      const snapshots = await runtimeReadinessRepository.getSnapshots();
      const assessment = assessRuntimeReadiness(snapshots, "public-read");
      if (assessment.status === "blocked") {
        throw new MobileApiError({
          kind: "configuration",
          code: "PUBLIC_READ_NOT_READY",
          message: "预发布公开商品服务尚未达到移动端接入条件。",
          details: { blockers: assessment.blockers.map((blocker) => blocker.code) },
        });
      }
      const read = await publicCatalog.getProductDetail(productId);
      const { auth, scope, clientRequestId, requestId, traceId } = read;
      return { detail:read.value,presentationEvidence:{ auth,scope,clientRequestId,requestId,traceId } };
    }, () => false).then((nextState) => {
      if (active) setResult({ key:requestKey,state:nextState });
    });

    return () => {
      active = false;
    };
  }, [productId, requestKey]);

  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  const state = result.key === requestKey ? result.state : publicReadLoading;
  return { state, retry };
}
