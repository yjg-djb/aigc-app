import type { MobileAccountCenter } from "../../shared/account/accountSessionRepository.ts";
import type { MobileAccountReadState } from "../../platform/auth/accountReadState.ts";
import type { MobileSessionOperation, MobileSessionStatus } from "../../platform/auth/MobileSessionProvider.tsx";
import type { MobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import type { AiTaskState } from "../../shared/ai/aiTaskState.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";

const copy = zhCN.aiWorkspace;
type TaskSession = {
  readonly status: MobileSessionStatus;
  readonly operation: MobileSessionOperation;
  readonly sessionBinding: string | null;
  readonly accountRead: MobileAccountReadState;
  readonly account: MobileAccountCenter | null;
};
export type AiTaskSessionBoundary = {
  readonly status: "ready" | "loading" | "authentication-required" | "offline" | "error";
  readonly title: string;
  readonly body: string;
  readonly action: "verify" | "account" | null;
  readonly binding: string | null;
};

export function creationUsesLocalPreview(configuration: MobileApiConfiguration): boolean {
  return configuration.status === "unavailable" && configuration.reason === "configuration-missing";
}

export function resolveAiTaskSession(session: TaskSession): AiTaskSessionBoundary {
  const result = (status: AiTaskSessionBoundary["status"], title: string, body: string, action: AiTaskSessionBoundary["action"]): AiTaskSessionBoundary => ({ status, title, body, action, binding: null });
  if (session.status === "booting" || session.operation !== null || session.accountRead.status === "loading") return result("loading", copy.loadingAccount, copy.loadingAccountBody, null);
  if (session.status === "signed-out") return result("authentication-required", copy.signInTitle, copy.signInBody, "account");
  if (session.accountRead.status === "offline") return result("offline", copy.offlineTitle, copy.offlineBody, "verify");
  if (session.status === "unverified" || session.accountRead.status === "authentication-required") return result("authentication-required", copy.verifyTitle, copy.verifyBody, "verify");
  if (session.status !== "authenticated" || session.accountRead.status !== "ready" || !session.sessionBinding || session.sessionBinding.length < 16 || !session.account
    || ["deleted", "deletion_executing"].includes(session.account.profile.accountStatus)) return result("error", copy.accountErrorTitle, copy.accountErrorBody, "account");
  return { status: "ready", title: copy.taskTitle, body: copy.taskBody, action: null, binding: session.sessionBinding };
}

export function normalizedAiTaskReference(value: string): string | null {
  const normalized = value.trim().toLowerCase();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(normalized) ? normalized : null;
}

export function presentAiTask(state: AiTaskState) {
  const status = state.job?.status;
  const bodies = { queued: copy.queuedBody, running: copy.runningBody, succeeded: copy.succeededBody, failed: copy.failedBody, cancelling: copy.cancellingBody, cancelled: copy.cancelledBody };
  return {
    title: status ? copy.status[status] : copy.unknownTitle,
    body: status ? bodies[status] : copy.unknownBody,
    activity: state.phase === "reading" ? copy.reading : state.phase === "observing" ? copy.observing : state.phase === "paused" ? copy.observationPaused : null,
    pauseBody: state.pauseReason === "client-stopped" ? copy.stoppedBody : state.pauseReason === "attempt-limit" ? copy.limitBody : null,
    reading: state.phase === "reading",
    observing: state.phase === "observing",
    failure: state.failure,
    // No imageUrl or provider error payload enters the presentation before private-result access is ready.
  };
}
