import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { createPaymentConfirmationController } from "../src/shared/payments/paymentConfirmationController.ts";
import { MobileApiError } from "../src/platform/network/apiError.ts";
import { createAlipayAppOrderSigner } from "../../../server/integrations/alipay-app-order.ts";
import { alipayOptions, alipayNow } from "../../../tests/fixtures/alipay-app.ts";

const signing = alipayOptions(), binding = "synthetic-alipay-handoff-session", clone = value => structuredClone(value);
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const flush = async () => { for (let i = 0; i < 100; i++) await Promise.resolve(); };
function harness(custom = {}) {
  const orderId = randomUUID(), attemptId = randomUUID(), expiresAt = new Date(alipayNow + 1800000).toISOString();
  let active = binding, available = true, now = alipayNow, ready = null;
  const events = [], launches = [], snapshots = [], server = { order: { id: orderId, orderNo: "SYNTHETIC-ALI-HANDOFF", status: "pending_payment", paymentStatus: "unpaid", totalMinor: 10000, currency: "CNY", paymentDueAt: expiresAt, paymentAnomaly: null }, attempts: [], hasMoreAttempts: false, gateway: { configured: true, providers: ["alipay"] } };
  const client = {
    async request(path, options) {
      options.assertSessionBinding(); const kind = path.endsWith("/alipay-app-action") ? "action" : path.endsWith("/refresh") ? "refresh" : path.includes("by-idempotency") ? "intent" : "authority";
      events.push({ kind, path, options }); const result = clone(kind === "action" ? ready : kind === "intent" ? server.attempts[0] : server);
      return custom.read ? custom.read(kind, result, h) : result;
    },
    async requestWithMetadata(path, options) {
      options.assertSessionBinding(); events.push({ kind: "create", path, options });
      const command = createAlipayAppOrderSigner(signing).prepareIntent({ localPaymentId: attemptId, orderId, orderNo: server.order.orderNo, provider: "alipay", amountMinor: 10000, currency: "CNY", expiresAt, idempotencyKey: options.idempotencyKey }, "Synthetic order");
      ready = { status: "ready", action: { version: 1, type: "alipay_app", localPaymentId: attemptId, orderId, idempotencyKey: options.idempotencyKey, providerPaymentId: command.reference.providerPaymentId, issuedAt: command.signedAt, expiresAt: command.effectiveExpiresAt, parameters: { orderString: command.orderString } } };
      server.attempts = [{ id: attemptId, orderId, provider: "alipay", providerPaymentId: command.reference.providerPaymentId, amountMinor: 10000, currency: "CNY", status: "pending", providerExpiresAt: command.effectiveExpiresAt, failureCode: null, createdAt: command.signedAt, updatedAt: command.signedAt }];
      const replayed = events.filter(item => item.kind === "create").length > 1, result = { data: clone(server), status: replayed ? 200 : 201, idempotencyKey: options.idempotencyKey, idempotencyReplayed: replayed, traceId: "synthetic-trace" };
      return custom.write ? custom.write(result, h) : result;
    },
  };
  const adapter = { availability: () => available ? { status: "available" } : { status: "unavailable", capability: "payment", reason: "registry-not-approved" },
    async launch() { assert.fail("Alipay cannot use reference-only handoff"); }, async launchAlipay(input) { launches.push(input); return custom.launch ? custom.launch(input, h) : { status: "returned" }; } };
  if (custom.referenceOnly) delete adapter.launchAlipay;
  const configuration = { appId: signing.appId, sellerId: signing.sellerId, notifyUrl: signing.notifyUrl };
  const controller = createPaymentConfirmationController({ client, orderId, sessionBinding: binding, currentSessionBinding: () => active, adapter: custom.defaultAdapter ? undefined : adapter,
    alipay: custom.noConfiguration ? undefined : configuration, now: () => now, maximumPolls: 0, nativeReturnTimeoutMs: custom.timeoutMs ?? 1000 });
  const h = { controller, configuration, adapter, server, events, launches, snapshots, action: () => clone(ready), count: kind => events.filter(item => item.kind === kind).length,
    switchSession: () => { active = "synthetic-alipay-other-session"; }, expire: () => { now = Date.parse(ready.action.expiresAt) - 4999; }, closeNative: () => { available = false; },
    setPaid: () => { server.order.status = "paid"; server.order.paymentStatus = "paid"; server.attempts[0].status = "succeeded"; server.attempts[0].updatedAt = new Date(now + 1).toISOString(); } };
  controller.subscribe(() => { snapshots.push(clone(controller.getState())); custom.publish?.(controller.getState(), h); }); return h;
}
test("Alipay handoff launches the original string once and confirms only server authority without retaining credentials", async () => {
  const h = harness({ launch: (_input, current) => { current.setPaid(); return { status: "returned" }; } });
  assert.equal(await h.controller.begin("alipay"), "settled"); assert.equal(h.launches.length, 1); assert.deepEqual(h.launches[0].action, h.action().action); assert.ok(Object.isFrozen(h.launches[0]));
  assert.equal(h.count("create"), 1); assert.equal(h.count("action"), 1); assert.equal(h.count("refresh"), 1);
  const persisted = JSON.stringify({ snapshots: h.snapshots, recovery: h.controller.getRecoveryReference() }); for (const secret of ["orderString", "parameters", h.action().action.parameters.orderString]) assert.equal(persisted.includes(secret), false);
});
for (const status of ["returned", "cancelled", "not-installed", "unknown", "unavailable", "success", "rejected"]) test(`Alipay native ${status} never proves payment`, async () => {
  const h = harness({ launch: () => { if (status === "rejected") throw new Error("Synthetic native error"); return { status, resultStatus: "9000" }; } });
  assert.equal(await h.controller.begin("alipay"), "paused"); assert.equal(h.controller.getState().authority.order.paymentStatus, "unpaid"); assert.equal(h.count("refresh"), 1);
  assert.equal(h.controller.getState().lastReturn, ["success", "rejected"].includes(status) ? "unknown" : status); assert.equal(await h.controller.begin("alipay"), "blocked");
});
for (const mode of ["defaultAdapter", "referenceOnly", "noConfiguration"]) test(`Alipay ${mode} blocks creation and action reads`, async () => {
  const h = harness({ [mode]: true }); assert.equal(await h.controller.begin("alipay"), "blocked"); assert.equal(h.count("create"), 0); assert.equal(h.count("action"), 0); assert.equal(h.launches.length, 0);
});
for (const mode of ["switch", "pause", "dispose", "expired", "closed", "method-removed"]) test(`Alipay rechecks ${mode} at the actual handoff boundary`, async () => {
  const h = harness({ publish: (state, current) => { if (state.phase !== "launching") return; if (mode === "switch") current.switchSession(); if (mode === "pause" || mode === "dispose") current.controller[mode](); if (mode === "expired") current.expire(); if (mode === "closed") current.closeNative(); if (mode === "method-removed") delete current.adapter.launchAlipay; } });
  assert.equal(await h.controller.begin("alipay"), ["switch", "pause", "dispose"].includes(mode) ? "discarded" : mode === "expired" ? "paused" : "blocked"); assert.equal(h.launches.length, 0); assert.equal(h.count("refresh"), 0);
});
test("Alipay duplicate clicks cannot overlap an in-flight parameter read", async () => {
  const entered = deferred(), response = deferred(), h = harness({ read: (kind, value) => { if (kind === "action") { entered.resolve(); return response.promise; } return value; } });
  const running = h.controller.begin("alipay"); await entered.promise; assert.equal(await h.controller.begin("alipay"), "blocked"); assert.equal(await h.controller.resume(), "blocked"); response.resolve(h.action()); assert.equal(await running, "paused"); assert.equal(h.launches.length, 1);
});
test("Alipay account switch while reading parameters discards the reply", async () => {
  const entered = deferred(), response = deferred(), h = harness({ read: (kind, value) => { if (kind === "action") { entered.resolve(); return response.promise; } return value; } });
  const running = h.controller.begin("alipay"); await entered.promise; h.switchSession(); response.resolve(h.action()); assert.equal(await running, "discarded"); assert.equal(h.launches.length, 0);
});
test("Alipay ambiguous parameter response recovers authority without handoff", async () => {
  const h = harness({ read: (kind, value) => kind === "action" ? { status: "reconciliation_required", action: null } : value }); assert.equal(await h.controller.begin("alipay"), "paused"); assert.equal(h.launches.length, 0); assert.equal(h.count("refresh"), 0);
});
test("Alipay timeout confirms once and ignores a late native success", async () => {
  const response = deferred(), h = harness({ timeoutMs: 10, launch: () => response.promise }); assert.equal(await h.controller.begin("alipay"), "paused"); assert.equal(h.controller.getState().lastReturn, "unknown");
  response.resolve({ status: "success" }); await flush(); assert.equal(h.count("refresh"), 1); assert.equal(h.controller.getState().authority.order.paymentStatus, "unpaid");
});
test("Alipay unknown creation retries with the original key and hands off only after recovery", async () => {
  const h = harness({ write: (value, current) => { if (current.count("create") === 1) throw new MobileApiError({ kind: "network", code: "SYNTHETIC_LOST", message: "Synthetic response lost" }); return value; } });
  assert.equal(await h.controller.begin("alipay"), "paused"); assert.equal(h.launches.length, 0); assert.equal(await h.controller.retryUnconfirmed(), "paused");
  const creates = h.events.filter(item => item.kind === "create"); assert.equal(creates[0].options.idempotencyKey, creates[1].options.idempotencyKey); assert.equal(h.launches.length, 1);
});
test("Alipay mutable configuration cannot redirect a captured handoff", async () => {
  const h = harness(); h.configuration.appId = "2021000000000002"; h.configuration.notifyUrl = "https://other.test/notify"; assert.equal(await h.controller.begin("alipay"), "paused"); assert.equal(h.launches.length, 1);
});
test("Alipay background handoff returns to one query without creating or launching again", async () => {
  const entered = deferred(), response = deferred(), h = harness({ launch: () => { entered.resolve(); return response.promise; } });
  const running = h.controller.begin("alipay"); await entered.promise; h.controller.setAppActive(false); assert.equal(await running, "discarded"); h.setPaid(); h.controller.setAppActive(true); await flush();
  assert.equal(h.controller.getState().phase, "settled"); assert.equal(h.count("refresh"), 1); assert.equal(h.count("create"), 1); assert.equal(h.launches.length, 1); response.resolve({ status: "returned" }); await flush(); assert.equal(h.count("refresh"), 1);
});
test("Alipay stop before dispatch restores with GET only", async () => {
  const h = harness({ publish: (state, current) => { if (state.phase === "launching") current.controller.setAppActive(false); } }); assert.equal(await h.controller.begin("alipay"), "discarded"); assert.equal(h.launches.length, 0);
  const before = h.events.length; h.controller.setAppActive(true); await flush(); assert.deepEqual(h.events.slice(before).map(item => item.kind), ["intent", "authority"]); assert.equal(h.count("create"), 1);
});
