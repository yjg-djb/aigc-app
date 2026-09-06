import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { createPaymentConfirmationController } from "../src/shared/payments/paymentConfirmationController.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";
import { createWechatpayAppOrderExchange } from "../../../server/integrations/wechatpay-app-order-exchange.ts";
import { createWechatpayAppActionSigner } from "../../../server/integrations/wechatpay-app-action.ts";
import { createWechatpayQueryFixture } from "../../../tests/fixtures/wechatpay-query.ts";

const fixture = createWechatpayQueryFixture(), orderId = randomUUID(), attemptId = randomUUID();
const request = { localPaymentId: attemptId, orderId, orderNo: "SYNTHETIC-HANDOFF", provider: "wechatpay", amountMinor: 10000,
  currency: "CNY", expiresAt: new Date(fixture.now + 1800000).toISOString(), idempotencyKey: randomUUID() };
const signing = { ...fixture.options, notifyUrl: "https://merchant.example.test/notify", transport: async () => fixture.response({ prepay_id: "synthetic-handoff-prepay" }) };
const receipt = await createWechatpayAppOrderExchange(signing).prepareExchange(request, "Synthetic order").execute();
const ready = { status: "ready", action: createWechatpayAppActionSigner(signing).issue(receipt) };
const binding = "synthetic-wechatpay-handoff-session";
const attempt = { id: attemptId, orderId, provider: "wechatpay", providerPaymentId: receipt.reference.providerPaymentId,
  amountMinor: 10000, currency: "CNY", status: "pending", providerExpiresAt: request.expiresAt, failureCode: null,
  createdAt: new Date(fixture.now).toISOString(), updatedAt: new Date(fixture.now).toISOString() };
const authority = { order: { id: orderId, orderNo: request.orderNo, status: "pending_payment", paymentStatus: "unpaid", totalMinor: 10000,
  currency: "CNY", paymentDueAt: request.expiresAt, paymentAnomaly: null }, attempts: [], hasMoreAttempts: false, gateway: { configured: true, providers: ["wechatpay"] } };
const clone = value => structuredClone(value);
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }

function harness(custom = {}) {
  let active = binding, now = fixture.now, available = true;
  const server = clone(authority), events = [], launches = [], snapshots = [];
  const client = {
    async request(path, options) {
      options.assertSessionBinding();
      const kind = path.endsWith("/app-action") ? "action" : path.endsWith("/refresh") ? "refresh" : path.includes("by-idempotency") ? "intent" : "authority";
      events.push({ kind, path, options });
      const value = kind === "action" ? ready : kind === "intent" ? server.attempts[0] : server;
      return custom.read ? custom.read(kind, clone(value), h) : clone(value);
    },
    async requestWithMetadata(path, options) {
      options.assertSessionBinding(); events.push({ kind: "create", path, options }); server.attempts = [clone(attempt)];
      const replayed = events.filter(event => event.kind === "create").length > 1;
      const response = { data: clone(server), status: replayed ? 200 : 201, idempotencyKey: options.idempotencyKey, idempotencyReplayed: replayed, traceId: "synthetic-handoff-trace" };
      return custom.write ? custom.write(response, h) : response;
    },
  };
  const adapter = {
    availability: () => available ? { status: "available" } : { status: "unavailable", capability: "payment", reason: "registry-not-approved" },
    async launch() { assert.fail("WeChat must never fall back to reference-only launch"); },
    async launchWechatpay(input) { launches.push(input); return custom.launch ? custom.launch(input, h) : { status: "returned" }; },
  };
  if (custom.referenceOnly) delete adapter.launchWechatpay;
  const configuration = { appId: signing.appId, merchantId: signing.merchantId };
  const controller = createPaymentConfirmationController({ client, orderId, sessionBinding: binding, currentSessionBinding: () => active,
    adapter: custom.defaultAdapter ? undefined : adapter, wechatpay: custom.noConfiguration ? undefined : configuration,
    now: () => now, maximumPolls: 0, nativeReturnTimeoutMs: custom.timeoutMs ?? 1000 });
  controller.subscribe(() => { snapshots.push(clone(controller.getState())); custom.publish?.(controller.getState(), h); });
  const h = { controller, adapter, configuration, server, events, launches, snapshots,
    count: kind => events.filter(event => event.kind === kind).length,
    switchSession: () => { active = "synthetic-wechatpay-handoff-other"; }, advance: ms => { now += ms; },
    closeNative: () => { available = false; },
    setPaid: () => { server.order.status = "paid"; server.order.paymentStatus = "paid"; server.attempts[0].status = "succeeded"; server.attempts[0].updatedAt = new Date(now + 1).toISOString(); },
  };
  return h;
}

