import assert from "node:assert/strict";
import test from "node:test";
import { paymentReadBinding, paymentRecoveryBinding, presentOrderPayment } from "../src/features/commerce/paymentStatusPresentation.ts";
import { initialPaymentConfirmationState } from "../src/shared/payments/paymentConfirmationState.ts";
import { zhCN } from "../src/shared/messages/zh-CN.ts";

const copy = zhCN.paymentStatus;
const binding = "synthetic-payment-session-1";
const session = { status: "authenticated", operation: null, sessionBinding: binding, accountRead: { status: "ready" }, account: { profile: { accountStatus: "active" } } };
const order = { id: "80000000-0000-4000-8000-000000000023", number: "SYNTHETIC-ORDER", total: 188.88, currency: "CNY", status: "pending_payment", paymentStatus: "unpaid" };
const authority = { order: { id: order.id, orderNo: order.number, totalMinor: 18888, currency: "CNY", status: "pending_payment", paymentStatus: "unpaid", paymentAnomaly: null, paymentDueAt: null }, attempts: [], hasMoreAttempts: false, gateway: { configured: false, providers: [] } };
const view = (payment = {}, state = {}, outer = order) => presentOrderPayment(outer, { ...initialPaymentConfirmationState, phase: "paused", authority: { ...authority, order: { ...authority.order, ...payment } }, ...state });

test("payment reference retention survives temporary authenticated operations without authorizing reads", () => {
  assert.equal(paymentRecoveryBinding(session), binding);
  for (const operation of ["update-profile", "update-preferences", "refresh", "verify"]) {
    for (const status of ["ready", "loading", "offline", "error"]) {
      const temporary = { ...session, operation, accountRead: { status } };
      assert.equal(paymentRecoveryBinding(temporary), binding);
      assert.equal(paymentReadBinding(temporary), null);
    }
  }
  assert.equal(paymentRecoveryBinding({ ...session, account: { profile: { accountStatus: "deletion_scheduled" } } }), binding);
});

test("payment reference retention ends at identity loss, sign-in/out, missing binding or terminal account", () => {
  for (const change of [{ status: "signed-out" }, { status: "unverified" }, { status: "error" }, { status: "booting" },
    { operation: "sign-in" }, { operation: "sign-out" }, { sessionBinding: null }, { sessionBinding: "short" },
    { account: null }, { account: { profile: { accountStatus: "deleted" } } }, { account: { profile: { accountStatus: "deletion_executing" } } }]) {
    assert.equal(paymentRecoveryBinding({ ...session, ...change }), null);
  }
  const otherBinding = "synthetic-other-payment-session";
  assert.equal(paymentRecoveryBinding({ ...session, sessionBinding: otherBinding }), otherBinding);
});

test("payment reads require a current verified account, including operation and deletion boundaries", () => {
  assert.equal(paymentReadBinding(session), binding);
  for (const change of [{ status: "signed-out" }, { status: "unverified" }, { status: "error" }, { status: "booting" },
    { operation: "sign-out" }, { operation: "verify" }, { sessionBinding: "short" }, { sessionBinding: null },
    { accountRead: { status: "offline" } }, { accountRead: { status: "error" } }, { accountRead: { status: "loading" } },
    { account: null }, { account: { profile: { accountStatus: "deleted" } } }, { account: { profile: { accountStatus: "deletion_executing" } } }]) {
    assert.equal(paymentReadBinding({ ...session, ...change }), null);
  }
});

test("a scheduled deletion does not remove read access before execution", () => {
  assert.equal(paymentReadBinding({ ...session, account: { profile: { accountStatus: "deletion_scheduled" } } }), binding);
});

test("no payment authority displays unknown even when native return says returned", () => {
  const result = presentOrderPayment(order, { ...initialPaymentConfirmationState, lastReturn: "returned" });
  assert.equal(result.title, copy.unknownTitle);
  assert.equal(result.canObserve, false);
});

for (const [status, title] of [["unpaid", copy.unpaidTitle], ["paid", copy.paidTitle], ["failed", copy.failedTitle], ["refunding", copy.refundingTitle], ["refunded", copy.refundedTitle]]) {
  test(`order payment fact ${status} determines the corresponding display`, () => {
    assert.equal(view({ paymentStatus: status }).title, title);
  });
}

test("a pending or succeeded attempt cannot show paid while the order is unpaid", () => {
  for (const status of ["pending", "succeeded", "partially_refunded", "refunded"]) {
    const result = view({}, { authority: { ...authority, attempts: [{ status, failureCode: "private-debug", providerPaymentId: "private-reference" }] }, lastReturn: "returned" });
    assert.equal(result.title, copy.pendingTitle);
    assert.equal(result.canObserve, true);
    assert.equal(JSON.stringify(result).includes("private-"), false);
  }
});

