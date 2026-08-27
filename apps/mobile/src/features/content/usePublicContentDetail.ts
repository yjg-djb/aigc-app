import { useCallback, useEffect, useState } from "react";

import { MobileApiError } from "../../platform/network/apiError.ts";
import { publicReadLoading, settlePublicRead, type PublicReadState } from "../../shared/api/publicReadState.ts";
import { runtimeReadinessRepository } from "../../shared/api/runtimeReadiness.ts";
import { assessRuntimeReadiness } from "../../shared/api/runtimeReadinessRepository.ts";
import { publicContent } from "../../shared/content/publicContent.ts";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";

export function usePublicContentDetail(contentId: string): {
  readonly state: PublicReadState<PublicContent>;
  readonly retry: () => void;
  readonly acceptAuthoritative: (content: PublicContent) => void;
} {
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${contentId}:${attempt}`;
  const [result, setResult] = useState<{ readonly key: string; readonly state: PublicReadState<PublicContent> }>({ key:requestKey,state:publicReadLoading });

  useEffect(() => {
    let active = true;
    void settlePublicRead(async () => {
      const snapshots = await runtimeReadinessRepository.getSnapshots();
      const assessment = assessRuntimeReadiness(snapshots, "public-read");
      if (assessment.status === "blocked") {
        throw new MobileApiError({
          kind: "configuration",
          code: "PUBLIC_READ_NOT_READY",
          message: "预发布公开作品服务尚未达到移动端接入条件。",
          details: { blockers: assessment.blockers.map((blocker) => blocker.code) },
        });
      }
      return publicContent.getContent(contentId);
    }, () => false).then((nextState) => {
      if (active) setResult({ key:requestKey,state:nextState });
    });

    return () => {
      active = false;
    };
  }, [contentId, requestKey]);

  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  const acceptAuthoritative = useCallback((content: PublicContent) => setResult({ key:requestKey,state:{ status: "content", data: content } }), [requestKey]);
  const state = result.key === requestKey ? result.state : publicReadLoading;
  return { state, retry, acceptAuthoritative };
}
