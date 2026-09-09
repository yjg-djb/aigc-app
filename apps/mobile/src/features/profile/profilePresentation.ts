import type { MobileSessionOperation, MobileSessionStatus } from "../../platform/auth/MobileSessionProvider.tsx";
import type { MobileAccountReadState } from "../../platform/auth/accountReadState.ts";
import type { MobileAccountCenter } from "../../shared/account/accountSessionRepository.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import type { OwnedContentReadState } from "../publication/useOwnedContentPublications.ts";
import type { NotificationCenterState } from "./useNotificationCenter.ts";

const copy = zhCN.profileAccount;
type ProfileSession = {
  readonly status: MobileSessionStatus;
  readonly operation: MobileSessionOperation;
  readonly account: MobileAccountCenter | null;
  readonly accountRead: MobileAccountReadState;
  readonly sessionBinding: string | null;
};
export type ProfileIdentity = {
  readonly status: "ready" | "loading" | "authentication-required" | "offline" | "error";
  readonly name: string;
  readonly description: string;
  readonly accountId: string | null;
  readonly bio: string | null;
  readonly avatarUrl: string | null;
  readonly action: "verify" | "account" | null;
};

function safeAvatar(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch { return null; }
}

export function resolveProfileIdentity(session: ProfileSession): ProfileIdentity {
  const result = (status: ProfileIdentity["status"], name: string, description: string, action: ProfileIdentity["action"]): ProfileIdentity => (
    { status, name, description, action, avatarUrl: null, accountId: null, bio: null }
  );
  if (session.status === "booting" || session.operation !== null || session.accountRead.status === "loading") {
    return result("loading", copy.loadingName, copy.loadingBody, null);
  }
  if (session.status === "signed-out") return result("authentication-required", copy.signedOutName, copy.signedOutBody, "account");
  if (session.accountRead.status === "offline") return result("offline", copy.offlineName, copy.offlineBody, "verify");
  if (session.status === "unverified" || session.accountRead.status === "authentication-required") {
    return result("authentication-required", copy.unverifiedName, copy.unverifiedBody, "verify");
  }
  const account = session.account;
  if (session.status !== "authenticated" || session.accountRead.status !== "ready" || !session.sessionBinding || session.sessionBinding.length < 16 || !account
    || account.profile.accountStatus === "deleted" || account.profile.accountStatus === "deletion_executing") {
    return result("error", copy.errorName, copy.errorBody, "verify");
  }
  return {
    status: "ready", name: account.profile.displayName.trim() || copy.unnamed,
    description: account.profile.accountStatus === "deletion_scheduled" ? copy.deletionScheduled : account.profile.bio?.trim() || copy.signedIn,
    accountId: account.accountId ?? null, bio: account.profile.bio?.trim() || null,
    avatarUrl: safeAvatar(account.profile.avatarUrl), action: "account",
  };
}

export function profileWorkCount(state: OwnedContentReadState, identityReady: boolean): { readonly value: string; readonly label: string } {
  if (!identityReady || (state.status !== "content" && state.status !== "empty")) return { value: "—", label: copy.worksUnknown };
  const partial = state.nextCursor !== null || state.capped;
  const count = String(state.items.length);
  return { value: `${count}${partial ? "+" : ""}`, label: (partial ? copy.worksLoaded : copy.worksTotal).replace("{count}", count) };
}

export function profileUnreadCount(state: NotificationCenterState, identityReady: boolean): { readonly count: number | null; readonly label: string } {
  const count = identityReady && (state.status === "content" || state.status === "empty") ? state.unreadCount : null;
  return { count, label: count === null ? copy.notificationUnknown : copy.notificationCount.replace("{count}", String(count)) };
}
