import { useCallback, useEffect, useRef, useState } from "react";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { classifyMobileAccountReadFailure } from "../../platform/auth/accountReadState.ts";
import { ownedContent } from "../../shared/content/ownedContent.ts";
import type { OwnedContentPublication } from "../../shared/content/ownedContentTypes.ts";

export type OwnedContentReadState =
  | { readonly status: "loading" }
  | { readonly status: "authentication-required"; readonly message: string; readonly code: string; readonly traceId: string | null }
  | { readonly status: "offline"; readonly message: string; readonly code: string; readonly traceId: string | null; readonly retryable: boolean }
  | { readonly status: "error"; readonly message: string; readonly code: string; readonly traceId: string | null; readonly retryable: boolean }
  | { readonly status: "empty"; readonly items: readonly OwnedContentPublication[] }
  | { readonly status: "content"; readonly items: readonly OwnedContentPublication[] };

function sorted(items: readonly OwnedContentPublication[]): readonly OwnedContentPublication[] {
  return [...items].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id));
}

export function useOwnedContentPublications() {
  const session = useMobileSession();
  const [attempt, setAttempt] = useState(0);
  const scope = `${session.status}:${session.sessionBinding ?? "none"}:${attempt}`;
  const scopeRef = useRef(scope);
  const [snapshot, setSnapshot] = useState<{ readonly scope: string; readonly state: OwnedContentReadState }>({ scope, state: { status: "loading" } });

  useEffect(() => {
    let active = true;
    scopeRef.current = scope;
    if (session.status !== "authenticated") return () => { active = false; };
    void ownedContent.listPublications().then((items) => {
      if (!active || scopeRef.current !== scope) return;
      const ordered = sorted(items);
      setSnapshot({ scope, state: ordered.length ? { status: "content", items: ordered } : { status: "empty", items: ordered } });
    }).catch((error: unknown) => {
      if (!active || scopeRef.current !== scope) return;
      const failure = classifyMobileAccountReadFailure(error, "个人作品读取失败，请稍后重试。");
      if (failure.status === "loading" || failure.status === "ready") return;
      setSnapshot({ scope, state: failure.status === "authentication-required"
        ? { status: "authentication-required", message: failure.message, code: failure.code, traceId: failure.traceId }
        : { status: failure.status, message: failure.message, code: failure.code, traceId: failure.traceId, retryable: failure.retryable } });
    });
    return () => { active = false; };
  }, [scope, session.status]);

  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  const acceptAuthoritative = useCallback((publication: OwnedContentPublication) => {
    setSnapshot((current) => {
      if (current.scope !== scope || (current.state.status !== "content" && current.state.status !== "empty")) return current;
      const items = sorted([publication, ...current.state.items.filter((item) => item.id !== publication.id)]);
      return { scope, state: { status: "content", items } };
    });
  }, [scope]);

  const state: OwnedContentReadState = session.status === "booting"
    ? { status: "loading" }
    : session.status !== "authenticated"
      ? {
          status: "authentication-required",
          code: session.status === "unverified" ? "ACCOUNT_SESSION_UNVERIFIED" : "AUTHENTICATION_REQUIRED",
          message: session.status === "unverified" ? "请重新验证账号后读取个人作品。" : "请先完成安全登录，再读取个人作品与发布状态。",
          traceId: session.traceId,
        }
      : snapshot.scope === scope ? snapshot.state : { status: "loading" };

  return {
    session,
    state,
    retry,
    acceptAuthoritative,
  };
}
