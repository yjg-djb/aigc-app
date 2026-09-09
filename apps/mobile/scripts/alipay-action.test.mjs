import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { decodeAlipayAction } from "../src/shared/payments/alipayActionDecoder.ts";
import { createAlipayActionRepository } from "../src/shared/payments/alipayActionRepository.ts";
import { createMobileApiClient } from "../src/platform/network/apiClient.ts";
import { createPaymentRepository } from "../src/shared/payments/paymentRepository.ts";
import { createAlipayAppOrderSigner } from "../../../server/integrations/alipay-app-order.ts";
import { alipayInput, alipayOptions, alipayNow } from "../../../tests/fixtures/alipay-app.ts";

const input = alipayInput(), options = alipayOptions(), command = createAlipayAppOrderSigner(options).prepareIntent(input, "合成 + 50% & 礼物");
const ready = { status: "ready", action: { version: 1, type: "alipay_app", localPaymentId: input.localPaymentId, orderId: input.orderId, idempotencyKey: input.idempotencyKey, providerPaymentId: command.reference.providerPaymentId, issuedAt: command.signedAt, expiresAt: command.effectiveExpiresAt, parameters: { orderString: command.orderString } } };
const expected = { appId: options.appId, sellerId: options.sellerId, notifyUrl: options.notifyUrl, orderId: input.orderId, attemptId: input.localPaymentId, idempotencyKey: input.idempotencyKey, providerPaymentId: command.reference.providerPaymentId, amountMinor: input.amountMinor, currency: "CNY", orderDueAt: input.expiresAt };
const reference = { orderId: input.orderId, provider: "alipay", idempotencyKey: input.idempotencyKey }, session = "synthetic-alipay-session-one";
const attempt = { id: input.localPaymentId, orderId: input.orderId, provider: "alipay", providerPaymentId: command.reference.providerPaymentId, amountMinor: input.amountMinor, currency: "CNY", status: "pending", providerExpiresAt: command.effectiveExpiresAt, failureCode: null, createdAt: command.signedAt, updatedAt: command.signedAt };
const authority = { order: { id: input.orderId, orderNo: input.orderNo, status: "pending_payment", paymentStatus: "unpaid", totalMinor: input.amountMinor, currency: "CNY", paymentDueAt: input.expiresAt, paymentAnomaly: null }, attempts: [attempt], hasMoreAttempts: false, gateway: { configured: true, providers: ["alipay"] } };
const clone = value => structuredClone(value), code = value => error => error.code === value;
function field(value, name, update) {
  value.action.parameters.orderString = value.action.parameters.orderString.split("&").map(part => part.startsWith(`${name}=`) ? `${name}=${encodeURIComponent(update(decodeURIComponent(part.slice(name.length + 1))))}` : part).join("&");
}
test("Alipay mobile accepts original server bytes including encoded Unicode and delimiters without persisting private evidence", () => {
  assert.deepEqual(decodeAlipayAction(ready, expected, alipayNow), ready); assert.ok(Object.isFrozen(decodeAlipayAction(ready, expected, alipayNow).action.parameters));
});
for (const [label, mutate] of [
  ["version", v => { v.action.version = 2; }], ["type", v => { v.action.type = "wechatpay_app"; }],
  ["order", v => { v.action.orderId = randomUUID(); }], ["attempt", v => { v.action.localPaymentId = randomUUID(); }], ["key", v => { v.action.idempotencyKey = randomUUID(); }],
  ["reference", v => { v.action.providerPaymentId += "x"; }], ["extra journal", v => { v.action.journal = {}; }], ["SDK option", v => { v.action.parameters.url = "https://other.test"; }],
  ["ready null", v => { v.action = null; }], ["unknown with data", v => { v.status = "reconciliation_required"; }],
  ["invalid date", v => { v.action.issuedAt = "2026-02-30T00:00:00.000Z"; }], ["extended deadline", v => { v.action.expiresAt = input.expiresAt; }],
  ["app", v => field(v, "app_id", () => "2021000000000002")], ["method", v => field(v, "method", () => "alipay.trade.query")],
  ["callback", v => field(v, "notify_url", () => "https://other.test/notify")], ["sign type", v => field(v, "sign_type", () => "RSA")],
  ["timestamp", v => field(v, "timestamp", () => "2020-01-01 00:00:00")], ["signature", v => field(v, "sign", () => "A".repeat(341) + "B==")],
  ["duplicate form", v => { v.action.parameters.orderString += "&app_id=x"; }], ["bad encoding", v => { v.action.parameters.orderString = v.action.parameters.orderString.replace("%", "%XX"); }],
  ["double encoding", v => { v.action.parameters.orderString = v.action.parameters.orderString.replaceAll("%", "%25"); }],
  ["noncanonical encoding", v => { v.action.parameters.orderString = v.action.parameters.orderString.replace("%3A", "%3a"); }],
  ["oversize", v => { v.action.parameters.orderString = "x".repeat(8193); }],
]) test(`Alipay mobile rejects ${label}`, () => { const value = clone(ready); mutate(value); assert.throws(() => decodeAlipayAction(value, expected, alipayNow), code("INVALID_ALIPAY_ACTION")); });
for (const [label, patch] of [
  ["seller", { seller_id: "2088000000000002" }], ["business order", { out_trade_no: randomUUID().replaceAll("-", "") }], ["amount", { total_amount: "0.01" }],
  ["product", { product_code: "OTHER" }], ["business expiry", { time_expire: "2030-01-01 00:00" }], ["extra field", { extra: true }], ["subject length", { subject: "中".repeat(43) }],
]) test(`Alipay mobile rejects changed ${label}`, () => { const value = clone(ready); field(value, "biz_content", raw => JSON.stringify({ ...JSON.parse(raw), ...patch })); assert.throws(() => decodeAlipayAction(value, expected, alipayNow), code("INVALID_ALIPAY_ACTION")); });
test("Alipay mobile rejects duplicate JSON keys even when the final parsed value matches", () => {
  const value = clone(ready); field(value, "biz_content", raw => raw.replace("{", '{"total_amount":"0.01",')); assert.throws(() => decodeAlipayAction(value, expected, alipayNow), code("INVALID_ALIPAY_ACTION"));
});
for (const now of [alipayNow - 1, Date.parse(command.effectiveExpiresAt) - 4999, NaN]) test(`Alipay mobile rejects invalid freshness ${now}`, () => {
  assert.throws(() => decodeAlipayAction(ready, expected, now), code("INVALID_ALIPAY_ACTION"));
});