test("WeChat handoff consumes the signed contract once, then refreshes server authority without storing action", async () => {
  const h = harness({ launch: (_input, value) => { value.setPaid(); return { status: "returned" }; } });
  assert.equal(await h.controller.begin("wechatpay"), "settled");
  assert.equal(h.launches.length, 1); assert.deepEqual(h.launches[0].action, ready.action);
  assert.equal(h.launches[0].attemptId, attemptId); assert.equal(h.launches[0].orderId, orderId);
  assert.equal(Object.isFrozen(h.launches[0]), true); assert.equal(Object.isFrozen(h.launches[0].action.parameters), true);
  assert.deepEqual(h.events.map(v => v.kind), ["authority", "create", "intent", "authority", "intent", "authority", "action", "intent", "authority", "refresh", "authority"]);
  const actionEvent = h.events.find(v => v.kind === "action"), creation = h.events.find(v => v.kind === "create");
  assert.ok(actionEvent.path.includes(creation.options.idempotencyKey)); assert.equal(actionEvent.options.replayPolicy, "never");
  assert.equal(h.events.find(v => v.kind === "refresh").options.replayPolicy, "never");
  const stored = JSON.stringify({ snapshots: h.snapshots, recovery: h.controller.getRecoveryReference() });
  for (const sensitive of [ready.action.parameters.prepayId, ready.action.parameters.sign, "parameters", "app-action"]) assert.equal(stored.includes(sensitive), false);
  assert.equal(h.controller.getState().authority.order.paymentStatus, "paid");
});

for (const status of ["returned", "cancelled", "not-installed", "unknown", "unavailable", "success", "rejected"]) {
  test(`WeChat native ${status} remains an observation until server confirms payment`, async () => {
    const h = harness({ launch: () => { if (status === "rejected") throw new Error("synthetic native failure"); return { status }; } });
    assert.equal(await h.controller.begin("wechatpay"), "paused"); assert.equal(h.count("refresh"), 1);
    assert.equal(h.controller.getState().authority.order.paymentStatus, "unpaid");
    assert.equal(h.controller.getState().lastReturn, ["success", "rejected"].includes(status) ? "unknown" : status);
    assert.equal(h.count("create"), 1); assert.equal(h.launches.length, 1);
    assert.equal(await h.controller.retryUnconfirmed(), "blocked"); assert.equal(await h.controller.begin("wechatpay"), "blocked");
  });
}
test("WeChat cancellation can still settle only through a paid server fact", async () => {
  const h = harness({ launch: (_input, value) => { value.setPaid(); return { status: "cancelled" }; } });
  assert.equal(await h.controller.begin("wechatpay"), "settled"); assert.equal(h.controller.getState().lastReturn, "cancelled");
});
for (const mode of ["defaultAdapter", "referenceOnly", "noConfiguration"]) test(`WeChat ${mode} fails closed before intent creation or action read`, async () => {
  const h = harness({ [mode]: true }); assert.equal(await h.controller.begin("wechatpay"), "blocked");
  assert.equal(h.count("create"), 0); assert.equal(h.count("action"), 0); assert.equal(h.launches.length, 0);
});

test("WeChat duplicate clicks and resume cannot overlap a pending parameter read", async () => {
  const entered = deferred(), response = deferred();
  const h = harness({ read: (kind, value) => { if (kind === "action") { entered.resolve(); return response.promise; } return value; } });
  const running = h.controller.begin("wechatpay"); await entered.promise;
  for (const result of await Promise.all([h.controller.begin("wechatpay"), h.controller.resume(), h.controller.retryUnconfirmed()])) assert.equal(result, "blocked");
  response.resolve(clone(ready)); assert.equal(await running, "paused");
  assert.equal(h.count("create"), 1); assert.equal(h.count("action"), 1); assert.equal(h.launches.length, 1);
});