test("failed attempt alone does not replace the order's unpaid fact", () => {
  const result = view({}, { authority: { ...authority, attempts: [{ status: "failed" }] } });
  assert.equal(result.title, copy.unpaidTitle);
  assert.equal(result.canObserve, false);
});

test("native cancelled or missing returns cannot reverse confirmed collection", () => {
  for (const lastReturn of ["cancelled", "not-installed", "unknown", "unavailable"]) assert.equal(view({ paymentStatus: "paid" }, { lastReturn }).title, copy.paidTitle);
});

test("cancelled unpaid order is closed, while a collected cancelled order still records payment", () => {
  assert.equal(view({ status: "cancelled" }).title, copy.closedTitle);
  assert.equal(view({ status: "cancelled", paymentStatus: "paid" }).title, copy.paidTitle);
});

test("anomaly overrides green paid success and hides internal reason", () => {
  const result = view({ paymentStatus: "paid", paymentAnomaly: "private-merchant-debug" });
  assert.equal(result.title, copy.attentionTitle);
  assert.equal(result.tone, "attention");
  assert.equal(result.canObserve, false);
  assert.equal(result.canRefreshOrder, true);
  assert.equal(JSON.stringify(result).includes("private-merchant"), false);
});

for (const change of [{ id: "other-order" }, { orderNo: "other-number" }, { totalMinor: 18889 }, { currency: "USD" }]) {
  test(`payment read must also match the visible order: ${JSON.stringify(change)}`, () => {
    const result = view({ ...change, paymentStatus: "paid" });
    assert.equal(result.title, copy.attentionTitle);
    assert.equal(result.canObserve, false);
    assert.equal(result.canRefreshOrder, true);
  });
}

test("a payment GET cannot regress already collected or refunded order data", () => {
  assert.equal(view({}, {}, { ...order, paymentStatus: "paid" }).title, copy.attentionTitle);
  assert.equal(view({ paymentStatus: "paid" }, {}, { ...order, paymentStatus: "refunded" }).title, copy.attentionTitle);
});

test("new confirmed payment offers a whole-order reread without rewriting the order snapshot", () => {
  const result = view({ paymentStatus: "paid", status: "paid" });
  assert.equal(result.orderChanged, true);
  assert.equal(result.canRefreshOrder, true);
  assert.equal(order.paymentStatus, "unpaid");
});

test("failed or in-progress reads label the last verified fact as previous evidence", () => {
  const failure = { recovery: "read", message: "private-debug", traceId: "private-trace" };
  const result = view({ paymentStatus: "paid" }, { failure });
  assert.equal(result.title, copy.paidTitle);
  assert.equal(result.previousResult, copy.previousResult);
  assert.equal(result.failureBody, copy.readFailure);
  assert.equal(result.canRead, true);
  assert.equal(JSON.stringify(result).includes("private-"), false);
  assert.equal(view({}, { phase: "reading" }).previousResult, copy.previousResult);
});

test("observation and manual read controls respect busy, session error and pause boundaries", () => {
  const busy = view({}, { phase: "confirming" });
  assert.equal(busy.canRead, false);
  assert.equal(busy.canObserve, false);
  assert.equal(busy.canPause, true);
  assert.equal(view({}, { failure: { recovery: "sign-in" } }).canRead, false);
  assert.equal(view({}, { phase: "unavailable" }).canRead, false);
  assert.equal(view({}, { pauseReason: "attempt-limit" }).pauseBody, copy.limitBody);
  assert.equal(view({}, { pauseReason: "client-stopped" }).pauseBody, copy.pauseBody);
});

const readyState = { ...initialPaymentConfirmationState, phase: "paused", authority: { ...authority,
  order: { ...authority.order, paymentDueAt: "2026-09-06T03:00:00.000Z" }, gateway: { configured: true, providers: ["wechatpay"] } } };
