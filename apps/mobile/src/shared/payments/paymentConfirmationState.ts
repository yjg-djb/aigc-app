import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PaymentAttempt, PaymentAuthorityRead, PaymentIntentReference } from "./paymentTypes.ts";

export type PaymentReturnObservation = "returned" | "cancelled" | "not-installed" | "unknown" | "unavailable";
export type PaymentConfirmationState = {
  readonly phase: "idle" | "reading" | "creating" | "launching" | "confirming" | "paused" | "settled" | "unavailable";
  readonly authority: PaymentAuthorityRead | null;
  readonly attempt: PaymentAttempt | null;
  readonly reference: PaymentIntentReference | null;
  readonly creationUnconfirmed: boolean;
  readonly canRetryUnconfirmed: boolean;
  readonly lastReturn: PaymentReturnObservation | null;
  readonly pauseReason: "client-stopped" | "attempt-limit" | "error" | "attention-required" | "intent-not-launchable" | null;
  readonly failure: {
    readonly code: string;
    readonly message: string;
    readonly traceId: string | null;
    readonly recovery: "read" | "same-key" | "sign-in" | "none";
  } | null;
};

export const initialPaymentConfirmationState: PaymentConfirmationState = {
  phase: "idle", authority: null, attempt: null, reference: null, creationUnconfirmed: false,
  canRetryUnconfirmed: false, lastReturn: null, pauseReason: null, failure: null,
};

export function paymentConfirmationFailure(error: unknown, unconfirmedWrite: boolean): NonNullable<PaymentConfirmationState["failure"]> {
  const api = error instanceof MobileApiError ? error : null;
  const authentication = api?.kind === "authentication";
  const unknownWrite = unconfirmedWrite && (!api || ["network", "timeout", "protocol"].includes(api.kind) || (api.status ?? 0) >= 500);
  return {
    code: api?.code ?? "PAYMENT_CONFIRMATION_UNKNOWN", traceId: api?.traceId ?? null,
    message: authentication ? "请重新验证账号后读取订单。" : unconfirmedWrite ? "支付意图尚未确认，请保留原意图并读取订单。" : "暂时无法确认支付结果，请重新读取订单。",
    recovery: authentication ? "sign-in" : unknownWrite ? "same-key" : api?.kind === "configuration" ? "none" : "read",
  };
}

export function paymentIsSettled(authority: PaymentAuthorityRead): boolean {
  return authority.order.paymentAnomaly === null && (
    ["paid", "refunding", "refunded"].includes(authority.order.paymentStatus) || authority.order.status === "cancelled"
  );
}

/** Only verified server facts may advance the view; native outcomes never enter this comparison. */
export function assertPaymentAuthorityProgress(previous: PaymentAuthorityRead | null, next: PaymentAuthorityRead): void {
  if (!previous) return;
  const before = previous.order, after = next.order;
  const wasCollected = ["paid", "refunding", "refunded"].includes(before.paymentStatus);
  const isCollected = ["paid", "refunding", "refunded"].includes(after.paymentStatus);
  if (before.id !== after.id || before.orderNo !== after.orderNo || before.totalMinor !== after.totalMinor || before.currency !== after.currency
    || (wasCollected && !isCollected) || (before.paymentStatus === "refunded" && after.paymentStatus !== "refunded")) {
    throw new MobileApiError({ kind: "protocol", code: "PAYMENT_AUTHORITY_REGRESSION", message: "支付权威状态发生冲突，请重新读取订单。" });
  }
  for (const attempt of previous.attempts) {
    const latest = next.attempts.find(item => item.id === attempt.id);
    if (latest) assertPaymentAttemptProgress(attempt, latest);
  }
}

export function assertPaymentAttemptProgress(before: PaymentAttempt, after: PaymentAttempt): void {
  if (before.id !== after.id || before.orderId !== after.orderId || before.provider !== after.provider || before.amountMinor !== after.amountMinor
    || before.currency !== after.currency || before.createdAt !== after.createdAt || (before.providerPaymentId !== null && before.providerPaymentId !== after.providerPaymentId)
    || Date.parse(after.updatedAt) < Date.parse(before.updatedAt)
    || (["succeeded", "partially_refunded", "refunded"].includes(before.status) && ["pending", "failed"].includes(after.status))
    || (before.status === "refunded" && after.status !== "refunded")) {
    throw new MobileApiError({ kind: "protocol", code: "PAYMENT_ATTEMPT_REGRESSION", message: "支付意图状态发生冲突，请重新读取订单。" });
  }
}
