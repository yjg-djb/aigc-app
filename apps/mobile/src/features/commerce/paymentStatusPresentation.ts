import type { MobileSessionOperation, MobileSessionStatus } from "../../platform/auth/MobileSessionProvider.tsx";
import type { MobileAccountReadState } from "../../platform/auth/accountReadState.ts";
import type { MobileAccountCenter } from "../../shared/account/accountSessionRepository.ts";
import type { CommerceOrder } from "../../shared/commerce/commerceTypes.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import type { PaymentConfirmationState } from "../../shared/payments/paymentConfirmationState.ts";

const copy = zhCN.paymentStatus;
type PaymentSession = { readonly status: MobileSessionStatus; readonly operation: MobileSessionOperation;
  readonly sessionBinding: string | null; readonly accountRead: MobileAccountReadState; readonly account: MobileAccountCenter | null };

/** Reference retention is not permission to read or pay. Temporary operations on an
 * authenticated identity preserve its original reference while paymentReadBinding pauses I/O. */
export function paymentRecoveryBinding(session: PaymentSession): string | null {
  return session.status === "authenticated" && session.operation !== "sign-in" && session.operation !== "sign-out"
    && session.sessionBinding !== null && session.sessionBinding.length >= 16 && session.account !== null
    && !["deleted", "deletion_executing"].includes(session.account.profile.accountStatus) ? session.sessionBinding : null;
}

export function paymentReadBinding(session: PaymentSession): string | null {
  return session.status === "authenticated" && session.operation === null && session.accountRead.status === "ready"
    && session.sessionBinding !== null && session.sessionBinding.length >= 16 && session.account !== null
    && !["deleted", "deletion_executing"].includes(session.account.profile.accountStatus) ? session.sessionBinding : null;
}

export function presentOrderPayment(order: CommerceOrder, state: PaymentConfirmationState, launch: { readonly available: boolean; readonly provider?: "wechatpay" | "alipay"; readonly now?: number } = { available: false }) {
  const authority = state.authority;
  const provider = launch.provider ?? "wechatpay";
  const busy = ["reading", "creating", "launching", "confirming"].includes(state.phase);
  const collected = ["paid", "refunding", "refunded"];
  const bindingMismatch = authority !== null && (authority.order.id !== order.id || authority.order.orderNo !== order.number
    || authority.order.currency !== order.currency || authority.order.totalMinor !== Math.round(order.total * 100)
    || (collected.includes(order.paymentStatus) && !collected.includes(authority.order.paymentStatus))
    || (order.paymentStatus === "refunded" && authority.order.paymentStatus !== "refunded"));
  const payment = bindingMismatch ? null : authority?.order;
  const unresolvedAttempt = authority?.attempts.some(attempt => ["pending", "succeeded", "partially_refunded", "refunded"].includes(attempt.status)) ?? false;
  const needsAttention = bindingMismatch || Boolean(payment?.paymentAnomaly);
  const status = payment?.paymentStatus;
  let title: string = copy.unknownTitle, body: string = copy.unknownBody;
  let tone: "neutral" | "success" | "attention" = "neutral";
  if (needsAttention) { title = copy.attentionTitle; body = copy.attentionBody; tone = "attention"; }
  else if (status === "paid") { title = copy.paidTitle; body = copy.paidBody; tone = "success"; }
  else if (status === "refunding") { title = copy.refundingTitle; body = copy.refundingBody; }
  else if (status === "refunded") { title = copy.refundedTitle; body = copy.refundedBody; }
  else if (payment?.status === "cancelled") { title = copy.closedTitle; body = copy.closedBody; }
  else if (unresolvedAttempt && payment) { title = copy.pendingTitle; body = copy.pendingBody; }
  else if (status === "failed") { title = copy.failedTitle; body = copy.failedBody; }
  else if (status === "unpaid") { title = copy.unpaidTitle; body = copy.unpaidBody; }
  const orderChanged = payment !== undefined && payment !== null && !bindingMismatch
    && (payment.status !== order.status || payment.paymentStatus !== order.paymentStatus);
  const now = launch.now ?? Date.now();
  const launchableOrder = !needsAttention && payment?.status === "pending_payment" && status === "unpaid" && payment.currency === "CNY"
    && payment.paymentDueAt !== null && Number.isFinite(now) && Date.parse(payment.paymentDueAt) > now
    && authority?.gateway.configured && authority.gateway.providers.includes(provider);
  const activePendingAttempt = authority?.attempts.find(attempt =>
    attempt.status === "pending"
    && attempt.provider === provider
    && attempt.providerPaymentId !== null
    && (attempt.providerExpiresAt === null || Date.parse(attempt.providerExpiresAt) > now),
  ) ?? null;
  const canContinuePending = Boolean(
    launch.available && launchableOrder && !busy && !state.failure
    && !state.creationUnconfirmed && state.reference?.provider === provider
    && provider === "alipay" && activePendingAttempt !== null,
  );
  const canOfferConsent = Boolean(launchableOrder && !busy && !state.failure && !state.reference
    && !state.creationUnconfirmed && !authority?.hasMoreAttempts && !unresolvedAttempt);
  const canBegin = launch.available && canOfferConsent;
  const canRetry = Boolean(launch.available && launchableOrder && !busy && state.reference?.provider === provider
    && state.creationUnconfirmed && state.canRetryUnconfirmed && state.failure?.recovery !== "sign-in");
  return {
    title, body, tone, busy, canBegin, canOfferConsent, canRetry, canContinuePending,
    showPay: order.status === "pending_payment" && order.paymentStatus === "unpaid" && (!payment || (payment.status === "pending_payment" && status === "unpaid")),
    launchBody: !launch.available ? copy.unavailableBody : state.creationUnconfirmed ? copy.creationUnknownBody : state.reference ? copy.returnBody : canBegin ? provider === "alipay" ? copy.launchAlipayBody : copy.launchBody : copy.notReadyBody,
    activity: state.phase === "reading" ? copy.reading : state.phase === "creating" ? copy.creating : state.phase === "launching" ? (state.reference?.provider ?? provider) === "alipay" ? copy.launchingAlipay : copy.launching : state.phase === "confirming" ? copy.observing : null,
    previousResult: authority !== null && (state.failure !== null || busy || state.pauseReason === "client-stopped") ? copy.previousResult : null,
    failureBody: state.failure ? state.failure.recovery === "sign-in" ? copy.signInBody : state.creationUnconfirmed ? copy.creationUnknownBody : state.phase === "unavailable" ? copy.unavailableBody : copy.readFailure : null,
    pauseBody: state.pauseReason === "attempt-limit" ? copy.limitBody : state.pauseReason === "client-stopped" ? copy.pauseBody : null,
    canRead: !busy && (state.phase !== "unavailable" || state.failure?.recovery === "read") && state.failure?.recovery !== "sign-in",
    canObserve: !busy && state.phase !== "unavailable" && !state.failure && !needsAttention && Boolean(payment) && unresolvedAttempt
      && (status === "unpaid" || status === "failed") && payment?.status !== "cancelled",
    canPause: ["reading", "confirming"].includes(state.phase), orderChanged, canRefreshOrder: !busy && (orderChanged || needsAttention),
    // Native return, provider error/debug fields and SDK parameters are intentionally excluded.
  };
}