const readiness = { available: true, now: Date.parse("2026-09-06T01:00:00.000Z") };
test("payment entry requires native admission, matching unpaid authority and complete attempt history", () => {
  assert.equal(presentOrderPayment(order, readyState, readiness).canBegin, true);
  for (const state of [
    { ...readyState, reference: { provider: "wechatpay" } }, { ...readyState, creationUnconfirmed: true },
    { ...readyState, failure: { recovery: "read" } }, { ...readyState, phase: "creating" },
    { ...readyState, authority: { ...readyState.authority, hasMoreAttempts: true } },
    { ...readyState, authority: { ...readyState.authority, attempts: [{ status: "pending" }] } },
    { ...readyState, authority: { ...readyState.authority, order: { ...readyState.authority.order, totalMinor: 1 } } },
  ]) assert.equal(presentOrderPayment(order, state, readiness).canBegin, false);
  assert.equal(presentOrderPayment(order, readyState).canBegin, false);
  assert.equal(presentOrderPayment(order, readyState, { ...readiness, now: Date.parse("2026-09-06T03:00:00Z") }).canBegin, false);
});
test("payment entry keeps closed capability visible but disabled with an explanation", () => {
  const result = presentOrderPayment(order, readyState);
  assert.equal(result.showPay, true); assert.equal(result.canBegin, false); assert.equal(result.launchBody, copy.unavailableBody);
});
test("payment creation and launch have explicit progress without a misleading stop-observation action", () => {
  for (const [phase, activity] of [["creating", copy.creating], ["launching", copy.launching]]) {
    const result = presentOrderPayment(order, { ...readyState, phase }, readiness);
    assert.equal(result.activity, activity); assert.equal(result.canBegin, false); assert.equal(result.canPause, false);
  }
});
test("payment same-key retry is limited to an unconfirmed original WeChat creation", () => {
  const state = { ...readyState, reference: { provider: "wechatpay" }, creationUnconfirmed: true, canRetryUnconfirmed: true, failure: { recovery: "same-key" } };
  assert.equal(presentOrderPayment(order, state, readiness).canRetry, true);
  for (const change of [{ creationUnconfirmed: false }, { canRetryUnconfirmed: false }, { reference: { provider: "alipay" } }, { phase: "reading" }, { failure: { recovery: "sign-in" } }]) {
    assert.equal(presentOrderPayment(order, { ...state, ...change }, readiness).canRetry, false);
  }
  assert.equal(presentOrderPayment(order, state).canRetry, false);
});
test("payment capability failure still allows authoritative reread", () => {
  const result = presentOrderPayment(order, { ...readyState, phase: "unavailable", failure: { recovery: "read" } });
  assert.equal(result.canRead, true); assert.equal(result.failureBody, copy.unavailableBody);
});

const bothReady = { ...readyState, authority: { ...readyState.authority, gateway: { configured: true, providers: ["wechatpay", "alipay"] } } };
for (const provider of ["wechatpay", "alipay"]) {
  test(`${provider} entry requires its own native and server admission`, () => {
    const own = { ...readiness, provider };
    assert.equal(presentOrderPayment(order, bothReady, own).canBegin, true);
    assert.equal(presentOrderPayment(order, bothReady, { ...own, available: false }).canBegin, false);
    const other = provider === "alipay" ? "wechatpay" : "alipay";
    assert.equal(presentOrderPayment(order, { ...bothReady, authority: { ...bothReady.authority, gateway: { configured: true, providers: [other] } } }, own).canBegin, false);
  });
  test(`${provider} original recovery cannot be retried through the other channel`, () => {
    const state = { ...bothReady, reference: { provider }, creationUnconfirmed: true, canRetryUnconfirmed: true, failure: { recovery: "same-key" } };
    for (const selected of ["wechatpay", "alipay"]) {
      const result = presentOrderPayment(order, state, { ...readiness, provider: selected });
      assert.equal(result.canRetry, selected === provider);
      assert.equal(result.canBegin, false);
    }
  });
  test(`${provider} handoff presents the actual original channel and hides private parameters`, () => {
    const result = presentOrderPayment(order, { ...bothReady, phase: "launching", reference: { provider, orderString: "private-credential" } }, { ...readiness, provider });
    assert.equal(result.activity, provider === "alipay" ? copy.launchingAlipay : copy.launching);
    assert.equal(result.canBegin, false); assert.equal(result.canRetry, false);
    assert.equal(JSON.stringify(result).includes("private-credential"), false);
    assert.equal(presentOrderPayment(order, bothReady, { ...readiness, provider }).launchBody, provider === "alipay" ? copy.launchAlipayBody : copy.launchBody);
  });
}
for (const status of ["paid", "refunding", "refunded"]) {
  test(`Alipay ${status} authority closes both payment entries despite a native cancellation`, () => {
    const state = { ...bothReady, lastReturn: "cancelled", authority: { ...bothReady.authority, order: { ...bothReady.authority.order, paymentStatus: status } } };
    for (const provider of ["wechatpay", "alipay"]) {
      const result = presentOrderPayment(order, state, { ...readiness, provider });
      assert.equal(result.canBegin, false); assert.equal(result.showPay, false);
    }
  });
}
