import type { MobileSessionOperation, MobileSessionStatus } from "../../platform/auth/MobileSessionProvider.tsx";
import type { MobileAccountReadState } from "../../platform/auth/accountReadState.ts";
import type { MobileAccountCenter } from "../account/accountSessionRepository.ts";
import { zhCN } from "../messages/zh-CN.ts";
import { commerceAuthenticationRequired, type CommerceReadState } from "./commerceReadState.ts";

type Session = { readonly status: MobileSessionStatus; readonly operation: MobileSessionOperation; readonly sessionBinding: string | null;
  readonly accountRead: MobileAccountReadState; readonly account: MobileAccountCenter | null };
export type CommerceReadSession = { readonly binding: string | null; readonly state: CommerceReadState<never> | null; readonly verifyOnRetry: boolean };
const copy = zhCN.commerceReads;

export function resolveCommerceReadSession(session: Session): CommerceReadSession {
  const blocked = (state: CommerceReadState<never>, verifyOnRetry = false): CommerceReadSession => ({ binding: null, state, verifyOnRetry });
  if (session.status === "booting" || session.operation !== null) return blocked({ status: "loading" });
  if (session.status === "signed-out" || session.status === "unverified") return blocked(commerceAuthenticationRequired(copy.signIn));
  if (session.status !== "authenticated") return blocked({ status: "error", code: "COMMERCE_SESSION_UNAVAILABLE", message: copy.unavailable, retryable: false, traceId: null });
  if (!session.accountRead || session.accountRead.status === "loading") return blocked({ status: "loading" });
  if (session.accountRead.status === "offline") return blocked({ status: "offline", code: "COMMERCE_ACCOUNT_OFFLINE", message: copy.offline, retryable: true, traceId: null }, true);
  if (session.accountRead.status !== "ready") return blocked({ status: "error", code: "COMMERCE_ACCOUNT_UNVERIFIED", message: copy.verify, retryable: true, traceId: null }, true);
  if (!session.sessionBinding || session.sessionBinding.length < 16 || !session.account
    || ["deleted", "deletion_executing"].includes(session.account.profile.accountStatus)) {
    return blocked({ status: "error", code: "COMMERCE_ACCOUNT_UNAVAILABLE", message: copy.unavailable, retryable: false, traceId: null });
  }
  return { binding: session.sessionBinding, state: null, verifyOnRetry: false };
}