for (const mode of ["switch", "pause", "dispose", "expired", "closed", "method-removed"]) test(`WeChat rechecks ${mode} after launching-state subscribers run`, async () => {
  const h = harness({ publish: (state, value) => { if (state.phase !== "launching") return;
    if (mode === "switch") value.switchSession();
    if (mode === "pause") value.controller.pause();
    if (mode === "dispose") value.controller.dispose();
    if (mode === "expired") value.advance(55001);
    if (mode === "closed") value.closeNative();
    if (mode === "method-removed") delete value.adapter.launchWechatpay;
  } });
  assert.equal(await h.controller.begin("wechatpay"), ["switch", "pause", "dispose"].includes(mode) ? "discarded" : mode === "expired" ? "paused" : "blocked");
  assert.equal(h.launches.length, 0); assert.equal(h.count("refresh"), 0);
  if (mode === "expired") assert.equal(h.controller.getState().failure.code, "INVALID_WECHATPAY_ACTION");
});

for (const mode of ["switch", "pause", "dispose"]) test(`WeChat discards ${mode} while action response is in flight`, async () => {
  const entered = deferred(), response = deferred();
  const h = harness({ read: (kind, value) => { if (kind === "action") { entered.resolve(); return response.promise; } return value; } });
  const running = h.controller.begin("wechatpay"); await entered.promise; const before = h.events.length;
  if (mode === "switch") h.switchSession(); else h.controller[mode]();
  response.resolve(clone(ready)); assert.equal(await running, "discarded"); assert.equal(h.events.length, before);
  assert.equal(h.launches.length, 0);
  if (mode === "pause") { await h.controller.resume(); assert.equal(h.count("action"), 1); assert.equal(h.count("create"), 1); assert.equal(h.launches.length, 0); }
});

for (const mode of ["paid", "gateway-closed", "unknown"]) test(`WeChat ${mode} during action read falls back to authority only`, async () => {
  const h = harness({ read: (kind, value, current) => {
    if (kind !== "action") return value;
    if (mode === "paid") current.setPaid();
    if (mode === "gateway-closed") current.server.gateway.configured = false;
    return mode === "unknown" ? { status: "reconciliation_required", action: null } : value;
  } });
  assert.equal(await h.controller.begin("wechatpay"), mode === "paid" ? "settled" : "paused");
  assert.equal(h.launches.length, 0); assert.equal(h.count("refresh"), 0); assert.equal(h.count("create"), 1);
  if (mode === "gateway-closed") assert.equal(h.controller.getState().authority.gateway.configured, false);
});

for (const mode of ["malformed", "network"]) test(`WeChat ${mode} action cannot reopen creation or launch on restore`, async () => {
  const h = harness({ read: (kind, value) => {
    if (kind === "action") { if (mode === "network") throw new Error("synthetic action read failure"); value.action.orderId = randomUUID(); } return value;
  } });
  assert.equal(await h.controller.begin("wechatpay"), "paused"); assert.equal(h.launches.length, 0);
  assert.equal(h.controller.getState().canRetryUnconfirmed, false); assert.equal(await h.controller.retryUnconfirmed(), "blocked");
  const recovery = h.controller.getRecoveryReference(); h.controller.dispose();
  const restored = harness(); restored.server.attempts = [clone(attempt)];
  assert.equal(await restored.controller.restore(recovery), "paused");
  assert.deepEqual(restored.events.map(v => v.kind), ["intent", "authority"]);
  assert.equal(restored.launches.length, 0); assert.equal(await restored.controller.begin("wechatpay"), "blocked");
});

test("WeChat timeout queries authority once and ignores a late native success", async () => {
  const response = deferred(); const h = harness({ timeoutMs: 10, launch: () => response.promise });
  assert.equal(await h.controller.begin("wechatpay"), "paused"); assert.equal(h.controller.getState().lastReturn, "unknown");
  const before = h.events.length; response.resolve({ status: "success" }); await Promise.resolve();
  assert.equal(h.events.length, before); assert.equal(h.count("refresh"), 1); assert.equal(h.controller.getState().authority.order.paymentStatus, "unpaid");
});
for (const mode of ["switch", "pause", "dispose"]) test(`WeChat ${mode} during native wait discards late callback without refresh`, async () => {
  const entered = deferred(), response = deferred();
  const h = harness({ launch: () => { entered.resolve(); return response.promise; } });
  const running = h.controller.begin("wechatpay"); await entered.promise;
  if (mode === "switch") h.switchSession(); else h.controller[mode]();
  response.resolve({ status: "returned" }); assert.equal(await running, "discarded");
  assert.equal(h.count("refresh"), 0); assert.equal(h.launches.length, 1);
});