function harness({ onRecover, onAction } = {}) {
  let active = session, now = alipayNow, reads = 0, calls = 0;
  const repository = createAlipayActionRepository({ async request(path, requestOptions) {
    calls++; assert.equal(path, `/api/orders/${input.orderId}/payment-intents/by-idempotency/${input.idempotencyKey}/alipay-app-action`); assert.equal(requestOptions.auth, "required"); assert.equal(requestOptions.replayPolicy, "never"); assert.equal(requestOptions.headers["Cache-Control"], "no-store"); requestOptions.assertSessionBinding();
    return onAction ? onAction() : clone(ready);
  } }, { async recoverIntent(value) { assert.deepEqual(value, reference); reads++; return onRecover ? onRecover(reads) : clone({ attempt, authority }); } },
  { ...expected, sessionBinding: session, currentSessionBinding: () => active, now: () => now });
  return { repository, counts: () => ({ reads, calls }), switchSession: () => { active = "synthetic-alipay-session-two"; }, advance: at => { now = at; } };
}
test("Alipay mobile reads original intent, action and latest authority without a cache", async () => {
  const h = harness(); assert.deepEqual(await h.repository.read(reference), ready); assert.deepEqual(h.counts(), { reads: 2, calls: 1 }); await h.repository.read(reference); assert.deepEqual(h.counts(), { reads: 4, calls: 2 });
});
for (const stage of ["before", "initial", "action", "final"]) test(`Alipay mobile discards account switch at ${stage}`, async () => {
  const h = harness({ onRecover: n => { if (stage === "initial" && n === 1 || stage === "final" && n === 2) h.switchSession(); return clone({ attempt, authority }); }, onAction: () => { if (stage === "action") h.switchSession(); return clone(ready); } });
  if (stage === "before") h.switchSession(); await assert.rejects(h.repository.read(reference), code("PAYMENT_SESSION_CHANGED"));
});
for (const state of ["paid", "gateway", "anomaly", "expired"]) test(`Alipay mobile withholds credentials for ${state}`, async () => {
  const h = harness({ onRecover: n => { const v = clone({ attempt, authority }); if (n === 2) { if (state === "paid") v.attempt.status = "succeeded"; if (state === "gateway") v.authority.gateway.configured = false; if (state === "anomaly") v.authority.order.paymentAnomaly = "amount_mismatch"; if (state === "expired") h.advance(Date.parse(command.effectiveExpiresAt)); } return v; } });
  assert.deepEqual(await h.repository.read(reference), { status: "reconciliation_required", action: null });
});
for (const changed of ["attempt", "amount", "deadline", "provider deadline", "order number"]) test(`Alipay mobile rejects final ${changed} substitution`, async () => {
  const h = harness({ onRecover: n => { const v = clone({ attempt, authority }); if (n === 2) { if (changed === "attempt") v.attempt.id = randomUUID(); if (changed === "amount") { v.attempt.amountMinor++; v.authority.order.totalMinor++; } if (changed === "deadline") v.authority.order.paymentDueAt = new Date(alipayNow + 700000).toISOString(); if (changed === "provider deadline") v.attempt.providerExpiresAt = input.expiresAt; if (changed === "order number") v.authority.order.orderNo += "X"; } return v; } });
  await assert.rejects(h.repository.read(reference), code("ALIPAY_ACTION_AUTHORITY_MISMATCH"));
});
test("Alipay mobile preserves reconciliation and network errors without retries", async () => {
  const h = harness({ onAction: () => ({ status: "reconciliation_required", action: null }) }); assert.deepEqual(await h.repository.read(reference), { status: "reconciliation_required", action: null }); assert.deepEqual(h.counts(), { reads: 1, calls: 1 });
  const failed = harness({ onAction: () => { throw new Error("synthetic unavailable"); } }); await assert.rejects(failed.repository.read(reference), /synthetic unavailable/u); assert.equal(failed.counts().calls, 1);
});
test("Alipay mobile rejects invalid reference before IO", async () => {
  const h = harness(); await assert.rejects(h.repository.read({ ...reference, provider: "wechatpay" }), code("ALIPAY_ACTION_AUTHORITY_MISMATCH")); assert.deepEqual(h.counts(), { reads: 0, calls: 0 });
});
test("Alipay action uses the real unified client and original payment repository with authenticated GETs", async () => {
  const calls = [], client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.example.test", timeoutMs: 1000 }, metadata: { platform: "ios", version: "synthetic" },
    sessionProvider: { async readAccessSession() { return { accessToken: "synthetic-token", sessionBinding: session }; }, async recoverAccessSession() { throw new Error("Unexpected refresh"); } },
    async fetchImplementation(url, init) {
      assert.equal(init.method, "GET"); assert.equal(new Headers(init.headers).get("Authorization"), "Bearer synthetic-token"); const path = new URL(url).pathname; calls.push(path);
      return new Response(JSON.stringify(path.endsWith("/alipay-app-action") ? ready : path.endsWith("/payment") ? authority : attempt), { headers: { "Content-Type": "application/json" } });
    } });
  const payments = createPaymentRepository(client, session, () => session), repository = createAlipayActionRepository(client, payments, { ...expected, sessionBinding: session, currentSessionBinding: () => session, now: () => alipayNow });
  assert.deepEqual(await repository.read(reference), ready); assert.equal(calls.length, 5);
});

test('Alipay cashier action refuses a replaced credential even if the UI and prior owned read still match', async () => {
  let fetches = 0;
  const client = createMobileApiClient({ configuration: { status: 'configured', baseUrl: 'https://synthetic.example.test', timeoutMs: 1000 },
    metadata: { platform: 'android', version: 'synthetic' },
    sessionProvider: { async readAccessSession() { return { accessToken: 'synthetic-other-token', sessionBinding: 'synthetic-new-credential-session' }; },
      async recoverAccessSession() { assert.fail('Must not refresh'); } },
    async fetchImplementation() { fetches++; assert.fail('Must not fetch signed cashier data with another session'); } });
  const repository = createAlipayActionRepository(client, { async recoverIntent() { return clone({ attempt, authority }); } },
    { ...expected, sessionBinding: session, currentSessionBinding: () => session, now: () => alipayNow });
  await assert.rejects(repository.read(reference), code('REQUEST_SESSION_CHANGED'));
  assert.equal(fetches, 0);
});