test("WeChat candidate configuration is captured before mutable caller settings change", async () => {
  const h = harness(); h.configuration.appId = "wxOther"; h.configuration.merchantId = "1900000002";
  assert.equal(await h.controller.begin("wechatpay"), "paused"); assert.equal(h.launches.length, 1);
  assert.equal(h.launches[0].action.parameters.appId, signing.appId);
});

test("WeChat unknown creation retry keeps its original key and hands off only after confirmed recovery", async () => {
  const h = harness({ write: (response, current) => {
    if (current.count("create") === 1) throw new MobileApiError({ kind: "network", code: "SYNTHETIC_RECEIPT_LOST", message: "Synthetic response lost" });
    return response;
  } });
  assert.equal(await h.controller.begin("wechatpay"), "paused"); assert.equal(h.controller.getState().canRetryUnconfirmed, true);
  assert.equal(h.count("action"), 0); assert.equal(h.launches.length, 0);
  assert.equal(await h.controller.retryUnconfirmed(), "paused");
  const creates = h.events.filter(event => event.kind === "create"); assert.equal(creates.length, 2);
  assert.equal(creates[0].options.idempotencyKey, creates[1].options.idempotencyKey);
  assert.equal(h.count("action"), 1); assert.equal(h.launches.length, 1); assert.equal(h.controller.getState().creationUnconfirmed, false);
});

test("WeChat refresh failure after native return recovers by GET without another action or handoff", async () => {
  const h = harness({ read: (kind, value) => { if (kind === "refresh") throw new Error("Synthetic provider query timeout"); return value; } });
  assert.equal(await h.controller.begin("wechatpay"), "paused"); assert.equal(h.controller.getState().failure.recovery, "read");
  const before = h.events.length; h.setPaid(); assert.equal(await h.controller.resume(), "settled");
  assert.deepEqual(h.events.slice(before).map(v => v.kind), ["intent", "authority"]);
  assert.equal(h.count("create"), 1); assert.equal(h.count("action"), 1); assert.equal(h.launches.length, 1);
});

test("WeChat read cannot replace the already confirmed attempt even with an internally matching action", async () => {
  const replacementId = randomUUID(), replacementReference = `${signing.merchantId}:${replacementId.replace(/-/gu, "")}`;
  const h = harness({ read: (kind, value, current) => {
    // Creation recovery is the first exact-key read. Substitute consistently only in the subsequent action reader.
    if (kind === "intent" && current.count("intent") === 2) {
      current.server.attempts[0].id = replacementId; current.server.attempts[0].providerPaymentId = replacementReference;
      return clone(current.server.attempts[0]);
    }
    if (kind === "action") { value.action.localPaymentId = replacementId; value.action.providerPaymentId = replacementReference; }
    return value;
  } });
  assert.equal(await h.controller.begin("wechatpay"), "paused");
  assert.equal(h.controller.getState().failure.code, "INVALID_WECHATPAY_ACTION"); assert.equal(h.launches.length, 0); assert.equal(h.count("refresh"), 0);
});

const finishMicrotasks = async () => { for (let n = 0; n < 80; n++) await Promise.resolve(); };
test("payment foreground recovery waits for background handoff to stop and queries once without a second launch", async () => {
  const entered = deferred(), native = deferred();
  const h = harness({ launch: () => { entered.resolve(); return native.promise; } });
  const running = h.controller.begin("wechatpay"); await entered.promise;
  h.controller.setAppActive(false); assert.equal(await running, "discarded");
  assert.equal(h.count("refresh"), 0); assert.equal(await h.controller.begin("wechatpay"), "blocked");
  h.setPaid(); h.controller.setAppActive(true); h.controller.setAppActive(true); await finishMicrotasks();
  assert.equal(h.controller.getState().phase, "settled"); assert.equal(h.count("refresh"), 1);
  assert.equal(h.count("create"), 1); assert.equal(h.count("action"), 1); assert.equal(h.launches.length, 1);
  native.resolve({ status: "returned" }); await finishMicrotasks(); assert.equal(h.count("refresh"), 1);
});
test("payment synchronous native background/foreground queues confirmation until the original operation completes", async () => {
  const h = harness({ launch: (_input, current) => {
    current.controller.setAppActive(false); current.setPaid(); current.controller.setAppActive(true); return { status: "returned" };
  } });
  assert.equal(await h.controller.begin("wechatpay"), "discarded"); await finishMicrotasks();
  assert.equal(h.count("refresh"), 1); assert.equal(h.controller.getState().phase, "settled"); assert.equal(h.launches.length, 1);
});
test("payment background before native dispatch must recover only by GET", async () => {
  const h = harness({ publish: (state, current) => { if (state.phase === "launching") current.controller.setAppActive(false); } });
  assert.equal(await h.controller.begin("wechatpay"), "discarded"); assert.equal(h.launches.length, 0);
  const before = h.events.length; h.controller.setAppActive(true); await finishMicrotasks();
  assert.deepEqual(h.events.slice(before).map(v => v.kind), ["intent", "authority"]);
  assert.equal(h.count("refresh"), 0); assert.equal(h.count("create"), 1);
});
test("payment returns during creation wait for its response then recover the same reference without launch", async () => {
  const entered = deferred(), response = deferred();
  const h = harness({ write: async result => { entered.resolve(); await response.promise; return result; } });
  const running = h.controller.begin("wechatpay"); await entered.promise;
  h.controller.setAppActive(false); h.controller.setAppActive(true); response.resolve();
  assert.equal(await running, "discarded"); await finishMicrotasks();
  assert.equal(h.count("create"), 1); assert.equal(h.count("action"), 0); assert.equal(h.count("refresh"), 0);
  assert.equal(h.controller.getState().creationUnconfirmed, false); assert.equal(h.launches.length, 0);
});
test("payment mounted in background performs no request until active, then reads once", async () => {
  const h = harness(); h.controller.setAppActive(false);
  assert.equal(await h.controller.load(), "blocked"); assert.equal(await h.controller.begin("wechatpay"), "blocked");
  assert.equal(h.events.length, 0); h.controller.setAppActive(true); await finishMicrotasks();
  assert.deepEqual(h.events.map(v => v.kind), ["authority"]);
});
test("payment creation response received in background cannot start recovery requests until foreground", async () => {
  const entered = deferred(), response = deferred();
  const h = harness({ write: async result => { entered.resolve(); await response.promise; return result; } });
  const running = h.controller.begin("wechatpay"); await entered.promise;
  h.controller.setAppActive(false); response.resolve(); assert.equal(await running, "discarded");
  assert.deepEqual(h.events.map(v => v.kind), ["authority", "create"]);
  h.controller.setAppActive(true); await finishMicrotasks();
  assert.deepEqual(h.events.map(v => v.kind), ["authority", "create", "intent", "authority"]);
  assert.equal(h.launches.length, 0);
});
for (const mode of ["switch", "dispose", "manual-stop"]) test(`payment ${mode} prevents a queued return query`, async () => {
  const entered = deferred(), native = deferred();
  const h = harness({ launch: () => { entered.resolve(); return native.promise; } });
  const running = h.controller.begin("wechatpay"); await entered.promise; h.controller.setAppActive(false); await running;
  if (mode === "switch") h.switchSession(); else if (mode === "dispose") h.controller.dispose(); else h.controller.pause();
  h.controller.setAppActive(true); await finishMicrotasks(); native.resolve({ status: "returned" });
  assert.equal(h.count("refresh"), 0); assert.equal(h.launches.length, 1);
});
test("payment failed foreground query is not replayed by another foreground cycle", async () => {
  const entered = deferred(), native = deferred();
  const h = harness({ launch: () => { entered.resolve(); return native.promise; },
    read: (kind, value) => { if (kind === "refresh") throw new Error("Synthetic lost return query"); return value; } });
  const running = h.controller.begin("wechatpay"); await entered.promise; h.controller.setAppActive(false); await running;
  h.controller.setAppActive(true); await finishMicrotasks(); assert.equal(h.controller.getState().failure.recovery, "read");
  h.controller.setAppActive(false); h.setPaid(); h.controller.setAppActive(true); await finishMicrotasks();
  assert.equal(h.count("refresh"), 1); assert.equal(h.controller.getState().phase, "settled"); native.resolve({ status: "returned" });
});
